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

/**
 * What the data export contains, with the internal fields to leave out.
 * Attached files are left out too: they are large, and the user has them.
 */
export const EXPORT_COLLECTIONS: {
  key: string;
  name: string;
  hidden?: string[];
  sort?: Record<string, 1 | -1>;
}[] = [
  { key: 'resumeProfiles', name: 'resumes' },
  { key: 'emailHistory', name: 'email_history', hidden: ['trackingId'], sort: { sentDate: -1 } },
  {
    key: 'scheduledEmails',
    name: 'scheduled_emails',
    hidden: ['attachments', 'trackingId', 'claimId', 'claimedAt', 'sendStartedAt'],
  },
  { key: 'coverLetters', name: 'cover_letters' },
  {
    key: 'jobPreferences',
    name: JOB_COLLECTIONS.preferences,
    hidden: ['lease', 'attempts', 'ticks', 'retryAt'],
  },
  {
    key: 'jobMatches',
    name: JOB_COLLECTIONS.matches,
    hidden: ['jobHash', 'urlKeys', 'runId', 'description'],
  },
  { key: 'jobMatchRuns', name: JOB_COLLECTIONS.runs },
];

async function* exportChunks(db: Db, userId: string): AsyncGenerator<string> {
  let separator = '{';
  for (const { key, name, hidden = [], sort } of EXPORT_COLLECTIONS) {
    yield `${separator}${JSON.stringify(key)}:[`;
    separator = ',';
    const projection = Object.fromEntries(['userId', 'expireAt', ...hidden].map(f => [f, 0]));
    const cursor = db.collection(name).find({ userId }, { projection });
    if (sort) cursor.sort(sort);
    let comma = '';
    for await (const { _id, ...document } of cursor) {
      yield comma + JSON.stringify({ id: String(_id), ...document });
      comma = ',';
    }
    yield ']';
  }
  yield '}';
}

/**
 * The user's data as one JSON object. It is streamed one document at a time,
 * so a long history neither fills the memory nor reaches the response size
 * limit. If reading fails, the stream breaks off and the download is rejected.
 */
export function exportAccount(db: Db, userId: string): ReadableStream<Uint8Array> {
  const chunks = exportChunks(db, userId);
  const encoder = new TextEncoder();
  return new ReadableStream({
    async pull(controller) {
      try {
        const { value, done } = await chunks.next();
        if (done) controller.close();
        else controller.enqueue(encoder.encode(value));
      } catch (error) {
        console.error('Data export failed:', error instanceof Error ? error.name : 'unknown');
        controller.error(new Error('Data export failed'));
      }
    },
    async cancel() {
      await chunks.return(undefined);
    },
  });
}
