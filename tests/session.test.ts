import {
  createSessionToken,
  SESSION_MAX_AGE_SECONDS,
  verifySessionToken,
} from '@/lib/session';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const user = { id: 'user-a', email: 'a@example.com' };
const now = Date.UTC(2026, 0, 1);

describe('session tokens', () => {
  beforeEach(() => vi.stubEnv('TOKEN_ENCRYPTION_KEY', 'test-secret'));

  it('round-trips the signed-in user', () => {
    expect(verifySessionToken(createSessionToken(user, now), now)).toEqual(user);
  });

  it('expires after the maximum age', () => {
    const token = createSessionToken(user, now);
    const end = now + SESSION_MAX_AGE_SECONDS * 1000;
    expect(verifySessionToken(token, end - 1000)).toEqual(user);
    expect(verifySessionToken(token, end)).toBeNull();
  });

  it('rejects a changed payload', () => {
    const signature = createSessionToken(user, now).split('.')[1];
    const payload = Buffer.from(
      JSON.stringify({ sub: 'user-b', email: 'b@example.com', exp: 9e9 })
    ).toString('base64url');
    expect(verifySessionToken(`${payload}.${signature}`, now)).toBeNull();
  });

  it('rejects a token signed with another key', () => {
    const token = createSessionToken(user, now);
    vi.stubEnv('TOKEN_ENCRYPTION_KEY', 'another-secret');
    expect(verifySessionToken(token, now)).toBeNull();
  });

  it.each([undefined, null, '', 'abc', 'a.b', 'a.b.c', '.'])(
    'rejects malformed value %s',
    value => expect(verifySessionToken(value, now)).toBeNull()
  );
});
