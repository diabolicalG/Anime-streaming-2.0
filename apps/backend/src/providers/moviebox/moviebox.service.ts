import { env } from '../../config/env';
import {
  normalizeDetail,
  normalizeDiscovery,
  normalizeEpisodes,
  normalizeItem,
  normalizeSearch,
  normalizeSections,
} from './moviebox.adapter';
import type {
  MovieboxDetail,
  MovieboxEpisodesResult,
  MovieboxErrorCode,
  MovieboxItem,
  MovieboxProviderResult,
  MovieboxSearchItem,
  MovieboxSection,
} from './moviebox.types';

const PYTHON_API_BASE = env.MOVIEBOX_API_URL;
const DETAIL_TIMEOUT_MS = env.MOVIEBOX_DETAIL_TIMEOUT_MS;
const CATALOGUE_TIMEOUT_MS = env.MOVIEBOX_CATALOGUE_TIMEOUT_MS;
const RETRY_MAX_ATTEMPTS = env.MOVIEBOX_RETRY_MAX_ATTEMPTS;
const RETRY_BASE_DELAY_MS = env.MOVIEBOX_RETRY_BASE_DELAY_MS;

/**
 * In-flight request deduplication map.
 *
 * Prevents duplicate concurrent requests for the same detail or episode
 * endpoint from each independently hitting the Python upstream. The first
 * request wins; subsequent callers await the same promise.
 */
const inflight = new Map<string, Promise<unknown>>();

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function validationError(message: string): MovieboxProviderResult<never> {
  return { ok: false, error: message, code: 'VALIDATION_ERROR' };
}

function failureResult(
  error: unknown,
  code?: MovieboxErrorCode,
): MovieboxProviderResult<never> {
  const err = error as Error;
  return { ok: false, error: err?.message ?? String(error), code: code ?? 'MOVIEBOX_ERROR' };
}

function upstreamError(status: number): Error {
  return new Error(`MovieBox upstream responded with HTTP ${status}`);
}

/**
 * Classify an error as transient (safe to retry) or permanent.
 *
 * Transient: timeouts, aborts, ETIMEDOUT, 5xx upstream responses.
 * Permanent: 4xx validation/not-found errors, non-network errors.
 */
function isTransientError(error: unknown): boolean {
  const err = error as Error;
  const msg = String(err?.message ?? error).toLowerCase();

  // Network-level interruptions are transient.
  if (
    msg.includes('aborted') ||
    msg.includes('timeout') ||
    msg.includes('etimedout') ||
    err.name === 'AbortError'
  ) {
    return true;
  }

  // 5xx upstream responses are transient.
  const statusMatch = msg.match(/http (\d{3})/);
  if (statusMatch) {
    const status = parseInt(statusMatch[1], 10);
    if (status >= 500) return true;
  }

  return false;
}

/**
 * Execute a fetch function with bounded retries.
 *
 * Only transient errors are retried. Permanent errors (validation, 404,
 * 4xx) are thrown immediately without retrying.
 */
async function fetchWithRetry(
  fn: () => Promise<unknown>,
  options: {
    maxAttempts: number;
    baseDelayMs: number;
    endpoint: string;
  },
): Promise<unknown> {
  let lastError: unknown;
  for (let attempt = 0; attempt < options.maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      const isLast = attempt === options.maxAttempts - 1;
      if (isLast || !isTransientError(error)) throw error;
      // Exponential backoff: baseDelay * 2^attempt
      await sleep(options.baseDelayMs * Math.pow(2, attempt));
    }
  }
  throw lastError;
}

/**
 * Deduplicate concurrent requests for the same key.
 */
async function dedupe<T>(
  key: string,
  fn: () => Promise<T>,
): Promise<T> {
  const existing = inflight.get(key);
  if (existing) return existing as Promise<T>;

  const promise = fn().finally(() => {
    inflight.delete(key);
  });
  inflight.set(key, promise);
  return promise;
}

