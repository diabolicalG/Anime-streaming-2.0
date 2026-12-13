import express from 'express';
import 'express-async-errors';
import http from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { errorHandler } from './middleware/errorHandler';
import { animeController } from './controllers/animeController';

// Valid-audio case intentionally not covered here: ?audio=sub|dub proceeds
// into mappingService.resolveProviderId (Redis mapping cache + provider
// registry) and Prisma lookups, so it needs a mapping/cache mock layer that
// is not trivially reusable from the wave2 unit mocks. The cases below only
// exercise parseAudioParam, which throws before any of that runs.

function request(server: http.Server, method: string, path: string, body?: unknown) {
  return new Promise<{ status: number; json: any }>((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('server not listening');
    const req = http.request({
      hostname: '127.0.0.1',
      port: address.port,
      path,
      method,
      headers: payload ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : undefined,
    }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, json: JSON.parse(Buffer.concat(chunks).toString('utf8')) }));
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

describe('animeController.getAnilistEpisodeSources ?audio= validation', () => {
  let server: http.Server | undefined;

  beforeEach(() => {
    // errorHandler logs every AppError; keep test output quiet.
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = undefined;
    }
  });

  function startApp() {
    const app = express();
    app.use(express.json());
    app.get('/anime/anilist/:id/episodes/:episode/sources', animeController.getAnilistEpisodeSources);
    app.use(errorHandler);
    server = app.listen(0);
    return server;
  }

  it('rejects ?audio=surround with 400 VALIDATION_ERROR', async () => {
    startApp();

    const res = await request(server!, 'GET', '/anime/anilist/21/episodes/1/sources?audio=surround');

    expect(res.status).toBe(400);
    expect(res.json.error.code).toBe('VALIDATION_ERROR');
  });

  it('rejects ?audio=DUB (uppercase) with 400 VALIDATION_ERROR', async () => {
    startApp();

    const res = await request(server!, 'GET', '/anime/anilist/21/episodes/1/sources?audio=DUB');

    expect(res.status).toBe(400);
    expect(res.json.error.code).toBe('VALIDATION_ERROR');
  });
});
