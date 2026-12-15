'use client';

import { Button } from '@/components/ui/button';
import { fadeInUp } from '@/lib/motion';
import {
  formatSalary,
  JOB_TYPE_LABELS,
  postedLabel,
  postingLocation,
  uniqueLocations,
} from '@/lib/jobs/labels';
import type { MatchResponse } from '@/lib/jobs/matches';
import type { MatchStatus } from '@/lib/jobs/types';
import { cn } from '@/lib/utils';
import { motion } from 'framer-motion';
import { AlertTriangle, Banknote, Briefcase, Building2, Calendar, ExternalLink, MapPin, Send } from 'lucide-react';
import { useState } from 'react';

const VISIBLE_LOCATIONS = 3;
/** About two lines on a phone. Longer text gets a "Show more" button. */
const SHORT_TEXT = 90;

const STATUS_STYLE: Record<MatchStatus, string> = {
  new: 'border-primary/20 bg-primary/10 text-primary',
  viewed:
    'border-gray-200 bg-gray-100 text-gray-700 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300',
  applied:
    'border-green-200 bg-green-100 text-green-800 dark:border-green-800/50 dark:bg-green-500/10 dark:text-green-400',
  dismissed:
    'border-gray-200 bg-gray-100 text-gray-500 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-400',
};
const STATUS_LABEL: Record<MatchStatus, string> = {
  new: 'New',
  viewed: 'Viewed',
  applied: 'Applied',
  dismissed: 'Dismissed',
};

interface JobMatchCardProps {
  match: MatchResponse;
  onStatusChange: (match: MatchResponse, status: MatchStatus) => void;
  onSendApplication: (match: MatchResponse) => void;
  onOpenEmail: (emailHistoryId: string) => void;
}

const badge = 'rounded-full border px-2.5 py-0.5 text-xs font-semibold';
const external = { target: '_blank', rel: 'noopener noreferrer' } as const;

