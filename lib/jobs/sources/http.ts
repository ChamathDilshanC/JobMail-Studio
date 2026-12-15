export const USER_AGENT = 'JobMailStudio/1.0 (+https://www.jobemail.me)';
export const REQUEST_TIMEOUT_MS = 6_000;
const MAX_BODY_BYTES = 5 * 1024 * 1024;

export type SourceErrorCode = 'timeout' | 'rate_limited' | 'http_error' | 'network' | 'bad_data';

export class SourceError extends Error {
  constructor(
    public readonly code: SourceErrorCode,
    /** How long the source asked us to wait, for rate limits. */
    public readonly retryAfterMs = 0,
    public readonly httpStatus?: number
  ) {
    super(code);
    this.name = 'SourceError';
  }
}

const DEFAULT_BACKOFF_MS = 5 * 60 * 1000;

export function parseRetryAfter(value: string | null, now = Date.now()): number {
  if (!value) return DEFAULT_BACKOFF_MS;
  const seconds = Number(value);
  const wait = Number.isFinite(seconds) ? seconds * 1000 : new Date(value).getTime() - now;
  if (!Number.isFinite(wait) || wait <= 0) return DEFAULT_BACKOFF_MS;
  return Math.min(wait, 24 * 60 * 60 * 1000);
}

/** Request one fixed source address. The URL is never built from job data. */
export async function fetchText(
  url: string,
  signal: AbortSignal,
  headers: Record<string, string> = {}
): Promise<string> {
  let response: Response;
  let body: string;
  try {
    response = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT, ...headers },
      signal,
      cache: 'no-store',
    });
    if (response.status === 429 || response.status === 503) {
      throw new SourceError('rate_limited', parseRetryAfter(response.headers.get('retry-after')), response.status);
    }
    if (!response.ok) throw new SourceError('http_error', 0, response.status);
    if (Number(response.headers.get('content-length')) > MAX_BODY_BYTES) {
      throw new SourceError('bad_data');
    }
    body = await response.text();
  } catch (error) {
    if (error instanceof SourceError) throw error;
    throw new SourceError(signal.aborted ? 'timeout' : 'network');
  }
  if (body.length > MAX_BODY_BYTES) throw new SourceError('bad_data');
  return body;
}

export async function fetchJson(
  url: string,
  signal: AbortSignal,
  headers: Record<string, string> = {}
): Promise<unknown> {
  const body = await fetchText(url, signal, { Accept: 'application/json', ...headers });
  try {
    return JSON.parse(body);
  } catch {
    throw new SourceError('bad_data');
  }
}
