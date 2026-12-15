'use client';

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { buildLinkOuts } from '@/lib/jobs/linkOuts';
import type { JobSearch } from '@/lib/jobs/types';
import { ExternalLink } from 'lucide-react';
import { useState } from 'react';

interface JobLinkOutsProps {
  titles: string[];
  search: Pick<JobSearch, 'region' | 'globalScope' | 'countries'>;
  enabledIds: string[];
}

const buttonClass =
  'inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-2 text-sm font-medium text-foreground transition-colors hover:border-primary/40 hover:bg-primary/5';

/** Sites we may not search for the user. The browser opens them in a new tab. */
export function JobLinkOuts({ titles, search, enabledIds }: JobLinkOutsProps) {
  const [chosen, setChosen] = useState('');
  const title = titles.includes(chosen) ? chosen : (titles[0] ?? '');
  const links = buildLinkOuts(title, search, enabledIds);
  if (links.length === 0) return null;
  const prefilled = links.filter(link => link.prefilled);
  const homeOnly = links.filter(link => !link.prefilled);

  const button = (link: (typeof links)[number]) => (
    <a
      key={link.id}
      href={link.url}
      target="_blank"
      rel="noopener noreferrer"
      className={buttonClass}
    >
      {link.prefilled ? `Search on ${link.label}` : `Open ${link.label}`}
      <ExternalLink className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
      <span className="sr-only">(opens in a new tab)</span>
    </a>
  );

  return (
    <section
      aria-labelledby="also-search-on"
      className="rounded-2xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-gray-900"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="also-search-on" className="font-semibold text-foreground">
            Also search on
          </h2>
          <p className="text-sm text-muted-foreground">
            These sites are not searched automatically. Their results do not appear on this page.
          </p>
        </div>
        {prefilled.length > 0 && titles.length > 1 && (
          <Select value={title} onValueChange={setChosen}>
            <SelectTrigger className="w-full sm:w-64" aria-label="Job title to search for">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {titles.map(item => (
                <SelectItem key={item} value={item}>
                  {item}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>
      {prefilled.length > 0 && (
        <div className="mt-4">
          <p className="mb-2 text-xs text-muted-foreground">
            Opens a search for <strong className="text-foreground">{title}</strong>
          </p>
          <div className="flex flex-wrap gap-2">{prefilled.map(button)}</div>
        </div>
      )}
      {homeOnly.length > 0 && (
        <div className="mt-4">
          <p className="mb-2 text-xs text-muted-foreground">
            Opens the home page. You will need to search there yourself.
          </p>
          <div className="flex flex-wrap gap-2">{homeOnly.map(button)}</div>
        </div>
      )}
    </section>
  );
}
