import { getValidAccessTokenForUser } from '@/lib/googleAuth';
import { requireOwner } from '@/lib/session';
import { NextRequest, NextResponse } from 'next/server';

export async function POST(request: NextRequest) {
  try {
    const { userId, response } = requireOwner(request);
    if (response) return response;

    const accessToken = await getValidAccessTokenForUser(userId);
    if (!accessToken) {
      return NextResponse.json(
        { error: 'Google session could not be refreshed. Please sign in again.' },
        { status: 502 }
      );
    }

    return NextResponse.json(
      { accessToken, expiresIn: 3600 },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    console.error('Error refreshing Google access token:', error);
    return NextResponse.json(
      { error: 'Failed to refresh Google session' },
      { status: 500 }
    );
  }
}
