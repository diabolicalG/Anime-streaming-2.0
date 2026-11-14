import { Router } from 'express';
import type { Request, Response } from 'express';
import {
  StreamProxyError,
  STREAM_PROXY_BAD_TOKEN,
  STREAM_PROXY_BAD_URL,
  STREAM_PROXY_HOST_NOT_ALLOWED,
  STREAM_PROXY_TOO_LARGE,
  STREAM_PROXY_UPSTREAM_EXPIRED,
  SEGMENT_TIMEOUT_MS,
  decodeToken,
  decodeProxyHeaders,
  isHostAllowed,
  isRefAllowed,
  fetchUpstream,
  classifyResponse,
  readManifestText,
  rewriteManifest,
} from './proxy';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const RANGE_PATTERN = /^bytes=\d*-\d*(,\s*\d*-\d*)*$/;
const MAX_RANGE_LENGTH = 200;

const FORWARDED_RESPONSE_HEADERS = [
  'content-type',
  'content-length',
  'content-range',
  'accept-ranges',
  'cache-control',
];

function fail(
  res: Response,
  status: number,
  code: string,
  message: string
): void {
  res.status(status).json({ success: false, error: { code, message } });
}

function boundRange(req: Request): string | undefined {
  const raw =
    typeof req.headers.range === 'string' ? req.headers.range : undefined;
  if (raw === undefined) return undefined;
  if (raw.length > MAX_RANGE_LENGTH) return undefined;
  if (!RANGE_PATTERN.test(raw)) return undefined;
  return raw;
}

export const streamProxyHandler = async (
  req: Request,
  res: Response
): Promise<void> => {
  const controller = new AbortController();

  const onClose = (): void => {
    if (!res.writableFinished) controller.abort();
  };
  res.on('close', onClose);

  try {
    const rawSrc = req.query.src;
    if (typeof rawSrc !== 'string' || rawSrc.length === 0) {
      fail(res, 400, STREAM_PROXY_BAD_TOKEN, 'Missing src parameter');
      return;
    }

    const decodedSrc = decodeToken(rawSrc);

    let parsedSrc: URL;
    try {
      parsedSrc = new URL(decodedSrc);
    } catch {
      throw new StreamProxyError(STREAM_PROXY_BAD_URL, 'Invalid src parameter');
    }
    if (parsedSrc.protocol !== 'http:' && parsedSrc.protocol !== 'https:') {
      throw new StreamProxyError(
        STREAM_PROXY_BAD_URL,
        'src protocol must be http or https'
      );
    }
    if (!isHostAllowed(parsedSrc.hostname)) {
      throw new StreamProxyError(
        STREAM_PROXY_HOST_NOT_ALLOWED,
        `Host not in allowlist: ${parsedSrc.hostname}`
      );
    }

    // Read the raw ref token. It may be either:
    //   - a JSON header bundle { referer, 'x-embed', origin } (new)
    //   - a plain referer URL string (legacy)
    const rawRef =
      typeof req.query.ref === 'string' && req.query.ref.length > 0
        ? req.query.ref
        : undefined;

    // Validate the referer host (whichever form it is).
    if (rawRef) {
      const bundle = decodeProxyHeaders(rawRef);
      if (bundle.referer && !isRefAllowed(bundle.referer)) {
        throw new StreamProxyError(
          STREAM_PROXY_BAD_TOKEN,
          'Referrer host is not allowed'
        );
      }
    }

    const upstreamRes = await fetchUpstream(decodedSrc, rawRef, {
      range: boundRange(req),
      signal: controller.signal,
      timeoutMs: SEGMENT_TIMEOUT_MS,
    });

  if (upstreamRes.status < 200 || upstreamRes.status >= 300) {
    if (upstreamRes.body) {
      try {
        await upstreamRes.body.cancel();
      } catch {
        /* upstream already closed */
      }
    }

    // Settlar returns 403 when the signed URL is past its TTL.
    // Treat that as "expired" so the client can refetch sources.
    const isExpired = upstreamRes.status === 403 || upstreamRes.status === 410;
    if (isExpired) {
      fail(
        res,
        410,
        'STREAM_PROXY_UPSTREAM_EXPIRED',
        'The upstream token has expired. Refetch the sources to get a fresh URL.'
      );
      return;
    }

    fail(
      res,
      502,
      'STREAM_PROXY_UPSTREAM_ERROR',
      `Upstream returned ${upstreamRes.status}`
    );
    return;
  }

    const kind = await classifyResponse(upstreamRes);

    if (kind === 'manifest') {
      const text = await readManifestText(upstreamRes);
      const rewritten = rewriteManifest(text, decodedSrc, rawRef);

      res.off('close', onClose);

      res.status(200);
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
      res.setHeader('Cache-Control', 'no-cache');
      res.send(rewritten);
      return;
    }

    if (!upstreamRes.body) {
      throw new StreamProxyError(
        'STREAM_PROXY_UPSTREAM_ERROR',
        'Upstream returned an empty body'
      );
    }

    for (const name of FORWARDED_RESPONSE_HEADERS) {
      const value = upstreamRes.headers.get(name);
      if (value !== null && name.toLowerCase() !== 'content-type') {
        res.setHeader(name, value);
      }
    }

    const upstreamType = (
      upstreamRes.headers.get('content-type') ?? ''
    ).toLowerCase();
    if (upstreamType.startsWith('video/') || upstreamType.startsWith('audio/')) {
      res.setHeader('Content-Type', upstreamType);
    } else {
      res.setHeader('Content-Type', 'video/mp2t');
    }

    res.status(upstreamRes.status);

    const nodeStream = Readable.fromWeb(
      upstreamRes.body as unknown as import('node:stream/web').ReadableStream
    );
    nodeStream.on('error', () => {
      /* swallow post-pipeline aborts */
    });

    try {
      await pipeline(nodeStream, res);
    } catch {
      res.off('close', onClose);
      if (!res.headersSent) {
        res.status(502).json({
          success: false,
          error: {
            code: 'STREAM_PROXY_STREAM_ERROR',
            message: 'Segment stream ended unexpectedly',
          },
        });
      } else if (!res.writableEnded) {
        res.destroy();
      }
      return;
    }
  } catch (error) {
    if (res.headersSent || res.writableEnded) return;
    res.off('close', onClose);

    if (error instanceof StreamProxyError) {
      const status =
        error.code === STREAM_PROXY_BAD_TOKEN
          ? 400
          : error.code === STREAM_PROXY_BAD_URL
          ? 400
          : error.code === STREAM_PROXY_HOST_NOT_ALLOWED
          ? 403
          : error.code === STREAM_PROXY_TOO_LARGE
          ? 413
          : 502;
      fail(res, status, error.code, error.message);
      return;
    }

    const name = error instanceof Error ? error.name : '';
    if (name === 'AbortError' || name === 'TimeoutError') {
      fail(res, 504, 'STREAM_PROXY_TIMEOUT', 'Upstream request timed out');
      return;
    }

    fail(
      res,
      502,
      'STREAM_PROXY_UPSTREAM_ERROR',
      'Failed to proxy upstream stream'
    );
  }
};

const router = Router();
router.get('/', streamProxyHandler);

export default router;