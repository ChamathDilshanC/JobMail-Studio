import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { runDueUsers } = vi.hoisted(() => ({ runDueUsers: vi.fn() }));
vi.mock('@/lib/mongodb', () => ({ default: Promise.resolve({ db: () => ({}) }) }));
vi.mock('@/lib/jobs/scheduler', () => ({ runDueUsers }));
import { GET, POST } from '@/app/api/cron/job-matches/route';

const call = (authorization?: string) =>
  new NextRequest('http://localhost/api/cron/job-matches', {
    headers: authorization ? { authorization } : {},
  });

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe('/api/cron/job-matches', () => {
  it('refuses a missing or wrong secret', async () => {
    vi.stubEnv('CRON_SECRET', 'test-secret');
    expect((await GET(call())).status).toBe(401);
    expect((await POST(call('Bearer wrong'))).status).toBe(401);
    expect(runDueUsers).not.toHaveBeenCalled();
  });

  it('refuses everything when no secret is configured', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.stubEnv('CRON_SECRET', '');
    expect((await GET(call('Bearer '))).status).toBe(401);
    expect((await GET(call('Bearer undefined'))).status).toBe(401);
    expect(runDueUsers).not.toHaveBeenCalled();
    log.mockRestore();
  });

  it('returns the summary for GET and POST', async () => {
    vi.stubEnv('CRON_SECRET', 'test-secret');
    const summary = { claimed: 1, succeeded: 1, failed: 0, deferred: 0 };
    runDueUsers.mockResolvedValue(summary);
    for (const handler of [GET, POST]) {
      const response = await handler(call('Bearer test-secret'));
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual(summary);
    }
  });

  it('hides error details', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.stubEnv('CRON_SECRET', 'test-secret');
    runDueUsers.mockRejectedValue(new Error('private detail'));
    const response = await GET(call('Bearer test-secret'));
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain('private');
    expect(JSON.stringify(log.mock.calls)).not.toContain('private');
    log.mockRestore();
  });
});
