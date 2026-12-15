import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildLinkOuts, LINK_OUT_SITES } from '@/lib/jobs/linkOuts';
import { countryCode } from '@/lib/jobs/places';
import { matchesFilters, matchesRegion } from '@/lib/jobs/region';
import { JOB_SOURCES, sourcesForRegion } from '@/lib/jobs/sources';
import { himalayas } from '@/lib/jobs/sources/himalayas';
import { fetchJson, parseRetryAfter, SourceError } from '@/lib/jobs/sources/http';
import { internlk } from '@/lib/jobs/sources/internlk';
import { itpro } from '@/lib/jobs/sources/itpro';
import { fetchClosedJobicyIds, jobicy, parseGeo } from '@/lib/jobs/sources/jobicy';
import type { JobSource } from '@/lib/jobs/sources/types';
import type { JobSearch } from '@/lib/jobs/types';

const fixture = (name: string) => readFileSync(path.join(__dirname, '../fixtures/jobs', name), 'utf8');
const respond = (body: string, init?: ResponseInit) => {
  const mock = vi.fn<typeof fetch>(async () => new Response(body, init));
  vi.stubGlobal('fetch', mock);
  return mock;
};
const search = (changes: Partial<JobSearch> = {}): JobSearch => ({
  titles: [{ id: '1', label: 'Software Engineer', normalized: '|software engineer' }],
  region: 'LK',
  globalScope: 'anywhere',
  countries: [],
  filters: { location: '', remoteOnly: false, jobTypes: [] },
  resultLimit: 10,
  ...changes,
});
const load = (source: JobSource, cursor: string | null = null, options?: Partial<JobSearch>) =>
  source.plan(search(options))[0].fetchPage(cursor, new AbortController().signal);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('ITPro.lk', () => {
  it('normalises the list and drops broken entries', async () => {
    const request = respond(fixture('itpro.json'));
    const { jobs } = await load(itpro);
    expect(jobs).toHaveLength(3);
    expect(jobs[0]).toMatchObject({
      url: 'https://itpro.lk/job/9001/',
      company: 'Acme (Pvt) Ltd',
      location: 'Colombo, Sri Lanka',
      countries: ['LK'],
      isRemote: false,
      jobType: 'internship',
      companyWebsite: 'https://acme.lk/',
      applicationEmail: 'careers@acme.lk',
    });
    expect(jobs[0].postedAt?.toISOString()).toBe('2026-12-14T13:10:53.000Z');
    expect(jobs[0].description).not.toMatch(/alert|</);
    expect(jobs[1]).toMatchObject({ isRemote: true, location: 'Remote', companyWebsite: null, description: null });
    expect(jobs[2].location).toBe('Sri Lanka');
    expect(new Headers(request.mock.calls[0][1]?.headers).get('user-agent')).toContain('JobMailStudio');
  });
});

describe('Intern.lk', () => {
  it('reads only the feed and never offers an email application', async () => {
    const request = respond(fixture('internlk.rss'));
    const { jobs } = await load(internlk);
    expect(jobs).toHaveLength(2);
    expect(jobs[0]).toMatchObject({
      title: 'HR Intern',
      company: 'Baker & Sons (Pvt) Ltd',
      location: 'Colombo, Sri Lanka',
      url: 'https://intern.lk/jobs/hr-intern-9af4da',
      applicationEmail: null,
      description: null,
    });
    expect(jobs[1].isRemote).toBe(true);
    expect(request.mock.calls.map(call => call[0])).toEqual(['https://intern.lk/api/public/jobs.rss']);
  });

  it('is off until it is switched on', () => {
    expect(internlk.enabledByDefault).toBe(false);
  });
});