/**
 * Fetch JSON from the Python MovieBox API with bounded timeout, cookie
 * forwarding, and client-cancellation support.
 *
 * Does NOT log authentication tokens or cookies.
 */
async function fetchJson(
  path: string,
  options: {
    timeoutMs?: number;
    cookie?: string;
    signal?: AbortSignal;
  } = {},
): Promise<unknown> {
  const { timeoutMs = CATALOGUE_TIMEOUT_MS, cookie, signal } = options;

  const controller = new AbortController();
  const timeoutTimer = setTimeout(() => controller.abort(), timeoutMs);

  let externalListener: (() => void) | null = null;
  if (signal) {
    externalListener = () => controller.abort();
    signal.addEventListener('abort', externalListener, { once: true });
  }

  const cleanup = () => {
    clearTimeout(timeoutTimer);
    if (externalListener && signal) {
      signal.removeEventListener('abort', externalListener);
    }
  };

  const headers: Record<string, string> = {};
  if (cookie) {
    // Forward the session cookie so Python reuses the same guest session
    // instead of creating a new one (and re-running visitor_login) per request.
    headers.cookie = cookie;
  }

  try {
    const res = await fetch(`${PYTHON_API_BASE}${path}`, {
      signal: controller.signal,
      headers,
    });
    if (!res.ok) throw upstreamError(res.status);
    return (await res.json()) as unknown;
  } finally {
    cleanup();
  }
}

function toSearchItems(items: MovieboxItem[]): MovieboxSearchItem[] {
  return items.map((item) => ({
    source: 'moviebox',
    detailPath: item.subjectId,
    id: item.subjectId,
    title: item.title,
    type: item.subjectType === 2 ? 'TV' : 'MOVIE',
    year: undefined,
    image: item.poster || item.cover || undefined,
  }));
}

// ---------------------------------------------------------------------------
// Catalogue endpoints
// ---------------------------------------------------------------------------

export async function getDiscovery(
  options: { cookie?: string; signal?: AbortSignal } = {},
): Promise<MovieboxProviderResult<MovieboxItem[]>> {
  try {
    const raw = await dedupe(
      'discovery',
      () =>
        fetchWithRetry(
          () => fetchJson('/discovery', {
            timeoutMs: CATALOGUE_TIMEOUT_MS,
            cookie: options.cookie,
            signal: options.signal,
          }),
          {
            maxAttempts: RETRY_MAX_ATTEMPTS,
            baseDelayMs: RETRY_BASE_DELAY_MS,
            endpoint: 'discovery',
          },
        ),
    );
    return { ok: true, data: normalizeDiscovery(raw) };
  } catch (error) {
    return failureResult(error);
  }
}

export async function getTrending(
  options: { cookie?: string; signal?: AbortSignal } = {},
): Promise<MovieboxProviderResult<MovieboxItem[]>> {
  try {
    const raw = await dedupe(
      'trending',
      () =>
        fetchWithRetry(
          () => fetchJson('/trending', {
            timeoutMs: CATALOGUE_TIMEOUT_MS,
            cookie: options.cookie,
            signal: options.signal,
          }),
          {
            maxAttempts: RETRY_MAX_ATTEMPTS,
            baseDelayMs: RETRY_BASE_DELAY_MS,
            endpoint: 'trending',
          },
        ),
    );
    return { ok: true, data: normalizeDiscovery(raw) };
  } catch (error) {
    return failureResult(error);
  }
}

export async function getMoviesCatalogue(
  page = 1,
  options: { cookie?: string; signal?: AbortSignal } = {},
): Promise<MovieboxProviderResult<MovieboxSection[]>> {
  const safePage = Number.isInteger(page) && page > 0 ? page : 1;
  try {
    const raw = await dedupe(
      `movies:${safePage}`,
      () =>
        fetchWithRetry(
          () =>
            fetchJson(`/movies?page=${safePage}`, {
              timeoutMs: CATALOGUE_TIMEOUT_MS,
              cookie: options.cookie,
              signal: options.signal,
            }),
          {
            maxAttempts: RETRY_MAX_ATTEMPTS,
            baseDelayMs: RETRY_BASE_DELAY_MS,
            endpoint: 'movies',
          },
        ),
    );
    return { ok: true, data: normalizeSections(raw) };
  } catch (error) {
    return failureResult(error);
  }
}

