import { env } from '../config/env';
import { fetch as wreqFetch } from 'wreq-js';

export const MANIFEST_TIMEOUT_MS = 10000;
export const SEGMENT_TIMEOUT_MS = 30000;
export const MANIFEST_MAX_BYTES = 2 * 1024 * 1024;
export const MAGIC_PEEK_BYTES = 1024;

const PROXY_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const MANIFEST_MIME_TYPES = new Set([
  'application/vnd.apple.mpegurl',
  'application/x-mpegurl',
  'audio/mpegurl',
]);

const SEGMENT_MIME_TYPES = new Set([
  'video/mp2t',
  'video/mp4',
  'video/webm',
  'video/x-matroska',
  'audio/mp4',
  'audio/mpeg',
  'audio/aac',
  'audio/ogg',
  'application/octet-stream',
]);

export const STREAM_PROXY_BAD_TOKEN = 'STREAM_PROXY_BAD_TOKEN';
export const STREAM_PROXY_TOO_LARGE = 'STREAM_PROXY_TOO_LARGE';
export const STREAM_PROXY_BAD_URL = 'STREAM_PROXY_BAD_URL';
export const STREAM_PROXY_HOST_NOT_ALLOWED = 'STREAM_PROXY_HOST_NOT_ALLOWED';
export const STREAM_PROXY_UPSTREAM_EXPIRED = 'STREAM_PROXY_UPSTREAM_EXPIRED';

export class StreamProxyError extends Error {
  readonly code: string;
  constructor(code: string, message?: string) {
    super(message ?? code);
    this.name = 'StreamProxyError';
    this.code = code;
  }
}

export interface ProxyHeaders {
  referer?: string;
  'x-embed'?: string;
  origin?: string;
  /** Sent server-side only. Browsers forbid setting Cookie via fetch/XHR,
   *  so streams that need a session cookie must ride the proxy bundle. */
  cookie?: string;
}

export function encodeToken(value: string): string {
  return Buffer.from(value, 'utf8').toString('base64url');
}

export function decodeToken(token: string): string {
  if (!token) throw new StreamProxyError(STREAM_PROXY_BAD_TOKEN);
  let decoded: string;
  try {
    decoded = Buffer.from(token, 'base64url').toString('utf8');
  } catch {
    throw new StreamProxyError(STREAM_PROXY_BAD_TOKEN);
  }
  if (!decoded) throw new StreamProxyError(STREAM_PROXY_BAD_TOKEN);
  if (!decoded.startsWith('http://') && !decoded.startsWith('https://')) {
    throw new StreamProxyError(STREAM_PROXY_BAD_TOKEN);
  }
  return decoded;
}

export function encodeProxyHeaders(headers: ProxyHeaders): string | undefined {
  const hasAny = headers.referer || headers['x-embed'] || headers.origin || headers.cookie;
  if (!hasAny) return undefined;
  return encodeToken(JSON.stringify(headers));
}

export function decodeProxyHeaders(refToken: string | undefined): ProxyHeaders {
  if (!refToken) return {};
  let decoded: string;
  try {
    decoded = Buffer.from(refToken, 'base64url').toString('utf8');
  } catch {
    return {};
  }
  if (!decoded) return {};
  try {
    const parsed = JSON.parse(decoded);
    if (parsed && typeof parsed === 'object') {
      return parsed as ProxyHeaders;
    }
  } catch {
    // Not JSON – treat as legacy plain referer URL
  }
  return { referer: decoded };
}

function splitHosts(raw: string): string[] {
  return raw
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter((h) => h.length > 0);
}

const ALLOWED_MEDIA_HOSTS = splitHosts(env.STREAM_PROXY_ALLOWED_HOSTS);

export function isHostAllowed(host: string | undefined): boolean {
  if (!host) return false;
  return ALLOWED_MEDIA_HOSTS.includes(host.trim().toLowerCase());
}

const ALLOWED_REFERER_HOSTS = splitHosts(env.STREAM_PROXY_ALLOWED_REFERRER_HOSTS);

export function isRefAllowed(ref: string | undefined): boolean {
  if (!ref) return true;
  let parsed: URL;
  try {
    parsed = new URL(ref);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }
  return ALLOWED_REFERER_HOSTS.includes(parsed.hostname.toLowerCase());
}

