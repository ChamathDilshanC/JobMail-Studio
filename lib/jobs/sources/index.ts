import type { JobCollections } from '../collections';
import type { JobSourceId, Region } from '../types';
import { himalayas } from './himalayas';
import { internlk } from './internlk';
import { itpro } from './itpro';
import { jobicy } from './jobicy';
import type { JobSource } from './types';

export const JOB_SOURCES: JobSource[] = [itpro, internlk, himalayas, jobicy];

export const sourceById = (id: JobSourceId): JobSource | undefined =>
  JOB_SOURCES.find(source => source.id === id);

/** Sri Lanka also uses global sources, limited to jobs open to Sri Lanka. */
export const sourcesForRegion = (region: Region, sources = JOB_SOURCES): JobSource[] =>
  region === 'LK' ? sources : sources.filter(source => source.region === 'GLOBAL');

/**
 * Read the switches. Missing documents are created with the defaults from the
 * code, and a switch changed in the database is never overwritten.
 */
export async function loadSwitches(
  collection: JobCollections['sources'],
  defaults: { id: string; enabledByDefault: boolean }[]
): Promise<Map<string, boolean>> {
  const read = async () =>
    new Map((await collection.find({}).toArray()).map(doc => [doc._id, doc.enabled]));
  const switches = await read();
  const missing = defaults.filter(item => !switches.has(item.id));
  if (missing.length === 0) return switches;

  await Promise.all(
    missing.map(item =>
      collection.updateOne(
        { _id: item.id },
        {
          $setOnInsert: {
            enabled: item.enabledByDefault,
            reason: item.enabledByDefault ? null : 'Off by default',
            nextRequestAt: new Date(0),
            updatedAt: new Date(),
          },
        },
        { upsert: true }
      )
    )
  );
  return read();
}
