import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cacheKey, collectSource, type RunContext } from '@/lib/jobs/collect';
import { ensureJobIndexes, jobCollections } from '@/lib/jobs/collections';
import { defaultPreferences } from '@/lib/jobs/preferences';
import { loadSwitches } from '@/lib/jobs/sources';
import { himalayas } from '@/lib/jobs/sources/himalayas';
import { fetchText, SourceError } from '@/lib/jobs/sources/http';
import type { JobSource } from '@/lib/jobs/sources/types';
import type { JobSearch } from '@/lib/jobs/types';
import { fakeClock, fakeSource, job, MINUTE, START, wanted } from './helpers';
import { startMongo } from './mongo';

let mongo: Awaited<ReturnType<typeof startMongo>>;
beforeAll(async () => {
  mongo = await startMongo();
  await ensureJobIndexes(mongo.db);
}, 60_000);
afterAll(() => mongo?.stop());
beforeEach(() => mongo.clear());

const search: JobSearch = {
  ...defaultPreferences({ id: 'u', email: 'u@example.com' }),
  titles: [wanted('Software Engineer')],
};

async function context(source: JobSource, clock = fakeClock()): Promise<RunContext> {
  const collections = jobCollections(mongo.db);
  return {
    collections,
    sources: [source],
    switches: await loadSwitches(collections.sources, [source]),
    startBy: clock.now() + 14_000,
    maxWaitMs: 2_000,
    pages: new Map(),
    now: clock.now,
    sleep: clock.sleep,
  };
}

describe('shared cache', () => {
  it('requests a list once a day for every user', async () => {
    const clock = fakeClock();
    const { source, calls } = fakeSource([[job()]]);
    const first = await collectSource(await context(source, clock), source, search);
    const second = await collectSource(await context(source, clock), source, search);
    expect(calls).toHaveLength(1);
    expect(first.stats).toMatchObject({ status: 'ok', requests: 1, cacheHits: 0, fetched: 1 });
    expect(second.stats).toMatchObject({ status: 'cached', requests: 0, cacheHits: 1, fetched: 1 });
    expect(second.jobs[0].postedAt).toBeInstanceOf(Date);

    clock.advance(24 * 60 * MINUTE);
    await collectSource(await context(source, clock), source, search);
    expect(calls).toHaveLength(2);
  });

  it('sends one request when two runs start together', async () => {
    const { source, calls, state } = fakeSource([[job()]]);
    state.before = () => new Promise(resolve => setTimeout(resolve, 50));
    const contexts = await Promise.all([context(source), context(source)]);
    const results = await Promise.all(
      contexts.map(item => collectSource(item, source, search))
    );
    expect(calls).toHaveLength(1);
    const statuses = results.map(result => result.deferred ?? result.stats.status).sort();
    expect(['busy', 'cached']).toContain(statuses[0]);
    expect(statuses[1]).toBe('ok');
  });

  it('takes over a request that was abandoned', async () => {
    const clock = fakeClock();
    const { source, calls } = fakeSource([[job()]]);
    const run = await context(source, clock);
    await run.collections.cache.insertOne({
      key: cacheKey('itpro', 'newest', START, 0),
      source: 'itpro',
      status: 'fetching',
      claimId: 'gone',
      claimedAt: new Date(START),
      jobs: [],
      cursor: null,
      fetchedAt: null,
      expireAt: new Date(START + 60 * MINUTE),
    });
    expect((await collectSource(run, source, search)).deferred).toBe('busy');
    clock.advance(2 * MINUTE);
    const later = await collectSource(await context(source, clock), source, search);
    expect(later.stats.status).toBe('ok');
    expect(calls).toHaveLength(1);
  });

  it('uses a separate entry for each title, region, country and day, not for country order', () => {
    const keys = (change: Partial<JobSearch>) =>
      himalayas
        .plan({ ...search, ...change })
        .map(request => cacheKey('himalayas', request.key, START, 0))
        .sort();
    const countries = (list: string[]) =>
      keys({ region: 'GLOBAL', globalScope: 'countries', countries: list });
    expect(countries(['DE', 'SG'])).toEqual(countries(['SG', 'DE']));
    expect(countries(['DE', 'SG'])).toHaveLength(2);
    expect(countries(['DE', 'SG'])).toEqual(expect.arrayContaining(countries(['DE'])));
    const all = [
      keys({}),
      keys({ titles: [wanted('QA Engineer')] }),
      keys({ region: 'GLOBAL', globalScope: 'anywhere' }),
      countries(['DE']),
    ].flat();
    expect(new Set(all).size).toBe(4);
    expect(cacheKey('jobicy', 'newest', START, 0)).not.toBe(
      cacheKey('jobicy', 'newest', START + 24 * 60 * MINUTE, 0)
    );
  });
});

