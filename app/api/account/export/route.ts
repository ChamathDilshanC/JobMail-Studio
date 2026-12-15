import { exportJobData } from '@/lib/account';
import { withJobUser } from '@/lib/jobs/api';
import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

/** Job preferences, matches and runs for the export on the Settings page. */
export const GET = (request: NextRequest) =>
  withJobUser(request, async (user, db) => NextResponse.json(await exportJobData(db, user.id)));
