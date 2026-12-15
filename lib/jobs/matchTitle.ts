import { isPlace } from './places';

/** Raise this when the rules change, so stored matches can be told apart. */
export const MATCHER_VERSION = 1;

export interface TitleMatch {
  matched: boolean;
  /** 100 for a full match, 0 otherwise. Kept so looser matching can be added. */
  score: number;
  reason: 'exact' | 'normalized' | 'none';
  matcherVersion: number;
}

interface NormalizedTitle {
  role: string;
  seniority: string;
}

// Words that describe the working arrangement or the advert, not the role.
// A part of a title made only of these words (or a place) is ignored.
const LABEL_WORDS = new Set(
  (
    'remote remotely hybrid onsite on site in office work from home wfh contract contractor contractual ' +
    'permanent temporary freelance full part flex flexible time paid unpaid global worldwide anywhere ' +
    'urgent urgently immediate hiring vacancy vacancies opening now m f d x w only based or and'
  ).split(' ')
);

// These are safe to drop at the edge of a title even without a separator.
const EDGE_LABELS = ['remote', 'hybrid', 'full time', 'part time', 'flex time', 'work from home'];

const JOINED_WORDS: [RegExp, string][] = [
  [/\bfront end\b/g, 'frontend'],
  [/\bback end\b/g, 'backend'],
  [/\bfull stack\b/g, 'fullstack'],
  [/\bdev ops\b/g, 'devops'],
  [/\be commerce\b/g, 'ecommerce'],
  [/\bentry level\b/g, 'entrylevel'],
  [/\bux ui\b/g, 'ui ux'],
];

const ABBREVIATIONS: Record<string, string> = {
  sr: 'senior',
  snr: 'senior',
  jr: 'junior',
  jnr: 'junior',
  eng: 'engineer',
  engr: 'engineer',
  dev: 'developer',
  qa: 'quality assurance',
  hr: 'human resource',
  mgr: 'manager',
  asst: 'assistant',
  assoc: 'associate',
  exec: 'executive',
  internship: 'intern',
  programme: 'program',
  reactjs: 'react',
  vuejs: 'vue',
  angularjs: 'angular',
};

const SENIORITY = new Set([
  'intern',
  'trainee',
  'junior',
  'associate',
  'senior',
  'lead',
  'principal',
]);

const collapse = (text: string) => text.replace(/\s+/g, ' ').trim();

function isLabel(part: string): boolean {
  const text = collapse(part.toLowerCase().replace(/[-_.]/g, ' '));
  if (!text) return true;
  if (isPlace(text)) return true;
  // Reference numbers and pay, such as "#106" or "$60k - $80k".
  if (/^(#|ref |id )?\s*\d+$/.test(text)) return true;
  if (/^[$€£]|^(usd|lkr|rs|eur|gbp)\b/.test(text)) return true;
  return text.split(' ').every(word => LABEL_WORDS.has(word));
}

/** Drop the parts of a title that are only a place, pay or work arrangement. */
function withoutLabels(title: string): string {
  const parts = title
    .replace(/([$€£]?\d[\d,.]*k?)\s*[-–—]\s*([$€£]?\d)/gi, '$1 $2')
    .split(/[()[\]{}|,:;/•·]|\s[-–—]+|[-–—]+\s/);
  const kept = parts.filter(part => !isLabel(part));
  return (kept.length ? kept : parts).join(' ');
}

function singular(word: string): string {
  return word.length > 3 && /[^su]s$/.test(word) ? word.slice(0, -1) : word;
}

export function normalizeTitle(title: string): NormalizedTitle {
  let text = withoutLabels(title.normalize('NFKC').toLowerCase())
    .replace(/\bc\+\+/g, ' cplusplus ')
    .replace(/\bc#/g, ' csharp ')
    .replace(/(^|[^a-z0-9])\.net\b/g, '$1 dotnet ')
    .replace(/([a-z])\.js\b/g, '$1js')
    .replace(/&/g, ' and ')
    .replace(/['’]/g, '')
    .replace(new RegExp('[^\\p{L}\\p{N}]+', 'gu'), ' ');
  text = collapse(text);
  JOINED_WORDS.forEach(([pattern, joined]) => (text = text.replace(pattern, joined)));

  for (const label of EDGE_LABELS) {
    if (text.startsWith(`${label} `)) text = text.slice(label.length + 1);
    if (text.endsWith(` ${label}`)) text = text.slice(0, -label.length - 1);
  }

  let words = collapse(
    text
      .split(' ')
      .map(word => singular(ABBREVIATIONS[word] ?? ABBREVIATIONS[singular(word)] ?? word))
      .join(' ')
  ).split(' ');

  // "Software Engineering Internship Program" names the same role as
  // "Software Engineer Intern". Outside internships the words stay distinct.
  if (words.includes('intern') || words.includes('trainee')) {
    words = words
      .filter(word => !['program', 'in', 'for', 'a', 'an', 'the'].includes(word))
      .map(word =>
        word === 'engineering' ? 'engineer' : word === 'development' ? 'developer' : word
      );
  }

  const seniority: string[] = [];
  while (words.length && SENIORITY.has(words[0])) seniority.push(words.shift() as string);
  while (words.length && SENIORITY.has(words[words.length - 1])) {
    seniority.push(words.pop() as string);
  }
  return {
    role: words.join(' '),
    seniority: Array.from(new Set(seniority)).sort().join(' '),
  };
}

/** A stable key: two titles are the same role exactly when keys are equal. */
export function titleKey(title: string): string {
  const { role, seniority } = normalizeTitle(title);
  return `${seniority}|${role}`;
}

/**
 * Whether a job title is a full match for a wanted title. Both must name the
 * same role at the same seniority; containing the wanted title is not enough.
 * The rules and examples are in docs/JOB_MATCHING.md, section 5.
 */
export function matchJobTitle(jobTitle: string, wantedTitle: string): TitleMatch {
  const key = titleKey(jobTitle);
  const matched = key !== '|' && key === titleKey(wantedTitle);
  const exact =
    matched &&
    collapse(jobTitle.toLowerCase()) === collapse(wantedTitle.toLowerCase());
  return {
    matched,
    score: matched ? 100 : 0,
    reason: matched ? (exact ? 'exact' : 'normalized') : 'none',
    matcherVersion: MATCHER_VERSION,
  };
}
