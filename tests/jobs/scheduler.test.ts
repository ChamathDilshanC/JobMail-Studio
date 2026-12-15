import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ensureJobIndexes, jobCollections, type JobCollections } from '@/lib/jobs/collections';
import { runDueUsers, runManually } from '@/lib/jobs/scheduler';
import { SourceError } from '@/lib/jobs/sources/http';
import type { NormalizedJob } from '@/lib/jobs/types';
import { addUser, fakeClock, fakeSource, job, MINUTE, START, wanted } from './helpers';
import { startMongo } from './mongo';

let mongo: Awaited<ReturnType<typeof startMongo>>;
let db: JobCollections;
beforeAll(async () => {
  mongo = await startMongo();
  await ensureJobIndexes(mongo.db);
  db = jobCollections(mongo.db);
}, 60_000);
afterAll(() => mongo?.stop());
beforeEach(async () => {
  vi.unstubAllGlobals();
  await mongo.clear();
});

const many = (count: number, change: Partial<NormalizedJob> = {}) =>
  Array.from({ length: count }, () => job(change));
const global = { id: 'himalayas' as const, region: 'GLOBAL' as const, allowsEmailApply: false };
const fail = () => {
  throw new SourceError('http_error');
};

describe('storing matches', () => {
  it.each([10, 15, 20] as const)('stores at most %i jobs, newest first', async resultLimit => {
    await addUser(mongo.db, 'u1', { resultLimit });
    const jobs = Array.from({ length: 30 }, (_, index) =>
      job({ postedAt: new Date(START - index * MINUTE) })
    );
    await runDueUsers(mongo.db, { ...fakeClock(), sources: [fakeSource([jobs]).source] });
    const stored = await db.matches.find({ userId: 'u1' }).sort({ postedAt: 1 }).toArray();
    expect(stored).toHaveLength(resultLimit);
    expect(stored[0].postedAt).toEqual(new Date(START - (resultLimit - 1) * MINUTE));
  });

  it('never fills empty places with partial matches', async () => {
    await addUser(mongo.db, 'u1');
    const { source } = fakeSource([
      [job(), job({ title: 'Senior Software Engineer' }), job({ title: 'Software Engineer - Java' })],
    ]);
    await runDueUsers(mongo.db, { ...fakeClock(), sources: [source] });
    const stored = await db.matches.find().toArray();
    expect(stored.map(match => match.title)).toEqual(['Software Engineer']);
    expect(stored[0]).toMatchObject({ matchScore: 100, matchReason: 'exact', status: 'new' });
    const run = await db.runs.findOne();
    expect(run).toMatchObject({
      status: 'success',
      runKey: '2026-12-16',
      counts: { fetched: 3, matched: 1, merged: 0, alreadySeen: 0, stored: 1 },
    });
  });

  it('merges one job from several sites and cities, and keeps every posting', async () => {
    await addUser(mongo.db, 'u1');
    const lk = fakeSource([
      [
        job({ company: 'Acme (Pvt) Ltd', location: 'Colombo, Sri Lanka' }),
        job({ company: 'Acme', location: 'Kandy, Sri Lanka', applicationEmail: 'jobs@acme.lk' }),
      ],
    ]);
    const remote = fakeSource(
      [
        [
          job({
            source: 'himalayas',
            company: 'ACME Ltd.',
            url: 'https://himalayas.app/acme',
            location: 'Worldwide',
            countries: [],
            worldwide: true,
            isRemote: true,
          }),
        ],
      ],
      global
    );
    await runDueUsers(mongo.db, { ...fakeClock(), sources: [lk.source, remote.source] });
    const stored = await db.matches.find().toArray();
    expect(stored).toHaveLength(1);
    expect(stored[0].sources.map(({ id, location }) => [id, location])).toEqual([
      ['itpro', 'Colombo, Sri Lanka'],
      ['itpro', 'Kandy, Sri Lanka'],
      ['himalayas', 'Worldwide'],
    ]);
    expect(stored[0]).toMatchObject({ applicationEmail: 'jobs@acme.lk', emailSource: 'itpro' });
    const run = await db.runs.findOne();
    expect(run?.counts).toMatchObject({ matched: 3, merged: 2, stored: 1 });
    expect(run?.sources.map(({ id, matched, stored: kept }) => [id, matched, kept])).toEqual([
      ['itpro', 2, 1],
      ['himalayas', 1, 1],
    ]);
  });

  it('never offers an email from a source that does not allow it', async () => {
    await addUser(mongo.db, 'u1');
    const { source } = fakeSource(
      [[job({ source: 'himalayas', applicationEmail: 'jobs@example.com', worldwide: true })]],
      global
    );
    await runDueUsers(mongo.db, { ...fakeClock(), sources: [source] });
    expect(await db.matches.findOne()).toMatchObject({ applicationEmail: null, emailSource: null });
  });

  it('adds a later posting to a seen job without making it new again', async () => {
    const clock = fakeClock();
    await addUser(mongo.db, 'u1');
    const first = job({ company: 'Acme', location: 'Colombo, Sri Lanka' });
    await runDueUsers(mongo.db, { ...clock, sources: [fakeSource([[first]]).source] });
    await db.matches.updateOne({}, { $set: { status: 'dismissed' } });
    const before = await db.matches.findOne();

    clock.advance(24 * 60 * MINUTE);
    const kandy = job({ company: 'Acme', location: 'Kandy, Sri Lanka' });
    await runDueUsers(mongo.db, { ...clock, sources: [fakeSource([[first, kandy]]).source] });
    const stored = await db.matches.find().toArray();
    expect(stored).toHaveLength(1);
    expect(stored[0].status).toBe('dismissed');
    expect(stored[0].createdAt).toEqual(before?.createdAt);
    expect(stored[0].expireAt.getTime()).toBeGreaterThan(before?.expireAt.getTime() ?? 0);
    expect(stored[0].sources.map(posting => posting.location)).toEqual([
      'Colombo, Sri Lanka',
      'Kandy, Sri Lanka',
    ]);
    const run = await db.runs.findOne({ runKey: '2026-12-17' });
    expect(run?.counts).toMatchObject({ alreadySeen: 1, stored: 0 });
  });

  it('gives seen jobs no places in the limit', async () => {
    const clock = fakeClock();
    await addUser(mongo.db, 'u1');
    const jobs = many(15);
    await runDueUsers(mongo.db, { ...clock, sources: [fakeSource([jobs]).source] });
    clock.advance(24 * 60 * MINUTE);
    await runDueUsers(mongo.db, { ...clock, sources: [fakeSource([jobs]).source] });
    expect(await db.matches.countDocuments()).toBe(15);
  });

  it('drops jobs that already closed', async () => {
    await addUser(mongo.db, 'u1');
    const { source } = fakeSource([[job({ closesAt: new Date(START - MINUTE) })]]);
    await runDueUsers(mongo.db, { ...fakeClock(), sources: [source] });
    expect(await db.matches.countDocuments()).toBe(0);
  });
});

