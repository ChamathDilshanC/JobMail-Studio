import type { MatchResponse, RunResponse } from './matches';
import { countryName } from './places';
import type { JobSearch, JobType, Salary } from './types';

export const JOB_TYPE_LABELS: Record<JobType, string> = {
  'full-time': 'Full-time',
  'part-time': 'Part-time',
  contract: 'Contract',
  internship: 'Internship',
  temporary: 'Temporary',
};

export function regionLabel({
  region,
  globalScope,
  countries,
}: Pick<JobSearch, 'region' | 'globalScope' | 'countries'>): string {
  if (region === 'LK') return 'Sri Lanka';
  return globalScope === 'countries' && countries.length
    ? `Global, remote jobs only (${countries.map(countryName).join(', ')})`
    : 'Global, remote jobs only';
}

export function formatSalary({ min, max, currency, period }: Salary): string {
  const amount = (value: number) => value.toLocaleString('en-US');
  const range =
    min !== null && max !== null && min !== max
      ? `${amount(min)} to ${amount(max)}`
      : amount(min ?? max ?? 0);
  return `${currency} ${range} per ${period}`;
}

type Posting = MatchResponse['postings'][number];

/** The global sources list remote jobs only, so their location says so. */
export const postingLocation = (posting: Pick<Posting, 'source' | 'location'>): string =>
  posting.source === 'himalayas' || posting.source === 'jobicy'
    ? `Remote: ${posting.location}`
    : posting.location;

export const uniqueLocations = (postings: Posting[]): string[] =>
  Array.from(new Set(postings.map(postingLocation)));

/** "Today", "Yesterday" or the date, in the browser's time zone. */
export function dayLabel(value: string, now = new Date()): string {
  const day = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const date = new Date(value);
  const days = Math.round((day(now).getTime() - day(date).getTime()) / 86_400_000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
}

export function postedLabel(value: string, now = new Date()): string {
  const day = dayLabel(value, now);
  return `Posted ${day === 'Today' || day === 'Yesterday' ? day.toLowerCase() : day}`;
}

export const timeLabel = (value: string): string =>
  new Date(value).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

const SOURCE_ERRORS: Record<string, string> = {
  timeout: 'did not respond in time',
  rate_limited: 'asked us to wait',
  http_error: 'returned an error',
  network: 'could not be reached',
  bad_data: 'sent data we could not read',
};

export interface RunNotice {
  tone: 'info' | 'warning' | 'error';
  title: string;
  text: string;
}

const list = (items: string[]) =>
  items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;

/** What the last run needs to tell the user, or null when all went well. */
export function runNotice(run: RunResponse, retryAt: string | null): RunNotice | null {
  if (run.status === 'running' || (run.status === 'deferred' && !retryAt)) {
    return {
      tone: 'info',
      title: 'Your search is still in progress',
      text: 'It continues automatically in a few minutes.',
    };
  }
  const problems = run.sources
    .filter(source => source.errorCode)
    .map(
      source =>
        `${source.label} ${SOURCE_ERRORS[source.errorCode ?? ''] ?? 'was not finished in time'}` +
        (source.httpStatus ? ` (HTTP ${source.httpStatus})` : '')
    );
  if (run.status === 'partial') {
    return {
      tone: 'warning',
      title: 'Some sources could not be searched',
      text: `${list(problems)}. Results from the other sources are below.`,
    };
  }
  if (run.status === 'deferred' || run.status === 'failed') {
    if (run.errorCode === 'no_sources') {
      return {
        tone: 'warning',
        title: 'No sources are available',
        text: 'Every source for this region is switched off at the moment.',
      };
    }
    const reason = problems.length ? `${list(problems)}. ` : '';
    return {
      tone: 'error',
      title: 'The last search failed',
      text: `${reason}${
        run.status === 'deferred' && retryAt
          ? `The next try is at about ${timeLabel(retryAt)}.`
          : 'The next daily search will try again.'
      }`,
    };
  }
  return null;
}
