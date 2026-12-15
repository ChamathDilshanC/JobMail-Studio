export interface ApplicationEmail {
  address: string;
  /** A free webmail address, so the page can suggest checking the employer. */
  isPersonal: boolean;
}

const ADDRESS = /[a-z0-9][a-z0-9._%+-]{0,62}@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}/gi;
const VALID = /^[a-z0-9][a-z0-9._%+-]{0,62}@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;

const REJECTED_MAILBOX =
  /^(no-?reply|do-?not-?reply|donotreply|privacy|legal|abuse|postmaster|webmaster|mailer-daemon|support|help|helpdesk|billing|press|security|dpo|gdpr|compliance|accommodations?|accessibility|unsubscribe|name|your-?name|your-?email|email|user|someone|john\.?doe)$/;
const REJECTED_DOMAIN = /(^|\.)(example|domain|yourcompany|company|test|sentry|email)\.(com|org|net)$/;

// Wording that shows the address is where applications go.
const APPLY_WORDING =
  /\b(apply|applying|application|applications|applicants?|cvs?|resumes?|résumés?|curriculum vitae|cover letter|portfolio|send (?:us |your |in |through )|forward (?:us |your )|submit (?:us |your )|e-?mail (?:us |your |it |them )|drop (?:us |your )|share your|candidates?|interested)\b/i;
// Wording that shows the address is for something else.
const OTHER_PURPOSE =
  /\b(accommodations?|disabilit(?:y|ies)|accessib(?:le|ility)|privacy|data protection|unsubscribe|fraud|scams?|report (?:any|a|this)|verify|legitima(?:te|cy)|complaints?|agenc(?:y|ies)|recruiters? (?:should|must)|vendors?|partnerships?|(?:any|have) questions|press|media enquir(?:y|ies)|customer (?:support|service)|do not (?:send|apply|email))\b/i;

// "Email:" on its own line, with the instruction in an earlier paragraph.
const CONTACT_LABEL = /(^|\n)[^\w\n]*(?:e-?mail|contact|apply|send to|cv)(?: us)?(?: at| to)?[^\w\n]*$/i;
const APPLY_INSTRUCTION =
  /\bhow to apply\b|\b(?:send|forward|submit|e-?mail|share|drop)\b[^.!?]{0,80}\b(?:cv|resume|résumé|application|portfolio)\b|\bapply (?:now|today|by|via)\b|\b(?:submissions?|portfolio links)\b/i;
const HIRING_MAILBOX = /^(hr|careers?|jobs?|recruit\w*|talent\w*|hiring|vacanc\w*|cv|apply|applications?)\b/;

const PERSONAL_DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'yahoo.com', 'ymail.com', 'outlook.com', 'hotmail.com', 'live.com',
  'icloud.com', 'aol.com', 'proton.me', 'protonmail.com', 'gmx.com', 'zoho.com',
]);

/** Undo common ways of hiding an address: "hr [at] company [dot] com". */
function revealAddresses(text: string): string {
  return text
    .replace(/&#0*64;|&#x0*40;|&commat;/gi, '@')
    .replace(/&#0*46;|&#x0*2e;|&period;/gi, '.')
    .replace(/mailto:/gi, ' ')
    .replace(/\s*[[({<]\s*at\s*[\])}>]\s*/gi, '@')
    .replace(/\s*[[({<]\s*dot\s*[\])}>]\s*/gi, '.');
}

/**
 * Find the address a posting asks applicants to write to. An address alone is
 * not enough: many postings contain only privacy or accessibility contacts.
 * Returns null when nothing qualifies or two addresses qualify equally well.
 */
export function extractApplicationEmail(text: string | null | undefined): ApplicationEmail | null {
  if (!text) return null;
  const source = revealAddresses(text);
  const best = new Map<string, number>();

  for (const found of Array.from(source.matchAll(ADDRESS))) {
    const address = found[0].toLowerCase().replace(/\.+$/, '');
    const [mailbox, domain] = address.split('@');
    if (!VALID.test(address) || address.length > 254 || address.includes('..')) continue;
    if (REJECTED_MAILBOX.test(mailbox) || REJECTED_DOMAIN.test(domain)) continue;
    if (/\.(png|jpe?g|gif|svg|webp|css|js)$/.test(domain)) continue;

    // Judge the address by the sentence or line around it.
    const index = found.index ?? 0;
    const before = source.slice(Math.max(0, index - 160), index);
    const after = source.slice(index + found[0].length, index + found[0].length + 90);
    const sentenceStart = Math.max(
      before.lastIndexOf('\n\n'),
      ...Array.from(before.matchAll(/[.!?]\s+(?=[A-Z])/g)).map(match => match.index ?? 0)
    );
    const context = `${before.slice(Math.max(0, sentenceStart))} ${after.split(/[.!?]\s+(?=[A-Z])|\n\n/)[0]}`;
    if (OTHER_PURPOSE.test(context)) continue;
    const labelled =
      CONTACT_LABEL.test(before) &&
      (HIRING_MAILBOX.test(mailbox) ||
        APPLY_INSTRUCTION.test(source.slice(Math.max(0, index - 260), index)));
    if (!labelled && !APPLY_WORDING.test(context)) continue;

    let score = 1;
    if (/\b(cv|cvs|resume|résumé|curriculum vitae)\b/i.test(context)) score += 2;
    if (/\b(send|e-?mail|submit|forward|apply)\b/i.test(context)) score += 1;
    if (labelled) score += 1;
    if (HIRING_MAILBOX.test(mailbox)) score += 1;
    best.set(address, Math.max(best.get(address) ?? 0, score));
  }

  const ranked = Array.from(best.entries()).sort((a, b) => b[1] - a[1]);
  if (!ranked.length || (ranked.length > 1 && ranked[0][1] === ranked[1][1])) return null;
  const address = ranked[0][0];
  return { address, isPersonal: PERSONAL_DOMAINS.has(address.split('@')[1]) };
}
