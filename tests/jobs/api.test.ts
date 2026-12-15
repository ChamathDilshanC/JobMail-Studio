import { ObjectId, type MongoClient } from 'mongodb';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const connection = vi.hoisted(() => {
  let connect: (client: unknown) => void = () => undefined;
  const ready = new Promise(resolve => {
    connect = resolve;
  });
  return { ready, connect: (client: unknown) => connect(client) };
});
vi.mock('@/lib/mongodb', () => ({ default: connection.ready as Promise<MongoClient> }));
const { runManually } = vi.hoisted(() => ({ runManually: vi.fn() }));
vi.mock('@/lib/jobs/scheduler', () => ({ runManually }));

import * as match from '@/app/api/job-matches/[id]/route';
import * as matches from '@/app/api/job-matches/route';
import * as runNow from '@/app/api/job-matches/run/route';
import * as runs from '@/app/api/job-matches/runs/route';
import * as preferences from '@/app/api/job-preferences/route';
import * as sources from '@/app/api/job-sources/route';
import { ensureJobIndexes, jobCollections, type JobCollections } from '@/lib/jobs/collections';
import { mergeMatches, selectMatches, toNewMatch } from '@/lib/jobs/merge';
import { defaultPreferences } from '@/lib/jobs/preferences';
import type { MatchResponse } from '@/lib/jobs/matches';
import type { JobMatchDoc } from '@/lib/jobs/types';
import { createSessionToken, SESSION_COOKIE } from '@/lib/session';
import { job, wanted } from './helpers';
import { startMongo } from './mongo';

const A = { id: 'user-a', email: 'a@example.com' };
const B = { id: 'user-b', email: 'b@example.com' };
const DAY = 24 * 60 * 60 * 1000;

let mongo: Awaited<ReturnType<typeof startMongo>>;
let db: JobCollections;
beforeAll(async () => {
  vi.stubEnv('TOKEN_ENCRYPTION_KEY', 'test-secret');
  mongo = await startMongo();
  connection.connect(mongo.client);
  await ensureJobIndexes(mongo.db);
  db = jobCollections(mongo.db);
}, 60_000);
afterAll(() => mongo?.stop());
beforeEach(() => mongo.clear());

function call(method: string, path: string, as: typeof A | null = A, body?: unknown) {
  return new NextRequest(`http://localhost${path}`, {
    method,
    headers: as ? { cookie: `${SESSION_COOKIE}=${createSessionToken(as)}` } : {},
    ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  });
}

async function addMatch(userId: string, change: Partial<JobMatchDoc> = {}) {
  const search = {
    ...defaultPreferences({ id: userId, email: '' }),
    titles: [wanted('Software Engineer')],
  };
  const now = new Date();
  const [group] = mergeMatches(selectMatches([job()], search, now));
  const { insertedId } = await db.matches.insertOne({
    ...toNewMatch(group, search, ['itpro'], now),
    userId,
    runId: new ObjectId(),
    createdAt: now,
    expireAt: new Date(now.getTime() + DAY),
    ...change,
  });
  return insertedId.toString();
}

const patch = (id: string, body: unknown, as: typeof A | null = A) =>
  match.PATCH(call('PATCH', `/api/job-matches/${id}`, as, body), { params: { id } });
const list = async (query = '', as = A) => {
  const response = await matches.GET(call('GET', `/api/job-matches${query}`, as));
  expect(response.status).toBe(200);
  return (await response.json()) as {
    matches: MatchResponse[];
    counts: Record<string, number>;
    nextCursor: string | null;
  };
};

const input = {
  titles: ['Software Engineer Intern', 'Frontend Developer'],
  region: 'GLOBAL',
  globalScope: 'countries',
  countries: ['SG', 'DE'],
  filters: { location: '', remoteOnly: false, jobTypes: ['internship'] },
  resultLimit: 15,
  enabled: true,
  runAtLocal: '08:00',
  timeZone: 'Asia/Colombo',
  digestEnabled: false,
};

