import { CalendarDate, CalendarDateTime, parseAbsolute, Time, toZoned } from '@internationalized/date';

export interface NextRunInput {
  /** "HH:mm" in the user's own time zone. */
  runAtLocal: string;
  /** IANA name, such as "Asia/Colombo". */
  timeZone: string;
  now: Date;
  /** The time the last daily run was scheduled for, if there was one. */
  lastScheduledRunAt?: Date | null;
}

export function isTimeZone(value: string): boolean {
  if (!/^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+)*$/.test(value)) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

function localDate(date: Date, timeZone: string): CalendarDate {
  const zoned = parseAbsolute(date.toISOString(), timeZone);
  return new CalendarDate(zoned.year, zoned.month, zoned.day);
}

/** The local calendar date, such as "2026-12-16". One daily run per date. */
export function localDateKey(date: Date, timeZone: string): string {
  return localDate(date, timeZone).toString();
}

/**
 * The next daily run in UTC. "compatible" resolves clock changes: a skipped
 * time moves forward by the gap, and a repeated time uses its first occurrence.
 * A local date that already had its run is never used again.
 */
export function computeNextRunAt({
  runAtLocal,
  timeZone,
  now,
  lastScheduledRunAt,
}: NextRunInput): Date {
  const [hour, minute] = runAtLocal.split(':').map(Number);
  const time = new Time(hour, minute);
  const on = (date: CalendarDate) =>
    toZoned(
      new CalendarDateTime(date.year, date.month, date.day, time.hour, time.minute),
      timeZone,
      'compatible'
    ).toDate();

  let date = localDate(now, timeZone);
  if (lastScheduledRunAt) {
    const lastDate = localDate(lastScheduledRunAt, timeZone);
    if (lastDate.compare(date) >= 0) date = lastDate.add({ days: 1 });
  }
  while (on(date).getTime() <= now.getTime()) date = date.add({ days: 1 });
  return on(date);
}
