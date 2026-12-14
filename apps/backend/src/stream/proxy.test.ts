import { describe, it, expect, vi } from 'vitest';

const wreqMock = vi.hoisted(() => ({ fetch: vi.fn(async () => new Response('ok')) }));
vi.mock('wreq-js', () => ({ fetch: wreqMock.fetch }));

import {
  classifyResponse,
  peekResponseIsManifest,
  fetchUpstream,
  encodeProxyHeaders,
  decodeProxyHeaders,
} from './proxy';

/**
 * A cloned body whose reader.cancel() never resolves — this mirrors the
 * production hang where awaiting cancel() on a tee'd clone branch (large
 * non-manifest bodies from wreq-js) blocks classifyResponse forever.
 */
function fakeResponse(contentType: string, firstChunk: Uint8Array): Response {
  const hangingBody = {
    getReader() {
      let sent = false;
      return {
        async read() {
          if (sent) return { done: true, value: undefined };
          sent = true;
          return { done: false, value: firstChunk };
        },
        cancel() {
          return new Promise<undefined>(() => {
            // never resolves — the cloned-branch cancel hang
          });
        },
        releaseLock() {},
      };
    },
  };
  const res = {
    headers: { get: (n: string) => (n.toLowerCase() === 'content-type' ? contentType : null) },
    clone: () => ({ body: hangingBody }),
    body: hangingBody,
  };
  return res as unknown as Response;
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    p,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms)
    ),
  ]);
}

describe('peekResponseIsManifest', () => {
  it('does not hang when reader.cancel() on the clone never resolves (large image/jpeg segment)', async () => {
    const jpegHead = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(1024).fill(7)]);
    const res = fakeResponse('image/jpeg', jpegHead);
    await expect(withTimeout(peekResponseIsManifest(res), 1000)).resolves.toBe(false);
  });

  it('classifies large text/html bodies as segment without hanging', async () => {
    const htmlHead = new TextEncoder().encode('<!DOCTYPE html><html><body>not a manifest');
    const res = fakeResponse('text/html; charset=utf-8', htmlHead);
    await expect(withTimeout(classifyResponse(res), 1000)).resolves.toBe('segment');
  });

  it('fetchUpstream sends Cookie and Referer server-side from the header bundle', async () => {
    wreqMock.fetch.mockClear();
    const ref = encodeProxyHeaders({
      cookie: 'session_id=abc123',
      referer: 'https://anizone.to/watch/1',
    });
    expect(ref).toBeTruthy();
    expect(decodeProxyHeaders(ref).cookie).toBe('session_id=abc123');

    await fetchUpstream('https://cdn.example.com/master.m3u8', ref);
    const [, init] = (wreqMock.fetch as any).mock.calls[0];
    expect(init.headers.Cookie).toBe('session_id=abc123');
    expect(init.headers.Referer).toBe('https://anizone.to/watch/1');
  });

  it('still detects manifests by magic bytes when content-type is generic', async () => {
    const m3u8Head = new TextEncoder().encode('#EXTM3U\n#EXT-X-VERSION:3\n');
    const cloned = fakeResponse('application/octet-stream', m3u8Head);
    // octet-stream is a known segment MIME, so use a truly unknown type instead
    const res = fakeResponse('application/x-unknown', m3u8Head);
    void cloned;
    await expect(withTimeout(classifyResponse(res), 1000)).resolves.toBe('manifest');
  });
});
