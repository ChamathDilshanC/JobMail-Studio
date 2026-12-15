import type { MatchResponse, RunResponse } from './matches';
import type { PreferencesResponse } from './preferences';
import type { PreferencesInput } from './schemas';
import type { MatchStatus, Region } from './types';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: init?.body ? { 'Content-Type': 'application/json' } : undefined,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error ?? 'Something went wrong. Please try again.');
  return data as T;
}

export interface MatchPage {
  matches: MatchResponse[];
  counts: Record<MatchStatus, number>;
  nextCursor: string | null;
}

export interface SourceList {
  integrated: { id: string; label: string; homepage: string }[];
  linkOuts: string[];
}

export interface MatchQuery {
  status?: MatchStatus;
  region?: Region;
  cursor?: string;
}

export const loadPreferences = () =>
  request<{ preferences: PreferencesResponse; saved: boolean }>('/api/job-preferences');

export const savePreferences = (input: PreferencesInput) =>
  request<{ preferences: PreferencesResponse }>('/api/job-preferences', {
    method: 'PUT',
    body: JSON.stringify(input),
  });

export const loadSources = (region: Region) =>
  request<SourceList>(`/api/job-sources?region=${region}`);

export function loadMatches(query: MatchQuery): Promise<MatchPage> {
  const params = new URLSearchParams();
  Object.entries(query).forEach(([key, value]) => value && params.set(key, value));
  return request<MatchPage>(`/api/job-matches?${params}`);
}

export const loadLatestRun = async (): Promise<RunResponse | null> =>
  (await request<{ runs: RunResponse[] }>('/api/job-matches/runs?limit=1')).runs[0] ?? null;

export const runNow = () =>
  request<{ run: RunResponse | null }>('/api/job-matches/run', { method: 'POST' });

export const updateMatch = async (
  id: string,
  change: { status: MatchStatus; emailHistoryId?: string; appliedVia?: 'email' | 'site' }
): Promise<MatchResponse> =>
  (
    await request<{ match: MatchResponse }>(`/api/job-matches/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(change),
    })
  ).match;
