import { Router } from 'express';
import { z } from 'zod';
import { AppError } from '../../middleware/errorHandler';
import {
  searchMovies,
  searchSeries,
  getDiscovery,
  getTrending,
  getMoviesCatalogue,
  searchMoviebox,
  getMovieboxDetail,
  getMovieboxEpisodes,
  getMovieboxStream,
} from './moviebox.service';
import type {
  MovieboxErrorCode,
  MovieboxProviderResult,
  MovieboxStream,
} from './moviebox.types';
import {
  encodeProxyHeaders,
  encodeToken,
  isHostAllowed,
  isRefAllowed,
} from '../../stream/proxy';

/**
 * Browsers cannot set Cookie/Referer headers on fetch/XHR, so a MovieBox
 * stream that needs them only plays if the backend proxies it. When the
 * upstream host is on the stream-proxy allowlist, expose `proxiedUrl`
 * (raw `url` kept for API compatibility). The proxy host/referer
 * allowlists still gate everything — nothing is loosened here.
 */
export function withProxiedStreamUrl(stream: MovieboxStream): MovieboxStream {
  let parsed: URL;
  try {
    parsed = new URL(stream.url);
  } catch {
    return stream;
  }
  if (!isHostAllowed(parsed.hostname)) return stream;

  const referer = stream.referer || stream.referrer || undefined;
  const cookie =
    stream.cookie || stream.headers?.Cookie || stream.headers?.cookie || undefined;
  const ref = encodeProxyHeaders({
    referer: referer && isRefAllowed(referer) ? referer : undefined,
    cookie,
  });
  const proxiedUrl = `/api/stream?src=${encodeToken(stream.url)}${ref ? `&ref=${ref}` : ''}`;
  return { ...stream, proxiedUrl };
}

const router = Router();

const searchQuerySchema = z.object({
  query: z.object({
    q: z.string().trim().min(1, 'q is required').max(200),
  }),
});

const subjectIdSchema = z.object({
  params: z.object({
    subjectId: z.string().trim().min(1, 'subjectId is required').max(128),
  }),
});

const moviesQuerySchema = z.object({
  query: z.object({
    page: z.coerce.number().int().positive().optional().default(1),
  }),
});

/**
 * Create an AbortController tied to the Express request lifecycle.
 *
 * When the client disconnects (close/aborted), the controller is aborted so
 * in-flight Python upstream requests are cancelled rather than allowed to
 * complete pointlessly.
 */
function bindRequestSignal(req: import('express').Request): AbortSignal {
  const controller = new AbortController();
  const cleanup = () => controller.abort();
  req.on('close', cleanup);
  req.on('aborted', cleanup);
  return controller.signal;
}

/**
 * Map a provider failure to an HTTP error the shared error handler renders.
 *
 * Structured error codes map to appropriate HTTP statuses:
 *   VALIDATION_ERROR -> 400
 *   NOT_FOUND        -> 404
 *   CANCELLED        -> 499 (client closed request)
 *   TIMEOUT          -> 504 (gateway timeout)
 *   UPSTREAM_ERROR   -> 502 (bad gateway)
 *   MOVIEBOX_ERROR   -> 502
 */
function toHttpError(result: {
  ok: false;
  error: string;
  code?: MovieboxErrorCode;
}): AppError {
  if (result.code === 'VALIDATION_ERROR') {
    return new AppError(400, result.code, result.error);
  }
  if (result.code === 'NOT_FOUND') {
    return new AppError(404, result.code, result.error);
  }
  if (result.code === 'CANCELLED') {
    return new AppError(499, result.code, result.error);
  }
  if (result.code === 'TIMEOUT') {
    return new AppError(504, result.code, result.error);
  }
  return new AppError(502, result.code ?? 'MOVIEBOX_ERROR', result.error);
}

/**
 * GET /api/moviebox/discovery
 */
router.get('/discovery', async (req, res) => {
  const result = await getDiscovery({
    cookie: req.headers.cookie,
    signal: bindRequestSignal(req),
  });
  if (!result.ok) throw toHttpError(result);
  res.json({ success: true, data: result.data });
});

