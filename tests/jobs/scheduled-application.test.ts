import { ObjectId, type MongoClient } from 'mongodb';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  let connect: (client: unknown) => void = () => undefined;
  const ready = new Promise(resolve => {
    connect = resolve;
  });
  return {
    ready,
    connect: (client: unknown) => connect(client),
    getToken: vi.fn(),
    send: vi.fn(),
  };
});
vi.mock('@/lib/mongodb', () => ({ default: mocks.ready as Promise<MongoClient> }));
vi.mock('@/lib/googleAuth', () => ({ getValidAccessTokenForUser: mocks.getToken }));
vi.mock('@/lib/sendGmail', () => ({
  sendGmailMessage: mocks.send,
  withTrackingPixel: (body: string) => body,
}));

import * as scheduled from '@/app/api/scheduled-emails/route';
import { processDueEmails } from '@/lib/scheduledEmailProcessor';
import { createSessionToken, SESSION_COOKIE } from '@/lib/session';
import { startMongo } from './mongo';

const A = { id: 'user-a', email: 'a@example.com' };
let mongo: Awaited<ReturnType<typeof startMongo>>;
beforeAll(async () => {
  vi.stubEnv('TOKEN_ENCRYPTION_KEY', 'test-secret');
  mongo = await startMongo();
  mocks.connect(mongo.client);
}, 60_000);
afterAll(() => mongo?.stop());
beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  mocks.getToken.mockReset().mockResolvedValue('token');
  mocks.send.mockReset().mockResolvedValue({ messageId: 'm' });
  await mongo.clear();
});

const matches = () => mongo.db.collection('job_matches');
const emails = () => mongo.db.collection('scheduled_emails');
async function addMatch(userId = A.id) {
  const { insertedId } = await matches().insertOne({
    userId,
    jobHash: new ObjectId().toString(),
    status: 'viewed',
    scheduledEmailId: null,
  });
  return insertedId.toString();
}
const call = (method: string, query = '', body?: unknown) =>
  new NextRequest(`http://localhost/api/scheduled-emails${query}`, {
    method,
    headers: { cookie: `${SESSION_COOKIE}=${createSessionToken(A)}` },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
async function schedule(jobMatchId: unknown): Promise<string> {
  const response = await scheduled.POST(
    call('POST', '', {
      to: 'jobs@example.com',
      subject: 'Application',
      bodyHtml: '<p>Hello</p>',
      scheduledFor: new Date(Date.now() + 60_000).toISOString(),
      jobMatchId,
    })
  );
  expect(response.status).toBe(200);
  return (await response.json()).id;
}
const makeDue = () =>
  emails().updateMany({}, { $set: { scheduledFor: new Date(Date.now() - 1000) } });

describe('scheduled application from a job match', () => {
  it('shows as scheduled, then as applied and linked to History once sent', async () => {
    const id = await schedule(await addMatch());
    expect(await matches().findOne()).toMatchObject({ status: 'viewed', scheduledEmailId: id });
    await makeDue();
    await processDueEmails(mongo.db, '');
    const history = await mongo.db.collection('email_history').findOne();
    expect(await matches().findOne()).toMatchObject({
      status: 'applied',
      appliedVia: 'email',
      scheduledEmailId: null,
      emailHistoryId: history?._id.toString(),
    });
  });

  it('opens the job again when the email fails, is cancelled or is deleted', async () => {
    const open = { status: 'viewed', scheduledEmailId: null };
    const matchId = await addMatch();

    await schedule(matchId);
    await makeDue();
    mocks.getToken.mockResolvedValue(null);
    await processDueEmails(mongo.db, '');
    expect(await matches().findOne()).toMatchObject(open);

    const cancelled = await schedule(matchId);
    await scheduled.PATCH(call('PATCH', `?id=${cancelled}`, { status: 'cancelled' }));
    expect(await matches().findOne()).toMatchObject(open);

    const deleted = await schedule(matchId);
    await scheduled.DELETE(call('DELETE', `?id=${deleted}`));
    expect(await matches().findOne()).toMatchObject(open);
  });

  it('opens the job again when delivery could not be confirmed', async () => {
    await schedule(await addMatch());
    const old = new Date(Date.now() - 10 * 60_000);
    await emails().updateMany(
      {},
      { $set: { status: 'sending', claimedAt: old, sendStartedAt: old } }
    );
    await processDueEmails(mongo.db, '');
    expect((await emails().findOne())?.status).toBe('failed');
    expect(await matches().findOne()).toMatchObject({ status: 'viewed', scheduledEmailId: null });
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it('still schedules the email but never links another user’s match', async () => {
    const other = await addMatch('user-b');
    for (const jobMatchId of [other, 'nope', { $ne: null }]) await schedule(jobMatchId);
    expect(await emails().countDocuments()).toBe(3);
    expect(await emails().countDocuments({ jobMatchId: { $exists: true } })).toBe(0);
    expect((await matches().findOne())?.scheduledEmailId).toBeNull();
  });
});
