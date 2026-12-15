import { randomUUID } from 'crypto';
import type { Db, WithId } from 'mongodb';
import { claimRequestSlot, type RunContext } from './collect';
import { ensureJobIndexes, jobCollections } from './collections';
import { closingState } from './merge';
import { computeNextRunAt, localDateKey } from './nextRun';
import { runMatches } from './runMatches';
import { JOB_SOURCES, loadSwitches, sourceById } from './sources';
import { REQUEST_TIMEOUT_MS, SourceError } from './sources/http';
import { fetchClosedJobicyIds } from './sources/jobicy';
import type { JobSource } from './sources/types';
import type { JobPreferencesDoc } from './types';

/** Longer than the route may run, so a live lease always has a live owner. */
const LEASE_MS = 2 * 60_000;
const USERS_PER_TICK = 25;
/** cron-job.org closes the connection after 30 seconds. */
const TICK_MS = 20_000;
const MANUAL_MS = 50_000;
const DEFER_MS = 30_000;
/** After this many ticks a run stores what it has instead of waiting on. */
const MAX_TICKS = 36;
const RETRY_DELAYS_MS = [10 * 60_000, 30 * 60_000];
export const MANUAL_INTERVAL_MS = 60 * 60_000;
const STATUS_CHECK_MS = 24 * 60 * 60_000;

export interface JobRunOptions {
  sources?: JobSource[];
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Emails the results of a daily run to users who asked for it. */
  sendDigest?: (db: Db, user: JobPreferencesDoc, runKey: string) => Promise<void>;
}

async function createContext(
  db: Db,
  budgetMs: number,
  maxWaitMs: number,
  { sources = JOB_SOURCES, now = Date.now, sleep = defaultSleep }: JobRunOptions
): Promise<RunContext> {
  // Measured before the setup below, so a slow connection uses the same budget.
  const startBy = now() + budgetMs - REQUEST_TIMEOUT_MS;
  await ensureJobIndexes(db);
  const collections = jobCollections(db);
  const switches = await loadSwitches(collections.sources, sources);
  return { collections, sources, switches, startBy, maxWaitMs, pages: new Map(), now, sleep };
}

const defaultSleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

type Claimed = WithId<JobPreferencesDoc> & { nextRunAt: Date };

const leaseIsFree = (now: Date) => [{ lease: null }, { 'lease.until': { $lte: now } }];

/** Take one due user. The update is atomic, so two triggers never share one. */
async function claimDueUser(context: RunContext, leaseId: string): Promise<Claimed | null> {
  const now = new Date(context.now());
  const claimed = await context.collections.preferences.findOneAndUpdate(
    {
      enabled: true,
      nextRunAt: { $ne: null, $lte: now },
      $and: [
        { $or: leaseIsFree(now) },
        { $or: [{ retryAt: null }, { retryAt: { $lte: now } }] },
      ],
    },
    {
      $set: { lease: { id: leaseId, until: new Date(now.getTime() + LEASE_MS) } },
      $inc: { ticks: 1 },
    },
    // A long search that needs several ticks must not hold up everyone else.
    { sort: { ticks: 1, nextRunAt: 1 }, returnDocument: 'after' }
  );
  return claimed as Claimed | null;
}

/** Release the user and set the next daily run from their latest settings. */
async function completeDay(
  context: RunContext,
  { userId, nextRunAt: scheduledFor }: Claimed,
  leaseId: string,
  lastError: string | null
): Promise<void> {
  const { preferences } = context.collections;
  // The user may save settings meanwhile. Then read them again.
  for (let attempt = 0; attempt < 3; attempt++) {
    const current = await preferences.findOne({ userId, 'lease.id': leaseId });
    if (!current) return;
    const { enabled, runAtLocal, timeZone, updatedAt } = current;
    const saved = await preferences.updateOne(
      { userId, 'lease.id': leaseId, updatedAt },
      {
        $set: {
          lastScheduledRunAt: scheduledFor,
          nextRunAt: enabled
            ? computeNextRunAt({
                runAtLocal,
                timeZone,
                now: new Date(context.now()),
                lastScheduledRunAt: scheduledFor,
              })
            : null,
          lease: null,
          attempts: 0,
          ticks: 0,
          retryAt: null,
          lastError,
        },
      }
    );
    if (saved.matchedCount === 1) return;
  }
}

