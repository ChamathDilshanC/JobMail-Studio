import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ensureJobIndexes, jobCollections, type JobCollections } from '@/lib/jobs/collections';
import { savePreferences } from '@/lib/jobs/preferences';
import { firstIssue, matchListSchema, matchUpdateSchema, preferencesSchema } from '@/lib/jobs/schemas';
import { startMongo } from './mongo';

export const validInput = {
  titles: ['Software Engineer Intern', 'QA Engineer'],
  region: 'LK',
  globalScope: 'anywhere',
  countries: [] as string[],
  filters: { location: '', remoteOnly: false, jobTypes: [] as string[] },
  resultLimit: 15,
  enabled: true,
  runAtLocal: '08:00',
  timeZone: 'Asia/Colombo',
  digestEnabled: false,
};
const parse = (changes: Record<string, unknown> = {}) =>
  preferencesSchema.safeParse({ ...validInput, ...changes });

describe('preference validation', () => {
  it('cleans text', () => {
    expect(parse({ titles: ['  Data\n  Analyst '] }).data?.titles).toEqual(['Data Analyst']);
  });

  it.each([10, 15, 20])('accepts a limit of %i', resultLimit => {
    expect(parse({ resultLimit }).success).toBe(true);
  });

  it.each([0, 9, 11, 21, 100, '20', null])('rejects a limit of %s', resultLimit => {
    expect(parse({ resultLimit }).success).toBe(false);
  });

  it('limits and checks titles', () => {
    expect(parse({ titles: Array.from({ length: 11 }, (_, i) => `Role number ${i}`) }).success).toBe(false);
    expect(parse({ titles: ['x'] }).success).toBe(false);
    expect(parse({ titles: ['---'] }).success).toBe(false);
    expect(parse({ titles: ['x'.repeat(81)] }).success).toBe(false);
    expect(parse({ titles: ['QA Engineer', 'Quality Assurance Engineer'] }).success).toBe(false);
  });

  it('needs a title only when daily matches are on', () => {
    const result = parse({ titles: [] });
    expect(result.success ? '' : firstIssue(result.error)).toContain('at least one job title');
    expect(parse({ titles: [], enabled: false }).success).toBe(true);
  });

  it('checks countries for a Global search', () => {
    const global = { region: 'GLOBAL', globalScope: 'countries' };
    expect(parse({ ...global, countries: [] }).success).toBe(false);
    expect(parse({ ...global, countries: ['XX'] }).success).toBe(false);
    expect(parse({ ...global, countries: ['DE', 'FR', 'US', 'GB', 'SG', 'JP'] }).success).toBe(false);
    expect(parse({ ...global, countries: ['SG', 'DE', 'SG'] }).data?.countries).toEqual(['DE', 'SG']);
    expect(parse({ region: 'LK', countries: ['DE'] }).data?.countries).toEqual([]);
  });

  it('rejects bad times, zones and unknown fields', () => {
    expect(parse({ runAtLocal: '24:00' }).success).toBe(false);
    expect(parse({ timeZone: 'Mars/Base' }).success).toBe(false);
    expect(parse({ digestEmail: 'someone@else.com' }).success).toBe(false);
    expect(parse({ userId: 'other' }).success).toBe(false);
    expect(parse({ filters: { location: { $ne: '' }, remoteOnly: false, jobTypes: [] } }).success).toBe(false);
  });
});

describe('match requests', () => {
  it('accepts application details only for applied matches', () => {
    const emailHistoryId = 'a'.repeat(24);
    expect(matchUpdateSchema.safeParse({ status: 'applied', emailHistoryId, appliedVia: 'email' }).success).toBe(true);
    expect(matchUpdateSchema.safeParse({ status: 'viewed', emailHistoryId }).success).toBe(false);
    expect(matchUpdateSchema.safeParse({ status: 'deleted' }).success).toBe(false);
  });

  it('validates list parameters', () => {
    expect(matchListSchema.parse({}).limit).toBe(20);
    expect(matchListSchema.safeParse({ limit: '51' }).success).toBe(false);
    expect(matchListSchema.safeParse({ cursor: '{"$gt":""}' }).success).toBe(false);
  });
});

describe('saving preferences', () => {
  let mongo: Awaited<ReturnType<typeof startMongo>>;
  let jobs: JobCollections;
  const user = { id: 'user-a', email: 'a@example.com' };
  const input = () => preferencesSchema.parse(validInput);

  beforeAll(async () => {
    mongo = await startMongo();
    jobs = jobCollections(mongo.db);
    await ensureJobIndexes(mongo.db);
  }, 180_000);
  afterAll(() => mongo?.stop());
  beforeEach(() => mongo.clear());

  it('stores one document and computes the next run', async () => {
    const now = new Date('2026-12-16T00:00:00Z');
    const saved = await savePreferences(jobs.preferences, user, input(), now);
    expect(saved.nextRunAt?.toISOString()).toBe('2026-12-16T02:30:00.000Z');
    expect(saved.digestEmail).toBe('a@example.com');
    await savePreferences(jobs.preferences, user, { ...input(), enabled: false }, now);
    expect(await jobs.preferences.countDocuments()).toBe(1);
    expect((await jobs.preferences.findOne())?.nextRunAt).toBeNull();
  });

  it('does not allow a second run on the same local date', async () => {
    const now = new Date('2026-12-16T04:00:00Z');
    await savePreferences(jobs.preferences, user, input(), now);
    await jobs.preferences.updateOne({}, { $set: { lastScheduledRunAt: new Date('2026-12-16T02:30:00Z') } });
    const saved = await savePreferences(jobs.preferences, user, { ...input(), runAtLocal: '20:00' }, now);
    expect(saved.nextRunAt?.toISOString()).toBe('2026-12-17T14:30:00.000Z');
  });

  it('keeps a run that is already due', async () => {
    await savePreferences(jobs.preferences, user, input(), new Date('2026-12-16T00:00:00Z'));
    const saved = await savePreferences(
      jobs.preferences,
      user,
      { ...input(), runAtLocal: '20:00' },
      new Date('2026-12-16T02:31:00Z')
    );
    expect(saved.nextRunAt?.toISOString()).toBe('2026-12-16T02:30:00.000Z');
  });
});
