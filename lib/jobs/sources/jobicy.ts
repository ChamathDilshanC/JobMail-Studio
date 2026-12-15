import { z } from 'zod';
import { countryCode } from '../places';
import { htmlToText, safeUrl } from '../text';
import { describeCountries } from './himalayas';
import { fetchJson, SourceError } from './http';
import { describeJob, parseItems, toDate, toJobType, toSalary } from './normalize';
import type { JobSource } from './types';

const EUROPE = (
  'AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT NL NO PL PT RO RS SK SI ES SE CH GB UA'
).split(' ');

// Jobicy groups its own country list under these names. Each group holds only
// the countries listed there, so a job for "APAC" is not shown for Sri Lanka.
const AREAS: Record<string, string[]> = {
  europe: EUROPE,
  emea: EUROPE.concat('IL', 'TR', 'AE'),
  apac: 'AU CN HK JP NZ PH SG KR TH MY VN'.split(' '),
  latam: 'AR BR CR MX'.split(' '),
};

const schema = z.object({
  id: z.number().int().positive(),
  url: z.string().startsWith('https://jobicy.com/'),
  jobTitle: z.string().min(1),
  companyName: z.string().nullish(),
  jobType: z.array(z.string()).nullish(),
  jobGeo: z.string(),
  jobExcerpt: z.string().nullish(),
  pubDate: z.string().nullish(),
  expiryDate: z.string().nullish(),
  salaryMin: z.number().nullish(),
  salaryMax: z.number().nullish(),
  salaryCurrency: z.string().nullish(),
  salaryPeriod: z.string().nullish(),
});

export function parseGeo(jobGeo: string) {
  const names = jobGeo.split(',').map(name => name.trim()).filter(Boolean);
  const worldwide = names.some(name => /^anywhere$/i.test(name));
  const countries = Array.from(
    new Set(names.flatMap(name => AREAS[name.toLowerCase()] ?? countryCode(name) ?? []))
  );
  const location = worldwide
    ? 'Worldwide'
    : names.length > 3
      ? describeCountries(countries, names)
      : names.join(', ');
  return { worldwide, countries: worldwide ? [] : countries, location };
}

/**
 * Remote jobs worldwide. Its API terms require a clear credit and that apply
 * links go to the job page on Jobicy.
 */
export const jobicy: JobSource = {
  id: 'jobicy',
  label: 'Jobicy',
  homepage: 'https://jobicy.com/',
  region: 'GLOBAL',
  enabledByDefault: true,
  allowsEmailApply: false,
  minRequestGapMs: 1_000,
  avoidsMinuteZero: true,
  plan: () => [
    {
      key: 'newest',
      maxPages: 10,
      // Yesterday's list covered everything older than this.
      maxAgeMs: 30 * 60 * 60 * 1000,
      fetchPage: async (cursor, signal) => {
        const url = new URL('https://jobicy.com/api/jobs');
        url.searchParams.set('count', '100');
        if (cursor) url.searchParams.set('cursor', cursor);
        const body = z
          .object({ jobs: z.array(z.unknown()), nextCursor: z.string().nullish() })
          .safeParse(await fetchJson(url.toString(), signal));
        if (!body.success) throw new SourceError('bad_data');
        return {
          cursor: body.data.nextCursor || null,
          jobs: parseItems(body.data.jobs, schema, item => {
            const link = safeUrl(item.url);
            if (!link) return null;
            return {
              source: 'jobicy',
              sourceJobId: String(item.id),
              url: link,
              title: htmlToText(item.jobTitle),
              company: htmlToText(item.companyName) || null,
              ...parseGeo(item.jobGeo),
              isRemote: true,
              jobType: toJobType(item.jobType?.[0]),
              postedAt: toDate(item.pubDate),
              closesAt: toDate(item.expiryDate),
              salary: toSalary(item.salaryMin, item.salaryMax, item.salaryCurrency, item.salaryPeriod),
              companyWebsite: null,
              ...describeJob(item.jobExcerpt, false),
            };
          }),
        };
      },
    },
  ],
};

const statusSchema = z.object({
  jobs: z.array(z.object({ id: z.number(), status: z.string() })),
});

/** Which of up to 100 saved jobs Jobicy reports as closed. */
export async function fetchClosedJobicyIds(ids: string[], signal: AbortSignal): Promise<string[]> {
  const url = new URL('https://jobicy.com/api/jobs/status');
  url.searchParams.set('ids', ids.slice(0, 100).join(','));
  const body = statusSchema.safeParse(await fetchJson(url.toString(), signal));
  if (!body.success) throw new SourceError('bad_data');
  return body.data.jobs.filter(job => job.status === 'closed').map(job => String(job.id));
}
