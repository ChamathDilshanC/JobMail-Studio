import { describe, expect, it } from 'vitest';
import {
  dayLabel,
  formatSalary,
  postingLocation,
  regionLabel,
  runNotice,
  uniqueLocations,
} from '@/lib/jobs/labels';
import { buildLinkOuts } from '@/lib/jobs/linkOuts';
import type { RunResponse } from '@/lib/jobs/matches';

const source = (label: string, errorCode?: string) => ({
  id: 'itpro' as const,
  label,
  status: 'ok' as const,
  requests: 1,
  cacheHits: 0,
  fetched: 0,
  matched: 0,
  stored: 0,
  ms: 1,
  errorCode,
});
const run = (change: Partial<RunResponse>): RunResponse => ({
  id: '1',
  trigger: 'scheduled',
  region: 'LK',
  countries: [],
  status: 'success',
  errorCode: null,
  startedAt: '2026-12-16T02:30:00.000Z',
  finishedAt: '2026-12-16T02:30:05.000Z',
  counts: { fetched: 0, matched: 0, merged: 0, alreadySeen: 0, stored: 0 },
  sources: [source('ITPro.lk')],
  digest: null,
  ...change,
});

describe('labels', () => {
  it('always says that Global means remote jobs', () => {
    expect(regionLabel({ region: 'LK', globalScope: 'anywhere', countries: [] })).toBe('Sri Lanka');
    expect(regionLabel({ region: 'GLOBAL', globalScope: 'anywhere', countries: [] })).toBe(
      'Global, remote jobs only'
    );
    expect(
      regionLabel({ region: 'GLOBAL', globalScope: 'countries', countries: ['DE', 'SG'] })
    ).toBe('Global, remote jobs only (Germany, Singapore)');
  });

  it('shows the status a source refused the request with', () => {
    const refused = { ...source('ITPro.lk', 'http_error'), httpStatus: 403 };
    expect(runNotice(run({ status: 'partial', sources: [refused] }), null)?.text).toBe(
      'ITPro.lk returned an error (HTTP 403). Results from the other sources are below.'
    );
  });

  it('shows each location once and marks remote sources', () => {
    const posting = (id: 'itpro' | 'jobicy', location: string) => ({
      source: id,
      label: id,
      url: 'https://example.com',
      location,
      isClosed: false,
    });
    expect(postingLocation(posting('jobicy', 'Germany'))).toBe('Remote: Germany');
    expect(
      uniqueLocations([
        posting('itpro', 'Colombo, Sri Lanka'),
        posting('itpro', 'Colombo, Sri Lanka'),
        posting('itpro', 'Kandy, Sri Lanka'),
      ])
    ).toEqual(['Colombo, Sri Lanka', 'Kandy, Sri Lanka']);
  });

  it('formats a salary with its currency and period', () => {
    expect(formatSalary({ min: 150000, max: 170000, currency: 'USD', period: 'year' })).toBe(
      'USD 150,000 to 170,000 per year'
    );
    expect(formatSalary({ min: null, max: 40, currency: 'EUR', period: 'hour' })).toBe(
      'EUR 40 per hour'
    );
  });

  it('names recent days', () => {
    const now = new Date(2026, 11, 16, 9);
    expect(dayLabel(new Date(2026, 11, 16, 0, 5).toISOString(), now)).toBe('Today');
    expect(dayLabel(new Date(2026, 11, 15, 23, 55).toISOString(), now)).toBe('Yesterday');
    expect(dayLabel(new Date(2026, 11, 2).toISOString(), now)).toBe('2 December 2026');
  });

  it('explains partial, waiting and failed runs, and is quiet after a good one', () => {
    expect(runNotice(run({}), null)).toBeNull();
    const partial = runNotice(
      run({ status: 'partial', sources: [source('ITPro.lk'), source('Jobicy', 'timeout')] }),
      null
    );
    expect(partial?.text).toContain('Jobicy did not respond in time');
    expect(partial?.text).not.toContain('ITPro.lk');
    expect(runNotice(run({ status: 'deferred' }), null)?.tone).toBe('info');
    const retry = runNotice(run({ status: 'deferred' }), '2026-12-16T02:40:00.000Z');
    expect(retry?.text).toContain('The next try is at about');
    expect(runNotice(run({ status: 'failed' }), null)?.text).toContain('next daily search');
  });
});

describe('link-outs', () => {
  it('never claims a search for sites that only open a home page', () => {
    const links = buildLinkOuts('C++ & C# Developer', {
      region: 'LK',
      globalScope: 'anywhere',
      countries: [],
    });
    const homeOnly = links.filter(link => !link.prefilled).map(link => link.id);
    expect(homeOnly).toEqual(['topjobs', 'rooster', 'jobster']);
    for (const link of links.filter(item => item.prefilled)) {
      expect(link.url).toContain('C%2B%2B%20%26%20C%23%20Developer');
    }
  });
});