describe('access', () => {
  it('requires a session on every route', async () => {
    const id = '0123456789abcdef01234567';
    const responses = await Promise.all([
      preferences.GET(call('GET', '/api/job-preferences', null)),
      preferences.PUT(call('PUT', '/api/job-preferences', null, input)),
      sources.GET(call('GET', '/api/job-sources', null)),
      matches.GET(call('GET', '/api/job-matches', null)),
      runs.GET(call('GET', '/api/job-matches/runs', null)),
      runNow.POST(call('POST', '/api/job-matches/run', null)),
      patch(id, { status: 'viewed' }, null),
    ]);
    expect(responses.map(response => response.status)).toEqual(Array(7).fill(401));
    expect(runManually).not.toHaveBeenCalled();
  });

  it('shows and changes only the matches of the signed-in user', async () => {
    const own = await addMatch(A.id);
    const other = await addMatch(B.id);
    expect((await list()).matches.map(item => item.id)).toEqual([own]);
    expect((await patch(other, { status: 'dismissed' })).status).toBe(404);
    expect((await db.matches.findOne({ userId: B.id }))?.status).toBe('new');
  });
});

describe('preferences', () => {
  it('returns defaults first, then what was saved', async () => {
    const first = await (await preferences.GET(call('GET', '/api/job-preferences'))).json();
    expect(first).toMatchObject({ saved: false, preferences: { region: 'LK', enabled: false } });

    const response = await preferences.PUT(call('PUT', '/api/job-preferences', A, input));
    expect(response.status).toBe(200);
    const body = await (await preferences.GET(call('GET', '/api/job-preferences'))).json();
    expect(body.saved).toBe(true);
    expect(body.preferences).toMatchObject({ ...input, countries: ['DE', 'SG'] });
    expect(body.preferences.digestEmail).toBe(A.email);
    expect(new Date(body.preferences.nextRunAt).getTime()).toBeGreaterThan(Date.now());
    expect(body.preferences).not.toHaveProperty('lease');
  });

  it.each([
    ['a limit that is not offered', { resultLimit: 50 }],
    ['too many titles', { titles: Array.from({ length: 11 }, (_, i) => `Role number ${i}`) }],
    ['an unknown field', { userId: 'user-b' }],
    ['another digest address', { digestEmail: 'other@example.com' }],
    ['an operator object', { runAtLocal: { $ne: null } }],
  ])('rejects %s', async (_name, change) => {
    const body = { ...input, ...change };
    const response = await preferences.PUT(call('PUT', '/api/job-preferences', A, body));
    expect(response.status).toBe(400);
    expect(typeof (await response.json()).error).toBe('string');
    expect(await db.preferences.countDocuments()).toBe(0);
  });

  it('rejects a body that is not JSON', async () => {
    const response = await preferences.PUT(call('PUT', '/api/job-preferences', A, '{nope'));
    expect(response.status).toBe(400);
  });
});

describe('sources', () => {
  const get = async (region: string) =>
    (await sources.GET(call('GET', `/api/job-sources?region=${region}`))).json();

  it('lists what is searched and linked for each region', async () => {
    const lk = await get('LK');
    expect(lk.integrated.map((item: { id: string }) => item.id)).toEqual([
      'itpro',
      'himalayas',
      'jobicy',
    ]);
    expect(lk.linkOuts).toEqual(expect.arrayContaining(['linkedin', 'topjobs', 'rooster']));
    const global = await get('GLOBAL');
    expect(global.integrated.map((item: { id: string }) => item.id)).toEqual([
      'himalayas',
      'jobicy',
    ]);
    expect(global.linkOuts).toEqual(['linkedin']);
  });

  it('leaves out anything switched off in the database', async () => {
    await get('LK');
    await db.sources.updateMany(
      { _id: { $in: ['link:topjobs', 'jobicy'] } },
      { $set: { enabled: false } }
    );
    const body = await get('LK');
    expect(body.linkOuts).not.toContain('topjobs');
    expect(body.integrated.map((item: { id: string }) => item.id)).not.toContain('jobicy');
    expect((await sources.GET(call('GET', '/api/job-sources?region=XX'))).status).toBe(400);
  });
});

