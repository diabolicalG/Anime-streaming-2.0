import express from 'express';
import http from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import router from './route';
import * as proxyModule from './proxy';
import { encodeToken, isRefAllowed } from './proxy';

function request(server: http.Server, path: string): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }> {
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Test server is not listening');
  }

  return new Promise((resolve, reject) => {
    const req = http.get(
      { hostname: '127.0.0.1', port: address.port, path },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks),
          });
        });
      },
    );
    req.on('error', reject);
  });
}

describe('stream proxy chain', () => {
  let server: http.Server | undefined;

  afterEach(async () => {
    vi.restoreAllMocks();
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = undefined;
    }
  });

  it('accepts every supported referrer host', () => {
    expect(isRefAllowed('https://krussdomi.com/')).toBe(true);
    expect(isRefAllowed('https://playeng.animeapps.top/')).toBe(true);
    expect(isRefAllowed('https://evil.example/')).toBe(false);
  });

  it('proxies master manifest, variant manifest, and segment as one chain', async () => {
    const upstreams = new Map<string, { body: string | Buffer; contentType: string }>([
      [
        'https://playeng.animeapps.top/master.m3u8',
        {
          body: '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000\nvariant.m3u8\n',
          contentType: 'application/vnd.apple.mpegurl',
        },
      ],
      [
        'https://playeng.animeapps.top/variant.m3u8',
        {
          body: '#EXTM3U\n#EXTINF:4,\nsegment.ts\n',
          contentType: 'application/vnd.apple.mpegurl',
        },
      ],
      [
        'https://playeng.animeapps.top/segment.ts',
        {
          body: Buffer.from('segment-bytes'),
          contentType: 'video/mp2t',
        },
      ],
    ]);

    vi.spyOn(proxyModule, 'fetchUpstream').mockImplementation(async (url) => {
      const upstream = upstreams.get(String(url));
      if (!upstream) {
        return new Response('not found', { status: 404 });
      }

      return new Response(
        Uint8Array.from(Buffer.from(upstream.body)),
        {
          status: 200,
          headers: { 'content-type': upstream.contentType },
        },
      );
    });

    const app = express();
    app.use('/api/stream', router);
    server = app.listen(0);

    const ref = encodeToken('https://playeng.animeapps.top/');
    const master = encodeToken('https://playeng.animeapps.top/master.m3u8');

    const masterRes = await request(
      server,
      `/api/stream?src=${master}&ref=${ref}`,
    );
    expect(masterRes.status).toBe(200);
    expect(masterRes.headers['content-type']).toMatch(/application\/vnd.apple.mpegurl/);

    const masterText = masterRes.body.toString('utf8');
    expect(masterText).toContain('/api/stream?src=');

    const variantUrl = new URL(
      masterText.split('\n').find((line) => line.includes('/api/stream?src='))!,
      'http://127.0.0.1',
    );

    const variantRes = await request(server, variantUrl.pathname + variantUrl.search);
    expect(variantRes.status).toBe(200);
    expect(variantRes.headers['content-type']).toMatch(/application\/vnd.apple.mpegurl/);

    const variantText = variantRes.body.toString('utf8');
    const segmentUrl = new URL(
      variantText.split('\n').find((line) => line.includes('/api/stream?src='))!,
      'http://127.0.0.1',
    );

    const segmentRes = await request(server, segmentUrl.pathname + segmentUrl.search);
    expect(segmentRes.status).toBe(200);
    expect(segmentRes.headers['content-type']).toMatch(/video\/mp2t/);
    expect(segmentRes.body.toString('utf8')).toBe('segment-bytes');
  });
});

