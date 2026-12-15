import { hasStoredRefreshToken } from '@/lib/googleAuth';
import { requireOwner } from '@/lib/session';
import { NextRequest, NextResponse } from 'next/server';

/**
 * Lets the UI check whether background/scheduled sending is set up for a
 * user (i.e. we have a stored refresh token), so it can prompt a
 * "Reconnect Google Account" flow when it isn't rather than failing silently
 * at the scheduled send time.
 */
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);

  try {
    const { userId, response } = requireOwner(request, searchParams.get('userId'));
    if (response) return response;

    const hasRefreshToken = await hasStoredRefreshToken(userId);
    return NextResponse.json({ hasRefreshToken });
  } catch (error) {
    console.error('Error checking Google auth status:', error);
    return NextResponse.json(
      { error: 'Failed to check Google auth status' },
      { status: 500 }
    );
  }
}
