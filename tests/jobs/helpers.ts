import type { Db } from 'mongodb';
import { jobCollections } from '@/lib/jobs/collections';
import { titleKey } from '@/lib/jobs/matchTitle';
import { defaultPreferences } from '@/lib/jobs/preferences';
import type { JobSource, SourcePage } from '@/lib/jobs/sources/types';
import type { JobPreferencesDoc, NormalizedJob } from '@/lib/jobs/types';

/** 08:01 in Colombo, one minute after the default daily time. */
export const START = Date.parse('2026-12-16T02:31:00.000Z');
export const MINUTE = 60_000;

/** A clock that only moves when a test, or a wait in the code, moves it. */
export function fakeClock(start = START) {
  let time = start;
  return {
    now: () => time,
    advance: (ms: number) => {
      time += ms;
    },
    sleep: async (ms: number) => {
      time += ms;
    },
  };
}

export const wanted = (label: string) => ({ id: label, label, normalized: titleKey(label) });

export async function addUser(
  db: Db,
  userId: string,
  change: Partial<JobPreferencesDoc> = {}
): Promise<void> {
  await jobCollections(db).preferences.insertOne({
    ...defaultPreferences({ id: userId, email: `${userId}@example.com` }, new Date(START)),
    titles: [wanted('Software Engineer')],
    enabled: true,
    nextRunAt: new Date('2026-12-16T02:30:00.000Z'),
    ...change,
  });
}

let counter = 0;
export function job(change: Partial<NormalizedJob> = {}): NormalizedJob {
  const id = String(++counter);
  return {
    source: 'itpro',
    sourceJobId: id,
    url: `https://itpro.lk/job/${id}/`,
    title: 'Software Engineer',
    company: `Company ${id}`,
    location: 'Colombo, Sri Lanka',
    countries: ['LK'],
    worldwide: false,
    isRemote: false,
    jobType: 'full-time',
    postedAt: new Date(START - 60 * MINUTE),
    closesAt: null,
    salary: null,
    companyWebsite: null,
    applicationEmail: null,
    emailIsPersonal: false,
    excerpt: '',
    description: null,
    ...change,
  };
}

/** A source that returns fixed pages and counts how often it is contacted. */
export function fakeSource(
  pages: NormalizedJob[][],
  change: Partial<JobSource> & { maxAgeMs?: number; maxPages?: number } = {}
) {
  const calls: string[] = [];
  const state: { before?: () => Promise<void> | void } = {};
  const { maxAgeMs, maxPages = 10, ...rest } = change;
  const source: JobSource = {
    id: 'itpro',
    label: 'Fake',
    homepage: 'https://example.com/',
    region: 'LK',
    enabledByDefault: true,
    allowsEmailApply: true,
    minRequestGapMs: 0,
    plan: () => [
      {
        key: 'newest',
        maxPages,
        maxAgeMs,
        fetchPage: async (cursor): Promise<SourcePage> => {
          calls.push(cursor ?? 'first');
          await state.before?.();
          const page = Number(cursor ?? 0);
          return { jobs: pages[page] ?? [], cursor: page + 1 < pages.length ? String(page + 1) : null };
        },
      },
    ],
    ...rest,
  };
  return { source, calls, state };
}
