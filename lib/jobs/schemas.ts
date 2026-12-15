import { z } from 'zod';
import { titleKey } from './matchTitle';
import { isTimeZone } from './nextRun';
import { isCountryCode } from './places';
import { JOB_TYPES, MATCH_STATUSES, MAX_COUNTRIES, MAX_TITLES, RESULT_LIMITS } from './types';

const cleanText = (max: number) =>
  z
    .string()
    .transform(value => value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim())
    .pipe(z.string().max(max));

const titleSchema = cleanText(80).refine(
  value => value.length >= 2 && titleKey(value) !== '|',
  'Each job title needs 2 to 80 characters, including a letter or number.'
);

export const preferencesSchema = z
  .object({
    titles: z
      .array(titleSchema)
      .max(MAX_TITLES, `You can save up to ${MAX_TITLES} job titles.`)
      .refine(
        titles => new Set(titles.map(titleKey)).size === titles.length,
        'Two of your job titles mean the same thing. Remove one of them.'
      ),
    region: z.enum(['LK', 'GLOBAL']),
    globalScope: z.enum(['anywhere', 'countries']),
    countries: z
      .array(z.string().refine(isCountryCode, 'Choose countries from the list.'))
      .max(MAX_COUNTRIES, `You can choose up to ${MAX_COUNTRIES} countries.`)
      .transform(codes => Array.from(new Set(codes)).sort()),
    filters: z
      .object({
        location: cleanText(60),
        remoteOnly: z.boolean(),
        jobTypes: z
          .array(z.enum(JOB_TYPES))
          .transform(types => JOB_TYPES.filter(type => types.includes(type))),
      })
      .strict(),
    resultLimit: z
      .number()
      .refine((value): value is (typeof RESULT_LIMITS)[number] =>
        (RESULT_LIMITS as readonly number[]).includes(value), 'Choose 10, 15 or 20 results.'),
    enabled: z.boolean(),
    runAtLocal: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Choose a valid time.'),
    timeZone: z.string().max(64).refine(isTimeZone, 'Choose a valid time zone.'),
    digestEnabled: z.boolean(),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.enabled && value.titles.length === 0) {
      context.addIssue({
        code: 'custom',
        path: ['titles'],
        message: 'Add at least one job title before turning on daily matches.',
      });
    }
    if (
      value.region === 'GLOBAL' &&
      value.globalScope === 'countries' &&
      value.countries.length === 0
    ) {
      context.addIssue({
        code: 'custom',
        path: ['countries'],
        message: 'Choose at least one country, or select Anywhere.',
      });
    }
  })
  // Countries only mean something for a Global country search.
  .transform(value =>
    value.region === 'GLOBAL' && value.globalScope === 'countries'
      ? value
      : { ...value, countries: [] }
  );

export type PreferencesInput = z.input<typeof preferencesSchema>;

export const objectIdSchema = z.string().regex(/^[a-f0-9]{24}$/i, 'Invalid ID.');

export const matchUpdateSchema = z
  .object({
    status: z.enum(MATCH_STATUSES),
    emailHistoryId: objectIdSchema.optional(),
    appliedVia: z.enum(['email', 'site']).optional(),
  })
  .strict()
  .refine(
    value => value.status === 'applied' || (!value.emailHistoryId && !value.appliedVia),
    'Application details are only valid with the applied status.'
  );

export const matchListSchema = z.object({
  status: z.enum(MATCH_STATUSES).optional(),
  region: z.enum(['LK', 'GLOBAL']).optional(),
  runId: objectIdSchema.optional(),
  cursor: z
    .string()
    .regex(/^\d{1,15}_[a-f0-9]{24}$/i, 'Invalid cursor.')
    .optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const runListSchema = z.object({
  limit: z.coerce.number().int().min(1).max(30).default(10),
});

export const firstIssue = (error: z.ZodError): string =>
  error.issues[0]?.message ?? 'Invalid request.';