describe('matches', () => {
  it('pages without gaps or repeats and counts each status', async () => {
    const createdAt = new Date();
    for (let index = 0; index < 5; index++) await addMatch(A.id, { createdAt });
    await addMatch(A.id, { status: 'dismissed' });
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page = await list(`?limit=2${cursor ? `&cursor=${cursor}` : ''}`);
      seen.push(...page.matches.map(item => item.id));
      expect(page.counts).toEqual({ new: 5, viewed: 0, applied: 0, dismissed: 1 });
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen).toHaveLength(5);
    expect(new Set(seen).size).toBe(5);
    expect((await list('?status=dismissed')).matches).toHaveLength(1);
    expect((await list('?region=GLOBAL')).matches).toHaveLength(0);
    expect((await matches.GET(call('GET', '/api/job-matches?cursor=x'))).status).toBe(400);
  });

  it('hides closed jobs unless the user applied or scheduled an email', async () => {
    const past = new Date(Date.now() - DAY);
    await addMatch(A.id, { closesAt: past });
    await addMatch(A.id, { closedAt: past });
    const applied = await addMatch(A.id, { closedAt: past, status: 'applied' });
    const scheduled = await addMatch(A.id, { closedAt: past, scheduledEmailId: 'x' });
    const body = await list();
    expect(body.matches.map(item => item.id).sort()).toEqual([applied, scheduled].sort());
    expect(body.matches.every(item => item.isClosed)).toBe(true);
  });

  it('returns every posting with its portal, location and link, and no internal fields', async () => {
    await addMatch(A.id);
    const [item] = (await list()).matches;
    expect(item.postings).toEqual([
      expect.objectContaining({
        label: 'ITPro.lk',
        location: 'Colombo, Sri Lanka',
        url: expect.stringContaining('https://itpro.lk/job/'),
      }),
    ]);
    expect(item).not.toHaveProperty('userId');
    expect(item).not.toHaveProperty('urlKeys');
  });

  it('links an application only to the user’s own sent email', async () => {
    const id = await addMatch(A.id, { scheduledEmailId: 'x' });
    const history = mongo.db.collection('email_history');
    const own = await history.insertOne({ userId: A.id });
    const other = await history.insertOne({ userId: B.id });
    const apply = (emailHistoryId: ObjectId) =>
      patch(id, { status: 'applied', emailHistoryId: emailHistoryId.toString() });
    expect((await apply(other.insertedId)).status).toBe(400);
    expect((await db.matches.findOne())?.status).toBe('new');
    expect((await (await apply(own.insertedId)).json()).match).toMatchObject({
      status: 'applied',
      appliedVia: 'email',
      emailHistoryId: own.insertedId.toString(),
      isScheduled: false,
    });
  });

  it('marks a site application and can undo it', async () => {
    const id = await addMatch(A.id);
    const applied = await (await patch(id, { status: 'applied', appliedVia: 'site' })).json();
    expect(applied.match).toMatchObject({ status: 'applied', appliedVia: 'site' });
    const undone = await (await patch(id, { status: 'viewed' })).json();
    expect(undone.match).toMatchObject({ status: 'viewed', appliedAt: null, appliedVia: null });
  });

  it('rejects an invalid ID or status', async () => {
    const id = await addMatch(A.id);
    expect((await patch('nope', { status: 'viewed' })).status).toBe(400);
    expect((await patch(id, { status: 'deleted' })).status).toBe(400);
    expect((await patch(id, { status: 'viewed', emailHistoryId: id })).status).toBe(400);
  });
});

describe('runs', () => {
  it('explains why a manual run cannot start', async () => {
    const run = () => runNow.POST(call('POST', '/api/job-matches/run'));
    runManually.mockResolvedValueOnce({ status: 'too_soon', retryAfterSeconds: 61 });
    const tooSoon = await run();
    expect(tooSoon.status).toBe(429);
    expect(tooSoon.headers.get('Retry-After')).toBe('61');
    expect((await tooSoon.json()).error).toContain('2 minutes');
    runManually.mockResolvedValueOnce({ status: 'busy' });
    expect((await run()).status).toBe(409);
    runManually.mockResolvedValueOnce({ status: 'no_titles' });
    expect((await run()).status).toBe(400);
    expect(runManually).toHaveBeenCalledWith(expect.anything(), A.id);
  });

  it('lists only the user’s runs, newest first', async () => {
    const add = (userId: string, runKey: string, startedAt: Date) =>
      db.runs.insertOne({
        userId,
        runKey,
        trigger: 'scheduled',
        region: 'LK',
        countries: [],
        status: 'success',
        startedAt,
        finishedAt: startedAt,
        durationMs: 1,
        counts: { fetched: 0, matched: 0, merged: 0, alreadySeen: 0, stored: 0 },
        sources: [],
        errorCode: null,
        expireAt: new Date(Date.now() + DAY),
      });
    await add(A.id, 'old', new Date(Date.now() - DAY));
    await add(A.id, 'new', new Date());
    await add(B.id, 'other', new Date());
    const body = await (await runs.GET(call('GET', '/api/job-matches/runs?limit=5'))).json();
    expect(body.runs).toHaveLength(2);
    expect(body.runs[0].startedAt > body.runs[1].startedAt).toBe(true);
    expect((await runs.GET(call('GET', '/api/job-matches/runs?limit=99'))).status).toBe(400);
  });
});
