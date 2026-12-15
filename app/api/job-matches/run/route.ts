import { badRequest, withJobUser } from '@/lib/jobs/api';
import { jobCollections } from '@/lib/jobs/collections';
import { toRunResponse } from '@/lib/jobs/matches';
import { runManually } from '@/lib/jobs/scheduler';
import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** "Run now", at most once an hour for each user. */
export const POST = (request: NextRequest) =>
  withJobUser(request, async (user, db) => {
    const result = await runManually(db, user.id);
    if (result.status === 'no_titles') {
      return badRequest('Save at least one job title first.');
    }
    if (result.status === 'busy') {
      return NextResponse.json(
        { error: 'A search is already running. Please wait a moment.' },
        { status: 409 }
      );
    }
    if (result.status === 'too_soon') {
      const minutes = Math.ceil(result.retryAfterSeconds / 60);
      return NextResponse.json(
        {
          error: `You can run a search once an hour. Try again in ${minutes} ${
            minutes === 1 ? 'minute' : 'minutes'
          }.`,
        },
        { status: 429, headers: { 'Retry-After': String(result.retryAfterSeconds) } }
      );
    }
    const run = await jobCollections(db).runs.findOne({ userId: user.id, runKey: result.runKey });
    return NextResponse.json({ run: run && toRunResponse(run) });
  });