export async function searchMoviebox(
  query: string,
  options: { cookie?: string; signal?: AbortSignal } = {},
): Promise<MovieboxProviderResult<MovieboxItem[]>> {
  if (!query || !query.trim()) {
    return validationError('query is required');
  }
  try {
    const raw = await dedupe(
      `search:${encodeURIComponent(query.trim())}`,
      () =>
        fetchWithRetry(
          () =>
            fetchJson(`/search?q=${encodeURIComponent(query.trim())}`, {
              timeoutMs: CATALOGUE_TIMEOUT_MS,
              cookie: options.cookie,
              signal: options.signal,
            }),
          {
            maxAttempts: RETRY_MAX_ATTEMPTS,
            baseDelayMs: RETRY_BASE_DELAY_MS,
            endpoint: 'search',
          },
        ),
    );
    return { ok: true, data: normalizeSearch(raw) };
  } catch (error) {
    return failureResult(error);
  }
}

export async function getMovieboxDetail(
  subjectId: string,
  options: { cookie?: string; signal?: AbortSignal } = {},
): Promise<MovieboxProviderResult<MovieboxDetail>> {
  if (!subjectId || !subjectId.trim()) {
    return validationError('subjectId is required');
  }

  const trimmed = subjectId.trim();
  try {
    const raw = await dedupe(
      `detail:${trimmed}`,
      () =>
        fetchWithRetry(
          () =>
            fetchJson(`/detail/${encodeURIComponent(trimmed)}`, {
              timeoutMs: DETAIL_TIMEOUT_MS,
              cookie: options.cookie,
              signal: options.signal,
            }),
          {
            maxAttempts: RETRY_MAX_ATTEMPTS,
            baseDelayMs: RETRY_BASE_DELAY_MS,
            endpoint: 'detail',
          },
        ),
    );
    const detail = normalizeDetail(raw);
    if (!detail) return { ok: false, error: 'Not found', code: 'NOT_FOUND' };
    return { ok: true, data: detail };
  } catch (error) {
    return failureResult(error);
  }
}

export async function getMovieboxEpisodes(
  subjectId: string,
  options: { cookie?: string; signal?: AbortSignal } = {},
): Promise<MovieboxProviderResult<MovieboxEpisodesResult>> {
  if (!subjectId || !subjectId.trim()) {
    return validationError('subjectId is required');
  }

  const trimmed = subjectId.trim();
  try {
    const raw = await dedupe(
      `episodes:${trimmed}`,
      () =>
        fetchWithRetry(
          () =>
            fetchJson(`/episodes/${encodeURIComponent(trimmed)}`, {
              timeoutMs: DETAIL_TIMEOUT_MS,
              cookie: options.cookie,
              signal: options.signal,
            }),
          {
            maxAttempts: RETRY_MAX_ATTEMPTS,
            baseDelayMs: RETRY_BASE_DELAY_MS,
            endpoint: 'episodes',
          },
        ),
    );
    return { ok: true, data: normalizeEpisodes(raw) };
  } catch (error) {
    return failureResult(error);
  }
}

export async function searchMovies(
  query: string,
  options: { cookie?: string; signal?: AbortSignal } = {},
): Promise<MovieboxProviderResult<MovieboxSearchItem[]>> {
  const result = await searchMoviebox(query, options);
  if (!result.ok) return result;
  return { ok: true, data: toSearchItems(result.data) };
}

export async function searchSeries(
  query: string,
  options: { cookie?: string; signal?: AbortSignal } = {},
): Promise<MovieboxProviderResult<MovieboxSearchItem[]>> {
  return searchMovies(query, options);
}

// Re-exported for callers that only need the normalized single item.
export { normalizeItem };