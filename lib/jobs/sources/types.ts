import type { JobSearch, JobSourceId, NormalizedJob, Region } from '../types';

export interface SourcePage {
  jobs: NormalizedJob[];
  /** Passed back to fetch the next page, or null when there is none. */
  cursor: string | null;
}

/** One list or search to load. Its result is shared by every user. */
export interface SourceRequest {
  /** Everything that changes the result, except the source and the date. */
  key: string;
  maxPages: number;
  fetchPage(cursor: string | null, signal: AbortSignal): Promise<SourcePage>;
  /** Stop before maxPages when a page already reaches jobs this old. */
  maxAgeMs?: number;
}

export interface JobSource {
  id: JobSourceId;
  label: string;
  homepage: string;
  region: Region;
  /** Whether a new installation uses the source before anyone changes it. */
  enabledByDefault: boolean;
  /** Whether the source's terms allow applying by email instead of its link. */
  allowsEmailApply: boolean;
  minRequestGapMs: number;
  /** Jobicy asks integrations to avoid minute 00 of each hour. */
  avoidsMinuteZero?: boolean;
  plan(search: JobSearch): SourceRequest[];
}