export function JobMatchCard({
  match,
  onStatusChange,
  onSendApplication,
  onOpenEmail,
}: JobMatchCardProps) {
  const [showAllLocations, setShowAllLocations] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const locations = uniqueLocations(match.postings);
  const hidden = locations.length - VISIBLE_LOCATIONS;
  const openPosting = match.postings.find(posting => !posting.isClosed) ?? match.postings[0];
  const applyUrl = openPosting?.url ?? match.applyUrl;
  const details = match.description || match.excerpt;
  const hasMore = details.length > Math.min(match.excerpt.length, SHORT_TEXT);
  const canSendEmail =
    Boolean(match.applicationEmail) &&
    !match.isClosed &&
    !match.isScheduled &&
    match.status !== 'applied';
  const company = match.company ?? 'Company not stated';

  const markViewed = () => {
    if (match.status === 'new') onStatusChange(match, 'viewed');
  };

  return (
    <motion.article
      variants={fadeInUp}
      aria-label={`${match.title} at ${company}`}
      className={cn(
        'rounded-2xl border border-gray-200 bg-white p-6 shadow-sm dark:border-gray-800 dark:bg-gray-900',
        match.status === 'dismissed' && 'opacity-70'
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">{match.title}</h3>
        <span className={cn(badge, STATUS_STYLE[match.status])}>{STATUS_LABEL[match.status]}</span>
        {match.isScheduled && match.status !== 'applied' && (
          <span
            className={cn(
              badge,
              'border-yellow-200 bg-yellow-100 text-yellow-800 dark:border-yellow-800/50 dark:bg-yellow-500/10 dark:text-yellow-400'
            )}
          >
            Email scheduled
          </span>
        )}
        {match.isClosed && (
          <span
            className={cn(
              badge,
              'border-red-200 bg-red-50 text-red-700 dark:border-red-800/50 dark:bg-red-500/10 dark:text-red-400'
            )}
          >
            No longer available
          </span>
        )}
      </div>

      <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-sm text-gray-600 dark:text-gray-400">
        <span className="inline-flex items-center gap-1.5">
          <Building2 className="h-4 w-4" aria-hidden /> {company}
        </span>
        {match.jobType && (
          <span className="inline-flex items-center gap-1.5">
            <Briefcase className="h-4 w-4" aria-hidden /> {JOB_TYPE_LABELS[match.jobType]}
          </span>
        )}
        {match.salary && (
          <span className="inline-flex items-center gap-1.5">
            <Banknote className="h-4 w-4" aria-hidden /> {formatSalary(match.salary)}
          </span>
        )}
        {match.postedAt && (
          <span className="inline-flex items-center gap-1.5">
            <Calendar className="h-4 w-4" aria-hidden /> {postedLabel(match.postedAt)}
          </span>
        )}
      </div>

      <ul className="mt-3 flex flex-wrap gap-2" aria-label="Locations">
        {(showAllLocations ? locations : locations.slice(0, VISIBLE_LOCATIONS)).map(location => (
          <li
            key={location}
            className="inline-flex items-center gap-1 rounded-full border border-gray-200 bg-gray-50 px-2.5 py-1 text-xs font-medium text-gray-700 dark:border-gray-700 dark:bg-gray-800/60 dark:text-gray-300"
          >
            <MapPin className="h-3.5 w-3.5" aria-hidden /> {location}
          </li>
        ))}
        {hidden > 0 && !showAllLocations && (
          <li>
            <button
              type="button"
              onClick={() => setShowAllLocations(true)}
              className="rounded-full border border-primary/30 px-2.5 py-1 text-xs font-medium text-primary hover:bg-primary/5"
            >
              +{hidden} more
            </button>
          </li>
        )}
      </ul>

      {details && (
        <div className="mt-3">
          <p
            className={cn(
              'whitespace-pre-line break-words text-sm text-gray-600 dark:text-gray-400',
              !showDetails && 'line-clamp-2'
            )}
          >
            {showDetails ? details : match.excerpt || details}
          </p>
          {hasMore && (
            <button
              type="button"
              aria-expanded={showDetails}
              onClick={() => {
                setShowDetails(!showDetails);
                markViewed();
              }}
              className="mt-1 text-sm font-medium text-primary hover:underline"
            >
              {showDetails ? 'Show less' : 'Show more'}
            </button>
          )}
        </div>
      )}

      <div className="mt-4 rounded-xl bg-muted/50 px-4 py-3">
        <p className="text-xs font-semibold text-muted-foreground">Found on</p>
        <ul className="mt-1 space-y-1">
          {match.postings.map(posting => (
            <li key={posting.url} className="text-sm">
              <a
                href={posting.url}
                {...external}
                onClick={markViewed}
                className="inline-flex items-center gap-1.5 font-medium text-primary hover:underline"
              >
                {posting.label}, {postingLocation(posting)}
                <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                <span className="sr-only">(opens in a new tab)</span>
              </a>
              {posting.isClosed && !match.isClosed && (
                <span className="ml-2 text-xs text-muted-foreground">No longer available</span>
              )}
            </li>
          ))}
        </ul>
      </div>

      {match.applicationEmail && (
        <div className="mt-3 text-sm text-gray-600 dark:text-gray-400">
          <p>
            Applications by email:{' '}
            <span className="break-all font-medium text-foreground">{match.applicationEmail}</span>
          </p>
          {match.emailIsPersonal && (
            <p className="mt-1 flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-400">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
              This is a free email address, not a company one. Check the employer before you send
              your CV.
            </p>
          )}
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {canSendEmail && (
          <Button onClick={() => onSendApplication(match)}>
            <Send /> Send application
          </Button>
        )}
        {!match.isClosed && (
          <Button variant={canSendEmail ? 'outline' : 'default'} asChild>
            <a href={applyUrl} {...external} onClick={markViewed}>
              Apply on site <ExternalLink />
            </a>
          </Button>
        )}
        {match.companyWebsite && (
          <Button variant="outline" asChild>
            <a href={match.companyWebsite} {...external} onClick={markViewed}>
              Company website <ExternalLink />
            </a>
          </Button>
        )}
        <div className="flex flex-wrap gap-1 sm:ml-auto">
          {match.status === 'applied' ? (
            match.emailHistoryId ? (
              <Button variant="ghost" onClick={() => onOpenEmail(match.emailHistoryId ?? '')}>
                View sent email
              </Button>
            ) : (
              <Button variant="ghost" onClick={() => onStatusChange(match, 'viewed')}>
                Not applied yet
              </Button>
            )
          ) : match.status === 'dismissed' ? (
            <Button variant="ghost" onClick={() => onStatusChange(match, 'viewed')}>
              Restore
            </Button>
          ) : (
            <>
              <Button variant="ghost" onClick={() => onStatusChange(match, 'applied')}>
                Mark as applied
              </Button>
              <Button variant="ghost" onClick={() => onStatusChange(match, 'dismissed')}>
                Dismiss
              </Button>
            </>
          )}
        </div>
      </div>
    </motion.article>
  );
}
