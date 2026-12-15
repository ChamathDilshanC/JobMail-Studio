import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Collection, type Document, type MongoClient } from 'mongodb';
import { NextRequest } from 'next/server';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const connection = vi.hoisted(() => {
  let connect: (client: unknown) => void = () => undefined;
  const ready = new Promise(resolve => {
    connect = resolve;
  });
  return { ready, connect: (client: unknown) => connect(client) };
});
vi.mock('@/lib/mongodb', () => ({ default: connection.ready as Promise<MongoClient> }));

import { GET as exportData } from '@/app/api/account/export/route';
import { DELETE } from '@/app/api/account/route';
import PrivacyPolicy from '@/app/privacy/page';
import { EXPORT_COLLECTIONS, SHARED_COLLECTIONS, USER_COLLECTIONS } from '@/lib/account';
import { encryptToken } from '@/lib/googleAuth';
import { JOB_COLLECTIONS, MATCH_TTL_MS, RUN_TTL_MS } from '@/lib/jobs/collections';
import { createSessionToken, SESSION_COOKIE } from '@/lib/session';
import { startMongo } from './jobs/mongo';

const A = { id: 'user-a', email: 'a@example.com' };
const B = { id: 'user-b', email: 'b@example.com' };
const names = USER_COLLECTIONS.map(({ name }) => name);

let mongo: Awaited<ReturnType<typeof startMongo>>;
beforeAll(async () => {
  vi.stubEnv('TOKEN_ENCRYPTION_KEY', 'test-secret');
  mongo = await startMongo();
  connection.connect(mongo.client);
}, 60_000);
afterAll(() => mongo?.stop());
afterEach(() => vi.restoreAllMocks());
beforeEach(async () => {
  await mongo.clear();
  for (const { name, ownerField } of USER_COLLECTIONS) {
    // Preferences are one document per user, so their unique index is kept.
    const numbers = name === JOB_COLLECTIONS.preferences ? [1] : [1, 2];
    await mongo.db.collection(name).insertMany(
      [A, B].flatMap(user =>
        numbers.map(n => ({
          [ownerField]: user.id,
          ...(name === JOB_COLLECTIONS.matches ? { jobHash: `hash-${n}` } : { runKey: `${n}` }),
        }))
      )
    );
  }
});

const call = (as: typeof A | null, method = 'DELETE') =>
  new NextRequest('http://localhost/api/account', {
    method,
    headers: as ? { cookie: `${SESSION_COOKIE}=${createSessionToken(as)}` } : {},
  });
const count = (name: string, ownerField: string, userId: string) =>
  mongo.db.collection(name).countDocuments({ [ownerField]: userId });

