import clientPromise from '@/lib/mongodb';
import { processDueEmails } from '@/lib/scheduledEmailProcessor';
import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

function isAuthorized(request: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    console.error('CRON_SECRET is not configured — refusing all cron requests');
    return false;
  }
  return request.headers.get('authorization') === `Bearer ${secret}`;
}

async function handleCronRequest(request: NextRequest) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const client = await clientPromise;
    const results = await processDueEmails(
      client.db('job_email_generator'),
      process.env.APP_BASE_URL?.replace(/\/$/, '') || ''
    );
    return NextResponse.json({ success: true, ...results });
  } catch (error) {
    console.error('Error processing scheduled emails:', error);
    return NextResponse.json(
      { error: 'Failed to process scheduled emails' },
      { status: 500 }
    );
  }
}

// Vercel Cron (and most external cron services) call via GET; support POST
// too so services that prefer it (e.g. some webhook-style cron triggers)
// also work.
export const GET = handleCronRequest;
export const POST = handleCronRequest;
