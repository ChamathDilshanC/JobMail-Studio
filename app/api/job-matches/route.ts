import { badRequest, withJobUser } from '@/lib/jobs/api';
import { listMatches } from '@/lib/jobs/matches';
import { firstIssue, matchListSchema } from '@/lib/jobs/schemas';
import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export const GET = (request: NextRequest) =>
  withJobUser(request, async (user, db) => {
    const query = matchListSchema.safeParse(
      Object.fromEntries(Array.from(request.nextUrl.searchParams.entries()))
    );
    if (!query.success) return badRequest(firstIssue(query.error));
    return NextResponse.json(await listMatches(db, user.id, query.data));
  });