describe('daily runs', () => {
  it('runs each user once when two triggers call together', async () => {
    await Promise.all(['a', 'b', 'c', 'd', 'e', 'f'].map(id => addUser(mongo.db, id)));
    const { source, calls } = fakeSource([[job(), job()]]);
    const options = { now: () => START, sources: [source] };
    const results = await Promise.all([
      runDueUsers(mongo.db, options),
      runDueUsers(mongo.db, options),
      runDueUsers(mongo.db, options),
    ]);
    const total = (key: 'succeeded' | 'failed' | 'deferred') =>
      results.reduce((sum, result) => sum + result[key], 0);
    expect(total('succeeded') + total('deferred')).toBe(results.reduce((n, r) => n + r.claimed, 0));
    expect(total('failed')).toBe(0);
    expect(calls).toHaveLength(1);
    // Anyone who waited for the shared list is finished by the next tick.
    await runDueUsers(mongo.db, { now: () => START + 5 * MINUTE, sources: [source] });
    expect(await db.runs.countDocuments({ status: 'success' })).toBe(6);
    expect(await db.runs.countDocuments()).toBe(6);
    expect(await db.matches.countDocuments()).toBe(12);
  });

  it('runs once a day and schedules the next day', async () => {
    const clock = fakeClock();
    await addUser(mongo.db, 'u1');
    const options = { ...clock, sources: [fakeSource([[job()]]).source] };
    expect(await runDueUsers(mongo.db, options)).toEqual({
      claimed: 1,
      succeeded: 1,
      failed: 0,
      deferred: 0,
    });
    clock.advance(5 * MINUTE);
    expect((await runDueUsers(mongo.db, options)).claimed).toBe(0);
    expect(await db.preferences.findOne()).toMatchObject({
      nextRunAt: new Date('2026-12-17T02:30:00.000Z'),
      lastScheduledRunAt: new Date('2026-12-16T02:30:00.000Z'),
      lease: null,
      ticks: 0,
    });
  });

  it('ignores users who are disabled or not due', async () => {
    await addUser(mongo.db, 'off', { enabled: false, nextRunAt: null });
    await addUser(mongo.db, 'later', { nextRunAt: new Date(START + MINUTE) });
    const result = await runDueUsers(mongo.db, { ...fakeClock(), sources: [] });
    expect(result.claimed).toBe(0);
  });

  it('takes over a user whose worker stopped, without storing over the limit', async () => {
    const clock = fakeClock();
    await addUser(mongo.db, 'u1');
    const { source } = fakeSource([many(30)]);
    await runDueUsers(mongo.db, { ...clock, sources: [source] });
    // As if the worker stopped after writing the jobs and before finishing.
    await db.runs.updateOne({}, { $set: { status: 'running' } });
    await db.preferences.updateOne(
      {},
      {
        $set: {
          nextRunAt: new Date('2026-12-16T02:30:00.000Z'),
          lastScheduledRunAt: null,
          lease: { id: 'gone', until: new Date(START + 2 * MINUTE) },
        },
      }
    );
    clock.advance(MINUTE);
    expect((await runDueUsers(mongo.db, { ...clock, sources: [source] })).claimed).toBe(0);
    clock.advance(2 * MINUTE);
    expect((await runDueUsers(mongo.db, { ...clock, sources: [source] })).succeeded).toBe(1);
    expect(await db.matches.countDocuments()).toBe(10);
    expect(await db.runs.countDocuments()).toBe(1);
  });

  it('stops at 25 users and leaves the rest for the next tick', async () => {
    await Promise.all(Array.from({ length: 30 }, (_, index) => addUser(mongo.db, `u${index}`)));
    const options = { ...fakeClock(), sources: [fakeSource([[job()]]).source] };
    expect((await runDueUsers(mongo.db, options)).claimed).toBe(25);
    expect((await runDueUsers(mongo.db, options)).claimed).toBe(5);
  });

  it('defers a long search and finishes it in a later tick', async () => {
    const clock = fakeClock();
    await addUser(mongo.db, 'long', { region: 'LK' });
    const slow = fakeSource([[job()], [job()], [job()]]);
    slow.state.before = () => clock.advance(8_000);
    const options = { ...clock, sources: [slow.source] };
    expect(await runDueUsers(mongo.db, options)).toMatchObject({ claimed: 1, deferred: 1 });
    expect(await db.runs.findOne()).toMatchObject({ status: 'deferred', finishedAt: null });
    expect(await db.matches.countDocuments()).toBe(0);

    clock.advance(5 * MINUTE);
    expect(await runDueUsers(mongo.db, options)).toMatchObject({ claimed: 1, succeeded: 1 });
    expect(await db.matches.countDocuments()).toBe(3);
    expect(await db.preferences.findOne()).toMatchObject({ attempts: 0, ticks: 0 });
  });

  it('serves a waiting user before one whose search needs many ticks', async () => {
    const clock = fakeClock();
    await addUser(mongo.db, 'long', { ticks: 3 });
    await addUser(mongo.db, 'waiting', { nextRunAt: new Date(START) });
    const slow = fakeSource([[job()]]);
    slow.state.before = () => clock.advance(15_000);
    await runDueUsers(mongo.db, { ...clock, sources: [slow.source] });
    expect((await db.runs.find().toArray()).map(run => run.userId)).toEqual(['waiting']);
  });

  it('saves what it has after too many ticks instead of waiting forever', async () => {
    const clock = fakeClock();
    await addUser(mongo.db, 'u1', { ticks: 35 });
    const slow = fakeSource([[job()], [job()], [job()]]);
    slow.state.before = () => clock.advance(8_000);
    await runDueUsers(mongo.db, { ...clock, sources: [slow.source] });
    expect(await db.runs.findOne()).toMatchObject({ status: 'partial' });
    expect(await db.matches.countDocuments()).toBe(2);
  });

  it('saves the other results when one source fails', async () => {
    await addUser(mongo.db, 'u1');
    const broken = fakeSource([[]], global);
    broken.state.before = fail;
    await runDueUsers(mongo.db, {
      ...fakeClock(),
      sources: [fakeSource([[job()]]).source, broken.source],
    });
    const run = await db.runs.findOne();
    expect(run?.status).toBe('partial');
    expect(run?.sources.map(({ id, status, errorCode }) => [id, status, errorCode])).toEqual([
      ['itpro', 'ok', undefined],
      ['himalayas', 'failed', 'http_error'],
    ]);
    expect(await db.matches.countDocuments()).toBe(1);
  });

  it('records a switched-off source as skipped', async () => {
    await addUser(mongo.db, 'u1');
    const off = fakeSource([[job()]], { ...global, enabledByDefault: false });
    await runDueUsers(mongo.db, {
      ...fakeClock(),
      sources: [fakeSource([[job()]]).source, off.source],
    });
    const run = await db.runs.findOne();
    expect(run?.status).toBe('success');
    expect(run?.sources[1]).toMatchObject({ id: 'himalayas', status: 'skipped' });
    expect(off.calls).toHaveLength(0);
  });

  it('retries after 10 and 30 minutes, then waits for the next day', async () => {
    const clock = fakeClock();
    await addUser(mongo.db, 'u1');
    const broken = fakeSource([[]]);
    broken.state.before = fail;
    const tick = () => runDueUsers(mongo.db, { ...clock, sources: [broken.source] });

    expect((await tick()).failed).toBe(1);
    expect(await db.preferences.findOne()).toMatchObject({
      attempts: 1,
      lastError: 'sources_failed',
      retryAt: new Date(START + 10 * MINUTE),
    });
    clock.advance(9 * MINUTE);
    expect((await tick()).claimed).toBe(0);
    clock.advance(MINUTE);
    expect((await tick()).failed).toBe(1);
    clock.advance(29 * MINUTE);
    expect((await tick()).claimed).toBe(0);
    clock.advance(MINUTE);
    expect((await tick()).failed).toBe(1);

    expect(await db.runs.findOne()).toMatchObject({ status: 'failed', errorCode: 'sources_failed' });
    expect(await db.preferences.findOne()).toMatchObject({
      attempts: 0,
      retryAt: null,
      nextRunAt: new Date('2026-12-17T02:30:00.000Z'),
    });
    expect(broken.calls).toHaveLength(3);
  });

  it('recovers on a retry and clears the error', async () => {
    const clock = fakeClock();
    await addUser(mongo.db, 'u1');
    const flaky = fakeSource([[job()]]);
    flaky.state.before = fail;
    await runDueUsers(mongo.db, { ...clock, sources: [flaky.source] });
    flaky.state.before = undefined;
    clock.advance(10 * MINUTE);
    await runDueUsers(mongo.db, { ...clock, sources: [flaky.source] });
    expect(await db.runs.findOne()).toMatchObject({ status: 'success', errorCode: null });
    expect((await db.preferences.findOne())?.lastError).toBeNull();
  });

  it('closes the run and logs no job data after an unexpected error', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await addUser(mongo.db, 'u1', { attempts: 2 });
    const { source } = fakeSource([[]]);
    source.plan = () => {
      throw new Error('secret job data');
    };
    await runDueUsers(mongo.db, { ...fakeClock(), sources: [source] });
    expect(await db.runs.findOne()).toMatchObject({ status: 'failed', errorCode: 'internal_error' });
    expect(JSON.stringify(log.mock.calls)).not.toContain('secret');
    log.mockRestore();
  });

  it('runs once after an outage and does not replay missed days', async () => {
    const clock = fakeClock(START + 3 * 24 * 60 * MINUTE);
    await addUser(mongo.db, 'u1');
    const options = { ...clock, sources: [fakeSource([[job()]]).source] };
    expect((await runDueUsers(mongo.db, options)).succeeded).toBe(1);
    expect((await runDueUsers(mongo.db, options)).claimed).toBe(0);
    expect((await db.preferences.findOne())?.nextRunAt).toEqual(
      new Date('2026-12-20T02:30:00.000Z')
    );
  });

  it('uses a time changed during the run, and respects switching off', async () => {
    const change = async (set: object) => {
      await db.preferences.updateOne({}, { $set: { ...set, updatedAt: new Date(START + 1) } });
    };
    await addUser(mongo.db, 'u1');
    const edited = fakeSource([[job()]]);
    edited.state.before = () => change({ runAtLocal: '21:15' });
    await runDueUsers(mongo.db, { ...fakeClock(), sources: [edited.source] });
    expect((await db.preferences.findOne())?.nextRunAt).toEqual(
      new Date('2026-12-17T15:45:00.000Z')
    );

    await mongo.clear();
    await addUser(mongo.db, 'u1');
    const stopped = fakeSource([[job()]]);
    stopped.state.before = () => change({ enabled: false, nextRunAt: null });
    await runDueUsers(mongo.db, { ...fakeClock(), sources: [stopped.source] });
    expect(await db.preferences.findOne()).toMatchObject({ enabled: false, nextRunAt: null });
  });

  it('writes nothing when the account is deleted or the lease is lost', async () => {
    await addUser(mongo.db, 'u1');
    const { source, state } = fakeSource([[job()]]);
    state.before = async () => {
      await db.preferences.deleteMany({});
    };
    await runDueUsers(mongo.db, { ...fakeClock(), sources: [source] });
    expect(await db.matches.countDocuments()).toBe(0);
    expect(await db.preferences.countDocuments()).toBe(0);
  });
});

