import { createHash } from 'crypto';
import { titleKey } from './matchTitle';

const COMPANY_SUFFIX =
  /\b(private|pvt|pte|pty|limited|ltd|llc|llp|plc|inc|incorporated|corp|corporation|co|gmbh|ag|sa|srl|bv|nv)\b/g;

export function normalizeCompany(company: string | null | undefined): string {
  const text = (company ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’.]/g, '')
    .replace(new RegExp('[^\\p{L}\\p{N}]+', 'gu'), ' ');
  const trimmed = text.replace(COMPANY_SUFFIX, ' ').replace(/\s+/g, ' ').trim();
  return trimmed || text.trim();
}

const TRACKING_PARAMETER = /^(utm_\w+|ref|referrer|source|src|fbclid|gclid|mc_[ce]id|trk)$/i;

/** A posting URL without tracking parameters, so the same page compares equal. */
export function canonicalUrl(value: string): string {
  const url = new URL(value);
  Array.from(url.searchParams.keys())
    .filter(name => TRACKING_PARAMETER.test(name))
    .forEach(name => url.searchParams.delete(name));
  url.searchParams.sort();
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  return `${host}${url.pathname.replace(/\/+$/, '')}${url.search}`;
}

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

/**
 * Identify a job by title and company, so the same job on several sites is one
 * match. Location is left out because sites describe it differently. Without a
 * company name the URL is used, so unrelated jobs are never merged.
 */
export function jobHash(job: { title: string; company: string | null; url: string }): string {
  const company = normalizeCompany(job.company);
  return sha256(company ? `job|${titleKey(job.title)}|${company}` : `url|${canonicalUrl(job.url)}`);
}