export function combineSignals(
  ...signals: (AbortSignal | undefined)[]
): AbortSignal {
  const provided = signals.filter((s): s is AbortSignal => s !== undefined);
  const controller = new AbortController();

  if (provided.length === 0) return controller.signal;

  const alreadyAborted = provided.find((s) => s.aborted);
  if (alreadyAborted) {
    controller.abort(alreadyAborted.reason);
    return controller.signal;
  }

  const handlers: Array<[AbortSignal, () => void]> = [];
  for (const signal of provided) {
    const onAbort = () => controller.abort(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    handlers.push([signal, onAbort]);
  }

  controller.signal.addEventListener(
    'abort',
    () => {
      for (const [signal, onAbort] of handlers) {
        signal.removeEventListener('abort', onAbort);
      }
    },
    { once: true }
  );

  return controller.signal;
}

/**
 * Fetch upstream using wreq-js with a Chrome TLS fingerprint.
 * Cloudflare‑protected CDNs (seiryuu.vid-cdn.xyz) block Node's native fetch
 * because of its JA3/JA4 fingerprint. wreq-js makes the handshake look like
 * real Chrome, which passes the check without a challenge.
 */
export async function fetchUpstream(
  url: string,
  refToken: string | undefined,
  init?: { range?: string; signal?: AbortSignal; timeoutMs?: number }
): Promise<Response> {
  const timeoutMs = init?.timeoutMs ?? SEGMENT_TIMEOUT_MS;
  const signal = combineSignals(init?.signal, AbortSignal.timeout(timeoutMs));

  const headers: Record<string, string> = {
    'User-Agent': PROXY_USER_AGENT,
    Accept: '*/*',
  };

  const bundle = decodeProxyHeaders(refToken);

  if (bundle.referer) {
    headers.Referer = bundle.referer;
    if (!bundle.origin) {
      try {
        const refUrl = new URL(bundle.referer);
        headers.Origin = `${refUrl.protocol}//${refUrl.host}`;
      } catch {
        /* invalid referer */
      }
    }
  }

  if (bundle.origin) headers.Origin = bundle.origin;
  if (bundle['x-embed']) headers['X-Embed'] = bundle['x-embed'];
  if (bundle.cookie) headers.Cookie = bundle.cookie;
  if (init?.range) headers.Range = init.range;

  return wreqFetch(url, {
    method: 'GET',
    headers,
    signal,
    redirect: 'manual',
    browser: 'chrome_149',
    os: 'windows',
  }) as unknown as Promise<Response>;
}

/**
 * Cancel a response body without awaiting it. Awaiting cancel() on a
 * tee'd/cloned branch can hang indefinitely (the other branch may never be
 * read), which stalls classification of large segment bodies. Fire the
 * cancel with a short race so a stuck cancel cannot block the caller.
 */
export function cancelBodyQuietly(body: {
  cancel: () => Promise<unknown>;
}): void {
  try {
    const pending = Promise.resolve(body.cancel()).catch(() => undefined);
    void Promise.race([
      pending,
      new Promise((resolve) => setTimeout(resolve, 100)),
    ]);
  } catch {
    /* upstream already closed */
  }
}

export async function peekResponseIsManifest(res: Response): Promise<boolean> {
  if (!res.body) return false;
  const reader = res.clone().body?.getReader();
  if (!reader) return false;
  try {
    const { value } = await reader.read();
    if (!value) return false;
    const head = new TextDecoder().decode(value.subarray(0, MAGIC_PEEK_BYTES));
    return head.startsWith('#EXTM3U');
  } catch {
    return false;
  } finally {
    cancelBodyQuietly(reader);
  }
}

export async function classifyResponse(
  res: Response
): Promise<'manifest' | 'segment'> {
  const raw = res.headers.get('content-type') || '';
  const normalized = raw.split(';')[0].trim().toLowerCase();

  if (MANIFEST_MIME_TYPES.has(normalized)) return 'manifest';
  if (SEGMENT_MIME_TYPES.has(normalized)) return 'segment';
  if (await peekResponseIsManifest(res)) return 'manifest';
  return 'segment';
}

export async function readManifestText(res: Response): Promise<string> {
  if (!res.body) {
    throw new StreamProxyError(
      STREAM_PROXY_TOO_LARGE,
      'Response body is not readable'
    );
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MANIFEST_MAX_BYTES) {
        throw new StreamProxyError(STREAM_PROXY_TOO_LARGE);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  return new TextDecoder().decode(Buffer.concat(chunks));
}

function rewriteUri(
  uri: string,
  baseUrl: string,
  refToken: string | undefined
): string {
  let resolved: URL;
  try {
    resolved = new URL(uri, baseUrl);
  } catch {
    throw new StreamProxyError(STREAM_PROXY_BAD_URL, `Invalid URI: ${uri}`);
  }

  if (!isHostAllowed(resolved.hostname)) {
    throw new StreamProxyError(
      STREAM_PROXY_HOST_NOT_ALLOWED,
      `Host not in allowlist: ${resolved.hostname}`
    );
  }

  const srcToken = encodeToken(resolved.toString());
  const ref = refToken ? `&ref=${refToken}` : '';
  return `/api/stream?src=${srcToken}${ref}`;
}

export function rewriteManifest(
  text: string,
  baseUrl: string,
  refToken: string | undefined
): string {
  const parts = text.split(/(\r\n|\n|\r)/);
  const out: string[] = [];

  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i];
    if (i % 2 === 1) {
      out.push(part);
      continue;
    }
    if (part.length === 0) {
      out.push(part);
      continue;
    }
    if (part.startsWith('#')) {
      out.push(
        part.replace(/\bURI="([^"]*)"/g, (_m, uri: string) => {
          const rewritten = rewriteUri(uri, baseUrl, refToken);
          return `URI="${rewritten}"`;
        })
      );
      continue;
    }
    if (part.trim().length === 0) {
      out.push(part);
      continue;
    }
    out.push(rewriteUri(part, baseUrl, refToken));
  }

  return out.join('');
}