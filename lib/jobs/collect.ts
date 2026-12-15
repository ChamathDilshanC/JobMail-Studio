import { createHash, randomUUID } from 'crypto';
import { MongoServerError } from 'mongodb';
import { CACHE_TTL_MS, type JobCollections } from './collections';
import { REQUEST_TIMEOUT_MS, SourceError } from './sources/http';
import type { JobSource, SourcePage, SourceRequest } from './sources/types';
import type { JobSearch, NormalizedJob, SourceStats } from './types';

/** A fetch claim older than this belongs to a run that no longer exists. */
const STALE_FETCH_MS = 60_000;
/** Leave a source alone for this long after an error. */
const ERROR_PAUSE_MS = 60_000;
const POLL_MS = 500;

/** What one tick, or one manual run, shares between its steps. */
export interface RunContext {
  collections: JobCollections;
  sources: JobSource[];
  switches: Map<string, boolean>;
  /** No request starts after this time (epoch milliseconds). */
  startBy: number;
  /** The longest pause allowed while waiting for a source. */
  maxWaitMs: number;
  /** Pages already read in this tick, so users do not read them again. */
  pages: Map<string, SourcePage>;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
}

export type DeferReason = 'busy' | 'source_gap' | 'quiet_minute' | 'out_of_time';

/** The work is fine but cannot continue now. A later tick carries on. */
class Deferred extends Error {
  constructor(public readonly reason: DeferReason) {
    super(reason);
    this.name = 'Deferred';
  }
}

export function cacheKey(sourceId: string, requestKey: string, now: number, page: number): string {
  const day = new Date(now).toISOString().slice(0, 10);
  return createHash('sha256').update([sourceId, requestKey, day, page].join('\n')).digest('hex');
}

const isDuplicateKey = (error: unknown): boolean =>
  error instanceof MongoServerError && error.code === 11000;

async function pause(context: RunContext, ms: number, reason: DeferReason) {
  if (ms > context.maxWaitMs || context.now() + ms > context.startBy) throw new Deferred(reason);
  await context.sleep(ms);
}

/**
 * Wait until this run may contact the source. The slot is claimed in the
 * database, so runs on different servers also keep the gap between requests.
 */
export async function claimRequestSlot(context: RunContext, source: JobSource): Promise<void> {
  for (;;) {
    const now = context.now();
    if (now > context.startBy) throw new Deferred('out_of_time');
    if (source.avoidsMinuteZero && new Date(now).getUTCMinutes() === 0) {
      await pause(context, 60_000 - (now % 60_000), 'quiet_minute');
      continue;
    }
    const claimed = await context.collections.sources.updateOne(
      { _id: source.id, nextRequestAt: { $lte: new Date(now) } },
      { $set: { nextRequestAt: new Date(now + source.minRequestGapMs) } }
    );
    if (claimed.modifiedCount === 1) return;

    const current = await context.collections.sources.findOne({ _id: source.id });
    const wait = (current?.nextRequestAt.getTime() ?? now) - now;
    // Longer than the normal gap means the source failed or asked us to wait.
    if (wait > source.minRequestGapMs) throw new SourceError('rate_limited', wait);
    await pause(context, Math.max(wait, 50), 'source_gap');
  }
}

async function fetchPage(
  context: RunContext,
  source: JobSource,
  request: SourceRequest,
  cursor: string | null
): Promise<SourcePage> {
  const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  try {
    return await request.fetchPage(cursor, signal);
  } catch (error) {
    const failure = error instanceof SourceError ? error : new SourceError('bad_data');
    const until = new Date(context.now() + Math.max(failure.retryAfterMs, ERROR_PAUSE_MS));
    await context.collections.sources.updateOne(
      { _id: source.id },
      { $max: { nextRequestAt: until } }
    );
    throw failure;
  }
}

