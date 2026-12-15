import type { Db } from 'mongodb';
import type {
  JobCacheDoc,
  JobMatchDoc,
  JobMatchRunDoc,
  JobPreferencesDoc,
  JobSourceDoc,
} from './types';

export const DATABASE = 'job_email_generator';

export const JOB_COLLECTIONS = {
  preferences: 'job_preferences',
  sources: 'job_sources',
  cache: 'job_cache',
  runs: 'job_match_runs',
  matches: 'job_matches',
} as const;

const DAY_MS = 24 * 60 * 60 * 1000;
export const CACHE_TTL_MS = 36 * 60 * 60 * 1000;
export const RUN_TTL_MS = 30 * DAY_MS;
export const MATCH_TTL_MS = 90 * DAY_MS;

export function jobCollections(db: Db) {
  return {
    preferences: db.collection<JobPreferencesDoc>(JOB_COLLECTIONS.preferences),
    sources: db.collection<JobSourceDoc>(JOB_COLLECTIONS.sources),
    cache: db.collection<JobCacheDoc>(JOB_COLLECTIONS.cache),
    runs: db.collection<JobMatchRunDoc>(JOB_COLLECTIONS.runs),
    matches: db.collection<JobMatchDoc>(JOB_COLLECTIONS.matches),
  };
}

export type JobCollections = ReturnType<typeof jobCollections>;

let indexes: Promise<unknown> | null = null;

/**
 * Create the indexes once per server instance. The unique ones prevent double
 * runs and repeated matches, so unlike optional indexes a failure is thrown.
 */
export function ensureJobIndexes(db: Db): Promise<unknown> {
  if (!indexes) {
    const { preferences, cache, runs, matches } = jobCollections(db);
    indexes = Promise.all([
      preferences.createIndex({ userId: 1 }, { unique: true }),
      preferences.createIndex({ enabled: 1, nextRunAt: 1 }),
      cache.createIndex({ key: 1 }, { unique: true }),
      cache.createIndex({ expireAt: 1 }, { expireAfterSeconds: 0 }),
      runs.createIndex({ userId: 1, runKey: 1 }, { unique: true }),
      runs.createIndex({ userId: 1, startedAt: -1 }),
      runs.createIndex({ expireAt: 1 }, { expireAfterSeconds: 0 }),
      matches.createIndex({ userId: 1, jobHash: 1 }, { unique: true }),
      matches.createIndex({ userId: 1, createdAt: -1 }),
      matches.createIndex({ userId: 1, status: 1, createdAt: -1 }),
      matches.createIndex({ userId: 1, urlKeys: 1 }),
      matches.createIndex({ 'sources.id': 1, 'sources.checkedAt': 1 }),
      matches.createIndex({ expireAt: 1 }, { expireAfterSeconds: 0 }),
    ]).catch(error => {
      indexes = null;
      throw error;
    });
  }
  return indexes;
}