describe('Himalayas', () => {
  it('uses structured locations, keeps its apply link and ignores addresses', async () => {
    respond(fixture('himalayas.json'));
    const { jobs, cursor } = await load(himalayas);
    expect(cursor).toBeNull();
    expect(jobs[0]).toMatchObject({
      url: 'https://himalayas.app/companies/delta/jobs/software-engineer?utm_source=api',
      countries: ['LK'],
      worldwide: false,
      salary: { min: 60000, max: 80000, currency: 'USD', period: 'year' },
      applicationEmail: null,
    });
    expect(jobs[1]).toMatchObject({ worldwide: true, location: 'Worldwide', jobType: 'contract', salary: null });
    expect(jobs[2]).toMatchObject({ countries: ['DE', 'FR', 'GB', 'US'], location: '4 countries' });
  });

  it('plans one request per title and country', () => {
    const titles = ['A role', 'B role'].map(label => ({ id: label, label, normalized: label }));
    const plan = himalayas.plan(search({ titles, region: 'GLOBAL', globalScope: 'countries', countries: ['DE', 'SG'] }));
    expect(plan).toHaveLength(4);
    expect(new Set(plan.map(item => item.key)).size).toBe(4);
  });

  it('sends the region as a parameter and the key only when configured', async () => {
    const request = respond(fixture('himalayas.json'));
    await load(himalayas);
    expect(String(request.mock.calls[0][0])).toContain('country=LK');
    expect(new Headers(request.mock.calls[0][1]?.headers).has('authorization')).toBe(false);
    vi.stubEnv('HIMALAYAS_API_KEY', 'test-key');
    await load(himalayas, null, { region: 'GLOBAL' });
    expect(String(request.mock.calls[1][0])).toContain('worldwide=true');
    expect(new Headers(request.mock.calls[1][1]?.headers).get('authorization')).toBe('Bearer test-key');
  });
});

describe('Jobicy', () => {
  it('normalises jobs and returns the next page', async () => {
    const request = respond(fixture('jobicy.json'));
    const { jobs, cursor } = await load(jobicy, 'abc');
    expect(String(request.mock.calls[0][0])).toContain('cursor=abc');
    expect(cursor).toBe('next-page');
    expect(jobs[0]).toMatchObject({
      worldwide: true,
      url: 'https://jobicy.com/jobs/501-software-engineer',
      excerpt: 'Build & ship. Apply: jobs@delta.com',
      applicationEmail: null,
    });
    expect(jobs[1]).toMatchObject({ company: 'Eta & Co', countries: ['CA', 'US'], location: 'Canada, USA' });
  });

  it('expands only its own area names', () => {
    expect(parseGeo('APAC').countries).not.toContain('LK');
    expect(parseGeo('Europe').countries).toContain('DE');
    expect(parseGeo('UAE,  UK')).toMatchObject({ countries: ['AE', 'GB'], worldwide: false });
    expect(parseGeo('Atlantis')).toMatchObject({ countries: [], worldwide: false, location: 'Atlantis' });
  });

  it('reports closed jobs but not unknown ones', async () => {
    respond('{"jobs":[{"id":1,"status":"active"},{"id":2,"status":"closed"},{"id":3,"status":"unknown"}]}');
    expect(await fetchClosedJobicyIds(['1', '2', '3'], new AbortController().signal)).toEqual(['2']);
  });
});

describe('source failures', () => {
  const code = async (promise: Promise<unknown>) =>
    promise.then(() => null, error => (error instanceof SourceError ? error.code : 'unexpected'));

  it('reports a changed format instead of an empty result', async () => {
    for (const source of JOB_SOURCES) {
      respond('{"unexpected":true}');
      expect(await code(load(source))).toBe('bad_data');
    }
    respond('[{"nothing":1}]');
    expect(await code(load(itpro))).toBe('bad_data');
  });

  it('reads how long a rate limit lasts', async () => {
    respond('', { status: 429, headers: { 'retry-after': '120' } });
    const error = await load(itpro).catch(reason => reason);
    expect(error).toMatchObject({ code: 'rate_limited', retryAfterMs: 120_000 });
    expect(parseRetryAfter(null)).toBe(300_000);
    expect(parseRetryAfter('nonsense')).toBe(300_000);
    expect(parseRetryAfter('999999999')).toBe(86_400_000);
  });

  it('reports timeouts, network errors and other statuses', async () => {
    respond('', { status: 500 });
    expect(await code(load(itpro))).toBe('http_error');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('failed')));
    expect(await code(load(itpro))).toBe('network');
    const aborted = AbortSignal.abort();
    expect(await code(fetchJson('https://itpro.lk/', aborted))).toBe('timeout');
  });
});