/** One result page, from the shared cache or from the source itself. */
async function loadPage(
  context: RunContext,
  source: JobSource,
  request: SourceRequest,
  cursor: string | null,
  pageNumber: number
): Promise<SourcePage & { cached: boolean }> {
  const { cache } = context.collections;
  const key = cacheKey(source.id, request.key, context.now(), pageNumber);
  const known = context.pages.get(key);
  if (known) return { ...known, cached: true };

  const claimId = randomUUID();
  for (;;) {
    const now = context.now();
    const entry = await cache.findOne({ key });
    if (entry?.status === 'ready') {
      const page = { jobs: entry.jobs, cursor: entry.cursor };
      context.pages.set(key, page);
      return { ...page, cached: true };
    }
    if (!entry) {
      try {
        await cache.insertOne({
          key,
          source: source.id,
          status: 'fetching',
          claimId,
          claimedAt: new Date(now),
          jobs: [],
          cursor: null,
          fetchedAt: null,
          expireAt: new Date(now + CACHE_TTL_MS),
        });
        break;
      } catch (error) {
        if (!isDuplicateKey(error)) throw error;
        continue;
      }
    }
    const takenOver = await cache.updateOne(
      { key, status: 'fetching', claimedAt: { $lte: new Date(now - STALE_FETCH_MS) } },
      { $set: { claimId, claimedAt: new Date(now) } }
    );
    if (takenOver.modifiedCount === 1) break;
    await pause(context, POLL_MS, 'busy');
  }

  try {
    await claimRequestSlot(context, source);
    const page = await fetchPage(context, source, request, cursor);
    await cache.updateOne(
      { key, claimId },
      { $set: { status: 'ready', ...page, fetchedAt: new Date(context.now()) } }
    );
    context.pages.set(key, page);
    return { ...page, cached: false };
  } catch (error) {
    await cache.deleteOne({ key, claimId, status: 'fetching' });
    throw error;
  }
}

/** Whether a page reaches jobs that an earlier day's list already covered. */
function reachesOldJobs(jobs: NormalizedJob[], maxAgeMs: number | undefined, now: number): boolean {
  return (
    maxAgeMs !== undefined &&
    jobs.some(job => job.postedAt !== null && now - job.postedAt.getTime() > maxAgeMs)
  );
}

export interface Collected {
  stats: SourceStats;
  jobs: NormalizedJob[];
  deferred: DeferReason | null;
}

/**
 * Load every page one source needs for a search. A failure keeps the jobs
 * found before it, and is recorded in the statistics.
 */
export async function collectSource(
  context: RunContext,
  source: JobSource,
  search: JobSearch
): Promise<Collected> {
  const startedAt = context.now();
  const stats: SourceStats = {
    id: source.id,
    status: 'skipped',
    requests: 0,
    cacheHits: 0,
    fetched: 0,
    matched: 0,
    stored: 0,
    ms: 0,
  };
  const jobs: NormalizedJob[] = [];
  let deferred: DeferReason | null = null;
  if (!context.switches.get(source.id)) return { stats, jobs, deferred };

  try {
    for (const request of source.plan(search)) {
      let cursor: string | null = null;
      for (let pageNumber = 0; pageNumber < request.maxPages; pageNumber++) {
        const page = await loadPage(context, source, request, cursor, pageNumber);
        if (page.cached) stats.cacheHits++;
        else stats.requests++;
        page.jobs.forEach(job => jobs.push(job));
        cursor = page.cursor;
        if (!cursor || reachesOldJobs(page.jobs, request.maxAgeMs, context.now())) {
          cursor = null;
          break;
        }
      }
      if (cursor) stats.truncated = true;
    }
    stats.status = stats.requests === 0 ? 'cached' : 'ok';
  } catch (error) {
    if (error instanceof Deferred) deferred = error.reason;
    else if (!(error instanceof SourceError)) throw error;
    stats.errorCode = error instanceof SourceError ? error.code : error.reason;
    const loaded = stats.requests + stats.cacheHits;
    if (error instanceof SourceError) {
      stats.requests++;
      if (error.httpStatus) stats.httpStatus = error.httpStatus;
      console.error(`Job source ${source.id} failed: ${error.code}`, error.httpStatus ?? '');
    }
    stats.status = loaded > 0 ? 'ok' : 'failed';
  }
  stats.fetched = jobs.length;
  stats.ms = context.now() - startedAt;
  return { stats, jobs, deferred };
}
