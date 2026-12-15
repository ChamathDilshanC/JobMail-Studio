import {
  findOwnMatchId,
  linkScheduledEmail,
  unlinkScheduledEmail,
} from '@/lib/jobs/applications';
import clientPromise from '@/lib/mongodb';
import { requireOwner } from '@/lib/session';
import { randomUUID } from 'crypto';
import { Collection, type Db, ObjectId } from 'mongodb';
import { NextRequest, NextResponse } from 'next/server';

let indexesEnsured = false;
async function ensureIndexes(collection: Collection) {
  if (indexesEnsured) return;
  indexesEnsured = true;
  try {
    await Promise.all([
      collection.createIndex({ status: 1, scheduledFor: 1 }),
      collection.createIndex({ userId: 1, status: 1 }),
    ]);
  } catch (error) {
    console.error('Error ensuring scheduled_emails indexes:', error);
  }
}

const getDb = async () => (await clientPromise).db('job_email_generator');

async function getCollection() {
  const collection = (await getDb()).collection('scheduled_emails');
  await ensureIndexes(collection);
  return collection;
}

/** The email itself is already saved, so a problem here must not fail it. */
async function updateJobMatch(update: (db: Db) => Promise<void>) {
  try {
    await update(await getDb());
  } catch (error) {
    console.error('Error updating the linked job match:', error);
  }
}

function toResponse(doc: any) {
  return { ...doc, id: doc._id.toString(), _id: undefined };
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const { userId, response } = requireOwner(request, searchParams.get('userId'));
    if (response) return response;
    const id = searchParams.get('id');
    const collection = await getCollection();
    if (id) {
      if (!ObjectId.isValid(id)) {
        return NextResponse.json({ error: 'Invalid scheduled email ID' }, { status: 400 });
      }
      const scheduled = await collection.findOne({
        _id: new ObjectId(id),
        userId,
      });
      if (!scheduled) {
        return NextResponse.json(
          { error: 'Scheduled email not found' },
          { status: 404 }
        );
      }
      return NextResponse.json({ scheduled: toResponse(scheduled) });
    }

    // The list view only ever renders company/position/status/date — skip
    // shipping the full email body and (often multi-MB, base64) attachment
    // payloads over the wire for every row.
    const scheduled = await collection
      .find({ userId }, { projection: { bodyHtml: 0, attachments: 0 } })
      .sort({ scheduledFor: 1 })
      .toArray();

    return NextResponse.json({ scheduled: scheduled.map(toResponse) });
  } catch (error) {
    console.error('Error loading scheduled emails:', error);
    return NextResponse.json(
      { error: 'Failed to load scheduled emails' },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { userId, response } = requireOwner(request, body.userId);
    if (response) return response;
    const {
      to,
      subject,
      bodyHtml,
      attachments,
      attachmentNames,
      scheduledFor,
      companyName,
      position,
      templateId,
      templateName,
      emailAlignment,
      emailWidth,
      trackOpens,
    } = body;

    if (!to || !subject || !bodyHtml || !scheduledFor) {
      return NextResponse.json(
        { error: 'to, subject, bodyHtml, and scheduledFor are required' },
        { status: 400 }
      );
    }

    const scheduledDate = new Date(scheduledFor);
    if (Number.isNaN(scheduledDate.getTime()) || scheduledDate.getTime() <= Date.now()) {
      return NextResponse.json(
        { error: 'scheduledFor must be a valid future date/time' },
        { status: 400 }
      );
    }

    const collection = await getCollection();
    // Only generate a tracking pixel ID when the user opted in (see
    // SendEmail.tsx's "Track Email Opens" toggle) — an invisible pixel is a
    // well-known spam-filter signal, and the cron route already skips
    // embedding one when trackingId is falsy.
    const trackingId = trackOpens ? randomUUID() : null;
    const jobMatchId = body.jobMatchId
      ? await findOwnMatchId(await getDb(), userId, body.jobMatchId)
      : null;

    const result = await collection.insertOne({
      userId,
      to,
      subject,
      bodyHtml,
      attachments: attachments || [],
      attachmentNames: attachmentNames || {},
      scheduledFor: scheduledDate,
      status: 'pending',
      companyName,
      position,
      templateId,
      templateName,
      emailAlignment: emailAlignment || 'justify',
      emailWidth: emailWidth || 'wide',
      trackingId,
      ...(jobMatchId ? { jobMatchId } : {}),
      createdAt: new Date(),
    });
    if (jobMatchId) {
      await updateJobMatch(db =>
        linkScheduledEmail(db, userId, jobMatchId, result.insertedId.toString())
      );
    }

    return NextResponse.json({
      success: true,
      id: result.insertedId.toString(),
      trackingId,
    });
  } catch (error) {
    console.error('Error creating scheduled email:', error);
    return NextResponse.json(
      { error: 'Failed to schedule email' },
      { status: 500 }
    );
  }
}

// PATCH: cancel a pending scheduled email, or move its send time
export async function PATCH(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const { userId, response } = requireOwner(request, searchParams.get('userId'));
    if (response) return response;
    const id = searchParams.get('id');
    if (!id) {
      return NextResponse.json({ error: 'id is required' }, { status: 400 });
    }
    if (!ObjectId.isValid(id)) {
      return NextResponse.json({ error: 'Invalid scheduled email ID' }, { status: 400 });
    }

    const body = await request.json();
    const { status, scheduledFor } = body as {
      status?: 'cancelled';
      scheduledFor?: string;
    };

    const update: Record<string, unknown> = {};
    if (status === 'cancelled') update.status = 'cancelled';
    if (scheduledFor) {
      const date = new Date(scheduledFor);
      if (Number.isNaN(date.getTime()) || date.getTime() <= Date.now()) {
        return NextResponse.json(
          { error: 'scheduledFor must be a valid future date/time' },
          { status: 400 }
        );
      }
      update.scheduledFor = date;
    }

    if (Object.keys(update).length === 0) {
      return NextResponse.json({ error: 'Nothing to update' }, { status: 400 });
    }

    const collection = await getCollection();
    // Only a still-pending send can be cancelled or rescheduled.
    const result = await collection.updateOne(
      { _id: new ObjectId(id), userId, status: 'pending' },
      { $set: update }
    );

    if (result.matchedCount === 0) {
      return NextResponse.json(
        { error: 'Scheduled email not found or no longer pending' },
        { status: 404 }
      );
    }
    if (update.status === 'cancelled') {
      await updateJobMatch(db => unlinkScheduledEmail(db, userId, id));
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Error updating scheduled email:', error);
    return NextResponse.json(
      { error: 'Failed to update scheduled email' },
      { status: 500 }
    );
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const { userId, response } = requireOwner(request, searchParams.get('userId'));
    if (response) return response;
    const id = searchParams.get('id');
    if (!id) {
      return NextResponse.json({ error: 'id is required' }, { status: 400 });
    }
    if (!ObjectId.isValid(id)) {
      return NextResponse.json({ error: 'Invalid scheduled email ID' }, { status: 400 });
    }

    const collection = await getCollection();
    // An email that is being sent right now can't be withdrawn.
    const result = await collection.deleteOne({
      _id: new ObjectId(id),
      userId,
      status: { $ne: 'sending' },
    });

    if (result.deletedCount === 0) {
      return NextResponse.json(
        { error: 'Scheduled email not found or currently sending' },
        { status: 404 }
      );
    }
    await updateJobMatch(db => unlinkScheduledEmail(db, userId, id));

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Error deleting scheduled email:', error);
    return NextResponse.json(
      { error: 'Failed to delete scheduled email' },
      { status: 500 }
    );
  }
}
