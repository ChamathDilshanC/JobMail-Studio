import { createSessionToken, SESSION_COOKIE } from '@/lib/session';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { db, getToken } = vi.hoisted(() => {
  const collection = {
    createIndex: vi.fn(),
    findOne: vi.fn(),
    updateOne: vi.fn(),
    deleteOne: vi.fn(),
    deleteMany: vi.fn(),
    insertOne: vi.fn(),
    countDocuments: vi.fn(),
    find: vi.fn(),
  };
  return { db: collection, getToken: vi.fn() };
});

vi.mock('@/lib/mongodb', () => ({
  default: Promise.resolve({ db: () => ({ collection: () => db }) }),
}));
vi.mock('@/lib/googleAuth', () => ({
  getValidAccessTokenForUser: getToken,
  hasStoredRefreshToken: vi.fn().mockResolvedValue(true),
}));
vi.mock('@/lib/coverLetterAi', () => ({ generateCoverLetter: vi.fn() }));
vi.mock('@/lib/personalizedEmailAi', () => ({ generatePersonalizedEmail: vi.fn() }));

import * as coverGenerate from '@/app/api/cover-letter/generate/route';
import * as cover from '@/app/api/cover-letter/route';
import * as emailGenerate from '@/app/api/email/generate/route';
import * as history from '@/app/api/email-history/route';
import * as refresh from '@/app/api/auth/google/refresh/route';
import * as status from '@/app/api/auth/google/status/route';
import * as session from '@/app/api/auth/session/route';
import * as scheduled from '@/app/api/scheduled-emails/route';

const A = { id: 'user-a', email: 'a@example.com' };
const ID = '0123456789abcdef01234567';

function call(
  method: string,
  path: string,
  { as, body }: { as?: typeof A; body?: unknown } = {}
) {
  return new NextRequest(`http://localhost${path}`, {
    method,
    headers: as ? { cookie: `${SESSION_COOKIE}=${createSessionToken(as)}` } : {},
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

type Handler = (request: NextRequest) => Promise<Response>;
// [name, handler, method, path builder, body builder]
const routes: [string, Handler, string, (u: string) => string, ((u: string) => object)?][] = [
  ['status GET', status.GET, 'GET', u => `/api/auth/google/status?userId=${u}`],
  ['scheduled GET', scheduled.GET, 'GET', u => `/api/scheduled-emails?userId=${u}`],
  ['scheduled POST', scheduled.POST, 'POST', () => '/api/scheduled-emails', u => ({ userId: u })],
  ['scheduled PATCH', scheduled.PATCH, 'PATCH', u => `/api/scheduled-emails?id=${ID}&userId=${u}`, () => ({ status: 'cancelled' })],
  ['scheduled DELETE', scheduled.DELETE, 'DELETE', u => `/api/scheduled-emails?id=${ID}&userId=${u}`],
  ['history GET', history.GET, 'GET', u => `/api/email-history?userId=${u}`],
  ['history POST', history.POST, 'POST', () => '/api/email-history', u => ({ userId: u })],
  ['history DELETE', history.DELETE, 'DELETE', u => `/api/email-history?userId=${u}&emailId=${ID}`],
  ['cover GET', cover.GET, 'GET', u => `/api/cover-letter?userId=${u}`],
  ['cover POST', cover.POST, 'POST', () => '/api/cover-letter', u => ({ userId: u })],
  ['cover DELETE', cover.DELETE, 'DELETE', u => `/api/cover-letter?userId=${u}&id=x`],
  ['cover generate', coverGenerate.POST, 'POST', () => '/api/cover-letter/generate', u => ({ userId: u })],
  ['email generate', emailGenerate.POST, 'POST', () => '/api/email/generate', u => ({ userId: u })],
];

describe('route ownership', () => {
  beforeEach(() => {
    vi.stubEnv('TOKEN_ENCRYPTION_KEY', 'test-secret');
    vi.clearAllMocks();
  });

  it.each(routes)('%s requires a session', async (_n, handler, method, path, body) => {
    const response = await handler(call(method, path(A.id), { body: body?.(A.id) }));
    expect(response.status).toBe(401);
  });

  it.each(routes)('%s rejects another user', async (_n, handler, method, path, body) => {
    const response = await handler(
      call(method, path('user-b'), { as: A, body: body?.('user-b') })
    );
    expect(response.status).toBe(403);
    for (const operation of Object.values(db)) expect(operation).not.toHaveBeenCalled();
  });

  it('refresh requires a session and ignores any client-supplied ID', async () => {
    getToken.mockResolvedValue('fresh-token');
    const path = '/api/auth/google/refresh';
    const anonymous = await refresh.POST(call('POST', path, { body: { userId: A.id } }));
    expect(anonymous.status).toBe(401);
    expect(getToken).not.toHaveBeenCalled();

    const signedIn = await refresh.POST(
      call('POST', path, { as: A, body: { userId: 'user-b' } })
    );
    expect(signedIn.status).toBe(200);
    expect(getToken).toHaveBeenCalledExactlyOnceWith(A.id);
  });

  it('history status updates are limited to the owner', async () => {
    const path = `/api/email-history?emailId=${ID}`;
    const body = { applicationStatus: 'offered' };
    expect((await history.PATCH(call('PATCH', path, { body }))).status).toBe(401);

    db.updateOne.mockResolvedValue({ matchedCount: 0 });
    expect((await history.PATCH(call('PATCH', path, { as: A, body }))).status).toBe(404);
    expect(db.updateOne.mock.calls[0][0]).toMatchObject({ userId: A.id });
  });

  it('reports and ends the session', async () => {
    expect((await session.GET(call('GET', '/api/auth/session'))).status).toBe(401);
    const active = await session.GET(call('GET', '/api/auth/session', { as: A }));
    expect(await active.json()).toEqual({ userId: A.id });
    const ended = await session.DELETE();
    expect(ended.headers.get('set-cookie')).toMatch(/jobmail_session=;.*Max-Age=0.*HttpOnly/i);
  });
});
