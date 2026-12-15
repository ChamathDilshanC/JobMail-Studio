import { COMMON_POSITIONS, getPositionSuggestions } from '../skillsApiClient';
import { titleKey } from './matchTitle';

export const MAX_SUGGESTIONS = 10;
/** Leaves room for titles that only the API has. */
const MAX_BUILT_IN = 7;
const TITLES_BEFORE_LEVELS = 4;

// Matching needs the exact level, so every level is offered as its own title.
const LEVELS: { words: string[]; apply: (title: string) => string }[] = [
  { words: ['intern', 'internship'], apply: title => `${title} Intern` },
  { words: ['trainee'], apply: title => `Trainee ${title}` },
  { words: ['junior'], apply: title => `Junior ${title}` },
  { words: ['associate'], apply: title => `Associate ${title}` },
  { words: ['senior'], apply: title => `Senior ${title}` },
  { words: ['lead'], apply: title => `Lead ${title}` },
];
const OFFERED_LEVELS = ['intern', 'associate', 'senior'];

const NOT_A_WORD = new RegExp('[^\\p{L}\\p{N}+#.]+', 'u');
const wordsOf = (text: string) => text.toLowerCase().split(NOT_A_WORD).filter(Boolean);

/** Find a level in the query, such as "intern" in "intern soft". */
function splitLevel(query: string) {
  const words = wordsOf(query);
  for (let index = 0; index < words.length; index++) {
    const word = words[index];
    const level = LEVELS.find(item => item.words.some(name => word.length > 2 && name.startsWith(word)));
    if (level) return { level, role: words.filter((_, at) => at !== index).join(' ') };
  }
  return { level: null, role: words.join(' ') };
}

/** Titles where every typed word starts a word of the title. */
function search(titles: string[], query: string): string[] {
  const typed = wordsOf(query);
  return titles.filter(title => {
    const words = wordsOf(title);
    return typed.every(part => words.some(word => word.startsWith(part)));
  });
}

/** The titles themselves, then the best one at other levels, then the rest. */
function withLevels(titles: string[]): string[] {
  const levels = LEVELS.filter(item => OFFERED_LEVELS.includes(item.words[0]));
  return titles
    .slice(0, TITLES_BEFORE_LEVELS)
    .concat(
      titles.slice(0, 1).flatMap(title => levels.map(level => level.apply(title))),
      titles.slice(TITLES_BEFORE_LEVELS)
    );
}

/**
 * Titles to offer for what the user typed. `fromApi` holds the API's titles
 * for the role, or nothing while it is loading. They are added below the
 * built-in ones, so the list never moves under the pointer. Titles that mean
 * the same as one in `taken` are left out: saving both is not allowed.
 */
export function suggestTitles(query: string, fromApi: string[], taken: string[]): string[] {
  if (query.trim().length < 2) return [];
  const { level, role } = splitLevel(query);
  const atLevel = (titles: string[]) => (level ? titles.map(level.apply) : withLevels(titles));
  const builtIn = (level ? search(COMMON_POSITIONS, query) : []).concat(
    atLevel(search(COMMON_POSITIONS, role))
  );

  const seen = new Set(taken.map(titleKey));
  const unseen = (titles: string[]) =>
    titles.filter(title => {
      const key = titleKey(title);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  return unseen(builtIn)
    .slice(0, MAX_BUILT_IN)
    .concat(unseen(atLevel(fromApi)))
    .slice(0, MAX_SUGGESTIONS);
}

const requests = new Map<string, Promise<string[]>>();

/** The API's titles for the role in the query, requested once per page visit. */
export function fetchTitles(query: string): Promise<string[]> {
  const { role } = splitLevel(query);
  if (role.length < 2) return Promise.resolve([]);
  const known = requests.get(role);
  if (known) return known;
  const request = getPositionSuggestions(role);
  requests.set(role, request);
  return request;
}
