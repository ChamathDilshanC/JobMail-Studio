'use client';

import { JobLinkOuts } from '@/app/components/jobs/JobLinkOuts';
import { JobMatchCard } from '@/app/components/jobs/JobMatchCard';
import { JobPreferencesPanel } from '@/app/components/jobs/JobPreferencesPanel';
import type { PageType } from '@/components/sidebar-01/types';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth } from '@/contexts/AuthContext';
import {
  loadLatestRun,
  loadMatches,
  loadPreferences,
  loadSources,
  runNow,
  updateMatch,
  type MatchPage,
  type SourceList,
} from '@/lib/jobs/client';
import { dayLabel, regionLabel, runNotice, timeLabel, type RunNotice } from '@/lib/jobs/labels';
import type { MatchResponse, RunResponse } from '@/lib/jobs/matches';
import { storePrefill } from '@/lib/jobs/prefill';
import type { PreferencesResponse } from '@/lib/jobs/preferences';
import type { MatchStatus, Region } from '@/lib/jobs/types';
import { fadeInUp, staggerContainer } from '@/lib/motion';
import { requestHistoryEmail } from '@/lib/openHistoryEmail';
import { getCachedData, setCachedData } from '@/lib/pageDataCache';
import { showToast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { motion } from 'framer-motion';
import { Loader2, Radar, RefreshCw, Settings2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

type StatusFilter = MatchStatus | 'all';

const STATUS_FILTERS: [StatusFilter, string][] = [
  ['all', 'All'],
  ['new', 'New'],
  ['viewed', 'Viewed'],
  ['applied', 'Applied'],
  ['dismissed', 'Dismissed'],
];

interface Overview {
  preferences: PreferencesResponse;
  saved: boolean;
  run: RunResponse | null;
  sources: SourceList;
}

const NOTICE_STYLE: Record<RunNotice['tone'], string> = {
  info: 'border-blue-200 bg-blue-50 text-blue-900 dark:border-blue-900 dark:bg-blue-950/30 dark:text-blue-200',
  warning:
    'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200',
  error:
    'border-red-300 bg-red-50 text-red-900 dark:border-red-800 dark:bg-red-950/30 dark:text-red-200',
};

const message = (error: unknown) =>
  error instanceof Error ? error.message : 'Something went wrong. Please try again.';

/** Matches in list order, split by the day they were found. */
function groupByDay(matches: MatchResponse[]): { day: string; items: MatchResponse[] }[] {
  const groups: { day: string; items: MatchResponse[] }[] = [];
  for (const match of matches) {
    const day = dayLabel(match.foundAt);
    const last = groups[groups.length - 1];
    if (last?.day === day) last.items.push(match);
    else groups.push({ day, items: [match] });
  }
  return groups;
}

function LoadingCards() {
  return (
    <div className="space-y-4" role="status" aria-label="Loading">
      {[0, 1, 2].map(item => (
        <div
          key={item}
          className="space-y-3 rounded-2xl border border-gray-200 bg-white p-6 dark:border-gray-800 dark:bg-gray-900"
        >
          <Skeleton className="h-5 w-64 max-w-full" />
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-16 w-full" />
        </div>
      ))}
    </div>
  );
}

export default function JobMatches({
  onNavigate,
}: {
  onNavigate: (page: PageType) => void;
}) {
  const { user, isAuthenticated } = useAuth();
  const uid = user?.uid;
  const cacheKey = `job-matches:${uid}`;
  const [overview, setOverview] = useState<Overview | null>(
    () => getCachedData<Overview>(cacheKey) ?? null
  );
  const [page, setPage] = useState<MatchPage | null>(null);
  const [status, setStatus] = useState<StatusFilter>('all');
  const [region, setRegion] = useState<Region | 'all'>('all');
  const [showSettings, setShowSettings] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [error, setError] = useState('');
  // Ignore an answer that arrives after the filter changed again.
  const latestRequest = useRef(0);

  const refreshOverview = useCallback(async () => {
    const [{ preferences, saved }, run] = await Promise.all([loadPreferences(), loadLatestRun()]);
    const sources = await loadSources(preferences.region);
    const next = { preferences, saved, run, sources };
    setCachedData(cacheKey, next);
    setOverview(next);
  }, [cacheKey]);

  const refreshMatches = useCallback(async () => {
    const id = ++latestRequest.current;
    const next = await loadMatches({
      status: status === 'all' ? undefined : status,
      region: region === 'all' ? undefined : region,
    });
    if (id === latestRequest.current) setPage(next);
  }, [status, region]);

  const load = useCallback(
    (action: () => Promise<unknown>) => {
      if (!uid) return;
      setError('');
      action().catch(failure => setError(message(failure)));
    },
    [uid]
  );

  useEffect(() => load(refreshOverview), [load, refreshOverview]);
  useEffect(() => {
    setPage(null);
    load(refreshMatches);
  }, [load, refreshMatches]);

  const handleRunNow = async () => {
    setIsRunning(true);
    try {
      const { run } = await runNow();
      const found = run?.counts.stored ?? 0;
      if (run?.status === 'failed') {
        showToast('error', 'Search Failed', 'The job sources could not be searched.');
      } else {
        showToast(
          'success',
          'Search Finished',
          found === 0
            ? 'No new full title matches this time.'
            : `${found} new ${found === 1 ? 'match' : 'matches'} found.`
        );
      }
      await Promise.all([refreshOverview(), refreshMatches()]);
    } catch (failure) {
      showToast('warning', 'Search Not Started', message(failure));
    } finally {
      setIsRunning(false);
    }
  };

  const handleStatusChange = async (match: MatchResponse, next: MatchStatus) => {
    try {
      const updated = await updateMatch(match.id, {
        status: next,
        ...(next === 'applied' ? { appliedVia: 'site' as const } : {}),
      });
      // Counts change, but the card stays in view until the list is reloaded.
      setPage(current =>
        current && {
          ...current,
          matches:
            next === 'dismissed' || match.status === 'dismissed'
              ? current.matches.filter(item => item.id !== match.id)
              : current.matches.map(item => (item.id === match.id ? updated : item)),
          counts: {
            ...current.counts,
            [match.status]: current.counts[match.status] - 1,
            [next]: current.counts[next] + 1,
          },
        }
      );
    } catch (failure) {
      showToast('error', 'Not Updated', message(failure));
    }
  };

  const handleSendApplication = (match: MatchResponse) => {
    if (!uid) return;
    if (match.status === 'new') void handleStatusChange(match, 'viewed');
    storePrefill(uid, match);
    onNavigate('send-email');
  };

  const handleOpenEmail = (emailHistoryId: string) => {
    if (!uid) return;
    requestHistoryEmail(uid, emailHistoryId);
    onNavigate('history');
  };

  const handleLoadMore = async () => {
    if (!page?.nextCursor) return;
    const id = latestRequest.current;
    setIsLoadingMore(true);
    try {
      const next = await loadMatches({
        status: status === 'all' ? undefined : status,
        region: region === 'all' ? undefined : region,
        cursor: page.nextCursor,
      });
      if (id === latestRequest.current) {
        setPage(current => current && { ...next, matches: current.matches.concat(next.matches) });
      }
    } catch (failure) {
      showToast('error', 'Not Loaded', message(failure));
    } finally {
      setIsLoadingMore(false);
    }
  };

  if (!isAuthenticated) {
    return (
      <div className="w-full">
        <h1 className="mb-2 text-2xl font-semibold tracking-tight text-foreground">Job Matches</h1>
        <p className="text-sm text-muted-foreground">
          Sign in with Google to get new jobs that match your titles every day.
        </p>
      </div>
    );
  }

  const { preferences, saved = false, run = null, sources } = overview ?? {};
  const isFirstVisit = overview !== null && !saved;
  const notice = run && runNotice(run, preferences?.retryAt ?? null);
  const total = page ? page.counts.new + page.counts.viewed + page.counts.applied : 0;
  const finishedToday =
    run?.finishedAt && run.status !== 'failed' && dayLabel(run.finishedAt) === 'Today';
  const foundToday = page?.matches.some(match => dayLabel(match.foundAt) === 'Today');
  const searched = run?.sources.filter(source => source.status !== 'skipped') ?? [];

  return (
    <motion.div
      variants={staggerContainer(0.06)}
      initial="hidden"
      animate="visible"
      className="w-full space-y-6"
    >
      <motion.header variants={fadeInUp} className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">Job Matches</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            New jobs whose title fully matches one of yours, checked once a day.
          </p>
          {preferences && saved && (
            <p className="mt-2 text-sm text-foreground">
              <span className="font-medium">Searching: {regionLabel(preferences)}</span>
              <span className="text-muted-foreground">
                {' · '}
                {preferences.enabled && preferences.nextRunAt
                  ? `Next search ${new Date(preferences.nextRunAt).toLocaleString('en-GB', {
                      weekday: 'short',
                      day: 'numeric',
                      month: 'short',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}`
                  : 'Daily search is off'}
              </span>
            </p>
          )}
        </div>
        {saved && (
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              aria-expanded={showSettings}
              onClick={() => setShowSettings(!showSettings)}
            >
              <Settings2 /> {showSettings ? 'Hide settings' : 'Search settings'}
            </Button>
            <Button onClick={handleRunNow} disabled={isRunning || !preferences?.titles.length}>
              {isRunning ? <Loader2 className="animate-spin" /> : <RefreshCw />}
              {isRunning ? 'Searching' : 'Run now'}
            </Button>
          </div>
        )}
      </motion.header>

      {isRunning && (
        <p role="status" className="text-sm text-muted-foreground">
          Searching the job sources. This can take up to a minute.
        </p>
      )}

      {error && (
        <div
          role="alert"
          className={cn(
            'flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-5 text-sm',
            NOTICE_STYLE.error
          )}
        >
          <span>{error}</span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => load(() => Promise.all([refreshOverview(), refreshMatches()]))}
          >
            Try again
          </Button>
        </div>
      )}

      {!overview && !error && <LoadingCards />}

      {isFirstVisit && (
        <motion.div
          variants={fadeInUp}
          className="rounded-2xl border border-primary/20 bg-primary/5 p-6"
        >
          <h2 className="font-semibold text-foreground">Set up your daily search</h2>
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
            Save the job titles you want and choose where to search. Each day you see only jobs you
            have not seen before. If a job gives an application email, you can open it in Send Email
            with the details already filled in. Nothing is sent without you.
          </p>
        </motion.div>
      )}

      {overview && (showSettings || isFirstVisit) && (
        <JobPreferencesPanel
          preferences={overview.preferences}
          saved={overview.saved}
          sources={overview.sources}
          onRegionChange={next =>
            load(async () => {
              const list = await loadSources(next);
              setOverview(current => current && { ...current, sources: list });
            })
          }
          onSaved={() => {
            setShowSettings(false);
            load(refreshOverview);
          }}
        />
      )}

      {notice && (
        <div className={cn('rounded-2xl border p-5 text-sm', NOTICE_STYLE[notice.tone])}>
          <p className="font-semibold">{notice.title}</p>
          <p className="mt-0.5">{notice.text}</p>
        </div>
      )}

      {run?.digest === 'reconnect' && (
        <div className={cn('rounded-2xl border p-5 text-sm', NOTICE_STYLE.warning)}>
          <p className="font-semibold">Your email summary could not be sent</p>
          <p className="mt-0.5">
            Your matches are saved below. Sign out and sign in with Google again to allow sending
            in the background.
          </p>
        </div>
      )}

      {saved && (
        <section aria-label="Your matches" className="space-y-5">
          <div className="flex flex-wrap items-center gap-2">
            {STATUS_FILTERS.map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={status === value}
                onClick={() => setStatus(value)}
                className={cn(
                  'rounded-full border px-3 py-1.5 text-sm font-medium transition-colors',
                  status === value
                    ? 'border-[#3b3be3] bg-[#3b3be3] text-white dark:border-[#818cf8] dark:bg-[#818cf8]'
                    : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300 hover:text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-300 dark:hover:border-gray-600'
                )}
              >
                {label}
                {page && ` (${value === 'all' ? total : page.counts[value]})`}
              </button>
            ))}
            <select
              aria-label="Region"
              value={region}
              onChange={event => setRegion(event.target.value as Region | 'all')}
              className="h-9 rounded-full border border-gray-200 bg-white px-3 text-sm font-medium text-gray-600 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-300 sm:ml-auto"
            >
              <option value="all">All regions</option>
              <option value="LK">Sri Lanka</option>
              <option value="GLOBAL">Global (remote only)</option>
            </select>
          </div>

          {finishedToday && page && !foundToday && status === 'all' && (
            <div className="rounded-2xl border border-gray-200 bg-white p-6 dark:border-gray-800 dark:bg-gray-900">
              <h2 className="font-semibold text-foreground">No new full matches today</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                {searched.length > 0 &&
                  `Searched ${searched.map(source => source.label).join(', ')} at ${timeLabel(
                    run?.finishedAt ?? ''
                  )}. `}
                Many days have none, because only full title matches count. More titles, such as
                another level or &ldquo;Developer&rdquo; as well as &ldquo;Engineer&rdquo;, find more
                jobs.
              </p>
              <Button variant="link" className="mt-1 px-0" onClick={() => setShowSettings(true)}>
                Edit job titles
              </Button>
            </div>
          )}

          {!page && !error && <LoadingCards />}

          {page && page.matches.length === 0 && !(finishedToday && status === 'all') && (
            <div className="rounded-2xl border border-gray-200 bg-white p-12 text-center dark:border-gray-800 dark:bg-gray-900">
              <Radar className="mx-auto mb-4 h-14 w-14 text-gray-300 dark:text-gray-700" aria-hidden />
              <h2 className="mb-2 text-xl font-semibold text-gray-700 dark:text-gray-200">
                {status === 'all' ? 'No matches yet' : `No ${status} matches`}
              </h2>
              <p className="text-gray-500 dark:text-gray-400">
                {status !== 'all'
                  ? 'Choose another filter to see your other matches.'
                  : preferences?.enabled
                    ? 'Your matches appear here after the next daily search. You can also run one now.'
                    : 'Turn on the daily search in Search settings, or run one now.'}
              </p>
            </div>
          )}

          {page &&
            groupByDay(page.matches).map(({ day, items }) => (
              <section key={day} aria-label={day} className="space-y-4">
                <h2 className="text-sm font-semibold text-muted-foreground">{day}</h2>
                {/* Not a child of the page animation, so loaded cards appear at once. */}
                <motion.div
                  variants={staggerContainer(0.05)}
                  initial="hidden"
                  animate="visible"
                  className="space-y-4"
                >
                  {items.map(match => (
                    <JobMatchCard
                      key={match.id}
                      match={match}
                      onStatusChange={handleStatusChange}
                      onSendApplication={handleSendApplication}
                      onOpenEmail={handleOpenEmail}
                    />
                  ))}
                </motion.div>
              </section>
            ))}

          {page?.nextCursor && (
            <div className="text-center">
              <Button variant="outline" onClick={handleLoadMore} disabled={isLoadingMore}>
                {isLoadingMore && <Loader2 className="animate-spin" />} Show older matches
              </Button>
            </div>
          )}
        </section>
      )}

      {preferences && sources && saved && (
        <JobLinkOuts
          titles={preferences.titles}
          search={preferences}
          enabledIds={sources.linkOuts}
        />
      )}
    </motion.div>
  );
}