describe('account deletion', () => {
  it('requires a session', async () => {
    expect((await DELETE(call(null))).status).toBe(401);
    for (const { name, ownerField } of USER_COLLECTIONS) {
      expect(await count(name, ownerField, A.id)).toBeGreaterThan(0);
    }
  });

  it('removes everything of one user and nothing of another', async () => {
    const before = await Promise.all(
      USER_COLLECTIONS.map(({ name, ownerField }) => count(name, ownerField, B.id))
    );
    const response = await DELETE(call(A));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(Object.keys(body.deleted).sort()).toEqual([...names].sort());
    expect(response.cookies.get(SESSION_COOKIE)).toMatchObject({ value: '', maxAge: 0 });

    for (const { name, ownerField } of USER_COLLECTIONS) {
      expect(await count(name, ownerField, A.id), name).toBe(0);
    }
    const after = await Promise.all(
      USER_COLLECTIONS.map(({ name, ownerField }) => count(name, ownerField, B.id))
    );
    expect(after).toEqual(before);
  });

  it.each(names)('reports a failure in %s, deletes the rest and keeps the session', async broken => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const original = Collection.prototype.deleteMany;
    vi.spyOn(Collection.prototype, 'deleteMany').mockImplementation(function (
      this: Collection<Document>,
      ...args
    ) {
      if (this.collectionName === broken) return Promise.reject(new Error('forced failure'));
      return original.apply(this, args);
    });
    const response = await DELETE(call(A));
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ success: false, remaining: [broken] });
    expect(response.cookies.get(SESSION_COOKIE)).toBeUndefined();
    for (const { name, ownerField } of USER_COLLECTIONS.filter(item => item.name !== broken)) {
      expect(await count(name, ownerField, A.id), name).toBe(0);
    }
  });

  it('covers every collection the code uses', () => {
    const files = ['app', 'lib'].flatMap(root =>
      readdirSync(root, { recursive: true, encoding: 'utf8' })
        .filter(file => /\.tsx?$/.test(file))
        .map(file => join(root, file))
    );
    const used = new Set<string>();
    const unknown: string[] = [];
    for (const file of files) {
      // The deletion code itself takes its names from the list under test.
      if (file === join('lib', 'account.ts')) continue;
      const code = readFileSync(file, 'utf8');
      for (const [, argument] of Array.from(
        code.matchAll(/\.collection(?:<[^(]*>)?\(\s*([^)\s]+?)\s*,?\s*\)/g)
      )) {
        const literal = /^['"`]([\w.]+)['"`]$/.exec(argument)?.[1];
        const constant = new RegExp(`const ${argument.replace(/\W/g, '\\$&')} = ['"](\\w+)['"]`).exec(code)?.[1];
        const job = /^JOB_COLLECTIONS\.(\w+)$/.exec(argument)?.[1];
        const name =
          literal ?? constant ?? (job && JOB_COLLECTIONS[job as keyof typeof JOB_COLLECTIONS]);
        if (name) used.add(name);
        else unknown.push(`${file}: ${argument}`);
      }
    }
    expect(unknown).toEqual([]);
    expect(Array.from(used).sort()).toEqual([...names, ...SHARED_COLLECTIONS].sort());
  });
});

