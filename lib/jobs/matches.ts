import { ObjectId, type Db, type Filter, type WithId } from 'mongodb';
import type { z } from 'zod';
import { jobCollections } from './collections';
import type { matchListSchema, matchUpdateSchema } from './schemas';
import { sourceById } from './sources';
import type { JobMatchDoc, JobMatchRunDoc, JobSourceId, MatchStatus } from './types';

const sourceLabel = (id: JobSourceId) => sourceById(id)?.label ?? id;

/** Closed jobs leave the list, unless the user applied or is about to. */
const isCurrent = (now: Date): Filter<JobMatchDoc> => ({
  $or: [
    { status: 'applied' },
    { scheduledEmailId: { $ne: null } },
    { closedAt: null, closesAt: null },
    { closedAt: null, closesAt: { $gt: now } },
  ],
});

export function toMatchResponse(match: WithId<JobMatchDoc>, now = new Date()) {
  const isClosed = (item: { closedAt: Date | null; closesAt: Date | null }) =>
    Boolean(item.closedAt || (item.closesAt && item.closesAt <= now));
  return {
    id: match._id.toString(),
    runId: match.runId.toString(),
    title: match.title,
    company: match.company,
    jobType: match.jobType,
    postedAt: match.postedAt?.toISOString() ?? null,
    closesAt: match.closesAt?.toISOString() ?? null,
    isClosed: isClosed(match),
    salary: match.salary,
    isRemote: match.isRemote,
    region: match.region,
    postings: match.sources.map(posting => ({
      source: posting.id,
      label: sourceLabel(posting.id),
      url: posting.url,
      location: posting.location,
      isClosed: isClosed(posting),
    })),
    applyUrl: match.applyUrl,
    companyWebsite: match.companyWebsite,
    applicationEmail: match.applicationEmail,
    emailIsPersonal: match.emailIsPersonal,
    excerpt: match.excerpt,
    description: match.description,
    matchedTitle: match.matchedTitle,
    matchReason: match.matchReason,
    status: match.status,
    appliedAt: match.appliedAt?.toISOString() ?? null,
    appliedVia: match.appliedVia,
    emailHistoryId: match.emailHistoryId,
    isScheduled: match.scheduledEmailId !== null,
    foundAt: match.createdAt.toISOString(),
  };
}
export type MatchResponse = ReturnType<typeof toMatchResponse>;

export function toRunResponse(run: WithId<JobMatchRunDoc>) {
  return {
    id: run._id.toString(),
    trigger: run.trigger,
    region: run.region,
    countries: run.countries,
    status: run.status,
    errorCode: run.errorCode,
    startedAt: run.startedAt.toISOString(),
    finishedAt: run.finishedAt?.toISOString() ?? null,
    counts: run.counts,
    sources: run.sources.map(source => ({ ...source, label: sourceLabel(source.id) })),
    digest: run.digest ?? null,
  };
}
export type RunResponse = ReturnType<typeof toRunResponse>;

/** One page of matches. Without a status, dismissed jobs are left out. */
export async function listMatches(
  db: Db,
  userId: string,
  { status, region, runId, cursor, limit }: z.output<typeof matchListSchema>,
  now = new Date()
) {
  const { matches } = jobCollections(db);
  const scope: Filter<JobMatchDoc>[] = [{ userId }, isCurrent(now)];
  if (region) scope.push({ region });
  if (runId) scope.push({ runId: new ObjectId(runId) });

  const filters = scope.concat({ status: status ?? { $ne: 'dismissed' } });
  if (cursor) {
    const [ms, id] = cursor.split('_');
    const createdAt = new Date(Number(ms));
    filters.push({
      $or: [{ createdAt: { $lt: createdAt } }, { createdAt, _id: { $lt: new ObjectId(id) } }],
    });
  }
  const [found, totals] = await Promise.all([
    matches.find({ $and: filters }).sort({ createdAt: -1, _id: -1 }).limit(limit + 1).toArray(),
    matches
      .aggregate<{ _id: MatchStatus; count: number }>([
        { $match: { $and: scope } },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ])
      .toArray(),
  ]);
  const page = found.slice(0, limit);
  const last = page[page.length - 1];
  const counts: Record<MatchStatus, number> = { new: 0, viewed: 0, applied: 0, dismissed: 0 };
  totals.forEach(total => {
    counts[total._id] = total.count;
  });
  return {
    matches: page.map(match => toMatchResponse(match, now)),
    counts,
    nextCursor: found.length > limit ? `${last.createdAt.getTime()}_${last._id}` : null,
  };
}

export async function listRuns(db: Db, userId: string, limit: number) {
  const runs = await jobCollections(db)
    .runs.find({ userId })
    .sort({ startedAt: -1 })
    .limit(limit)
    .toArray();
  return runs.map(toRunResponse);
}

export type MatchUpdateResult = 'match_not_found' | 'email_not_found' | MatchResponse;

/** Change the status of the user's own match, and link it to a sent email. */
export async function updateMatch(
  db: Db,
  userId: string,
  matchId: string,
  { status, emailHistoryId, appliedVia }: z.output<typeof matchUpdateSchema>,
  now = new Date()
): Promise<MatchUpdateResult> {
  if (emailHistoryId) {
    const email = await db
      .collection('email_history')
      .findOne({ _id: new ObjectId(emailHistoryId), userId }, { projection: { _id: 1 } });
    if (!email) return 'email_not_found';
  }

  const { matches } = jobCollections(db);
  const own = { _id: new ObjectId(matchId), userId };
  const change: Partial<JobMatchDoc> =
    status === 'applied'
      ? {
          appliedAt: now,
          appliedVia: emailHistoryId ? 'email' : (appliedVia ?? 'site'),
          emailHistoryId: emailHistoryId ?? null,
          ...(emailHistoryId ? { scheduledEmailId: null } : {}),
        }
      : status === 'dismissed'
        ? {}
        : { appliedAt: null, appliedVia: null, emailHistoryId: null };
  const updated = await matches.findOneAndUpdate(
    own,
    { $set: { status, ...change, ...(status === 'viewed' ? { viewedAt: now } : {}) } },
    { returnDocument: 'after' }
  );
  return updated ? toMatchResponse(updated, now) : 'match_not_found';
}
