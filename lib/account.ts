import type { Db } from 'mongodb';
import { JOB_COLLECTIONS } from './jobs/collections';

/**
 * Every collection that holds user data, with the field naming its owner.
 * Deleting an account uses this list, and a test fails when the code uses a
 * collection that is missing here. The first two start background work, so
 * they are deleted before the rest.
 */
export const USER_COLLECTIONS: { name: string; ownerField: string }[] = [
  { name: JOB_COLLECTIONS.preferences, ownerField: 'userId' },
  { name: 'scheduled_emails', ownerField: 'userId' },
  { name: JOB_COLLECTIONS.matches, ownerField: 'userId' },
  { name: JOB_COLLECTIONS.runs, ownerField: 'userId' },
  { name: 'resumes', ownerField: 'userId' },
  { name: 'resume_cv_files', ownerField: 'userId' },
  { name: 'cover_letters', ownerField: 'userId' },
  { name: 'email_history', ownerField: 'userId' },
  { name: 'devresume_connections', ownerField: 'jobmailUserId' },
  { name: 'google_auth_tokens', ownerField: 'userId' },
];

/** Collections shared by everyone, without user data. */
export const SHARED_COLLECTIONS: string[] = [JOB_COLLECTIONS.cache, JOB_COLLECTIONS.sources];

/**
 * Delete everything that belongs to a user. One failure does not stop the
 * rest. Afterwards every collection is counted again, and any that still has
 * data, or could not be checked, is returned in `remaining`.
 */
export async function deleteAccount(
  db: Db,
  userId: string
): Promise<{ deleted: Record<string, number>; remaining: string[] }> {
  const deleted: Record<string, number> = {};
  const remove = async ({ name, ownerField }: (typeof USER_COLLECTIONS)[number]) => {
    try {
      const result = await db.collection(name).deleteMany({ [ownerField]: userId });
      deleted[name] = result.deletedCount;
    } catch (error) {
      console.error(
        `Account deletion failed for ${name}:`,
        error instanceof Error ? error.name : 'unknown'
      );
    }
  };
  await Promise.all(USER_COLLECTIONS.slice(0, 2).map(remove));
  await Promise.all(USER_COLLECTIONS.slice(2).map(remove));

  const left = await Promise.all(
    USER_COLLECTIONS.map(({ name, ownerField }) =>
      db
        .collection(name)
        .countDocuments({ [ownerField]: userId })
        .catch(() => 1)
    )
  );
  return {
    deleted,
    remaining: USER_COLLECTIONS.filter((_, index) => left[index] > 0).map(({ name }) => name),
  };
}

/** The job match part of the data export, without internal fields. */
export async function exportJobData(db: Db, userId: string) {
  const own = (name: string, hidden: Record<string, 0>) =>
    db
      .collection(name)
      .find({ userId }, { projection: { _id: 0, userId: 0, expireAt: 0, ...hidden } })
      .toArray();
  const [jobPreferences, jobMatches, jobMatchRuns] = await Promise.all([
    own(JOB_COLLECTIONS.preferences, { lease: 0, attempts: 0, ticks: 0, retryAt: 0 }),
    own(JOB_COLLECTIONS.matches, { jobHash: 0, urlKeys: 0, runId: 0, description: 0 }),
    own(JOB_COLLECTIONS.runs, {}),
  ]);
  return { jobPreferences: jobPreferences[0] ?? null, jobMatches, jobMatchRuns };
}
