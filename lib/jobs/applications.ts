import { ObjectId, type Db } from 'mongodb';
import { jobCollections } from './collections';

/** The match ID when it is valid and belongs to the user, otherwise null. */
export async function findOwnMatchId(
  db: Db,
  userId: string,
  matchId: unknown
): Promise<string | null> {
  if (typeof matchId !== 'string' || !/^[a-f0-9]{24}$/i.test(matchId)) return null;
  const match = await jobCollections(db).matches.findOne(
    { _id: new ObjectId(matchId), userId },
    { projection: { _id: 1 } }
  );
  return match ? matchId : null;
}

export async function linkScheduledEmail(
  db: Db,
  userId: string,
  matchId: string,
  scheduledEmailId: string
): Promise<void> {
  await jobCollections(db).matches.updateOne(
    { _id: new ObjectId(matchId), userId },
    { $set: { scheduledEmailId } }
  );
}

/** The email was cancelled, deleted or failed, so the job is open again. */
export async function unlinkScheduledEmail(
  db: Db,
  userId: string,
  scheduledEmailId: string
): Promise<void> {
  await jobCollections(db).matches.updateMany(
    { userId, scheduledEmailId },
    { $set: { scheduledEmailId: null } }
  );
}

/** The scheduled email was sent, so the match counts as applied. */
export async function markScheduledEmailSent(
  db: Db,
  userId: string,
  matchId: string,
  emailHistoryId: string | null
): Promise<void> {
  await jobCollections(db).matches.updateOne(
    { _id: new ObjectId(matchId), userId },
    {
      $set: {
        status: 'applied',
        appliedAt: new Date(),
        appliedVia: 'email',
        emailHistoryId,
        scheduledEmailId: null,
      },
    }
  );
}
