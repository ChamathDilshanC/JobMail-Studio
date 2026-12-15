import type { Db } from 'mongodb';
import { getValidAccessTokenForUser } from '@/lib/googleAuth';
import { sendGmailMessage } from '@/lib/sendGmail';
import { jobCollections } from './collections';
import { postingLocation } from './labels';
import { sourceById } from './sources';
import type { JobMatchDoc, JobPreferencesDoc } from './types';

/** The cron call must end in time, so a slow send is not waited for. */
const SEND_TIMEOUT_MS = 5_000;

const ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};
const escapeHtml = (text: string) => text.replace(/[&<>"']/g, char => ENTITIES[char]);

type DigestMatch = Pick<JobMatchDoc, 'title' | 'company' | 'sources'>;

export function buildDigest(
  matches: DigestMatch[],
  baseUrl: string
): { subject: string; bodyHtml: string } {
  const count = `${matches.length} new job ${matches.length === 1 ? 'match' : 'matches'}`;
  const jobs = matches.map(match => {
    const postings = match.sources.map(posting => {
      const label = sourceById(posting.id)?.label ?? posting.id;
      const place = postingLocation({ source: posting.id, location: posting.location });
      return `<a href="${escapeHtml(posting.url)}">${escapeHtml(`${label}, ${place}`)}</a>`;
    });
    const company = match.company ? ` at ${escapeHtml(match.company)}` : '';
    return `<p><strong>${escapeHtml(match.title)}</strong>${company}<br>Source: ${postings.join('; ')}</p>`;
  });
  const link = baseUrl
    ? `<p><a href="${escapeHtml(baseUrl)}/job-matches">Open Job Matches</a> to apply, or to turn this email off.</p>`
    : '';
  return {
    subject: count,
    bodyHtml: `<p>Your daily search found ${count}.</p>${jobs.join('')}${link}`,
  };
}

/**
 * Email today's new matches to the user's own address, at most once per run.
 * A problem here is recorded on the run and never changes its result.
 */
export async function sendDigest(
  db: Db,
  user: Pick<JobPreferencesDoc, 'userId' | 'digestEmail'>,
  runKey: string
): Promise<void> {
  const { runs, matches } = jobCollections(db);
  const run = await runs.findOneAndUpdate(
    {
      userId: user.userId,
      runKey,
      status: { $in: ['success', 'partial'] },
      'counts.stored': { $gt: 0 },
      digest: { $exists: false },
    },
    { $set: { digest: 'sending' } }
  );
  if (!run) return;

  const finish = (digest: 'sent' | 'failed' | 'reconnect') =>
    runs.updateOne({ _id: run._id }, { $set: { digest } });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const found = await matches
      .find({ userId: user.userId, runId: run._id })
      .sort({ createdAt: -1 })
      .toArray();
    const send = async () => {
      const accessToken = await getValidAccessTokenForUser(user.userId);
      if (!accessToken) return 'reconnect' as const;
      const baseUrl = process.env.APP_BASE_URL?.replace(/\/$/, '') ?? '';
      await sendGmailMessage({ to: user.digestEmail, ...buildDigest(found, baseUrl) }, accessToken);
      return 'sent' as const;
    };
    const timeout = new Promise<'failed'>(resolve => {
      timer = setTimeout(() => resolve('failed'), SEND_TIMEOUT_MS);
    });
    await finish(await Promise.race([send(), timeout]));
  } catch (error) {
    console.error('Job match digest failed:', error instanceof Error ? error.name : 'unknown');
    await finish('failed');
  } finally {
    clearTimeout(timer);
  }
}
