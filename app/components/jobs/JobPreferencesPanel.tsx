'use client';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { savePreferences, type SourceList } from '@/lib/jobs/client';
import { JOB_TYPE_LABELS } from '@/lib/jobs/labels';
import type { PreferencesResponse } from '@/lib/jobs/preferences';
import type { PreferencesInput } from '@/lib/jobs/schemas';
import { JOB_TYPES, MAX_TITLES, RESULT_LIMITS, type Region } from '@/lib/jobs/types';
import { showToast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { ArrowDown, ArrowUp, Loader2, Plus, X } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { CountryPicker } from './CountryPicker';
import { JobTitleInput } from './JobTitleInput';

interface JobPreferencesPanelProps {
  preferences: PreferencesResponse;
  /** False until the user saves for the first time. */
  saved: boolean;
  sources: SourceList | null;
  onRegionChange: (region: Region) => void;
  onSaved: (preferences: PreferencesResponse) => void;
}

const toForm = (preferences: PreferencesResponse): PreferencesInput => ({
  titles: preferences.titles,
  region: preferences.region,
  globalScope: preferences.globalScope,
  countries: preferences.countries,
  filters: preferences.filters,
  resultLimit: preferences.resultLimit,
  enabled: preferences.enabled,
  runAtLocal: preferences.runAtLocal,
  timeZone: preferences.timeZone,
  digestEnabled: preferences.digestEnabled,
});

const browserTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

function Choice({
  name,
  checked,
  onSelect,
  children,
  hint,
}: {
  name: string;
  checked: boolean;
  onSelect: () => void;
  children: ReactNode;
  hint?: string;
}) {
  return (
    <label
      className={cn(
        'flex flex-1 cursor-pointer items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-sm transition-colors',
        checked ? 'border-primary bg-primary/5' : 'border-input hover:border-primary/40'
      )}
    >
      <input
        type="radio"
        name={name}
        checked={checked}
        onChange={onSelect}
        className="mt-0.5 h-4 w-4 accent-primary"
      />
      <span>
        <span className="font-medium text-foreground">{children}</span>
        {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
      </span>
    </label>
  );
}

const selectClass =
  'h-9 w-full rounded-md border border-input bg-background px-3 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring';

export function JobPreferencesPanel({
  preferences,
  saved,
  sources,
  onRegionChange,
  onSaved,
}: JobPreferencesPanelProps) {
  const [form, setForm] = useState(() => toForm(preferences));
  const [newTitle, setNewTitle] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!saved) setForm(current => ({ ...current, timeZone: browserTimeZone() }));
  }, [saved]);

  const timeZones = useMemo(
    () => Array.from(new Set([form.timeZone, 'UTC', ...Intl.supportedValuesOf('timeZone')])).sort(),
    [form.timeZone]
  );

  const change = (update: Partial<PreferencesInput>) => {
    setError('');
    setForm(current => ({ ...current, ...update }));
  };
  const changeFilters = (update: Partial<PreferencesInput['filters']>) =>
    change({ filters: { ...form.filters, ...update } });
  const changeRegion = (region: Region) => {
    change({ region });
    onRegionChange(region);
  };

  const withNewTitle = (title = newTitle): string[] =>
    form.titles.concat(title).filter(item => item.trim());
  const addTitle = (title = newTitle) => {
    change({ titles: withNewTitle(title) });
    setNewTitle('');
  };
  const replaceTitle = (index: number, title: string) =>
    change({ titles: form.titles.map((item, at) => (at === index ? title : item)) });
  const moveTitle = (index: number, offset: number) => {
    const titles = form.titles.slice();
    const [title] = titles.splice(index, 1);
    titles.splice(index + offset, 0, title);
    change({ titles });
  };

  const save = async () => {
    setIsSaving(true);
    setError('');
    try {
      // A title typed but not added yet is clearly meant to be saved.
      const { preferences: updated } = await savePreferences({ ...form, titles: withNewTitle() });
      setForm(toForm(updated));
      setNewTitle('');
      onSaved(updated);
      showToast(
        'success',
        'Search Saved',
        updated.enabled && updated.nextRunAt
          ? `Next search: ${new Date(updated.nextRunAt).toLocaleString('en-GB', {
              dateStyle: 'medium',
              timeStyle: 'short',
            })}.`
          : 'Daily matches are off. You can still run a search yourself.'
      );
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Your changes were not saved.');
    } finally {
      setIsSaving(false);
    }
  };

  const isFull = form.titles.length >= MAX_TITLES;

  return (
    <form
      aria-label="Search settings"
      className="space-y-7 rounded-2xl border border-gray-200 bg-white p-6 shadow-sm dark:border-gray-800 dark:bg-gray-900"
      onSubmit={event => {
        event.preventDefault();
        save();
      }}
    >
      <fieldset>
        <legend className="mb-2 text-sm font-semibold text-foreground">Search region</legend>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Choice
            name="region"
            checked={form.region === 'LK'}
            onSelect={() => changeRegion('LK')}
            hint="Jobs in Sri Lanka, and remote jobs open to Sri Lanka"
          >
            Sri Lanka
          </Choice>
          <Choice
            name="region"
            checked={form.region === 'GLOBAL'}
            onSelect={() => changeRegion('GLOBAL')}
            hint="Remote jobs from around the world"
          >
            Global (remote only)
          </Choice>
        </div>
        {form.region === 'GLOBAL' && (
          <div className="mt-3 space-y-3 rounded-xl bg-muted/50 p-4">
            <div className="flex flex-col gap-2 sm:flex-row">
              <Choice
                name="scope"
                checked={form.globalScope === 'anywhere'}
                onSelect={() => change({ globalScope: 'anywhere' })}
                hint="Remote jobs open to people in any country"
              >
                Anywhere / Remote
              </Choice>
              <Choice
                name="scope"
                checked={form.globalScope === 'countries'}
                onSelect={() => change({ globalScope: 'countries' })}
                hint="Remote jobs open to people in the countries you choose"
              >
                Choose countries
              </Choice>
            </div>
            {form.globalScope === 'countries' && (
              <CountryPicker
                value={form.countries}
                onChange={countries => change({ countries })}
              />
            )}
            <p className="text-sm text-muted-foreground">
              {form.globalScope === 'countries'
                ? 'Shows remote jobs you can do from these countries. On-site jobs abroad are not included yet.'
                : 'Shows remote jobs only. On-site jobs abroad are not included yet.'}
            </p>
          </div>
        )}
        {sources && sources.integrated.length > 0 && (
          <p className="mt-2 text-xs text-muted-foreground">
            Sources searched: {sources.integrated.map(source => source.label).join(', ')}
          </p>
        )}
      </fieldset>

      <fieldset>
        <legend className="text-sm font-semibold text-foreground">Job titles</legend>
        <p className="mb-3 text-xs text-muted-foreground">
          Only full title matches are shown, at the same level. &ldquo;Software Engineer&rdquo; does
          not find &ldquo;Senior Software Engineer&rdquo;, so add each title you want.
        </p>
        <ol className="space-y-2">
          {form.titles.map((title, index) => (
            <li key={index} className="flex items-center gap-1.5">
              <JobTitleInput
                value={title}
                label={`Job title ${index + 1}`}
                taken={form.titles.filter((_, at) => at !== index)}
                onChange={text => replaceTitle(index, text)}
                onPick={picked => replaceTitle(index, picked)}
                onBlur={() => {
                  if (!title.trim()) change({ titles: form.titles.filter((_, at) => at !== index) });
                }}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                disabled={index === 0}
                onClick={() => moveTitle(index, -1)}
                aria-label={`Move ${title} up`}
              >
                <ArrowUp />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                disabled={index === form.titles.length - 1}
                onClick={() => moveTitle(index, 1)}
                aria-label={`Move ${title} down`}
              >
                <ArrowDown />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => change({ titles: form.titles.filter((_, at) => at !== index) })}
                aria-label={`Remove ${title}`}
              >
                <X />
              </Button>
            </li>
          ))}
        </ol>
        <div className="mt-2 flex gap-2">
          <JobTitleInput
            value={newTitle}
            label="New job title"
            disabled={isFull}
            placeholder={isFull ? 'Maximum reached' : 'For example, Software Engineer Intern'}
            taken={form.titles}
            onChange={setNewTitle}
            onPick={addTitle}
            onEnter={addTitle}
          />
          <Button
            type="button"
            variant="outline"
            disabled={isFull || !newTitle.trim()}
            onClick={() => addTitle()}
          >
            <Plus /> Add
          </Button>
        </div>
        <p className="mt-1.5 text-xs text-muted-foreground">
          {form.titles.length} of {MAX_TITLES} titles.
        </p>
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="text-sm font-semibold text-foreground">Filters (optional)</legend>
        <div className="flex flex-wrap gap-2">
          {JOB_TYPES.map(type => {
            const active = form.filters.jobTypes.includes(type);
            return (
              <button
                key={type}
                type="button"
                aria-pressed={active}
                onClick={() =>
                  changeFilters({
                    jobTypes: active
                      ? form.filters.jobTypes.filter(item => item !== type)
                      : form.filters.jobTypes.concat(type),
                  })
                }
                className={cn(
                  'rounded-full border px-3 py-1.5 text-sm font-medium transition-colors',
                  active
                    ? 'border-primary bg-primary/10 text-primary'
                    : 'border-input text-muted-foreground hover:border-primary/40 hover:text-foreground'
                )}
              >
                {JOB_TYPE_LABELS[type]}
              </button>
            );
          })}
        </div>
        {form.filters.jobTypes.length > 0 && (
          <p className="text-xs text-muted-foreground">
            Jobs that do not state their type are still shown.
          </p>
        )}
        {form.region === 'LK' && (
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor="job-location" className="text-xs">
                City or district
              </Label>
              <Input
                id="job-location"
                className="mt-1"
                value={form.filters.location}
                maxLength={60}
                placeholder="Any"
                onChange={event => changeFilters({ location: event.target.value })}
              />
              <p className="mt-1 text-xs text-muted-foreground">Remote jobs are always included.</p>
            </div>
            <div className="flex items-center gap-3 sm:pt-2">
              <Switch
                id="job-remote-only"
                checked={form.filters.remoteOnly}
                onCheckedChange={remoteOnly => changeFilters({ remoteOnly })}
              />
              <Label htmlFor="job-remote-only">Remote jobs only</Label>
            </div>
          </div>
        )}
      </fieldset>

      <fieldset className="grid gap-4 sm:grid-cols-3">
        <legend className="mb-2 text-sm font-semibold text-foreground">Daily search</legend>
        <div>
          <Label htmlFor="job-time" className="text-xs">
            Time
          </Label>
          <Input
            id="job-time"
            type="time"
            className="mt-1"
            required
            value={form.runAtLocal}
            onChange={event => change({ runAtLocal: event.target.value })}
          />
        </div>
        <div>
          <Label htmlFor="job-zone" className="text-xs">
            Time zone
          </Label>
          <select
            id="job-zone"
            className={cn(selectClass, 'mt-1')}
            value={form.timeZone}
            onChange={event => change({ timeZone: event.target.value })}
          >
            {timeZones.map(zone => (
              <option key={zone} value={zone}>
                {zone.replace(/_/g, ' ')}
              </option>
            ))}
          </select>
        </div>
        <div>
          <Label htmlFor="job-limit" className="text-xs">
            New jobs per search
          </Label>
          <select
            id="job-limit"
            className={cn(selectClass, 'mt-1')}
            value={form.resultLimit}
            onChange={event => {
              const limit = RESULT_LIMITS.find(item => item === Number(event.target.value));
              if (limit) change({ resultLimit: limit });
            }}
          >
            {RESULT_LIMITS.map(limit => (
              <option key={limit} value={limit}>
                Up to {limit}
              </option>
            ))}
          </select>
        </div>
        <div className="flex items-start gap-3 sm:col-span-3">
          <Switch
            id="job-enabled"
            checked={form.enabled}
            onCheckedChange={enabled => change({ enabled })}
          />
          <div>
            <Label htmlFor="job-enabled">Search every day</Label>
            <p className="text-xs text-muted-foreground">
              Runs once a day at this time, even when this page is closed.
            </p>
          </div>
        </div>
        <div className="flex items-start gap-3 sm:col-span-3">
          <Switch
            id="job-digest"
            checked={form.digestEnabled}
            onCheckedChange={digestEnabled => change({ digestEnabled })}
          />
          <div>
            <Label htmlFor="job-digest">Email me new matches</Label>
            <p className="text-xs text-muted-foreground">
              Sent from your Gmail to yourself at {preferences.digestEmail}, only on days with new
              matches.
            </p>
          </div>
        </div>
      </fieldset>

      {error && (
        <p role="alert" className="text-sm font-medium text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
      <Button type="submit" disabled={isSaving}>
        {isSaving && <Loader2 className="animate-spin" />}
        {isSaving ? 'Saving' : 'Save search'}
      </Button>
    </form>
  );
}
