import { createHmac, scryptSync, timingSafeEqual } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';

/**
 * Server-side proof of who is signed in. The cookie is issued only after
 * Google confirms the sign-in (app/api/auth/google/exchange), is signed with a
 * server-only key, and is httpOnly so browser code cannot read or change it.
 * Same-origin requests send it automatically.
 */
export const SESSION_COOKIE = 'jobmail_session';

// Matches SESSION_MAX_AGE_MS in contexts/AuthContext.tsx.
export const SESSION_MAX_AGE_SECONDS = 48 * 60 * 60;

export interface SessionUser {
  id: string;
  email: string;
}

interface SessionPayload {
  sub: string;
  email: string;
  exp: number; // seconds since epoch
}

let cachedKey: { secret: string; key: Buffer } | null = null;

function getSigningKey(): Buffer {
  const secret = process.env.TOKEN_ENCRYPTION_KEY;
  if (!secret) {
    throw new Error('TOKEN_ENCRYPTION_KEY is not configured');
  }
  if (cachedKey?.secret !== secret) {
    // A distinct salt keeps this key separate from the refresh-token
    // encryption key derived from the same secret in lib/googleAuth.ts.
    cachedKey = { secret, key: scryptSync(secret, 'jobmail-session-signing', 32) };
  }
  return cachedKey.key;
}

function sign(encodedPayload: string): Buffer {
  return createHmac('sha256', getSigningKey()).update(encodedPayload).digest();
}

export function createSessionToken(user: SessionUser, now = Date.now()): string {
  const payload: SessionPayload = {
    sub: user.id,
    email: user.email,
    exp: Math.floor(now / 1000) + SESSION_MAX_AGE_SECONDS,
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${encoded}.${sign(encoded).toString('base64url')}`;
}

export function verifySessionToken(
  token: string | undefined | null,
  now = Date.now()
): SessionUser | null {
  if (!token) return null;
  const [encoded, signature, ...rest] = token.split('.');
  if (!encoded || !signature || rest.length > 0) return null;

  const expected = sign(encoded);
  const received = Buffer.from(signature, 'base64url');
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) {
    return null;
  }

  try {
    const payload = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8')
    ) as Partial<SessionPayload>;
    if (typeof payload.sub !== 'string' || !payload.sub) return null;
    if (typeof payload.email !== 'string' || !payload.email) return null;
    if (typeof payload.exp !== 'number' || payload.exp * 1000 <= now) return null;
    return { id: payload.sub, email: payload.email };
  } catch {
    return null;
  }
}

export function getSessionUser(request: NextRequest): SessionUser | null {
  return verifySessionToken(request.cookies.get(SESSION_COOKIE)?.value);
}

const cookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/',
};

export function setSessionCookie(response: NextResponse, user: SessionUser) {
  response.cookies.set(SESSION_COOKIE, createSessionToken(user), {
    ...cookieOptions,
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
}

export function clearSessionCookie(response: NextResponse) {
  response.cookies.set(SESSION_COOKIE, '', { ...cookieOptions, maxAge: 0 });
}

type OwnerResult =
  | { userId: string; response?: undefined }
  | { userId?: undefined; response: NextResponse };

/**
 * Resolve the owner for a data request from the session. Callers may still
 * send a `userId`, but it is only accepted when it matches the session.
 */
export function requireOwner(
  request: NextRequest,
  requestedUserId?: unknown
): OwnerResult {
  const user = getSessionUser(request);
  if (!user) {
    return {
      response: NextResponse.json(
        { error: 'Please sign in again.' },
        { status: 401 }
      ),
    };
  }
  if (requestedUserId && requestedUserId !== user.id) {
    return {
      response: NextResponse.json(
        { error: 'You can only access your own data.' },
        { status: 403 }
      ),
    };
  }
  return { userId: user.id };
}
