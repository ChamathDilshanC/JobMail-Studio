import { canonicalUrl, jobHash } from './identity';
import { matchJobTitle, titleKey } from './matchTitle';
import { matchesFilters, matchesRegion } from './region';
import type { JobMatchDoc, JobPosting, JobSearch, JobSourceId, NormalizedJob } from './types';

export interface MatchedJob {
  job: NormalizedJob;
  matchedTitle: string;
  matchScore: number;
  matchReason: 'exact' | 'normalized';
  matcherVersion: number;
}

/** One job with every posting found for it. */
export interface MergedJob {
  hash: string;
  urlKeys: string[];
  /** The first is used for the title, company and apply link. */
  postings: MatchedJob[];
}

/** Keep jobs that fully match a wanted title, the region and the filters. */
export function selectMatches(jobs: NormalizedJob[], search: JobSearch, now: Date): MatchedJob[] {
  return jobs.flatMap(job => {
    const key = titleKey(job.title);
    const wanted = search.titles.find(title => title.normalized === key);
    if (!wanted || !matchesRegion(job, search) || !matchesFilters(job, search.filters)) return [];
    if (job.closesAt && job.closesAt <= now) return [];
    const match = matchJobTitle(job.title, wanted.label);
    if (!match.matched || match.reason === 'none') return [];
    return [
      {
        job,
        matchedTitle: wanted.label,
        matchScore: match.score,
        matchReason: match.reason,
        matcherVersion: match.matcherVersion,
      },
    ];
  });
}

/** Put postings of the same job together, whichever site they came from. */
export function mergeMatches(matches: MatchedJob[]): MergedJob[] {
  const merged: MergedJob[] = [];
  const byKey = new Map<string, MergedJob>();
  for (const match of matches) {
    const hash = jobHash(match.job);
    const urlKey = canonicalUrl(match.job.url);
    let group = byKey.get(hash) ?? byKey.get(urlKey);
    if (!group) {
      group = { hash, urlKeys: [], postings: [] };
      merged.push(group);
    }
    if (!group.urlKeys.includes(urlKey)) {
      group.urlKeys.push(urlKey);
      group.postings.push(match);
    }
    byKey.set(hash, group);
    byKey.set(urlKey, group);
  }
  return merged;
}

export const newestFirst = (a: MergedJob, b: MergedJob): number => postedTime(b) - postedTime(a);

const postedTime = (group: MergedJob): number =>
  Math.max(0, ...group.postings.map(({ job }) => job.postedAt?.getTime() ?? 0));

const toPosting = ({ job }: MatchedJob, now: Date): JobPosting => ({
  id: job.source,
  jobId: job.sourceJobId,
  url: job.url,
  location: job.location,
  closesAt: job.closesAt,
  closedAt: null,
  firstSeenAt: now,
  checkedAt: now,
});

/**
 * A job stays open while any posting is open. It has a closing date only when
 * every open posting has one.
 */
export function closingState(postings: JobPosting[]): {
  closesAt: Date | null;
  closedAt: Date | null;
} {
  const open = postings.filter(posting => !posting.closedAt);
  if (open.length === 0) {
    const closed = postings.map(posting => posting.closedAt?.getTime() ?? 0);
    return { closesAt: null, closedAt: postings.length ? new Date(Math.max(...closed)) : null };
  }
  const closing = open.map(posting => posting.closesAt?.getTime() ?? Infinity);
  const latest = Math.max(...closing);
  return { closesAt: Number.isFinite(latest) ? new Date(latest) : null, closedAt: null };
}

type EmailFields = Pick<
  JobMatchDoc,
  'applicationEmail' | 'emailSource' | 'emailIsPersonal' | 'description'
>;

/** The application email, only from a source that allows applying by email. */
function emailFields(postings: MatchedJob[], allowed: JobSourceId[]): EmailFields {
  const job = postings
    .map(posting => posting.job)
    .find(item => item.applicationEmail && allowed.includes(item.source));
  return {
    applicationEmail: job?.applicationEmail ?? null,
    emailSource: job?.source ?? null,
    emailIsPersonal: job?.emailIsPersonal ?? false,
    description: job?.description ?? null,
  };
}

const firstValue = <T>(values: (T | null)[]): T | null =>
  values.find(value => value !== null) ?? null;

export type NewMatch = Omit<JobMatchDoc, 'userId' | 'runId' | 'createdAt' | 'expireAt'>;

export function toNewMatch(
  group: MergedJob,
  search: JobSearch,
  emailSources: JobSourceId[],
  now: Date
): NewMatch {
  const [primary] = group.postings;
  const jobs = group.postings.map(posting => posting.job);
  const sources = group.postings.map(posting => toPosting(posting, now));
  const posted = postedTime(group);
  return {
    jobHash: group.hash,
    urlKeys: group.urlKeys,
    sources,
    title: primary.job.title,
    company: firstValue(jobs.map(job => job.company)),
    jobType: firstValue(jobs.map(job => job.jobType)),
    postedAt: posted ? new Date(posted) : null,
    ...closingState(sources),
    salary: firstValue(jobs.map(job => job.salary)),
    location: primary.job.location,
    countries: Array.from(new Set(jobs.flatMap(job => job.countries))),
    worldwide: jobs.some(job => job.worldwide),
    isRemote: jobs.some(job => job.isRemote),
    region: search.region,
    applyUrl: primary.job.url,
    companyWebsite: firstValue(jobs.map(job => job.companyWebsite)),
    ...emailFields(group.postings, emailSources),
    excerpt: jobs.find(job => job.excerpt)?.excerpt ?? '',
    matchedTitle: primary.matchedTitle,
    matchScore: primary.matchScore,
    matchReason: primary.matchReason,
    matcherVersion: primary.matcherVersion,
    status: 'new',
    viewedAt: null,
    appliedAt: null,
    appliedVia: null,
    emailHistoryId: null,
    scheduledEmailId: null,
  };
}

/**
 * Add new postings to a match the user already has. Status and dates the user
 * caused are never touched, so a seen job does not come back as new.
 */
export function updateSeenMatch(
  existing: Pick<JobMatchDoc, 'sources' | 'urlKeys' | 'applicationEmail'>,
  group: MergedJob,
  emailSources: JobSourceId[],
  now: Date
): Partial<JobMatchDoc> {
  const found = group.postings.map(posting => toPosting(posting, now));
  const same = (a: JobPosting, b: JobPosting) => a.id === b.id && a.jobId === b.jobId;
  const sources = existing.sources
    .map(posting => {
      const again = found.find(item => same(item, posting));
      return again ? { ...again, firstSeenAt: posting.firstSeenAt } : posting;
    })
    .concat(found.filter(item => !existing.sources.some(posting => same(item, posting))));
  return {
    sources,
    urlKeys: Array.from(new Set(existing.urlKeys.concat(group.urlKeys))),
    ...closingState(sources),
    ...(existing.applicationEmail ? {} : emailFields(group.postings, emailSources)),
  };
}
