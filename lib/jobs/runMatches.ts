import type { ObjectId, WithId } from 'mongodb';
import { collectSource, type RunContext } from './collect';
import { MATCH_TTL_MS, RUN_TTL_MS } from './collections';
import { mergeMatches, newestFirst, selectMatches, toNewMatch, updateSeenMatch } from './merge';
import { sourcesForRegion } from './sources';
import {
  RESULT_LIMITS,
  type JobMatchDoc,
  type JobMatchRunDoc,
  type JobPreferencesDoc,
  type RunCounts,
  type SourceStats,
} from './types';

export interface RunRequest {
  preferences: JobPreferencesDoc;
  leaseId: string;
  trigger: JobMatchRunDoc['trigger'];
  runKey: string;
  /** Finish now with whatever is available instead of continuing later. */
  finalTick: boolean;
  /** Whether a run in which every source failed will be tried again. */
  canRetry: boolean;
}

export type RunOutcome =
  | { status: 'success' | 'partial' | 'failed' | 'deferred' | 'retry'; runId: ObjectId }
  /** The run already finished, or this worker no longer owns the user. */
  | { status: 'already_done' | 'lease_lost'; runId: null };

type SeenMatch = WithId<
  Pick<JobMatchDoc, 'jobHash' | 'urlKeys' | 'sources' | 'applicationEmail'>
>;

const NO_COUNTS: RunCounts = { fetched: 0, matched: 0, merged: 0, alreadySeen: 0, stored: 0 };

/** Start the run document, or continue it. Null when it already finished. */
async function openRun(
  context: RunContext,
  { preferences, trigger, runKey }: RunRequest
): Promise<WithId<JobMatchRunDoc> | null> {
  const { runs } = context.collections;
  const { userId, region, countries } = preferences;
  const now = new Date(context.now());
  await runs.updateOne(
    { userId, runKey },
    {
      $setOnInsert: {
        trigger,
        status: 'running',
        startedAt: now,
        finishedAt: null,
        durationMs: 0,
        counts: NO_COUNTS,
        sources: [],
        errorCode: null,
        region,
        countries,
        expireAt: new Date(now.getTime() + RUN_TTL_MS),
      },
    },
    { upsert: true }
  );
  return runs.findOneAndUpdate(
    { userId, runKey, status: { $in: ['running', 'deferred'] } },
    { $set: { status: 'running', region, countries } },
    { returnDocument: 'after' }
  );
}

const holdsLease = async (context: RunContext, userId: string, leaseId: string) =>
  (await context.collections.preferences.countDocuments({
    userId,
    'lease.id': leaseId,
    'lease.until': { $gt: new Date(context.now()) },
  })) === 1;

/**
 * Run one user's search: collect, match, merge, drop seen jobs, then store up
 * to the user's limit. Every step can be repeated without creating duplicates.
 */
