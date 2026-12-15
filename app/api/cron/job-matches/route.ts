import { isCronAuthorized } from '@/lib/cronAuth';
import { runDueUsers } from '@/lib/jobs/scheduler';
import { DATABASE } from '@/lib/jobs/collections';
import { sendDigest } from '@/lib/jobs/digest';
import clientPromise from '@/lib/mongodb';
import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

async function handleCronRequest(request: NextRequest) {
  if (!isCronAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  try {
    const client = await clientPromise;
    return NextResponse.json(await runDueUsers(client.db(DATABASE), { sendDigest }));
  } catch (error) {
    console.error('Job match cron failed:', error instanceof Error ? error.name : 'unknown');
    return NextResponse.json({ error: 'Failed to run job matches' }, { status: 500 });
  }
}

export const GET = handleCronRequest;
export const POST = handleCronRequest;
