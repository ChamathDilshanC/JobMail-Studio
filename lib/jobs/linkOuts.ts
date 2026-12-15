import { countryName } from './places';
import type { JobSearch, Region } from './types';

/**
 * Sites that do not offer a feed, or whose terms do not allow automated
 * access. The server never contacts them; the browser only opens a link.
 */
interface LinkOutSite {
  id: string;
  label: string;
  regions: Region[];
  homepage: string;
  /** Absent when the site has no search address that can be prefilled. */
  searchUrl?: (title: string, place: string) => string;
}

const q = encodeURIComponent;

export const LINK_OUT_SITES: LinkOutSite[] = [
  {
    id: 'linkedin',
    label: 'LinkedIn',
    regions: ['LK', 'GLOBAL'],
    homepage: 'https://www.linkedin.com/jobs/',
    searchUrl: (title, place) =>
      `https://www.linkedin.com/jobs/search/?keywords=${q(title)}${place ? `&location=${q(place)}` : ''}`,
  },
  {
    id: 'xpressjobs',
    label: 'XpressJobs',
    regions: ['LK'],
    homepage: 'https://xpress.jobs/',
    searchUrl: title => `https://xpress.jobs/jobs?KeyWord=${q(title)}&page=1`,
  },
  {
    id: 'ikman',
    label: 'ikmanJOBS',
    regions: ['LK'],
    homepage: 'https://ikman.lk/en/ads/sri-lanka/jobs',
    searchUrl: title => `https://ikman.lk/en/ads/sri-lanka/jobs?query=${q(title)}`,
  },
  {
    id: 'dreamjobs',
    label: 'DreamJobs.lk',
    regions: ['LK'],
    homepage: 'https://dreamjobs.lk/',
    searchUrl: title => `https://dreamjobs.lk/search?q=${q(title)}`,
  },
  {
    id: 'finders',
    label: 'Finders.lk',
    regions: ['LK'],
    homepage: 'https://finders.lk/',
    searchUrl: title => `https://finders.lk/keyword-search?keyword_data=${q(title)}`,
  },
  { id: 'topjobs', label: 'TopJobs', regions: ['LK'], homepage: 'https://www.topjobs.lk/' },
  { id: 'rooster', label: 'Rooster', regions: ['LK'], homepage: 'https://rooster.jobs/' },
  { id: 'jobster', label: 'Jobster', regions: ['LK'], homepage: 'https://jobster.lk/' },
];

/** Switch documents use a prefix, so a link-out never shares a source's ID. */
export const linkOutSwitchId = (siteId: string) => `link:${siteId}`;

export interface LinkOut {
  id: string;
  label: string;
  url: string;
  /** False when the link opens the home page and the user must search there. */
  prefilled: boolean;
}

export function buildLinkOuts(
  title: string,
  search: Pick<JobSearch, 'region' | 'globalScope' | 'countries'>,
  enabledIds?: string[]
): LinkOut[] {
  const place =
    search.region === 'LK'
      ? 'Sri Lanka'
      : search.globalScope === 'countries' && search.countries.length === 1
        ? countryName(search.countries[0])
        : '';
  return LINK_OUT_SITES.filter(
    site => site.regions.includes(search.region) && (!enabledIds || enabledIds.includes(site.id))
  ).map(site => ({
    id: site.id,
    label: site.label,
    prefilled: Boolean(site.searchUrl && title),
    url: site.searchUrl && title ? site.searchUrl(title, place) : site.homepage,
  }));
}
