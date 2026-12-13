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
  getMovieboxStream: vi.fn(),
  getMovieStream: vi.fn(),
  getEpisodeStream: vi.fn(),
  searchMovies: vi.fn(),
  searchSeries: vi.fn(),
}));

vi.mock('./moviebox.service', () => hoisted);

import router from './moviebox.routes';
import { errorHandler } from '../../middleware/errorHandler';

const movieStreamResponse = {
  url: 'https://cdn.example.com/video.m3u8',
  quality: '1080p',
  isM3U8: true,
  headers: { 'User-Agent': 'MovieBox' },
  subtitles: [{ url: 'https://cdn.example.com/sub.vtt', lang: 'en', label: 'English' }],
  referrer: 'https://moviebox.example.com',
  sourceLabel: 'MovieBox',
  audio: 'sub' as const,
  cookie: 'session=abc123',
  isHls: true,
  qualityList: ['1080p', '720p', '480p'],
  detailPath: '1',
  source: 'moviebox' as const,
};

const episodeStreamResponse = {
  ...movieStreamResponse,
  url: 'https://cdn.example.com/episode2.m3u8',
  detailPath: '1',
};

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

  it('maps upstream timeouts to 504', async () => {
    hoisted.getDiscovery.mockResolvedValue({
      ok: false,
      error: 'MovieBox upstream timeout after 5000ms',
      code: 'TIMEOUT',
    });
    server = startApp();
    const res = await request(server, '/api/moviebox/discovery');
    expect(res.status).toBe(504);
  });

  it('rejects a movie stream request with a missing detailPath', async () => {
    server = startApp();
    // Empty path segment does not match the route -> 404 from express.
    const res = await request(server, '/api/moviebox/movie//stream');
    expect(res.status).toBe(404);
  });

  describe('GET /stream/:subjectId (movie)', () => {
    it('returns a movie stream with full response shape', async () => {
      hoisted.getMovieboxStream.mockResolvedValue({ ok: true, data: movieStreamResponse });
      server = startApp();
      const res = await request(server, '/api/moviebox/stream/123');
      expect(res.status).toBe(200);
      expect(res.json.success).toBe(true);
      expect(res.json.data.url).toBe('https://cdn.example.com/video.m3u8');
      expect(res.json.data.isHls).toBe(true);
      expect(res.json.data.qualityList).toEqual(['1080p', '720p', '480p']);
      expect(res.json.data.subtitles).toHaveLength(1);
      expect(res.json.data.cookie).toBe('session=abc123');
      expect(res.json.data.referrer).toBe('https://moviebox.example.com');
      expect(res.json.data.headers).toEqual({ 'User-Agent': 'MovieBox' });
      expect(res.json.data.source).toBe('moviebox');
      expect(res.json.data.detailPath).toBe('1');
    });

    it('maps missing stream to 404', async () => {
      hoisted.getMovieboxStream.mockResolvedValue({ ok: false, error: 'Not found', code: 'NOT_FOUND' });
      server = startApp();
      const res = await request(server, '/api/moviebox/stream/999');
      expect(res.status).toBe(404);
    });

    it('maps upstream error to 502', async () => {
      hoisted.getMovieboxStream.mockResolvedValue({ ok: false, error: 'Upstream failed', code: 'UPSTREAM_ERROR' });
      server = startApp();
      const res = await request(server, '/api/moviebox/stream/123');
      expect(res.status).toBe(502);
    });

    it('maps client abort to 499', async () => {
      hoisted.getMovieboxStream.mockResolvedValue({ ok: false, error: 'Aborted', code: 'CANCELLED' });
      server = startApp();
      const res = await request(server, '/api/moviebox/stream/123');
      expect(res.status).toBe(499);
    });

    it('maps timeout to 504', async () => {
      hoisted.getMovieboxStream.mockResolvedValue({ ok: false, error: 'Timeout', code: 'TIMEOUT' });
      server = startApp();
      const res = await request(server, '/api/moviebox/stream/123');
      expect(res.status).toBe(504);
    });

    it('validates subjectId parameter', async () => {
      server = startApp();
      const res = await request(server, '/api/moviebox/stream/');
      expect(res.status).toBe(404);
    });
  });

  describe('GET /stream/:subjectId (episode with season/episode)', () => {
    it('returns an episode stream with season and episode params', async () => {
      hoisted.getMovieboxStream.mockResolvedValue({ ok: true, data: episodeStreamResponse });
      server = startApp();
      const res = await request(server, '/api/moviebox/stream/123?season=1&episode=2');
      expect(res.status).toBe(200);
      expect(res.json.success).toBe(true);
      expect(res.json.data.url).toBe('https://cdn.example.com/episode2.m3u8');
      expect(hoisted.getMovieboxStream).toHaveBeenCalledWith('123', expect.objectContaining({ season: 1, episode: 2 }));
    });

    it('returns episode stream without season/episode params (defaults)', async () => {
      hoisted.getMovieboxStream.mockResolvedValue({ ok: true, data: episodeStreamResponse });
      server = startApp();
      const res = await request(server, '/api/moviebox/stream/123');
      expect(res.status).toBe(200);
      expect(hoisted.getMovieboxStream).toHaveBeenCalledWith('123', expect.objectContaining({ season: undefined, episode: undefined, quality: undefined }));
    });

    it('maps missing episode stream to 404', async () => {
      hoisted.getMovieboxStream.mockResolvedValue({ ok: false, error: 'Not found', code: 'NOT_FOUND' });
      server = startApp();
      const res = await request(server, '/api/moviebox/stream/123?season=1&episode=5');
      expect(res.status).toBe(404);
    });

    it('maps upstream error to 502 for episode', async () => {
      hoisted.getMovieboxStream.mockResolvedValue({ ok: false, error: 'Python error', code: 'MOVIEBOX_ERROR' });
      server = startApp();
      const res = await request(server, '/api/moviebox/stream/123?season=1&episode=1');
      expect(res.status).toBe(502);
    });

    it('maps timeout to 504 for episode', async () => {
      hoisted.getMovieboxStream.mockResolvedValue({ ok: false, error: 'Timeout', code: 'TIMEOUT' });
      server = startApp();
      const res = await request(server, '/api/moviebox/stream/123?season=1&episode=1');
      expect(res.status).toBe(504);
    });

    it('maps client abort to 499 for episode', async () => {
      hoisted.getMovieboxStream.mockResolvedValue({ ok: false, error: 'Aborted', code: 'CANCELLED' });
      server = startApp();
      const res = await request(server, '/api/moviebox/stream/123?season=1&episode=1');
      expect(res.status).toBe(499);
    });

    it('handles multiple episode switches with different params', async () => {
      hoisted.getMovieboxStream
        .mockResolvedValueOnce({ ok: true, data: { ...episodeStreamResponse, url: 'https://cdn.example.com/ep1.m3u8' } })
        .mockResolvedValueOnce({ ok: true, data: { ...episodeStreamResponse, url: 'https://cdn.example.com/ep2.m3u8' } })
        .mockResolvedValueOnce({ ok: true, data: { ...episodeStreamResponse, url: 'https://cdn.example.com/ep3.m3u8' } });

      server = startApp();

      const res1 = await request(server, '/api/moviebox/stream/123?season=1&episode=1');
      expect(res1.status).toBe(200);
      expect(res1.json.data.url).toBe('https://cdn.example.com/ep1.m3u8');

      const res2 = await request(server, '/api/moviebox/stream/123?season=1&episode=2');
      expect(res2.status).toBe(200);
      expect(res2.json.data.url).toBe('https://cdn.example.com/ep2.m3u8');

      const res3 = await request(server, '/api/moviebox/stream/123?season=2&episode=1');
      expect(res3.status).toBe(200);
      expect(res3.json.data.url).toBe('https://cdn.example.com/ep3.m3u8');

      expect(hoisted.getMovieboxStream).toHaveBeenCalledTimes(3);
    });
  });
});