import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Collection, type Document, type MongoClient } from 'mongodb';
import { NextRequest } from 'next/server';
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
import { SHARED_COLLECTIONS, USER_COLLECTIONS } from '@/lib/account';
import { JOB_COLLECTIONS } from '@/lib/jobs/collections';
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

describe('job data export', () => {
  it('returns only the user’s own data, without internal fields', async () => {
    expect((await exportData(call(null, 'GET'))).status).toBe(401);
    const body = await (await exportData(call(A, 'GET'))).json();
    expect(body.jobPreferences).not.toBeNull();
    expect(body.jobMatches).toHaveLength(2);
    expect(body.jobMatchRuns).toHaveLength(2);
    expect(JSON.stringify(body)).not.toMatch(/user-|jobHash|"_id"/);
  });
});
