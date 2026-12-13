import { createHash } from 'node:crypto';
import { env } from '../../config/env';
import {
  normalizeDetail,
  normalizeDiscovery,
  normalizeEpisodes,
  normalizeItem,
  normalizeSearch,
  normalizeSections,
  normalizeStream,
} from './moviebox.adapter';
import type {
  MovieboxDetail,
  MovieboxEpisodesResult,
  MovieboxErrorCode,
  MovieboxItem,
  MovieboxProviderResult,
  MovieboxSearchItem,
  MovieboxSection,
  MovieboxStream,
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

/**
 * Internal utility functions exported for testing.
 * @internal
 */
export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function validationError(message: string): MovieboxProviderResult<never> {
  return { ok: false, error: message, code: 'VALIDATION_ERROR' };
}

function abortError(): Error & { code?: MovieboxErrorCode } {
  const err = new Error('The operation was aborted') as Error & { code?: MovieboxErrorCode };
  err.name = 'AbortError';
  err.code = 'CANCELLED';
  return err;
}

function timeoutError(timeoutMs: number): Error & { code?: MovieboxErrorCode } {
  const err = new Error(
    `MovieBox upstream timeout after ${timeoutMs}ms`,
  ) as Error & { code?: MovieboxErrorCode };
  err.name = 'TimeoutError';
  err.code = 'TIMEOUT';
  return err;
}

function failureResult(
  error: unknown,
  code?: MovieboxErrorCode,
  signal?: AbortSignal,
): MovieboxProviderResult<never> {
  const err = error as (Error & { code?: MovieboxErrorCode }) | undefined;
  const message = err?.message ?? String(error);
  if (code) return { ok: false, error: message, code };
  if (err?.code === 'TIMEOUT' || err?.code === 'CANCELLED') {
    return { ok: false, error: message, code: err.code };
  }
  if (signal?.aborted || err?.name === 'AbortError') {
    return { ok: false, error: message, code: 'CANCELLED' };
  }
  if (err?.name === 'TimeoutError' || /timed?\s*out|timeout/i.test(message)) {
    return { ok: false, error: message, code: 'TIMEOUT' };
  }
  const statusMatch = message.match(/http (\d{3})/i);
  if (statusMatch && Number(statusMatch[1]) === 404) {
    return { ok: false, error: message, code: 'NOT_FOUND' };
  }
  return { ok: false, error: message, code: 'MOVIEBOX_ERROR' };
}

function upstreamError(status: number): Error {
  return new Error(`MovieBox upstream responded with HTTP ${status}`);
}

/**
 * Classify an error as transient (safe to retry) or permanent.
 *
 * Transient: timeouts, aborts, ETIMEDOUT, 5xx upstream responses.
 * Permanent: 4xx validation/not-found errors, non-network errors.
 * @internal
 */
export function isTransientError(error: unknown): boolean {
  const err = error as Error;
  const msg = String(err?.message ?? error).toLowerCase();

  // Network-level interruptions are transient.
  if (
    msg.includes('aborted') ||
    msg.includes('timeout') ||
    msg.includes('timed out') ||
    msg.includes('etimedout') ||
    err.name === 'AbortError' ||
    err.name === 'TimeoutError'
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
 * @internal
 */
export async function fetchWithRetry(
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
      if ((error as { code?: string })?.code === 'CANCELLED') throw error;
      if (isLast || !isTransientError(error)) throw error;
      // Exponential backoff: baseDelay * 2^attempt
      await sleep(options.baseDelayMs * Math.pow(2, attempt));
    }
  }
  throw lastError;
}

/**
 * Deduplicate concurrent requests for the same key.
 * @internal
 */
export async function dedupe<T>(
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

/** TTL cache for normalized stream URLs (short-lived signed URLs). */
export const STREAM_CACHE_TTL_MS = 5 * 60 * 1000;
const streamCache = new Map<string, { data: MovieboxStream; expiresAt: number }>();

export function clearMovieboxStreamCache(): void {
  streamCache.clear();
}

function cookieCacheKey(cookie?: string): string {
  if (!cookie) return 'anon';
  return createHash('sha256').update(cookie).digest('hex').slice(0, 16);
}

/**
 * Race a shared (deduped) promise against one caller's signal. Aborting one
 * caller rejects only that caller with CANCELLED; the shared upstream
 * request keeps running for other callers with the same key.
 */
async function withCallerSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) throw abortError();
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortError());
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

/**
 * Server-side guest-session jar. The Python service only sets `session_id`
 * on some endpoints (e.g. /trending, /search); reusing it on every upstream
 * request avoids a new guest visitor_login per request.
 */
let guestSessionId: string | null = null;

export function clearMovieboxGuestSession(): void {
  guestSessionId = null;
}

function captureGuestSession(headers: unknown): void {
  try {
    const h = headers as
      | {
          get?: (name: string) => string | null;
          getSetCookie?: () => string[];
          [key: string]: unknown;
        }
      | undefined;
    if (!h) return;
    let values: string[] = [];
    if (typeof h.getSetCookie === 'function') {
      const arr = h.getSetCookie();
      if (Array.isArray(arr)) values = arr;
    }
    if (values.length === 0 && typeof h.get === 'function') {
      const single = h.get('set-cookie');
      if (single) values = [single];
    }
    if (values.length === 0) {
      const plain = h['set-cookie'] ?? h['Set-Cookie'];
      if (typeof plain === 'string' && plain) values = [plain];
    }
    for (const value of values) {
      const match = value.match(/(?:^|[,;]\s*)session_id=([^;,\s]*)/);
      if (match) guestSessionId = match[1].replace(/^"|"$/g, '') || null;
    }
  } catch {
    // Mocked fetch responses may lack a usable headers API.
  }
}