describe('paging', () => {
  const old = () => job({ postedAt: new Date(START - 48 * 60 * MINUTE) });

  it('stops at jobs an earlier list already covered', async () => {
    const { source, calls } = fakeSource([[job()], [job(), old()], [old()]], {
      maxAgeMs: 30 * 60 * MINUTE,
    });
    const { stats } = await collectSource(await context(source), source, search);
    expect(calls).toEqual(['first', '1']);
    expect(stats.truncated).toBeUndefined();
  });

  it('records when the page limit cut the list short', async () => {
    const { source, calls } = fakeSource([[job()], [job()], [job()]], { maxPages: 2 });
    const { stats } = await collectSource(await context(source), source, search);
    expect(calls).toHaveLength(2);
    expect(stats).toMatchObject({ truncated: true, fetched: 2 });
  });

  it('continues from the last page in a later tick', async () => {
    const clock = fakeClock();
    const { source, calls, state } = fakeSource([[job()], [job()], [job()]]);
    state.before = () => clock.advance(8_000);
    const first = await collectSource(await context(source, clock), source, search);
    expect(first.deferred).toBe('out_of_time');
    const second = await collectSource(await context(source, clock), source, search);
    expect(second.stats).toMatchObject({ status: 'ok', fetched: 3, cacheHits: 2, requests: 1 });
    expect(calls).toEqual(['first', '1', '2']);
  });
});

describe('polite requests', () => {
  it('never contacts or reads a source that is switched off', async () => {
    const { source, calls } = fakeSource([[job()]]);
    await collectSource(await context(source), source, search);
    const run = await context(source);
    run.switches.set('itpro', false);
    const { stats, jobs } = await collectSource(run, source, search);
    expect(stats.status).toBe('skipped');
    expect(jobs).toEqual([]);
    expect(calls).toHaveLength(1);
  });

  it('keeps the gap between two requests', async () => {
    const clock = fakeClock();
    const { source } = fakeSource([[job()], [job()]], { minRequestGapMs: 1_000 });
    await collectSource(await context(source, clock), source, search);
    expect(clock.now() - START).toBe(1_000);
  });

  it('defers when the gap is longer than a tick may wait', async () => {
    const { source, calls } = fakeSource([[job()], [job()]], { minRequestGapMs: 10_000 });
    const result = await collectSource(await context(source), source, search);
    expect(result.deferred).toBe('source_gap');
    expect(calls).toHaveLength(1);
  });

  it('avoids minute 00 for a source that asks for it, but still uses its cache', async () => {
    const clock = fakeClock(Date.parse('2026-12-16T02:59:50.000Z'));
    const { source, calls } = fakeSource([[job()]], { avoidsMinuteZero: true });
    clock.advance(10_000);
    const early = await collectSource(await context(source, clock), source, search);
    expect(early.deferred).toBe('quiet_minute');
    expect(calls).toHaveLength(0);
    clock.advance(MINUTE);
    await collectSource(await context(source, clock), source, search);
    clock.advance(59 * MINUTE);
    const cached = await collectSource(await context(source, clock), source, search);
    expect(cached.stats.status).toBe('cached');
    expect(calls).toHaveLength(1);
  });

  it('obeys Retry-After and does not call again during the wait', async () => {
    const clock = fakeClock();
    const { source, calls, state } = fakeSource([[job()]]);
    state.before = () => {
      throw new SourceError('rate_limited', 10 * MINUTE);
    };
    const first = await collectSource(await context(source, clock), source, search);
    expect(first.stats).toMatchObject({ status: 'failed', errorCode: 'rate_limited' });
    clock.advance(9 * MINUTE);
    const second = await collectSource(await context(source, clock), source, search);
    expect(second.stats.errorCode).toBe('rate_limited');
    expect(calls).toHaveLength(1);

    state.before = undefined;
    clock.advance(2 * MINUTE);
    const third = await collectSource(await context(source, clock), source, search);
    expect(third.stats.status).toBe('ok');
  });

  it('records the status a source refused the request with', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('', { status: 403 }));
    const { source, state } = fakeSource([[job()]]);
    state.before = async () => {
      await fetchText('https://example.com', new AbortController().signal);
    };
    const { stats } = await collectSource(await context(source), source, search);
    expect(stats).toMatchObject({ status: 'failed', errorCode: 'http_error', httpStatus: 403 });
    expect(log.mock.calls).toEqual([['Job source itpro failed: http_error', 403]]);
    vi.restoreAllMocks();
  });

  it('keeps the jobs found before a later page failed', async () => {
    const { source, calls, state } = fakeSource([[job()], [job()]]);
    state.before = () => {
      if (calls.length === 2) throw new SourceError('timeout');
    };
    const { stats, jobs } = await collectSource(await context(source), source, search);
    expect(jobs).toHaveLength(1);
    expect(stats).toMatchObject({ status: 'ok', errorCode: 'timeout' });
  });
});