describe('region rules', () => {
  const job = (countries: string[], worldwide = false) => ({ countries, worldwide });
  const germany = { region: 'GLOBAL', globalScope: 'countries', countries: ['DE'] } as const;

  it('keeps Sri Lankan and worldwide jobs for Sri Lanka', () => {
    const lk = { region: 'LK', globalScope: 'anywhere', countries: [] } as const;
    expect(matchesRegion(job(['LK']), { ...lk, countries: [] })).toBe(true);
    expect(matchesRegion(job([], true), { ...lk, countries: [] })).toBe(true);
    expect(matchesRegion(job(['DE']), { ...lk, countries: [] })).toBe(false);
    expect(matchesRegion(job([]), { ...lk, countries: [] })).toBe(false);
  });

  it('respects chosen countries and Anywhere', () => {
    expect(matchesRegion(job(['DE', 'FR']), { ...germany, countries: ['DE'] })).toBe(true);
    expect(matchesRegion(job(['FR']), { ...germany, countries: ['DE'] })).toBe(false);
    const anywhere = { region: 'GLOBAL' as const, globalScope: 'anywhere' as const, countries: [] };
    expect(matchesRegion(job([], true), anywhere)).toBe(true);
    expect(matchesRegion(job(['US']), anywhere)).toBe(false);
  });

  it('uses Sri Lankan sites only for Sri Lanka', () => {
    expect(sourcesForRegion('GLOBAL').map(source => source.id)).toEqual(['himalayas', 'jobicy']);
    expect(sourcesForRegion('LK')).toHaveLength(4);
  });

  it('applies location, remote and type filters', () => {
    const filters = { location: 'colombo', remoteOnly: false, jobTypes: [] };
    const office = { location: 'Colombo, Sri Lanka', isRemote: false, jobType: 'full-time' as const };
    expect(matchesFilters(office, filters)).toBe(true);
    expect(matchesFilters({ ...office, location: 'Kandy, Sri Lanka' }, filters)).toBe(false);
    expect(matchesFilters({ ...office, location: 'Island-wide, Sri Lanka' }, filters)).toBe(true);
    expect(matchesFilters({ ...office, location: 'Remote', isRemote: true }, filters)).toBe(true);
    expect(matchesFilters(office, { ...filters, remoteOnly: true })).toBe(false);
    expect(matchesFilters(office, { ...filters, jobTypes: ['internship'] })).toBe(false);
    expect(matchesFilters({ ...office, jobType: null }, { ...filters, jobTypes: ['internship'] })).toBe(true);
  });

  it('recognises country names used by the sources', () => {
    expect(['Sri Lanka', 'USA', 'UK', 'Türkiye', 'Hong Kong', 'Czechia', 'South Korea', 'Vietnam'].map(countryCode)).toEqual(
      ['LK', 'US', 'GB', 'TR', 'HK', 'CZ', 'KR', 'VN']
    );
  });
});

describe('link-out sites', () => {
  const lk = search();

  it('encodes the title and marks sites that open a home page', () => {
    const links = buildLinkOuts('C++ & C# Developer', lk);
    const byId = Object.fromEntries(links.map(link => [link.id, link]));
    expect(new URL(byId.dreamjobs.url).searchParams.get('q')).toBe('C++ & C# Developer');
    expect(new URL(byId.linkedin.url).searchParams.get('location')).toBe('Sri Lanka');
    expect(links.filter(link => !link.prefilled).map(link => link.id)).toEqual(['topjobs', 'rooster', 'jobster']);
    expect(links.every(link => new URL(link.url).protocol === 'https:')).toBe(true);
  });

  it('follows the region and the switches', () => {
    const global = { region: 'GLOBAL', globalScope: 'countries', countries: ['DE'] } as const;
    const links = buildLinkOuts('Engineer', { ...global, countries: ['DE'] });
    expect(links.map(link => link.id)).toEqual(['linkedin']);
    expect(new URL(links[0].url).searchParams.get('location')).toBe('Germany');
    expect(buildLinkOuts('Engineer', lk, ['ikman']).map(link => link.id)).toEqual(['ikman']);
  });

  it('has no adapter, so the server cannot contact these sites', () => {
    const sources = JOB_SOURCES.map(source => new URL(source.homepage).hostname);
    LINK_OUT_SITES.forEach(site => expect(sources).not.toContain(new URL(site.homepage).hostname));
  });
});
