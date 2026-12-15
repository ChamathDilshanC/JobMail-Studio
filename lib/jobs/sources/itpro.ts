import { z } from 'zod';
import { safeUrl } from '../text';
import type { JobType } from '../types';
import { fetchJson } from './http';
import { describeJob, parseItems, toDate } from './normalize';
import type { JobSource } from './types';

// The list returns codes. These names come from the API's own search results;
// a code that is not listed is shown as "Sri Lanka" rather than guessed.
const CITIES: Record<string, string> = {
  '74': 'Kandy',
  '79': 'Colombo',
  '80': 'Gampaha',
  '81': 'Kurunegala',
};
const REMOTE_CODE = '76';
const TYPES: Record<string, JobType> = {
  '1': 'full-time',
  '2': 'part-time',
  '4': 'internship',
  '8': 'contract',
};

const code = z.union([z.string(), z.number()]).nullish().transform(value => String(value ?? ''));
const schema = z.object({
  id: z.union([z.string(), z.number()]).transform(String).pipe(z.string().regex(/^\d+$/)),
  title: z.string().min(1),
  description: z.string().nullish(),
  type_id: code,
  location: code,
  company: z.string().nullish(),
  website: z.string().nullish(),
  created_on: z.string().nullish(),
});

/** IT jobs in Sri Lanka. One request returns the 100 newest, with details. */
export const itpro: JobSource = {
  id: 'itpro',
  label: 'ITPro.lk',
  homepage: 'https://itpro.lk/',
  region: 'LK',
  enabledByDefault: true,
  allowsEmailApply: true,
  minRequestGapMs: 10_000,
  plan: () => [
    {
      key: 'newest',
      maxPages: 1,
      fetchPage: async (_cursor, signal) => ({
        cursor: null,
        jobs: parseItems(
          await fetchJson('https://itpro.lk/api/v1/jobs?limit=100', signal),
          schema,
          item => {
            const isRemote = item.location === REMOTE_CODE;
            const city = CITIES[item.location];
            return {
              source: 'itpro',
              sourceJobId: item.id,
              url: `https://itpro.lk/job/${item.id}/`,
              title: item.title.trim(),
              company: item.company?.trim() || null,
              location: isRemote ? 'Remote' : city ? `${city}, Sri Lanka` : 'Sri Lanka',
              countries: ['LK'],
              worldwide: false,
              isRemote,
              jobType: TYPES[item.type_id] ?? null,
              // Times are given in Sri Lankan time without an offset.
              postedAt: toDate(item.created_on ? `${item.created_on.replace(' ', 'T')}+05:30` : null),
              closesAt: null,
              salary: null,
              companyWebsite: safeUrl(item.website),
              ...describeJob(item.description, true),
            };
          }
        ),
      }),
    },
  ],
};
