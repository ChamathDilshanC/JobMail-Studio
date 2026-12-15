import type { ObjectId } from 'mongodb';

export const JOB_TYPES = ['full-time', 'part-time', 'contract', 'internship', 'temporary'] as const;
export type JobType = (typeof JOB_TYPES)[number];

export const RESULT_LIMITS = [10, 15, 20] as const;
export type ResultLimit = (typeof RESULT_LIMITS)[number];

export const MATCH_STATUSES = ['new', 'viewed', 'applied', 'dismissed'] as const;
export type MatchStatus = (typeof MATCH_STATUSES)[number];

export const MAX_TITLES = 10;
export const MAX_COUNTRIES = 5;

export type Region = 'LK' | 'GLOBAL';
export type GlobalScope = 'anywhere' | 'countries';
export type JobSourceId = 'itpro' | 'internlk' | 'himalayas' | 'jobicy';

export interface Salary {
  min: number | null;
  max: number | null;
  currency: string;
  period: 'hour' | 'day' | 'week' | 'fortnight' | 'month' | 'year';
}

/** One posting in the shape every source is converted to. */
export interface NormalizedJob {
  source: JobSourceId;
  sourceJobId: string;
  url: string;
  title: string;
  company: string | null;
  /** Text to show, such as "Colombo" or "Germany, France". */
  location: string;
  /** ISO-2 codes from the source's structured location field. */
  countries: string[];
  /** The source says applicants may be anywhere. */
  worldwide: boolean;
  isRemote: boolean;
  jobType: JobType | null;
  postedAt: Date | null;
  closesAt: Date | null;
  salary: Salary | null;
  companyWebsite: string | null;
  applicationEmail: string | null;
  emailIsPersonal: boolean;
  excerpt: string;
  /** Plain text, kept only for jobs with an application email. */
  description: string | null;
}

export interface WantedTitle {
  id: string;
  label: string;
  normalized: string;
}

export interface JobFilters {
  location: string;
  remoteOnly: boolean;
  jobTypes: JobType[];
}

/** The part of a user's preferences that decides what is searched. */
export interface JobSearch {
  titles: WantedTitle[];
  region: Region;
  globalScope: GlobalScope;
  countries: string[];
  filters: JobFilters;
  resultLimit: ResultLimit;
}

export interface JobPreferencesDoc extends JobSearch {
  userId: string;
  enabled: boolean;
  runAtLocal: string;
  timeZone: string;
  nextRunAt: Date | null;
  lastScheduledRunAt: Date | null;
  lastManualRunAt: Date | null;
  lease: { id: string; until: Date } | null;
  /** Failed attempts, and ticks used, for the current daily run. */
  attempts: number;
  ticks: number;
  /** Set while a run waits to continue or to be tried again. */
  retryAt: Date | null;
  lastError: string | null;
  digestEnabled: boolean;
  digestEmail: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface JobSourceDoc {
  _id: string;
  enabled: boolean;
  reason: string | null;
  nextRequestAt: Date;
  updatedAt: Date;
}

export interface JobCacheDoc {
  key: string;
  source: JobSourceId;
  status: 'fetching' | 'ready';
  claimId: string;
  claimedAt: Date;
  jobs: NormalizedJob[];
  cursor: string | null;
  fetchedAt: Date | null;
  expireAt: Date;
}

export type RunStatus = 'running' | 'deferred' | 'success' | 'partial' | 'failed';

export interface SourceStats {
  id: JobSourceId;
  status: 'ok' | 'cached' | 'failed' | 'skipped';
  requests: number;
  cacheHits: number;
  fetched: number;
  matched: number;
  stored: number;
  ms: number;
  truncated?: boolean;
  errorCode?: string;
  /** The status the source answered with, when it refused the request. */
  httpStatus?: number;
}

export interface RunCounts {
  fetched: number;
  matched: number;
  merged: number;
  alreadySeen: number;
  stored: number;
}

export interface JobMatchRunDoc {
  userId: string;
  runKey: string;
  trigger: 'scheduled' | 'manual';
  region: Region;
  countries: string[];
  status: RunStatus;
  startedAt: Date;
  finishedAt: Date | null;
  durationMs: number;
  counts: RunCounts;
  sources: SourceStats[];
  errorCode: string | null;
  digest?: 'sending' | 'sent' | 'failed' | 'reconnect';
  expireAt: Date;
}

export interface JobPosting {
  id: JobSourceId;
  jobId: string;
  url: string;
  location: string;
  closesAt: Date | null;
  closedAt: Date | null;
  firstSeenAt: Date;
  checkedAt: Date;
}

export interface JobMatchDoc {
  userId: string;
  runId: ObjectId;
  jobHash: string;
  urlKeys: string[];
  sources: JobPosting[];
  title: string;
  company: string | null;
  jobType: JobType | null;
  postedAt: Date | null;
  closesAt: Date | null;
  closedAt: Date | null;
  salary: Salary | null;
  location: string;
  countries: string[];
  worldwide: boolean;
  isRemote: boolean;
  region: Region;
  applyUrl: string;
  companyWebsite: string | null;
  applicationEmail: string | null;
  emailSource: JobSourceId | null;
  emailIsPersonal: boolean;
  excerpt: string;
  description: string | null;
  matchedTitle: string;
  matchScore: number;
  matchReason: 'exact' | 'normalized';
  matcherVersion: number;
  status: MatchStatus;
  viewedAt: Date | null;
  appliedAt: Date | null;
  appliedVia: 'email' | 'site' | null;
  emailHistoryId: string | null;
  scheduledEmailId: string | null;
  createdAt: Date;
  expireAt: Date;
}