describe('Run now', () => {
  const options = (clock = fakeClock()) => ({ ...clock, sources: [fakeSource([many(3)]).source] });

  it('runs at most once an hour and does not move the daily run', async () => {
    const clock = fakeClock();
    const nextRunAt = new Date(START + 60 * MINUTE);
    await addUser(mongo.db, 'u1', { nextRunAt });
    const run = options(clock);
    expect((await runManually(mongo.db, 'u1', run)).status).toBe('done');
    expect(await db.matches.countDocuments()).toBe(3);
    expect(await db.preferences.findOne()).toMatchObject({ nextRunAt, lease: null });

    clock.advance(20 * MINUTE);
    expect(await runManually(mongo.db, 'u1', run)).toEqual({
      status: 'too_soon',
      retryAfterSeconds: 40 * 60,
    });
    clock.advance(40 * MINUTE);
    expect((await runManually(mongo.db, 'u1', run)).status).toBe('done');
    expect(await db.runs.countDocuments({ trigger: 'manual' })).toBe(2);
  });

  it('allows only one of two clicks', async () => {
    await addUser(mongo.db, 'u1');
    const run = options();
    const results = await Promise.all([
      runManually(mongo.db, 'u1', run),
      runManually(mongo.db, 'u1', run),
    ]);
    expect(results.filter(result => result.status === 'done')).toHaveLength(1);
  });

  it('does not overlap the daily run', async () => {
    await addUser(mongo.db, 'u1', { lease: { id: 'daily', until: new Date(START + MINUTE) } });
    expect((await runManually(mongo.db, 'u1', options())).status).toBe('busy');
  });

  it('works while daily matches are off, but needs a job title', async () => {
    await addUser(mongo.db, 'u1', { enabled: false, nextRunAt: null });
    expect((await runManually(mongo.db, 'u1', options())).status).toBe('done');
    await addUser(mongo.db, 'u2', { titles: [] });
    expect((await runManually(mongo.db, 'u2', options())).status).toBe('no_titles');
    expect((await runManually(mongo.db, 'unknown', options())).status).toBe('no_titles');
  });

  it('stores what it found when the time is used up', async () => {
    const clock = fakeClock();
    await addUser(mongo.db, 'u1', { titles: [wanted('Software Engineer')] });
    const slow = fakeSource(Array.from({ length: 9 }, () => [job()]));
    slow.state.before = () => clock.advance(10_000);
    await runManually(mongo.db, 'u1', { ...clock, sources: [slow.source] });
    expect(await db.runs.findOne()).toMatchObject({ status: 'partial', trigger: 'manual' });
    expect(await db.matches.countDocuments()).toBe(5);
  });
});