/**
 * GET /api/moviebox/trending
 */
router.get('/trending', async (req, res) => {
  const result = await getTrending({
    cookie: req.headers.cookie,
    signal: bindRequestSignal(req),
  });
  if (!result.ok) throw toHttpError(result);
  res.json({ success: true, data: result.data });
});

/**
 * GET /api/moviebox/movies?page=1
 */
router.get('/movies', async (req, res) => {
  const { page } = moviesQuerySchema.shape.query.parse({ page: req.query.page });
  const result = await getMoviesCatalogue(page, {
    cookie: req.headers.cookie,
    signal: bindRequestSignal(req),
  });
  if (!result.ok) throw toHttpError(result);
  res.json({ success: true, data: result.data });
});

/**
 * GET /api/moviebox/search?q=...
 */
router.get('/search', async (req, res) => {
  const { q } = searchQuerySchema.shape.query.parse({ q: req.query.q });
  const result = await searchMoviebox(q, {
    cookie: req.headers.cookie,
    signal: bindRequestSignal(req),
  });
  if (!result.ok) throw toHttpError(result);
  res.json({ success: true, data: result.data });
});

/**
 * GET /api/moviebox/detail/:subjectId
 */
router.get('/detail/:subjectId', async (req, res) => {
  const { subjectId } = subjectIdSchema.shape.params.parse(req.params);
  const result = await getMovieboxDetail(subjectId, {
    cookie: req.headers.cookie,
    signal: bindRequestSignal(req),
  });
  if (!result.ok) throw toHttpError(result);
  res.json({ success: true, data: result.data });
});

/**
 * GET /api/moviebox/episodes/:subjectId
 */
router.get('/episodes/:subjectId', async (req, res) => {
  const { subjectId } = subjectIdSchema.shape.params.parse(req.params);
  const result = await getMovieboxEpisodes(subjectId, {
    cookie: req.headers.cookie,
    signal: bindRequestSignal(req),
  });
  if (!result.ok) throw toHttpError(result);
  res.json({ success: true, data: result.data });
});

/**
 * Backwards-compatible alias for the legacy search endpoint used by the
 * existing player store integration.
 */
router.get('/legacy/search', async (req, res) => {
  const { q } = searchQuerySchema.shape.query.parse({ q: req.query.q });
  const result = await searchMovies(q, {
    cookie: req.headers.cookie,
    signal: bindRequestSignal(req),
  });
  if (!result.ok) throw toHttpError(result);
  res.json({ success: true, data: result.data });
});

// Keep searchSeries referenced for the provider surface without changing the
// public HTTP contract.
void searchSeries;

/**
 * GET /api/moviebox/stream/:subjectId
 *
 * For movies: GET /api/moviebox/stream/:subjectId
 * For episodes: GET /api/moviebox/stream/:subjectId?season=1&episode=2&quality=1080p&resource_id=...
 */
router.get('/stream/:subjectId', async (req, res) => {
  const { subjectId } = subjectIdSchema.shape.params.parse(req.params);
  const queryValue = (value: unknown): string | undefined => {
    const raw = Array.isArray(value) ? value[0] : value;
    return raw == null || raw === '' ? undefined : String(raw);
  };
  const parseFinite = (value: string | undefined): number | undefined => {
    if (value === undefined) return undefined;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  };
  const season = parseFinite(queryValue(req.query.season));
  const episode = parseFinite(queryValue(req.query.episode));
  const quality = queryValue(req.query.quality);
  const resourceId = queryValue(req.query.resource_id) ?? queryValue(req.query.resourceId);

  const result = await getMovieboxStream(subjectId, {
    season,
    episode,
    quality,
    resource_id: resourceId,
    resourceId,
    cookie: req.headers.cookie,
    signal: bindRequestSignal(req),
  });

  if (!result.ok) throw toHttpError(result);
  res.json({ success: true, data: withProxiedStreamUrl(result.data) });
});

export default router;