import { simplifyName } from './places';
import type { JobSearch, NormalizedJob } from './types';

/**
 * Whether a job is open to the chosen region. Only the source's structured
 * location is used, never wording in the title or description.
 */
export function matchesRegion(
  job: Pick<NormalizedJob, 'countries' | 'worldwide'>,
  search: Pick<JobSearch, 'region' | 'globalScope' | 'countries'>
): boolean {
  if (job.worldwide) return true;
  if (search.region === 'LK') return job.countries.includes('LK');
  if (search.globalScope === 'anywhere') return false;
  return search.countries.some(country => job.countries.includes(country));
}

/**
 * Apply the optional filters. A remote or island-wide job satisfies a city
 * filter. A job that does not state its type is kept, because hiding it could
 * hide a full title match.
 */
export function matchesFilters(
  job: Pick<NormalizedJob, 'location' | 'isRemote' | 'jobType'>,
  { location, remoteOnly, jobTypes }: JobSearch['filters']
): boolean {
  if (remoteOnly && !job.isRemote) return false;
  if (jobTypes.length && job.jobType && !jobTypes.includes(job.jobType)) return false;
  if (!location || job.isRemote) return true;
  const place = simplifyName(job.location).replace(/-/g, ' ');
  return place.includes(simplifyName(location).replace(/-/g, ' ')) || /\bisland ?wide\b/.test(place);
}