function outgoingCookie(callerCookie?: string): string | undefined {
  if (callerCookie && /(?:^|[,;]\s*)session_id=[^;,\s]+/.test(callerCookie)) {
    return callerCookie;
  }
  if (guestSessionId) {
    const jarCookie = `session_id=${guestSessionId}`;
    return callerCookie ? `${callerCookie}; ${jarCookie}` : jarCookie;
  }
  return callerCookie;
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
  let timedOut = false;
  const timeoutTimer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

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
  } catch (error) {
    if (timedOut) throw timeoutError(timeoutMs);
    if (signal?.aborted) throw abortError();
    throw error;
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

// ---------------------------------------------------------------------------
// Stream endpoints
// ---------------------------------------------------------------------------

export interface MovieboxStreamOptions {
  cookie?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  season?: number;
  episode?: number;
  quality?: string;
  /** Python `/stream` query param name. */
  resource_id?: string;
  /** Camel-case alias for `resource_id`. */
  resourceId?: string;
}

type StreamOptions = MovieboxStreamOptions;

type EpisodeStreamOptions = MovieboxStreamOptions;

/**
 * Fetch a stream from the Python MovieBox API (`/stream/{subjectId}`).
 * Handles movies and episodes: pass `season`/`episode` for episodes and
 * optional `quality`/`resource_id`. Cookie is forwarded to Python and is
 * part of the dedupe/cache key; each caller races the shared upstream
 * request against its own signal (per-caller AbortController semantics).
 */
export async function getMovieboxStream(
  subjectId: string,
  options: MovieboxStreamOptions = {},
): Promise<MovieboxProviderResult<MovieboxStream>> {
  if (!subjectId || !subjectId.trim()) {
    return validationError('subjectId is required');
  }

  const trimmed = subjectId.trim();
  const season =
    options.season !== undefined && Number.isFinite(options.season) ? options.season : undefined;
  const episode =
    options.episode !== undefined && Number.isFinite(options.episode)
      ? options.episode
      : undefined;
  const resourceId = options.resource_id ?? options.resourceId;
  const params = new URLSearchParams();
  if (season !== undefined) params.set('season', String(season));
  if (episode !== undefined) params.set('episode', String(episode));
  if (options.quality) params.set('quality', options.quality);
  if (resourceId) params.set('resource_id', String(resourceId));
  const query = params.toString();
  const path = `/stream/${encodeURIComponent(trimmed)}${query ? `?${query}` : ''}`;

  // Cookie-isolated key: different sessions may resolve different URLs.
  const cacheKey = `stream:${cookieCacheKey(options.cookie)}:${trimmed}:${query}`;

  try {
    if (options.signal?.aborted) throw abortError();

    const cached = streamCache.get(cacheKey);
    if (cached) {
      if (cached.expiresAt > Date.now()) return { ok: true, data: cached.data };
      streamCache.delete(cacheKey);
    }

    const raw = await withCallerSignal(
      dedupe(cacheKey, () =>
        // No caller signal on the shared request: one caller aborting must
        // not cancel the upstream fetch for other waiters.
        fetchWithRetry(
          () =>
            fetchJson(path, {
              timeoutMs: options.timeoutMs ?? DETAIL_TIMEOUT_MS,
              cookie: options.cookie,
            }),
          {
            maxAttempts: RETRY_MAX_ATTEMPTS,
            baseDelayMs: RETRY_BASE_DELAY_MS,
            endpoint: 'stream',
          },
        ),
      ),
      options.signal,
    );

    // Legacy `{code,data}` envelope (real Python `/stream` is flat).
    const envelope = raw as Record<string, unknown>;
    if (
      envelope &&
      typeof envelope === 'object' &&
      'code' in envelope &&
      envelope.code !== 0 &&
      !('url' in envelope)
    ) {
      const msg = String(envelope.msg ?? envelope.error ?? envelope.message ?? 'Stream not found');
      const code = envelope.code === 1 ? 'NOT_FOUND' : 'MOVIEBOX_ERROR';
      return { ok: false, error: msg, code: code as MovieboxErrorCode };
    }

    const stream = normalizeStream(raw, trimmed, {
      season,
      episode,
      quality: options.quality,
    });
    if (!stream) return { ok: false, error: 'Stream not found', code: 'NOT_FOUND' };

    streamCache.set(cacheKey, { data: stream, expiresAt: Date.now() + STREAM_CACHE_TTL_MS });
    return { ok: true, data: stream };
  } catch (error) {
    return failureResult(error, undefined, options.signal);
  }
}

/** Backwards-compatible movie-stream alias. */
export async function getMovieStream(
  subjectId: string,
  options: StreamOptions = {},
): Promise<MovieboxProviderResult<MovieboxStream>> {
  return getMovieboxStream(subjectId, options);
}

/**
 * Fetch an episode stream from the Python MovieBox API.
 */
export async function getEpisodeStream(
  subjectId: string,
  options: EpisodeStreamOptions = {},
): Promise<MovieboxProviderResult<MovieboxStream>> {
  return getMovieboxStream(subjectId, options);
}