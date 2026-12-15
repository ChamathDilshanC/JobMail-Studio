import { badRequest, readJson, withJobUser } from '@/lib/jobs/api';
import { jobCollections } from '@/lib/jobs/collections';
import {
  defaultPreferences,
  savePreferences,
  toPreferencesResponse,
} from '@/lib/jobs/preferences';
import { firstIssue, preferencesSchema } from '@/lib/jobs/schemas';
import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export const GET = (request: NextRequest) =>
  withJobUser(request, async (user, db) => {
    const saved = await jobCollections(db).preferences.findOne({ userId: user.id });
    return NextResponse.json({
      preferences: toPreferencesResponse(saved ?? defaultPreferences(user)),
      saved: saved !== null,
    });
  });

export const PUT = (request: NextRequest) =>
  withJobUser(request, async (user, db) => {
    const input = preferencesSchema.safeParse(await readJson(request));
    if (!input.success) return badRequest(firstIssue(input.error));
    const saved = await savePreferences(jobCollections(db).preferences, user, input.data);
    return NextResponse.json({ preferences: toPreferencesResponse(saved) });
  });
