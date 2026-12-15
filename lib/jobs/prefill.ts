import type { ResumeProfileSummary } from '@/lib/resumeDataService';
import { TEMPLATE_METADATA, TemplateType } from '@/lib/templateTypes';
import { normalizeTitle, titleKey } from './matchTitle';
import type { MatchResponse } from './matches';

/** What Send Email needs from a job match. Kept only in this browser tab. */
export interface JobPrefill {
  matchId: string;
  recipientEmail: string;
  companyName: string;
  position: string;
  jobUrl: string;
  jobDescription: string;
}

const prefillKey = (uid: string) => `jobMatchPrefill:${uid}`;

export function storePrefill(uid: string, match: MatchResponse): void {
  const prefill: JobPrefill = {
    matchId: match.id,
    recipientEmail: match.applicationEmail ?? '',
    companyName: match.company ?? '',
    position: match.title,
    jobUrl: match.applyUrl,
    jobDescription: match.description || match.excerpt,
  };
  sessionStorage.setItem(prefillKey(uid), JSON.stringify(prefill));
}

/** Read the prefill once, so a later visit starts with the user's own draft. */
export function takePrefill(uid: string): JobPrefill | null {
  const raw = sessionStorage.getItem(prefillKey(uid));
  if (!raw) return null;
  sessionStorage.removeItem(prefillKey(uid));
  try {
    return JSON.parse(raw) as JobPrefill;
  } catch {
    return null;
  }
}

/**
 * A template made for this exact role, the entry-level one for internships,
 * or null to keep the user's current choice.
 */
export function suggestTemplate(position: string): TemplateType | null {
  const key = titleKey(position);
  const forRole = TEMPLATE_METADATA.find(
    template => template.roleTarget && titleKey(template.roleTarget) === key
  );
  if (forRole) return forRole.id;
  return /\b(intern|trainee)\b/.test(normalizeTitle(position).seniority)
    ? TemplateType.ENTRY_LEVEL_APPLICATION
    : null;
}

const words = (text: string): string[] => {
  const { role, seniority } = normalizeTitle(text);
  return `${role} ${seniority}`.split(' ').filter(Boolean);
};

/** The profile whose name shares most words with the role, or null if unclear. */
export function suggestProfileId(
  position: string,
  profiles: Pick<ResumeProfileSummary, 'profileId' | 'profileName'>[]
): string | null {
  const wanted = words(position);
  const ranked = profiles
    .map(({ profileId, profileName }) => ({
      profileId,
      score: words(profileName).filter(word => wanted.includes(word)).length,
    }))
    .sort((a, b) => b.score - a.score);
  const [best, second] = ranked;
  return best && best.score > 0 && best.score !== second?.score ? best.profileId : null;
}