describe('stream proxy MIME-type handling', () => {
  let server: http.Server | undefined;

  afterEach(async () => {
    vi.restoreAllMocks();
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = undefined;
    }
  });

  function startApp(): http.Server {
    const app = express();
    app.use('/api/stream', router);
    return app.listen(0);
  }

  async function proxy(
    server: http.Server,
    srcUrl: string,
    refUrl: string | undefined
  ): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }> {
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Test server is not listening');
    }
    const src = encodeToken(srcUrl);
    const ref = refUrl ? encodeToken(refUrl) : undefined;
    const path = ref ? `/api/stream?src=${src}&ref=${ref}` : `/api/stream?src=${src}`;
    return request(server, path);
  }

  function upstream(body: string | Buffer, contentType: string, status = 200) {
    return new Response(
      Uint8Array.from(Buffer.from(body)),
      { status, headers: { 'content-type': contentType } },
    );
  }

  // classifyResponse is stubbed to 'segment' so the tests exercise the route's
  // response-header / MIME handling without entering the flaky manifest-peek path.
  function stubSegmentClassification() {
    vi.spyOn(proxyModule, 'classifyResponse').mockResolvedValue('segment');
  }

  it('preserves text/vtt for WebVTT subtitle responses', async () => {
    stubSegmentClassification();
    vi.spyOn(proxyModule, 'fetchUpstream').mockImplementation(async () => upstream('WEBVTT\n\n00:00.000 --> 00:05.000\nhello\n', 'text/vtt'));

    server = startApp();
    const res = await proxy(server, 'https://playeng.animeapps.top/sub.vtt', 'https://playeng.animeapps.top/');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('text/vtt');
  });

  it('preserves application/x-subrip for SubRip subtitle responses', async () => {
    stubSegmentClassification();
    vi.spyOn(proxyModule, 'fetchUpstream').mockImplementation(async () => upstream('1\n00:00:01,000 --> 00:00:05,000\nhello\n', 'application/x-subrip'));

    server = startApp();
    const res = await proxy(server, 'https://playeng.animeapps.top/sub.srt', 'https://playeng.animeapps.top/');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/x-subrip');
  });

  it('preserves video/mp2t for MPEG-TS segment responses', async () => {
    stubSegmentClassification();
    vi.spyOn(proxyModule, 'fetchUpstream').mockImplementation(async () => upstream('ts-bytes', 'video/mp2t'));

    server = startApp();
    const res = await proxy(server, 'https://playeng.animeapps.top/segment.ts', 'https://playeng.animeapps.top/');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('video/mp2t');
    expect(res.body.toString('utf8')).toBe('ts-bytes');
  });

  it('retains HLS playlist MIME type for media playlists', async () => {
    stubSegmentClassification();
    vi.spyOn(proxyModule, 'fetchUpstream').mockImplementation(async () => upstream('#EXTM3U\n#EXTINF:4,\nseg.ts\n', 'application/vnd.apple.mpegurl'));

    server = startApp();
    const res = await proxy(server, 'https://playeng.animeapps.top/variant.m3u8', 'https://playeng.animeapps.top/');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/application\/vnd.apple.mpegurl/);
  });

  it('does not assign video/mp2t when upstream omits Content-Type', async () => {
    stubSegmentClassification();
    vi.spyOn(proxyModule, 'fetchUpstream').mockImplementation(async () => new Response(Uint8Array.from(Buffer.from('no-type-bytes')), { status: 200 }));

    server = startApp();
    const res = await proxy(server, 'https://playeng.animeapps.top/sub.vtt', 'https://playeng.animeapps.top/');
    expect(res.status).toBe(200);
    // Safe fallback for a segment with no upstream type; never video/mp2t by default.
    expect(res.headers['content-type']).toBe('application/octet-stream');
  });

  it('forwards status, content-range, and accept-ranges headers', async () => {
    stubSegmentClassification();
    vi.spyOn(proxyModule, 'fetchUpstream').mockImplementation(async () =>
      new Response(Uint8Array.from(Buffer.from('range-bytes')), {
        status: 206,
        headers: {
          'content-type': 'video/mp2t',
          'content-range': 'bytes 0-11/100',
          'accept-ranges': 'bytes',
        },
      })
    );

    server = startApp();
    const res = await proxy(server, 'https://playeng.animeapps.top/segment.ts', 'https://playeng.animeapps.top/');
    expect(res.status).toBe(206);
    expect(res.headers['content-range']).toBe('bytes 0-11/100');
    expect(res.headers['accept-ranges']).toBe('bytes');
    expect(res.body.toString('utf8')).toBe('range-bytes');
  });

  it('rejects hosts not in the allowlist (SSRF protection intact)', async () => {
    server = startApp();
    const res = await proxy(server, 'https://evil.example/segment.ts', undefined);
    expect(res.status).toBe(403);
  });
});
