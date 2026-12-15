import { exportAccount } from '@/lib/account';
import { withJobUser } from '@/lib/jobs/api';
import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** Everything in the data export on the Profile page, for the signed-in user. */
export const GET = (request: NextRequest) =>
  withJobUser(
    request,
    async (user, db) =>
      new NextResponse(exportAccount(db, user.id), {
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      })
  );
