import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { jobCollections, type JobCollections } from '@/lib/jobs/collections';
import { JOB_SOURCES, loadSwitches } from '@/lib/jobs/sources';
import { startMongo } from './mongo';

let mongo: Awaited<ReturnType<typeof startMongo>>;
let sources: JobCollections['sources'];

beforeAll(async () => {
  mongo = await startMongo();
  sources = jobCollections(mongo.db).sources;
}, 60_000);
afterAll(() => mongo?.stop());
beforeEach(() => mongo.clear());

describe('source switches', () => {
  it('creates missing switches, with Intern.lk off', async () => {
    const switches = await loadSwitches(sources, JOB_SOURCES);
    expect(Object.fromEntries(Array.from(switches))).toEqual({
      itpro: true,
      internlk: false,
      himalayas: true,
      jobicy: true,
    });
  });

  it('never overwrites a switch changed in the database', async () => {
    await loadSwitches(sources, JOB_SOURCES);
    await sources.updateOne({ _id: 'itpro' }, { $set: { enabled: false, reason: 'Paused' } });
    await sources.updateOne({ _id: 'internlk' }, { $set: { enabled: true } });
    const switches = await loadSwitches(sources, JOB_SOURCES);
    expect(switches.get('itpro')).toBe(false);
    expect(switches.get('internlk')).toBe(true);
    expect((await sources.findOne({ _id: 'itpro' }))?.reason).toBe('Paused');
  });

  it('can be loaded by two runs at once', async () => {
    const [first, second] = await Promise.all([
      loadSwitches(sources, JOB_SOURCES),
      loadSwitches(sources, JOB_SOURCES),
    ]);
    expect(first).toEqual(second);
    expect(await sources.countDocuments()).toBe(4);
  });
});
