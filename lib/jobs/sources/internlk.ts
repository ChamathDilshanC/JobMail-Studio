import * as cheerio from 'cheerio';
import { z } from 'zod';
import { safeUrl } from '../text';
import { fetchText, SourceError } from './http';
import { describeJob, parseItems, toDate } from './normalize';
import type { JobSource } from './types';

const schema = z.object({
  title: z.string().min(1),
  link: z.string().startsWith('https://intern.lk/jobs/'),
  category: z.string(),
  description: z.string(),
  pubDate: z.string(),
});

/**
 * Internships and first jobs in Sri Lanka. Only the official RSS feed is read,
 * never job pages. Off by default until Intern.lk confirms this use.
 */
export const internlk: JobSource = {
  id: 'internlk',
  label: 'Intern.lk',
  homepage: 'https://intern.lk/',
  region: 'LK',
  enabledByDefault: false,
  allowsEmailApply: false,
  minRequestGapMs: 10_000,
  plan: () => [
    {
      key: 'newest',
      maxPages: 1,
      fetchPage: async (_cursor, signal) => {
        const $ = cheerio.load(await fetchText('https://intern.lk/api/public/jobs.rss', signal), {
          xml: true,
        });
        if ($('rss > channel').length === 0) throw new SourceError('bad_data');
        const items = $('channel > item')
          .toArray()
          .map(element => {
            const field = (name: string) => $(element).children(name).first().text().trim();
            return {
              title: field('title'),
              link: field('link'),
              category: field('category'),
              description: field('description'),
              pubDate: field('pubDate'),
            };
          });
        return {
          cursor: null,
          jobs: parseItems(items, schema, item => {
            const url = safeUrl(item.link);
            // The feed writes "Job title · Company".
            const divider = item.title.lastIndexOf(' · ');
            if (!url) return null;
            const isRemote = /^remote$/i.test(item.category);
            return {
              source: 'internlk',
              sourceJobId: url.slice(url.lastIndexOf('/') + 1),
              url,
              title: (divider > 0 ? item.title.slice(0, divider) : item.title).trim(),
              company: divider > 0 ? item.title.slice(divider + 3).trim() || null : null,
              location: isRemote
                ? 'Remote'
                : item.category
                  ? `${item.category}, Sri Lanka`
                  : 'Sri Lanka',
              countries: ['LK'],
              worldwide: false,
              isRemote,
              jobType: null,
              postedAt: toDate(item.pubDate),
              closesAt: null,
              salary: null,
              companyWebsite: null,
              ...describeJob(item.description, false),
            };
          }),
        };
      },
    },
  ],
};