/** Close a run that stopped on an unexpected error. */
const failRun = (context: RunContext, userId: string, runKey: string) =>
  context.collections.runs.updateOne(
    { userId, runKey, status: { $in: ['running', 'deferred'] } },
    { $set: { status: 'failed', errorCode: 'internal_error', finishedAt: new Date(context.now()) } }
  );

const logDigestError = (error: unknown) =>
  console.error('Job match digest failed:', error instanceof Error ? error.name : 'unknown');

export interface TickResult {
  claimed: number;
  succeeded: number;
  failed: number;
  deferred: number;
}

/** One cron call: run due users until none is left or the time is used up. */
export async function runDueUsers(db: Db, options: JobRunOptions = {}): Promise<TickResult> {
  const context = await createContext(db, TICK_MS, 2_000, options);
  const { preferences } = context.collections;
  const result: TickResult = { claimed: 0, succeeded: 0, failed: 0, deferred: 0 };

  while (result.claimed < USERS_PER_TICK && context.now() < context.startBy) {
    const leaseId = randomUUID();
    const user = await claimDueUser(context, leaseId);
    if (!user) break;
    result.claimed++;

    const runKey = localDateKey(user.nextRunAt, user.timeZone);
    const canRetry = user.attempts < RETRY_DELAYS_MS.length;
    const hold = (retryAfterMs: number, change: Partial<JobPreferencesDoc> = {}) =>
      preferences.updateOne(
        { userId: user.userId, 'lease.id': leaseId },
        {
          $set: { lease: null, retryAt: new Date(context.now() + retryAfterMs), ...change },
        }
      );
    const retryLater = (errorCode: string) =>
      hold(RETRY_DELAYS_MS[user.attempts], { attempts: user.attempts + 1, lastError: errorCode });

    try {
      const outcome = await runMatches(context, {
        preferences: user,
        leaseId,
        trigger: 'scheduled',
        runKey,
        finalTick: user.ticks >= MAX_TICKS,
        canRetry,
      });
      if (outcome.status === 'deferred') {
        await hold(DEFER_MS);
        result.deferred++;
      } else if (outcome.status === 'retry') {
        await retryLater('sources_failed');
        result.failed++;
      } else if (outcome.status === 'failed') {
        await completeDay(context, user, leaseId, 'sources_failed');
        result.failed++;
      } else if (outcome.status !== 'lease_lost') {
        await completeDay(context, user, leaseId, null);
        result.succeeded++;
        // After the run is complete, so a slow email cannot repeat it.
        if (user.digestEnabled) await options.sendDigest?.(db, user, runKey).catch(logDigestError);
      }
    } catch (error) {
      // The message may hold job data, so only its type is logged.
      console.error('Job match run failed:', error instanceof Error ? error.name : 'unknown');
      if (canRetry) {
        await retryLater('internal_error');
      } else {
        await failRun(context, user.userId, runKey);
        await completeDay(context, user, leaseId, 'internal_error');
      }
      result.failed++;
    }
  }

  await checkClosedJobs(context).catch(error => {
    console.error('Job status check failed:', error instanceof Error ? error.name : 'unknown');
  });
  return result;
}