export async function runMatches(context: RunContext, request: RunRequest): Promise<RunOutcome> {
  const { preferences, leaseId } = request;
  const { userId } = preferences;
  const { runs, matches } = context.collections;
  const startedAt = context.now();
  const run = await openRun(context, request);
  if (!run) return { status: 'already_done', runId: null };

  const finish = async (
    status: JobMatchRunDoc['status'],
    sources: SourceStats[],
    counts: RunCounts,
    errorCode: string | null = null
  ) => {
    const now = context.now();
    await runs.updateOne(
      { _id: run._id },
      {
        $set: {
          status,
          sources,
          counts,
          errorCode,
          finishedAt: status === 'deferred' ? null : new Date(now),
        },
        $inc: { durationMs: now - startedAt },
      }
    );
  };

  const available = sourcesForRegion(preferences.region, context.sources);
  const collected = await Promise.all(
    available.map(source => collectSource(context, source, preferences))
  );
  const stats = collected.map(result => result.stats);
  const counts: RunCounts = {
    ...NO_COUNTS,
    fetched: stats.reduce((total, source) => total + source.fetched, 0),
  };

  const waiting = collected.find(result => result.deferred);
  if (waiting && !request.finalTick) {
    await finish('deferred', stats, counts, waiting.deferred);
    return { status: 'deferred', runId: run._id };
  }

  const active = stats.filter(source => source.status !== 'skipped');
  if (active.length === 0) {
    await finish('failed', stats, counts, 'no_sources');
    return { status: 'failed', runId: run._id };
  }
  if (active.every(source => source.status === 'failed')) {
    await finish(request.canRetry ? 'deferred' : 'failed', stats, counts, 'sources_failed');
    return { status: request.canRetry ? 'retry' : 'failed', runId: run._id };
  }

  const now = new Date(context.now());
  const emailSources = available.filter(source => source.allowsEmailApply).map(source => source.id);
  const matched = collected.flatMap(({ jobs, stats: source }) => {
    const selected = selectMatches(jobs, preferences, now);
    source.matched = selected.length;
    return selected;
  });
  const merged = mergeMatches(matched);
  counts.matched = matched.length;
  counts.merged = matched.length - merged.length;

  const seen = await matches
    .find({
      userId,
      $or: [
        { jobHash: { $in: merged.map(group => group.hash) } },
        { urlKeys: { $in: merged.flatMap(group => group.urlKeys) } },
      ],
    })
    .project<SeenMatch>({ jobHash: 1, urlKeys: 1, sources: 1, applicationEmail: 1 })
    .toArray();
  const findSeen = (group: (typeof merged)[number]) =>
    seen.find(
      match =>
        match.jobHash === group.hash || match.urlKeys.some(key => group.urlKeys.includes(key))
    );

  // Also limited here, so a value written by hand cannot raise it. Jobs an
  // interrupted attempt already stored count towards the same limit.
  const limit = RESULT_LIMITS.includes(preferences.resultLimit) ? preferences.resultLimit : 10;
  const storedBefore = await matches.countDocuments({ userId, runId: run._id });
  const fresh = merged
    .filter(group => !findSeen(group))
    .sort(newestFirst)
    .slice(0, Math.max(0, limit - storedBefore));
  const repeated = merged.flatMap(group => {
    const existing = findSeen(group);
    return existing ? [{ existing, group }] : [];
  });
  counts.alreadySeen = repeated.length;

  if (!(await holdsLease(context, userId, leaseId))) return { status: 'lease_lost', runId: null };

  const expireAt = new Date(now.getTime() + MATCH_TTL_MS);
  const writes = [
    ...repeated.map(({ existing, group }) => ({
      updateOne: {
        filter: { _id: existing._id, userId },
        update: { $set: { ...updateSeenMatch(existing, group, emailSources, now), expireAt } },
      },
    })),
    ...fresh.map((group, index) => ({
      updateOne: {
        filter: { userId, jobHash: group.hash },
        update: {
          $setOnInsert: {
            ...toNewMatch(group, preferences, emailSources, now),
            runId: run._id,
            // One millisecond apart, so the list keeps the newest posting first.
            createdAt: new Date(now.getTime() - index),
            expireAt,
          },
        },
        upsert: true,
      },
    })),
  ];
  if (writes.length) await matches.bulkWrite(writes, { ordered: false });

  // The account may have been deleted while the jobs were being written.
  if (!(await context.collections.preferences.findOne({ userId }, { projection: { _id: 1 } }))) {
    await Promise.all([matches.deleteMany({ userId }), runs.deleteMany({ userId })]);
    return { status: 'lease_lost', runId: null };
  }

  counts.stored = storedBefore + fresh.length;
  for (const source of stats) {
    source.stored = fresh.filter(group =>
      group.postings.some(posting => posting.job.source === source.id)
    ).length;
  }
  const status = active.some(source => source.errorCode) ? 'partial' : 'success';
  await finish(status, stats, counts, status === 'partial' ? 'some_sources_failed' : null);
  return { status, runId: run._id };
}
