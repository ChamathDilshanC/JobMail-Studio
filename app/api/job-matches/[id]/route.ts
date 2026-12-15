import { badRequest, readJson, withJobUser } from '@/lib/jobs/api';
import { updateMatch } from '@/lib/jobs/matches';
import { firstIssue, matchUpdateSchema, objectIdSchema } from '@/lib/jobs/schemas';
import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export const PATCH = (request: NextRequest, { params }: { params: { id: string } }) =>
  withJobUser(request, async (user, db) => {
    const id = objectIdSchema.safeParse(params.id);
    if (!id.success) return badRequest('Invalid job match ID.');
    const input = matchUpdateSchema.safeParse(await readJson(request));
    if (!input.success) return badRequest(firstIssue(input.error));

    const result = await updateMatch(db, user.id, id.data, input.data);
    if (result === 'match_not_found') {
      return NextResponse.json({ error: 'Job match not found.' }, { status: 404 });
    }
    if (result === 'email_not_found') return badRequest('That email is not in your History.');
    return NextResponse.json({ match: result });
  });