/** Use spare time to ask Jobicy which saved jobs have closed, once a day each. */
export async function checkClosedJobs(context: RunContext): Promise<void> {
  const { matches } = context.collections;
  const jobicy = sourceById('jobicy');
  if (!jobicy || !context.switches.get('jobicy') || context.now() > context.startBy) return;

  const due = {
    id: 'jobicy' as const,
    closedAt: null,
    checkedAt: { $lte: new Date(context.now() - STATUS_CHECK_MS) },
  };
  const waiting = await matches
    .find({ sources: { $elemMatch: due } }, { projection: { sources: 1 } })
    .limit(100)
    .toArray();
  const ids = Array.from(
    new Set(
      waiting.flatMap(match =>
        match.sources.filter(posting => posting.id === 'jobicy').map(posting => posting.jobId)
      )
    )
  ).slice(0, 100);
  if (ids.length === 0) return;

  let closed: string[];
  try {
    await claimRequestSlot(context, jobicy);
    closed = await fetchClosedJobicyIds(ids, AbortSignal.timeout(REQUEST_TIMEOUT_MS));
  } catch (error) {
    if (error instanceof SourceError && error.retryAfterMs) {
      await context.collections.sources.updateOne(
        { _id: jobicy.id },
        { $max: { nextRequestAt: new Date(context.now() + error.retryAfterMs) } }
      );
    }
    return;
  }

  const checkedAt = new Date(context.now());
  const affected = matches.find(
    { sources: { $elemMatch: { id: 'jobicy', jobId: { $in: ids } } } },
    { projection: { sources: 1 } }
  );
  for await (const match of affected) {
    const sources = match.sources.map(posting =>
      posting.id === 'jobicy' && ids.includes(posting.jobId)
        ? {
            ...posting,
            checkedAt,
            closedAt: closed.includes(posting.jobId) ? (posting.closedAt ?? checkedAt) : null,
          }
        : posting
    );
    await matches.updateOne(
      // Skipped if a run changed the postings meanwhile; tomorrow's check follows.
      { _id: match._id, sources: match.sources },
      { $set: { sources, ...closingState(sources) } }
    );
  }
}

export type ManualRunResult =
  | { status: 'done'; runKey: string }
  | { status: 'no_titles' }
  | { status: 'busy' }
  | { status: 'too_soon'; retryAfterSeconds: number };

/** "Run now": the same search, at most once an hour for each user. */
export async function runManually(
  db: Db,
  userId: string,
  options: JobRunOptions = {}
): Promise<ManualRunResult> {
  const context = await createContext(db, MANUAL_MS, MANUAL_MS, options);
  const { preferences } = context.collections;
  const now = new Date(context.now());
  const leaseId = randomUUID();
  const user = await preferences.findOneAndUpdate(
    {
      userId,
      'titles.0': { $exists: true },
      $and: [
        { $or: leaseIsFree(now) },
        {
          $or: [
            { lastManualRunAt: null },
            { lastManualRunAt: { $lte: new Date(now.getTime() - MANUAL_INTERVAL_MS) } },
          ],
        },
      ],
    },
    {
      $set: {
        lease: { id: leaseId, until: new Date(now.getTime() + LEASE_MS) },
        lastManualRunAt: now,
      },
    },
    { returnDocument: 'after' }
  );

  if (!user) {
    const current = await preferences.findOne({ userId });
    if (!current?.titles.length) return { status: 'no_titles' };
    const nextAt = (current.lastManualRunAt?.getTime() ?? 0) + MANUAL_INTERVAL_MS;
    if (nextAt > now.getTime()) {
      return {
        status: 'too_soon',
        retryAfterSeconds: Math.ceil((nextAt - now.getTime()) / 1000),
      };
    }
    return { status: 'busy' };
  }

  const runKey = `manual:${now.toISOString()}`;
  try {
    await runMatches(context, {
      preferences: user,
      leaseId,
      trigger: 'manual',
      runKey,
      finalTick: true,
      canRetry: false,
    });
  } catch (error) {
    await failRun(context, userId, runKey);
    throw error;
  } finally {
    await preferences.updateOne({ userId, 'lease.id': leaseId }, { $set: { lease: null } });
  }
  return { status: 'done', runKey };
}
