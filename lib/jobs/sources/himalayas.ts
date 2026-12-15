import { z } from 'zod';
import { countryCode, countryName } from '../places';
import { safeUrl } from '../text';
import type { JobSearch } from '../types';
import { fetchJson, SourceError } from './http';
import { describeJob, parseItems, toDate, toJobType, toSalary } from './normalize';
import type { JobSource } from './types';

const PAGE_SIZE = 20;

const schema = z.object({
  title: z.string().min(1),
  companyName: z.string().nullish(),
  employmentType: z.string().nullish(),
  minSalary: z.number().nullish(),
  maxSalary: z.number().nullish(),
  currency: z.string().nullish(),
  salaryPeriod: z.string().nullish(),
  locationRestrictions: z.array(z.string()),
  description: z.string().nullish(),
  excerpt: z.string().nullish(),
  pubDate: z.number().nullish(),
  expiryDate: z.number().nullish(),
  applicationLink: z.string(),
  guid: z.string(),
});

export function describeCountries(codes: string[], fallback: string[]): string {
  const names = codes.length ? codes.map(countryName) : fallback;
  return names.length > 3 ? `${names.length} countries` : names.join(', ');
}

const places = (search: JobSearch): string[] =>
  search.region === 'LK'
    ? ['LK']
    : search.globalScope === 'anywhere'
      ? ['worldwide']
      : search.countries;

/**
 * Remote jobs worldwide. Its terms require every apply action to use the
 * `applicationLink`, so jobs are never offered for an email application.
 */
export const himalayas: JobSource = {
  id: 'himalayas',
  label: 'Himalayas',
  homepage: 'https://himalayas.app/',
  region: 'GLOBAL',
  enabledByDefault: true,
  allowsEmailApply: false,
  minRequestGapMs: 1_000,
  plan: search =>
    search.titles.flatMap(title =>
      places(search).map(place => ({
        key: `${title.normalized}|${search.region}|${place}`,
        maxPages: 2,
        maxAgeMs: 7 * 24 * 60 * 60 * 1000,
        fetchPage: async (cursor: string | null, signal: AbortSignal) => {
          const page = Number(cursor ?? 1);
          const url = new URL('https://himalayas.app/jobs/api/search');
          url.searchParams.set('q', title.label);
          if (place === 'worldwide') url.searchParams.set('worldwide', 'true');
          else url.searchParams.set('country', place);
          url.searchParams.set('sort', 'recent');
          url.searchParams.set('page', String(page));

          const apiKey = process.env.HIMALAYAS_API_KEY;
          const body = z
            .object({ jobs: z.array(z.unknown()) })
            .safeParse(
              await fetchJson(
                url.toString(),
                signal,
                apiKey ? { Authorization: `Bearer ${apiKey}` } : {}
              )
            );
          if (!body.success) throw new SourceError('bad_data');
          return {
            cursor: body.data.jobs.length === PAGE_SIZE ? String(page + 1) : null,
            jobs: parseItems(body.data.jobs, schema, item => {
              const link = safeUrl(item.applicationLink);
              if (!link) return null;
              const worldwide = item.locationRestrictions.length === 0;
              const countries = item.locationRestrictions.flatMap(name => countryCode(name) ?? []);
              return {
                source: 'himalayas',
                sourceJobId: item.guid,
                url: link,
                title: item.title.trim(),
                company: item.companyName?.trim() || null,
                location: worldwide
                  ? 'Worldwide'
                  : describeCountries(countries, item.locationRestrictions),
                countries,
                worldwide,
                isRemote: true,
                jobType: toJobType(item.employmentType),
                postedAt: toDate(item.pubDate),
                closesAt: toDate(item.expiryDate),
                salary: toSalary(item.minSalary, item.maxSalary, item.currency, item.salaryPeriod),
                companyWebsite: null,
                ...describeJob(item.description || item.excerpt, false),
              };
            }),
          };
        },
      }))
    ),
};