describe('Google access on account deletion', () => {
  const TOKEN = 'stored-refresh-token';
  const google = (status: number, body: unknown = {}) =>
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify(body), { status }));
  const storeToken = () =>
    mongo.db
      .collection('google_auth_tokens')
      .updateOne({ userId: A.id }, { $set: { encryptedRefreshToken: encryptToken(TOKEN) } });
  const expectDeleted = async (googleAccessRevoked: boolean) => {
    const response = await DELETE(call(A));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ success: true, googleAccessRevoked });
    for (const { name, ownerField } of USER_COLLECTIONS) {
      expect(await count(name, ownerField, A.id), name).toBe(0);
    }
  };
  beforeEach(async () => {
    await mongo.db.collection('google_auth_tokens').deleteMany({ userId: A.id });
    await mongo.db.collection('google_auth_tokens').insertOne({ userId: A.id });
  });

  it('revokes the stored token while it still exists, then deletes it', async () => {
    await storeToken();
    let storedDuringRevoke = 0;
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      storedDuringRevoke = await count('google_auth_tokens', 'userId', A.id);
      return new Response('{}', { status: 200 });
    });
    await expectDeleted(true);
    expect(storedDuringRevoke).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://oauth2.googleapis.com/revoke');
    expect(init?.method).toBe('POST');
    expect(String(init?.body)).toBe(`token=${TOKEN}`);
  });

  it('treats access that was already withdrawn as revoked', async () => {
    await storeToken();
    google(400, { error: 'invalid_token' });
    await expectDeleted(true);
  });

  it.each([
    ['Google answers with an error', () => google(503)],
    [
      'Google cannot be reached',
      () => vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error(`failed for ${TOKEN}`)),
    ],
  ])('still deletes the account when %s, and logs it without the token', async (_, fail) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await storeToken();
    fail();
    await expectDeleted(false);
    expect(log).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(log.mock.calls)).not.toMatch(new RegExp(`${TOKEN}|${A.id}`));
  });

  it('does not call Google without a stored token', async () => {
    const fetchMock = google(200);
    await expectDeleted(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('data export', () => {
  const exported = async (as: typeof A) => (await exportData(call(as, 'GET'))).json();

  it('requires a session', async () => {
    expect((await exportData(call(null, 'GET'))).status).toBe(401);
  });

  it('contains every kind of data, only for the signed-in user', async () => {
    for (const user of [A, B]) {
      for (const { name } of EXPORT_COLLECTIONS) {
        await mongo.db
          .collection(name)
          .updateMany({ userId: user.id }, { $set: { owner: `owner-${user.id}` } });
      }
    }
    const body = await exported(A);
    expect(Object.keys(body)).toEqual([
      'resumeProfiles',
      'emailHistory',
      'scheduledEmails',
      'coverLetters',
      'jobPreferences',
      'jobMatches',
      'jobMatchRuns',
    ]);
    for (const [key, documents] of Object.entries<{ owner: string }[]>(body)) {
      expect(documents, key).toHaveLength(key === 'jobPreferences' ? 1 : 2);
      expect(documents.every(({ owner }) => owner === `owner-${A.id}`), key).toBe(true);
    }
    expect(JSON.stringify(body)).not.toMatch(/jobHash|"_id"|"userId"/);
  });

  it('contains every email with its text, newest first', async () => {
    const history = mongo.db.collection('email_history');
    await history.deleteMany({ userId: A.id });
    await history.insertMany(
      Array.from({ length: 130 }, (_, n) => ({
        userId: A.id,
        sentDate: new Date(Date.UTC(2026, 0, 1 + n)).toISOString(),
        emailSubject: `Email ${n}`,
        emailBodyHtml: `<p>"Text" ${n}</p>`,
        trackingId: 'hidden',
      }))
    );
    const { emailHistory } = await exported(A);
    expect(emailHistory.map((email: { emailSubject: string }) => email.emailSubject)).toEqual(
      Array.from({ length: 130 }, (_, n) => `Email ${129 - n}`)
    );
    expect(emailHistory[0].emailBodyHtml).toBe('<p>"Text" 129</p>');
    expect(emailHistory[0]).not.toHaveProperty('trackingId');
  });

  it('keeps scheduled emails but leaves out attached files and internal fields', async () => {
    const scheduled = mongo.db.collection('scheduled_emails');
    await scheduled.deleteMany({ userId: A.id });
    const { insertedId } = await scheduled.insertOne({
      userId: A.id,
      subject: 'Application',
      bodyHtml: '<p>Hello</p>',
      attachments: [{ filename: 'cv.pdf', data: 'ZmlsZQ==' }],
      attachmentNames: { cv: 'cv.pdf' },
      claimId: 'hidden',
    });
    expect((await exported(A)).scheduledEmails).toEqual([
      {
        id: insertedId.toString(),
        subject: 'Application',
        bodyHtml: '<p>Hello</p>',
        attachmentNames: { cv: 'cv.pdf' },
      },
    ]);
  });

  it('gives empty lists to a user without data', async () => {
    const body = await exported({ id: 'user-c', email: 'c@example.com' });
    expect(Object.values(body)).toEqual(EXPORT_COLLECTIONS.map(() => []));
  });

  it('rejects the download when reading fails part of the way', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const original = Collection.prototype.find;
    vi.spyOn(Collection.prototype, 'find').mockImplementation(function (
      this: Collection<Document>,
      ...args: Parameters<typeof original>
    ) {
      if (this.collectionName === 'cover_letters') throw new Error('forced failure');
      return original.apply(this, args);
    } as typeof original);
    const response = await exportData(call(A, 'GET'));
    await expect(response.json()).rejects.toThrow();
  });

  it('has a decision for every collection with user data', () => {
    const notExported = ['resume_cv_files', 'devresume_connections', 'google_auth_tokens'];
    expect([...EXPORT_COLLECTIONS.map(({ name }) => name), ...notExported].sort()).toEqual(
      [...names].sort()
    );
  });
});

describe('privacy page', () => {
  const text = renderToStaticMarkup(PrivacyPolicy()).replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');

  it('names the job sources and says what they receive', () => {
    expect(text).toContain('Job sources (ITPro.lk, Himalayas, and Jobicy)');
    expect(text).toContain('Himalayas receives the job titles you saved and the countries you chose');
    expect(text).toContain('We never send any job source your name, email address, account ID');
  });

  it('states the retention periods the code uses', () => {
    const days = (ms: number) => ms / (24 * 60 * 60 * 1000);
    expect(text).toContain(`stored for up to ${days(MATCH_TTL_MS)} days`);
    expect(text).toContain(`job search is deleted after ${days(RUN_TTL_MS)} days`);
  });
});
