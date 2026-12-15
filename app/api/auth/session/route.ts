import { clearSessionCookie, getSessionUser } from '@/lib/session';
import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

// GET: whether this browser holds a valid server session.
export async function GET(request: NextRequest) {
  const user = getSessionUser(request);
  if (!user) {
    return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  }
  return NextResponse.json({ userId: user.id });
}

// DELETE: end the session. The cookie is httpOnly, so only the server can.
export async function DELETE() {
  const response = NextResponse.json({ success: true });
  clearSessionCookie(response);
  return response;
}
