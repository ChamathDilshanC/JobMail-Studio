import type { Db } from 'mongodb';
import { NextRequest, NextResponse } from 'next/server';
import clientPromise from '@/lib/mongodb';
import { getSessionUser, requireOwner, type SessionUser } from '@/lib/session';
import { DATABASE, ensureJobIndexes } from './collections';

export const badRequest = (error: string) => NextResponse.json({ error }, { status: 400 });

/** The request body, or null when it is not valid JSON. */
export const readJson = (request: NextRequest): Promise<unknown> =>
  request.json().catch(() => null);

/**
 * Run a job match route for the signed-in user. The user always comes from the
 * session, and errors are logged without their message, which may hold job data.
 */
export async function withJobUser(
  request: NextRequest,
  handler: (user: SessionUser, db: Db) => Promise<NextResponse>
): Promise<NextResponse> {
  try {
    const { response } = requireOwner(request);
    const user = getSessionUser(request);
    if (response || !user) {
      return response ?? NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
    }
    const db = (await clientPromise).db(DATABASE);
    await ensureJobIndexes(db);
    return await handler(user, db);
  } catch (error) {
    console.error(
      `${request.method} ${request.nextUrl.pathname} failed:`,
      error instanceof Error ? error.name : 'unknown'
    );
    return NextResponse.json(
      { error: 'Something went wrong. Please try again.' },
      { status: 500 }
    );
  }
}
