import { randomUUID } from 'crypto';
import type { Collection, Db, WithId } from 'mongodb';
import { applyEmailLayout } from './emailLayout';
import { buildEmailPreview } from './emailPreview';
import { getValidAccessTokenForUser } from './googleAuth';
import { markScheduledEmailSent, unlinkScheduledEmail } from './jobs/applications';
import {
  sendGmailMessage,
  withTrackingPixel,
  type GmailSendAttachment,
} from './sendGmail';

// Cap per invocation; any remainder is picked up on the next tick.
const BATCH_LIMIT = 20;
// Stop starting new sends after this long. External cron services commonly
// close the connection after 30 seconds.
const SEND_BUDGET_MS = 15_000;
// Longer than the route's maxDuration (60s), so a claim older than this can
// only belong to an invocation that no longer exists.
export const STALE_CLAIM_MS = 5 * 60 * 1000;

/** The send was started but its outcome was never recorded. */
export const DELIVERY_UNCONFIRMED = 'delivery_unconfirmed';

export interface ScheduledEmailDoc {
  userId: string;
  to: string;
  subject: string;
  bodyHtml: string;
  scheduledFor: Date;
  status: 'pending' | 'sending' | 'sent' | 'failed' | 'cancelled';
  attachments?: GmailSendAttachment[];
  attachmentNames?: { cv?: string; coverLetter?: string };
  companyName?: string;
  position?: string;
  templateId?: number;
  templateName?: string;
  emailAlignment?: string;
  emailWidth?: string;
  trackingId?: string | null;
  /** The job match this application is for, if it came from one. */
  jobMatchId?: string;
  claimId?: string;
  claimedAt?: Date;
  /** Set immediately before the Gmail request. */
  sendStartedAt?: Date;
  sentAt?: Date;
  error?: string;
}

export interface ProcessResult {
  checked: number;
  sent: number;
  failed: number;
}

/** A failed email leaves its job match open, so the user can apply again. */
async function releaseJobMatch(
  db: Db,
  email: Pick<WithId<ScheduledEmailDoc>, '_id' | 'userId'>
) {
  try {
    await unlinkScheduledEmail(db, email.userId, email._id.toString());
  } catch (error) {
    console.error(`Error releasing job match for scheduled email ${email._id}:`, error);
  }
}

/**
 * Settle claims left behind by an invocation that was cut off. Work that
 * never reached Gmail is safe to retry. If the request may have been
 * delivered, it is reported to the user rather than sent a second time.
 */
async function settleStaleClaims(
  db: Db,
  scheduled: Collection<ScheduledEmailDoc>,
  now: Date
) {
  const stale = {
    status: 'sending' as const,
    claimedAt: { $lte: new Date(now.getTime() - STALE_CLAIM_MS) },
  };
  await scheduled.updateMany(
    { ...stale, sendStartedAt: { $exists: false } },
    { $set: { status: 'pending' }, $unset: { claimId: '', claimedAt: '' } }
  );
  const unconfirmed = { ...stale, sendStartedAt: { $exists: true } };
  const linked = await scheduled
    .find({ ...unconfirmed, jobMatchId: { $exists: true } }, { projection: { userId: 1 } })
    .toArray();
  await scheduled.updateMany(unconfirmed, {
    $set: { status: 'failed', error: DELIVERY_UNCONFIRMED },
  });
  await Promise.all(linked.map(email => releaseJobMatch(db, email)));
}

/** Atomically take one due email, so overlapping calls never share one. */
function claimNextDue(
  scheduled: Collection<ScheduledEmailDoc>,
  now: Date
): Promise<WithId<ScheduledEmailDoc> | null> {
  return scheduled.findOneAndUpdate(
    { status: 'pending', scheduledFor: { $lte: now } },
    { $set: { status: 'sending', claimId: randomUUID(), claimedAt: now } },
    { sort: { scheduledFor: 1 }, returnDocument: 'after' }
  );
}

function renderBody(email: ScheduledEmailDoc, baseUrl: string): string {
  const body = applyEmailLayout(
    email.bodyHtml,
    email.emailAlignment === 'center' || email.emailAlignment === 'justify'
      ? email.emailAlignment
      : 'justify',
    email.emailWidth === 'narrow' || email.emailWidth === 'wide'
      ? email.emailWidth
      : 'wide'
  );
  return email.trackingId && baseUrl
    ? withTrackingPixel(body, email.trackingId, baseUrl)
    : body;
}

async function saveHistory(db: Db, email: ScheduledEmailDoc): Promise<string> {
  const saved = await db.collection('email_history').insertOne({
    userId: email.userId,
    companyName: email.companyName || '',
    position: email.position || '',
    recipientEmail: email.to,
    templateId: email.templateId,
    templateName: email.templateName || 'Scheduled Email',
    sentDate: new Date().toISOString(),
    status: 'sent',
    attachments: {
      cv: email.attachmentNames?.cv || '',
      coverLetter: email.attachmentNames?.coverLetter,
    },
    emailSubject: email.subject,
    emailPreview: buildEmailPreview(String(email.bodyHtml || '')),
    emailBodyHtml: String(email.bodyHtml || ''),
    trackingId: email.trackingId,
    createdAt: new Date(),
  });
  return saved.insertedId.toString();
}

export async function processDueEmails(
  db: Db,
  baseUrl: string
): Promise<ProcessResult> {
  const scheduled = db.collection<ScheduledEmailDoc>('scheduled_emails');
  const startedAt = Date.now();
  const result: ProcessResult = { checked: 0, sent: 0, failed: 0 };

  await settleStaleClaims(db, scheduled, new Date());

  while (
    result.checked < BATCH_LIMIT &&
    Date.now() - startedAt < SEND_BUDGET_MS
  ) {
    const email = await claimNextDue(scheduled, new Date());
    if (!email) break;
    result.checked++;

    const ownClaim = { _id: email._id, claimId: email.claimId };
    const fail = async (error: string) => {
      await scheduled.updateOne(ownClaim, {
        $set: { status: 'failed', error, sentAt: new Date() },
      });
      if (email.jobMatchId) await releaseJobMatch(db, email);
      result.failed++;
    };

    try {
      const accessToken = await getValidAccessTokenForUser(email.userId);
      if (!accessToken) {
        await fail('auth_expired');
        continue;
      }

      const bodyHtml = renderBody(email, baseUrl);
      const started = await scheduled.updateOne(
        { ...ownClaim, status: 'sending' },
        { $set: { sendStartedAt: new Date() } }
      );
      // The claim was settled by another call, so this one must not send.
      if (started.matchedCount === 0) continue;

      await sendGmailMessage(
        {
          to: email.to,
          subject: email.subject,
          bodyHtml,
          attachments: email.attachments,
        },
        accessToken
      );
    } catch (error) {
      console.error(`Error sending scheduled email ${email._id}:`, error);
      await fail(error instanceof Error ? error.message : 'Unknown error');
      continue;
    }

    // Delivered. Record that first: a later failure must not make a sent
    // email look unsent.
    await scheduled.updateOne(ownClaim, {
      $set: { status: 'sent', sentAt: new Date() },
      $unset: { error: '' },
    });
    result.sent++;
    let historyId: string | null = null;
    try {
      historyId = await saveHistory(db, email);
    } catch (error) {
      console.error(`Error saving history for scheduled email ${email._id}:`, error);
    }
    if (email.jobMatchId) {
      try {
        await markScheduledEmailSent(db, email.userId, email.jobMatchId, historyId);
      } catch (error) {
        console.error(`Error updating job match for scheduled email ${email._id}:`, error);
      }
    }
  }

  return result;
}
