import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { getToken, send } = vi.hoisted(() => ({ getToken: vi.fn(), send: vi.fn() }));
vi.mock('@/lib/googleAuth', () => ({ getValidAccessTokenForUser: getToken }));
vi.mock('@/lib/sendGmail', () => ({ sendGmailMessage: send }));

import { ensureJobIndexes, jobCollections, type JobCollections } from '@/lib/jobs/collections';
import { buildDigest, sendDigest } from '@/lib/jobs/digest';
import { runDueUsers, runManually } from '@/lib/jobs/scheduler';
import type { JobPosting } from '@/lib/jobs/types';
import { addUser, fakeClock, fakeSource, job, MINUTE } from './helpers';
import { startMongo } from './mongo';

let mongo: Awaited<ReturnType<typeof startMongo>>;
let db: JobCollections;
beforeAll(async () => {
  mongo = await startMongo();
  await ensureJobIndexes(mongo.db);
  db = jobCollections(mongo.db);
}, 60_000);
afterAll(() => mongo?.stop());
beforeEach(async () => {
  getToken.mockReset().mockResolvedValue('token');
  send.mockReset().mockResolvedValue({});
  await mongo.clear();
});

const options = (jobs = [job(), job()], clock = fakeClock()) => ({
  ...clock,
  sources: [fakeSource([jobs]).source],
  sendDigest,
});

describe('daily digest', () => {
  it('is off by default', async () => {
    await addUser(mongo.db, 'u1');
    await runDueUsers(mongo.db, options());
    expect(send).not.toHaveBeenCalled();
  });

  it('sends one email to the user’s own address', async () => {
    await addUser(mongo.db, 'u1', { digestEnabled: true });
    const clock = fakeClock();
    await runDueUsers(mongo.db, options([job(), job()], clock));
    await Promise.all([
      sendDigest(mongo.db, { userId: 'u1', digestEmail: 'u1@example.com' }, '2026-12-16'),
      sendDigest(mongo.db, { userId: 'u1', digestEmail: 'u1@example.com' }, '2026-12-16'),
    ]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toMatchObject({
      to: 'u1@example.com',
      subject: '2 new job matches',
    });
    expect((await db.runs.findOne())?.digest).toBe('sent');
  });

  it('is not sent without new matches or after a manual run', async () => {
    await addUser(mongo.db, 'u1', { digestEnabled: true });
    await runDueUsers(mongo.db, options([]));
    await runManually(mongo.db, 'u1', options([job()], fakeClock(Date.now() + MINUTE)));
    expect(send).not.toHaveBeenCalled();
  });

  it('keeps the run successful when Gmail fails or needs a new sign-in', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await addUser(mongo.db, 'u1', { digestEnabled: true });
    await addUser(mongo.db, 'u2', { digestEnabled: true });
    getToken.mockImplementation(async (userId: string) => (userId === 'u1' ? null : 'token'));
    send.mockRejectedValue(new Error('private detail'));
    const result = await runDueUsers(mongo.db, options());
    expect(result).toMatchObject({ succeeded: 2, failed: 0 });
    expect(await db.runs.findOne({ userId: 'u1' })).toMatchObject({
      status: 'success',
      digest: 'reconnect',
    });
    expect(await db.runs.findOne({ userId: 'u2' })).toMatchObject({
      status: 'success',
      digest: 'failed',
    });
    expect(JSON.stringify(log.mock.calls)).not.toContain('private');
    log.mockRestore();
  });

  it('credits every source with a link and escapes job text', () => {
    const posting = (id: JobPosting['id'], url: string, location: string): JobPosting => ({
      id,
      jobId: '1',
      url,
      location,
      closesAt: null,
      closedAt: null,
      firstSeenAt: new Date(),
      checkedAt: new Date(),
    });
    const { subject, bodyHtml } = buildDigest(
      [
        {
          title: '<img src=x onerror=alert(1)> Engineer',
          company: 'A & B "Ltd"',
          sources: [
            posting('jobicy', 'https://jobicy.com/jobs/1?a=1&b=2', 'Germany'),
            posting('itpro', 'https://itpro.lk/job/2/', 'Kandy, Sri Lanka'),
          ],
        },
      ],
      'https://www.example.com'
    );
    expect(subject).toBe('1 new job match');
    expect(bodyHtml).not.toContain('<img');
    expect(bodyHtml).toContain('A &amp; B &quot;Ltd&quot;');
    expect(bodyHtml).toContain(
      '<a href="https://jobicy.com/jobs/1?a=1&amp;b=2">Jobicy, Remote: Germany</a>'
    );
    expect(bodyHtml).toContain('>ITPro.lk, Kandy, Sri Lanka</a>');
    expect(bodyHtml).toContain('href="https://www.example.com/job-matches"');
  });
});
