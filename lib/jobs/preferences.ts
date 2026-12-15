import { createHash } from 'crypto';
import type { z } from 'zod';
import type { JobCollections } from './collections';
import { titleKey } from './matchTitle';
import { computeNextRunAt } from './nextRun';
import type { preferencesSchema } from './schemas';
import type { JobPreferencesDoc } from './types';

type ValidPreferences = z.output<typeof preferencesSchema>;

export function defaultPreferences(
  user: { id: string; email: string },
  now = new Date()
): JobPreferencesDoc {
  return {
    userId: user.id,
    titles: [],
    region: 'LK',
    globalScope: 'anywhere',
    countries: [],
    filters: { location: '', remoteOnly: false, jobTypes: [] },
    resultLimit: 10,
    enabled: false,
    runAtLocal: '08:00',
    timeZone: 'Asia/Colombo',
    nextRunAt: null,
    lastScheduledRunAt: null,
    lastManualRunAt: null,
    lease: null,
    attempts: 0,
    ticks: 0,
    retryAt: null,
    lastError: null,
    digestEnabled: false,
    digestEmail: user.email,
    createdAt: now,
    updatedAt: now,
  };
}

const toTitle = (label: string) => {
  const normalized = titleKey(label);
  return {
    id: createHash('sha256').update(normalized).digest('hex').slice(0, 12),
    label,
    normalized,
  };
};

export async function savePreferences(
  preferences: JobCollections['preferences'],
  user: { id: string; email: string },
  input: ValidPreferences,
  now = new Date()
): Promise<JobPreferencesDoc> {
  const existing = await preferences.findOne({ userId: user.id });
  const base = existing ?? defaultPreferences(user, now);
  const { titles, ...settings } = input;
  // Today's run may be due or half finished. Saving must not cancel it.
  const pending =
    base.enabled && base.nextRunAt && base.nextRunAt.getTime() <= now.getTime()
      ? base.nextRunAt
      : null;

  const update = {
    ...settings,
    titles: titles.map(toTitle),
    nextRunAt: input.enabled
      ? (pending ??
        computeNextRunAt({
          runAtLocal: input.runAtLocal,
          timeZone: input.timeZone,
          now,
          lastScheduledRunAt: base.lastScheduledRunAt,
        }))
      : null,
    digestEmail: user.email,
    attempts: 0,
    ticks: 0,
    retryAt: null,
    lastError: null,
    updatedAt: now,
  };
  const { createdAt, lastScheduledRunAt, lastManualRunAt, lease } = base;
  const saved = await preferences.findOneAndUpdate(
    { userId: user.id },
    { $set: update, $setOnInsert: { createdAt, lastScheduledRunAt, lastManualRunAt, lease } },
    { upsert: true, returnDocument: 'after' }
  );
  if (!saved) throw new Error('Preferences were not saved');
  return saved;
}

/** What the browser may see. Lease and retry details stay on the server. */
export function toPreferencesResponse(doc: JobPreferencesDoc) {
  return {
    titles: doc.titles.map(title => title.label),
    region: doc.region,
    globalScope: doc.globalScope,
    countries: doc.countries,
    filters: doc.filters,
    resultLimit: doc.resultLimit,
    enabled: doc.enabled,
    runAtLocal: doc.runAtLocal,
    timeZone: doc.timeZone,
    digestEnabled: doc.digestEnabled,
    digestEmail: doc.digestEmail,
    nextRunAt: doc.nextRunAt?.toISOString() ?? null,
    lastManualRunAt: doc.lastManualRunAt?.toISOString() ?? null,
    lastError: doc.lastError,
    retryAt: doc.lastError ? (doc.retryAt?.toISOString() ?? null) : null,
  };
}

export type PreferencesResponse = ReturnType<typeof toPreferencesResponse>;
