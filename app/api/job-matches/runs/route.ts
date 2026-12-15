import { badRequest, withJobUser } from '@/lib/jobs/api';
import { listRuns } from '@/lib/jobs/matches';
import { firstIssue, runListSchema } from '@/lib/jobs/schemas';
import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export const GET = (request: NextRequest) =>
  withJobUser(request, async (user, db) => {
    const query = runListSchema.safeParse({
      limit: request.nextUrl.searchParams.get('limit') ?? undefined,
    });
    if (!query.success) return badRequest(firstIssue(query.error));
    return NextResponse.json({ runs: await listRuns(db, user.id, query.data.limit) });
  });
