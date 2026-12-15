import { MongoMemoryServer } from 'mongodb-memory-server';
import { MongoClient, type Collection } from 'mongodb';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScheduledEmailDoc } from '@/lib/scheduledEmailProcessor';

const mocks = vi.hoisted(() => {
  let resolveClient: (client: unknown) => void = () => {};
  const clientPromise = new Promise(resolve => (resolveClient = resolve));
  return {
    clientPromise,
    resolveClient: (client: unknown) => resolveClient(client),
    getToken: vi.fn(),
    send: vi.fn(),
  };
});

vi.mock('@/lib/mongodb', () => ({ default: mocks.clientPromise }));
vi.mock('@/lib/googleAuth', () => ({ getValidAccessTokenForUser: mocks.getToken }));
vi.mock('@/lib/sendGmail', () => ({
  sendGmailMessage: mocks.send,
  withTrackingPixel: (body: string) => body,
}));

import { GET } from '@/app/api/cron/process-scheduled-emails/route';

let server: MongoMemoryServer;
let client: MongoClient;
let scheduled: Collection<ScheduledEmailDoc>;

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);
const email = (overrides: Partial<ScheduledEmailDoc> = {}): ScheduledEmailDoc => ({
  userId: 'user-a',
  to: 'hr@example.com',
  subject: 'Application',
  bodyHtml: '<p>Hello</p>',
  scheduledFor: minutesAgo(1),
  status: 'pending',
  ...overrides,
});
const tick = (secret = 'cron-secret') =>
  GET(
    new NextRequest('http://localhost/api/cron/process-scheduled-emails', {
      headers: { authorization: `Bearer ${secret}` },
    })
  );
const history = () => client.db('job_email_generator').collection('email_history');

beforeAll(async () => {
  server = await MongoMemoryServer.create();
  client = await new MongoClient(server.getUri()).connect();
  scheduled = client.db('job_email_generator').collection('scheduled_emails');
  mocks.resolveClient(client);
}, 180_000);

afterAll(async () => {
  await client?.close();
  await server?.stop();
});

beforeEach(async () => {
  vi.stubEnv('CRON_SECRET', 'cron-secret');
  vi.spyOn(console, 'error').mockImplementation(() => {});
  await Promise.all([scheduled.deleteMany({}), history().deleteMany({})]);
  mocks.getToken.mockReset().mockResolvedValue('token');
  mocks.send.mockReset().mockResolvedValue({ messageId: 'm' });
});

describe('scheduled email cron', () => {
  it('rejects a wrong or missing secret', async () => {
    expect((await tick('wrong')).status).toBe(401);
    vi.stubEnv('CRON_SECRET', '');
    expect((await tick('')).status).toBe(401);
  });

  it('sends due emails once and leaves future and cancelled ones alone', async () => {
    await scheduled.insertMany([
      email(),
      email({ scheduledFor: new Date(Date.now() + 60_000) }),
      email({ status: 'cancelled' }),
    ]);
    expect(await (await tick()).json()).toMatchObject({ checked: 1, sent: 1, failed: 0 });
    expect(await (await tick()).json()).toMatchObject({ checked: 0 });
    expect(mocks.send).toHaveBeenCalledTimes(1);
    expect(await history().countDocuments()).toBe(1);
  });

  it('sends each email once when calls overlap', async () => {
    await scheduled.insertMany(
      Array.from({ length: 10 }, (_, i) => email({ subject: `Email ${i}` }))
    );
    mocks.send.mockImplementation(() => new Promise(r => setTimeout(() => r({}), 20)));
    await Promise.all([tick(), tick(), tick(), tick()]);
    const subjects = mocks.send.mock.calls.map(([params]) => params.subject);
    expect(subjects).toHaveLength(10);
    expect(new Set(subjects).size).toBe(10);
    expect(await scheduled.countDocuments({ status: 'sent' })).toBe(10);
  });

  it('does not touch an email another call is sending', async () => {
    await scheduled.insertOne(
      email({ status: 'sending', claimId: 'other', claimedAt: minutesAgo(1) })
    );
    expect(await (await tick()).json()).toMatchObject({ checked: 0 });
  });

  it('retries a stale claim that never reached Gmail', async () => {
    await scheduled.insertOne(
      email({ status: 'sending', claimId: 'old', claimedAt: minutesAgo(10) })
    );
    expect(await (await tick()).json()).toMatchObject({ sent: 1 });
  });

  it('never resends when delivery is uncertain', async () => {
    await scheduled.insertOne(
      email({
        status: 'sending',
        claimId: 'old',
        claimedAt: minutesAgo(10),
        sendStartedAt: minutesAgo(10),
      })
    );
    await tick();
    expect(mocks.send).not.toHaveBeenCalled();
    expect(await scheduled.findOne()).toMatchObject({
      status: 'failed',
      error: 'delivery_unconfirmed',
    });
  });

  it('keeps going after one email fails', async () => {
    await scheduled.insertMany([
      email({ scheduledFor: minutesAgo(3), userId: 'expired' }),
      email({ scheduledFor: minutesAgo(2), subject: 'bad' }),
      email(),
    ]);
    mocks.getToken.mockImplementation(async id => (id === 'expired' ? null : 'token'));
    mocks.send.mockImplementation(async ({ subject }) => {
      if (subject === 'bad') throw new Error('Gmail rejected it');
      return {};
    });
    expect(await (await tick()).json()).toMatchObject({ checked: 3, sent: 1, failed: 2 });
    const errors = await scheduled.distinct('error');
    expect(errors.sort()).toEqual(['Gmail rejected it', 'auth_expired']);
  });

  it('keeps an email marked sent when saving history fails', async () => {
    await scheduled.insertOne(email());
    const db = client.db('job_email_generator');
    await history().drop().catch(() => {});
    await db.createCollection('email_history', {
      validator: { $jsonSchema: { required: ['impossible'] } },
    });
    await tick();
    await db.collection('email_history').drop();
    expect(await scheduled.findOne()).toMatchObject({ status: 'sent' });
  });
});
