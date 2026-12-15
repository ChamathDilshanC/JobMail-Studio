import type { z } from 'zod';
import { extractApplicationEmail } from '../applicationEmail';
import { DESCRIPTION_LENGTH, htmlToText, toExcerpt, truncate } from '../text';
import type { JobType, NormalizedJob, Salary } from '../types';
import { SourceError } from './http';

/**
 * Convert each raw item, dropping the ones that do not fit the schema. If none
 * fit, the source has changed its format, which is reported as a failure.
 */
export function parseItems<T>(
  items: unknown,
  schema: z.ZodType<T>,
  convert: (item: T) => NormalizedJob | null
): NormalizedJob[] {
  if (!Array.isArray(items)) throw new SourceError('bad_data');
  const jobs = items.flatMap(item => {
    const parsed = schema.safeParse(item);
    const job = parsed.success ? convert(parsed.data) : null;
    return job ? [job] : [];
  });
  if (items.length > 0 && jobs.length === 0) throw new SourceError('bad_data');
  return jobs;
}

/** Text fields shared by every source. The address is read only if allowed. */
export function describeJob(html: string | null | undefined, allowsEmailApply: boolean) {
  const text = htmlToText(html);
  const email = allowsEmailApply ? extractApplicationEmail(text) : null;
  return {
    excerpt: toExcerpt(text),
    applicationEmail: email?.address ?? null,
    emailIsPersonal: email?.isPersonal ?? false,
    description: email ? truncate(text, DESCRIPTION_LENGTH) : null,
  };
}

export function toJobType(value: string | null | undefined): JobType | null {
  const text = (value ?? '').toLowerCase().replace(/[^a-z]+/g, ' ').trim();
  if (/^full time/.test(text)) return 'full-time';
  if (/^part time/.test(text)) return 'part-time';
  if (/^intern/.test(text)) return 'internship';
  if (/^(contract|freelance)/.test(text)) return 'contract';
  if (/^temp/.test(text)) return 'temporary';
  return null;
}

const PERIODS: Record<string, Salary['period']> = {
  hourly: 'hour',
  daily: 'day',
  weekly: 'week',
  fortnightly: 'fortnight',
  monthly: 'month',
  yearly: 'year',
  annual: 'year',
  annually: 'year',
};

export function toSalary(
  min: number | null | undefined,
  max: number | null | undefined,
  currency: string | null | undefined,
  period: string | null | undefined
): Salary | null {
  const low = min && min > 0 ? min : null;
  const high = max && max > 0 ? max : null;
  const unit = PERIODS[(period ?? '').toLowerCase()];
  if ((!low && !high) || !unit || !/^[A-Z]{3}$/.test(currency ?? '')) return null;
  return { min: low, max: high, currency: currency as string, period: unit };
}

export function toDate(value: string | number | null | undefined): Date | null {
  if (value === null || value === undefined || value === '') return null;
  const date = new Date(typeof value === 'number' ? value * 1000 : value);
  return Number.isNaN(date.getTime()) ? null : date;
}
