import { deleteAccount } from '@/lib/account';
import { revokeGoogleAccess } from '@/lib/googleAuth';
import clientPromise from '@/lib/mongodb';
import { clearSessionCookie, requireOwner } from '@/lib/session';
import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * Delete the signed-in user's account and report anything that is left.
 * Google access is revoked first, because that needs the stored token. If it
 * fails, the account is still deleted and the page tells the user what to do.
 */
export async function DELETE(request: NextRequest) {
  try {
    const { userId, response } = requireOwner(request);
    if (response) return response;
    const client = await clientPromise;
    const googleAccessRevoked = await revokeGoogleAccess(userId);
    const { deleted, remaining } = await deleteAccount(client.db('job_email_generator'), userId);
    if (remaining.length > 0) {
      return NextResponse.json(
        {
          success: false,
          remaining,
          error: 'Some of your data could not be deleted. Please try again.',
        },
        { status: 500 }
      );
    }
    const result = NextResponse.json({ success: true, deleted, googleAccessRevoked });
    clearSessionCookie(result);
    return result;
  } catch (error) {
    console.error('Account deletion failed:', error instanceof Error ? error.name : 'unknown');
    return NextResponse.json(
      { success: false, error: 'Your account could not be deleted. Please try again.' },
      { status: 500 }
    );
  }
}
