import 'express-async-errors';
import express from 'express';
import http from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => ({
  getDiscovery: vi.fn(),
  getTrending: vi.fn(),
  getMoviesCatalogue: vi.fn(),
  searchMoviebox: vi.fn(),
  getMovieboxDetail: vi.fn(),
  getMovieboxEpisodes: vi.fn(),
  getMovieStream: vi.fn(),
  getEpisodeStream: vi.fn(),
  searchMovies: vi.fn(),
  searchSeries: vi.fn(),
}));

vi.mock('./moviebox.service', () => hoisted);

import router from './moviebox.routes';
import { errorHandler } from '../../middleware/errorHandler';

function request(
  server: http.Server,
  path: string
): Promise<{ status: number; json: any }> {
  return new Promise((resolve, reject) => {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('server not listening');
    const req = http.get({ hostname: '127.0.0.1', port: address.port, path }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json: any;
        try {
          json = JSON.parse(text);
        } catch {
          json = { raw: text };
        }
        resolve({ status: res.statusCode ?? 0, json });
      });
    });
    req.on('error', reject);
  });
}

function startApp(): http.Server {
  const app = express();
  app.use(express.json());
  app.use('/api/moviebox', router);
  app.use(errorHandler);
  return app.listen(0);
}

const item = { subjectId: '1', id: '1', title: 'T', subjectType: 1, actionType: 'movie' };

describe('moviebox catalogue routes', () => {
  let server: http.Server | undefined;

  afterEach(async () => {
    vi.clearAllMocks();
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = undefined;
    }
  });

  it('GET /discovery returns normalized items', async () => {
    hoisted.getDiscovery.mockResolvedValue({ ok: true, data: [item] });
    server = startApp();
    const res = await request(server, '/api/moviebox/discovery');
    expect(res.status).toBe(200);
    expect(res.json.data).toHaveLength(1);
  });

  it('GET /trending returns normalized items', async () => {
    hoisted.getTrending.mockResolvedValue({ ok: true, data: [item] });
    server = startApp();
    const res = await request(server, '/api/moviebox/trending');
    expect(res.status).toBe(200);
    expect(res.json.data[0].subjectId).toBe('1');
  });

  it('GET /movies preserves section titles', async () => {
    hoisted.getMoviesCatalogue.mockResolvedValue({
      ok: true,
      data: [{ title: 'Action', type: 'SUBJECTS_MOVIE', items: [item] }],
    });
    server = startApp();
    const res = await request(server, '/api/moviebox/movies');
    expect(res.status).toBe(200);
    expect(res.json.data[0].title).toBe('Action');
  });

  it('GET /movies rejects an invalid page parameter', async () => {
    server = startApp();
    const res = await request(server, '/api/moviebox/movies?page=-3');
    expect(res.status).toBe(400);
    expect(res.json.error.code).toBe('VALIDATION_ERROR');
  });

  it('GET /search returns items', async () => {
    hoisted.searchMoviebox.mockResolvedValue({ ok: true, data: [item] });
    server = startApp();
    const res = await request(server, '/api/moviebox/search?q=odyssey');
    expect(res.status).toBe(200);
    expect(res.json.data).toHaveLength(1);
  });

  it('GET /search rejects an empty query', async () => {
    server = startApp();
    const res = await request(server, '/api/moviebox/search?q=');
    expect(res.status).toBe(400);
    expect(res.json.error.code).toBe('VALIDATION_ERROR');
  });

  it('GET /detail/:subjectId returns a detail record', async () => {
    hoisted.getMovieboxDetail.mockResolvedValue({ ok: true, data: { ...item, cast: [] } });
    server = startApp();
    const res = await request(server, '/api/moviebox/detail/123');
    expect(res.status).toBe(200);
    expect(res.json.data.subjectId).toBe('1');
  });

  it('GET /detail/:subjectId maps a missing record to 404', async () => {
    hoisted.getMovieboxDetail.mockResolvedValue({ ok: false, error: 'Not found', code: 'NOT_FOUND' });
    server = startApp();
    const res = await request(server, '/api/moviebox/detail/0');
    expect(res.status).toBe(404);
  });

  it('GET /episodes/:subjectId returns seasons', async () => {
    hoisted.getMovieboxEpisodes.mockResolvedValue({ ok: true, data: { seasons: [] } });
    server = startApp();
    const res = await request(server, '/api/moviebox/episodes/123');
    expect(res.status).toBe(200);
    expect(res.json.data.seasons).toEqual([]);
  });

  it('maps upstream failures to 502', async () => {
    hoisted.getTrending.mockResolvedValue({ ok: false, error: 'boom', code: 'MOVIEBOX_ERROR' });
    server = startApp();
    const res = await request(server, '/api/moviebox/trending');
    expect(res.status).toBe(502);
    expect(res.json.success).toBe(false);
  });

  it('maps upstream timeouts to 502', async () => {
    hoisted.getDiscovery.mockResolvedValue({
      ok: false,
      error: 'The operation was aborted',
      code: 'MOVIEBOX_ERROR',
    });
    server = startApp();
    const res = await request(server, '/api/moviebox/discovery');
    expect(res.status).toBe(502);
  });

  it('rejects a movie stream request with a missing detailPath', async () => {
    server = startApp();
    // Empty path segment does not match the route -> 404 from express.
    const res = await request(server, '/api/moviebox/movie//stream');
    expect(res.status).toBe(404);
  });
});