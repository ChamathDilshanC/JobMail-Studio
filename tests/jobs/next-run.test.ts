import { describe, expect, it } from 'vitest';
import { computeNextRunAt, isTimeZone, localDateKey } from '@/lib/jobs/nextRun';

const next = (runAtLocal: string, timeZone: string, now: string, last?: string) =>
  computeNextRunAt({
    runAtLocal,
    timeZone,
    now: new Date(now),
    lastScheduledRunAt: last ? new Date(last) : null,
  }).toISOString();

describe('computeNextRunAt', () => {
  it('uses the local time of the user', () => {
    expect(next('08:00', 'Asia/Colombo', '2026-12-16T00:00:00Z')).toBe('2026-12-16T02:30:00.000Z');
    expect(next('08:00', 'America/New_York', '2026-12-16T00:00:00Z')).toBe('2026-12-16T13:00:00.000Z');
  });

  it('moves to tomorrow once the time has passed', () => {
    expect(next('08:00', 'Asia/Colombo', '2026-12-16T02:30:00Z')).toBe('2026-12-17T02:30:00.000Z');
  });

  it('never uses a local date twice', () => {
    // Ran at 08:00 in Colombo, then the user chose 20:00 for the same day.
    expect(next('20:00', 'Asia/Colombo', '2026-12-16T04:00:00Z', '2026-12-16T02:30:00Z')).toBe(
      '2026-12-17T14:30:00.000Z'
    );
  });

  it('keeps the daily run when it was processed just after midnight', () => {
    // Scheduled for 23:55 on the 16th, processed at 00:02 on the 17th.
    expect(next('23:55', 'Asia/Colombo', '2026-12-16T18:32:00Z', '2026-12-16T18:25:00Z')).toBe(
      '2026-12-17T18:25:00.000Z'
    );
  });

  it('moves a time skipped by the clock change forward', () => {
    expect(next('02:30', 'America/New_York', '2027-03-14T05:30:00Z')).toBe('2027-03-14T07:30:00.000Z');
  });

  it('runs once, at the first occurrence, when a time happens twice', () => {
    expect(next('01:30', 'America/New_York', '2026-11-01T04:30:00Z')).toBe('2026-11-01T05:30:00.000Z');
    expect(next('01:30', 'America/New_York', '2026-11-01T05:30:00Z', '2026-11-01T05:30:00Z')).toBe(
      '2026-11-02T06:30:00.000Z'
    );
  });

  it('keeps the same local time across a clock change', () => {
    expect(next('08:00', 'Europe/London', '2027-03-27T12:00:00Z')).toBe('2027-03-28T07:00:00.000Z');
  });

  it('crosses the year and handles zones far from UTC', () => {
    expect(next('08:00', 'Pacific/Kiritimati', '2026-12-31T20:00:00Z')).toBe('2027-01-01T18:00:00.000Z');
  });
});

describe('time zones', () => {
  it('validates names', () => {
    expect(isTimeZone('Asia/Colombo')).toBe(true);
    expect(isTimeZone('UTC')).toBe(true);
    ['Mars/Base', '', '../etc', 'Asia/Colombo\n', '+05:30'].forEach(zone => expect(isTimeZone(zone)).toBe(false));
  });

  it('names the local date', () => {
    expect(localDateKey(new Date('2026-12-15T20:00:00Z'), 'Asia/Colombo')).toBe('2026-12-16');
  });
});