describe('closed jobs', () => {
  it('asks Jobicy once a day and closes a match only when every posting closed', async () => {
    const clock = fakeClock();
    await addUser(mongo.db, 'u1');
    const remote = (id: string, company: string) =>
      job({ source: 'jobicy', sourceJobId: id, company, worldwide: true, url: `https://jobicy.com/jobs/${id}` });
    const jobicy = fakeSource([[remote('11', 'Gone'), remote('12', 'Acme'), remote('13', 'Open')]], {
      ...global,
      id: 'jobicy',
    });
    const lk = fakeSource([[job({ company: 'Acme' })]]);
    const options = { ...clock, sources: [lk.source, jobicy.source] };
    await runDueUsers(mongo.db, options);
    await db.preferences.updateOne({}, { $set: { enabled: false } });

    const request = vi.fn(async () =>
      Response.json({
        jobs: [
          { id: 11, status: 'closed' },
          { id: 12, status: 'closed' },
          { id: 13, status: 'open' },
        ],
      })
    );
    vi.stubGlobal('fetch', request);
    await runDueUsers(mongo.db, options);
    expect(request).not.toHaveBeenCalled();
    clock.advance(24 * 60 * MINUTE);
    await runDueUsers(mongo.db, options);
    await runDueUsers(mongo.db, options);
    expect(request).toHaveBeenCalledTimes(1);

    const closed = await db.matches.find({ closedAt: { $ne: null } }).toArray();
    expect(closed.map(match => match.company)).toEqual(['Gone']);
    const acme = await db.matches.findOne({ company: 'Acme' });
    expect(acme?.sources.find(posting => posting.id === 'jobicy')?.closedAt).not.toBeNull();
  });
});
