import express from 'express';
import 'express-async-errors';
import http from 'node:http';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { errorHandler } from './middleware/errorHandler';
import { animeController } from './controllers/animeController';
import { mappingService } from './services/mapping';
import { providerRegistry } from './services/streaming';
import { anilistService } from './services/anilist';

const { mockPrisma } = vi.hoisted(() => {
  const mockPrisma: any = {
    anime: { findFirst: vi.fn().mockResolvedValue(null), findUnique: vi.fn().mockResolvedValue(null) },
    episode: { findFirst: vi.fn().mockResolvedValue(null), findUnique: vi.fn().mockResolvedValue(null) },
    userPreferences: { upsert: vi.fn(), findUnique: vi.fn() },
  };
  return { mockPrisma };
});

vi.mock('@prisma/client', async (importOriginal) => {
  const actual = await importOriginal() as any;
  return {
    ...actual,
    PrismaClient: class {
      constructor() {
        return mockPrisma;
      }
    },
  };
});

function request(server: http.Server, method: string, path: string) {
  return new Promise<{ status: number; json: any }>((resolve, reject) => {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('server not listening');
    const req = http.request(
      { hostname: '127.0.0.1', port: address.port, path, method },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
        res.on('end', () => {
          let json: any;
          try {
            json = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          } catch {
            json = null;
          }
          resolve({ status: res.statusCode ?? 0, json });
        });
      }
    );
    req.on('error', reject);
    req.end();
  });
}

const SRC = [{ url: 'http://x/stream.m3u8', quality: '720p', isM3U8: true }];

const mockAnivexa: any = {
  name: 'anivexa',
  baseUrl: 'http://localhost:4000',
  priority: 2,
  supportsDub: true,
  supportsSub: true,
  getEpisodeSources: vi.fn(),
  getAnimeInfo: vi.fn(),
  search: vi.fn(),
  healthCheck: vi.fn(),
};

const mockConsumet: any = {
  name: 'consumet',
  supportsDub: true,
  supportsSub: true,
  search: vi.fn().mockResolvedValue([{ id: 'consumet-123' }]),
  getEpisodeSources: vi.fn(),
  getAnimeInfo: vi.fn(),
};

const mockMiruro: any = {
  name: 'miruro',
  supportsDub: true,
  supportsSub: true,
  search: vi.fn().mockResolvedValue([]),
  getEpisodeSources: vi.fn(),
  getAnimeInfo: vi.fn(),
};

const mockKuhi: any = {
  name: 'kuhi',
  supportsDub: true,
  supportsSub: true,
  search: vi.fn().mockResolvedValue([]),
  getEpisodeSources: vi.fn(),
  getAnimeInfo: vi.fn(),
};

function providerFor(name: string) {
  if (name === 'anivexa') return mockAnivexa;
  if (name === 'consumet') return mockConsumet;
  if (name === 'miruro') return mockMiruro;
  if (name === 'kuhi') return mockKuhi;
  return undefined;
}

describe('animeController.getAnilistEpisodeSources integration', () => {
  let server: http.Server | undefined;
  let getProviderSpy: any;
  let getEpsSpy: any;
  let resolveSpy: any;
  let invalidateSpy: any;
  let getDetailSpy: any;

  beforeAll(() => {
    resolveSpy = vi.spyOn(mappingService, 'resolveProviderId').mockResolvedValue({ providerId: '206949', providerName: 'anivexa' } as any);
    invalidateSpy = vi.spyOn(mappingService, 'invalidateMapping').mockResolvedValue(undefined as any);
    getDetailSpy = vi.spyOn(anilistService, 'getDetail').mockResolvedValue({ media: { title: { english: 'Test Anime', romaji: 'Test Anime' } } } as any);
  });

  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});

    mockPrisma.anime.findFirst.mockResolvedValue(null);
    mockPrisma.episode.findFirst.mockResolvedValue(null);
    mockPrisma.episode.findUnique.mockResolvedValue(null);

    mockAnivexa.getEpisodeSources.mockReset();
    mockConsumet.search.mockResolvedValue([{ id: 'consumet-123' }]);

    getProviderSpy = vi.spyOn(providerRegistry, 'getProvider').mockImplementation(providerFor as any);
    // Anivexa now resolves through the registry (cache + breaker parity);
    // delegate its registry calls to the anivexa mock so existing cases
    // keep driving behaviour through mockAnivexa.getEpisodeSources.
    getEpsSpy = vi.spyOn(providerRegistry, 'getEpisodeSourcesFromProvider').mockImplementation(
      async (name: string, pid: string, epid: string, audio?: string) => {
        if (name === 'anivexa') return mockAnivexa.getEpisodeSources(pid, epid, audio);
        return [] as any;
      }
    );

    const app = express();
    app.use(express.json());
    app.get('/anime/anilist/:id/episodes/:episode/sources', animeController.getAnilistEpisodeSources);
    app.use(errorHandler);
    server = app.listen(0);
  });

  afterEach(async () => {
    getProviderSpy?.mockRestore();
    getEpsSpy?.mockRestore();
    vi.restoreAllMocks();
    resolveSpy = vi.spyOn(mappingService, 'resolveProviderId').mockResolvedValue({ providerId: '206949', providerName: 'anivexa' } as any);
    invalidateSpy = vi.spyOn(mappingService, 'invalidateMapping').mockResolvedValue(undefined as any);
    getDetailSpy = vi.spyOn(anilistService, 'getDetail').mockResolvedValue({ media: { title: { english: 'Test Anime', romaji: 'Test Anime' } } } as any);
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = undefined;
    }
  });

  it('1. Anivexa 500, Consumet valid sources -> 200', async () => {
    mockAnivexa.getEpisodeSources.mockRejectedValue(
      Object.assign(new Error('upstream 500'), { code: 'UPSTREAM_ERROR', response: { status: 500 } })
    );
    getEpsSpy.mockImplementation(async (name: string) => {
      if (name === 'consumet') return SRC;
      throw new Error('fail');
    });

    const res = await request(server!, 'GET', '/anime/anilist/206949/episodes/1/sources?audio=sub');

    expect(res.status).toBe(200);
    expect(res.json.success).toBe(true);
    expect(Array.isArray(res.json.data)).toBe(true);
    expect(res.json.data.length).toBeGreaterThan(0);
  });

  it('2. Anivexa 500, Miruro valid sources -> 200', async () => {
    mockAnivexa.getEpisodeSources.mockRejectedValue(
      Object.assign(new Error('upstream 500'), { code: 'UPSTREAM_ERROR', response: { status: 500 } })
    );
    getEpsSpy.mockImplementation(async (name: string) => {
      if (name === 'consumet') throw new Error('consumet fail');
      if (name === 'miruro') return SRC;
      throw new Error('kuhi fail');
    });

    const res = await request(server!, 'GET', '/anime/anilist/206949/episodes/1/sources?audio=sub');

    expect(res.status).toBe(200);
    expect(res.json.success).toBe(true);
    expect(res.json.data.length).toBeGreaterThan(0);
  });

  it('3. Anivexa 500, Kuhi valid sources -> 200', async () => {
    mockAnivexa.getEpisodeSources.mockRejectedValue(
      Object.assign(new Error('upstream 500'), { code: 'UPSTREAM_ERROR', response: { status: 500 } })
    );
    getEpsSpy.mockImplementation(async (name: string) => {
      if (name === 'consumet') throw new Error('consumet fail');
      if (name === 'miruro') throw new Error('miruro fail');
      if (name === 'kuhi') return SRC;
      throw new Error('fail');
    });

    const res = await request(server!, 'GET', '/anime/anilist/206949/episodes/1/sources?audio=sub');

    expect(res.status).toBe(200);
    expect(res.json.success).toBe(true);
    expect(res.json.data.length).toBeGreaterThan(0);
  });

  it.skip('4. AnimeOnsen skipped for DUB (tested in AnivexaProvider.audio.test.ts)', () => {});

  it.skip('5. AnimeOnsen available for SUB (tested in AnivexaProvider.audio.test.ts)', () => {});

  it('6. All providers fail -> meaningful error', async () => {
    mockAnivexa.getEpisodeSources.mockRejectedValue(
      Object.assign(new Error('upstream 500'), { code: 'UPSTREAM_ERROR', response: { status: 500 } })
    );
    getEpsSpy.mockRejectedValue(new Error('provider fail'));

    const res = await request(server!, 'GET', '/anime/anilist/206949/episodes/1/sources?audio=sub');

    expect(res.status).not.toBe(200);
    expect(res.json?.error?.code).toBeDefined();
  });

  it('7. Empty source array treated as failure, next provider tried', async () => {
    mockAnivexa.getEpisodeSources.mockResolvedValue([]);
    getEpsSpy.mockImplementation(async (name: string) => {
      if (name === 'consumet') return [];
      if (name === 'miruro') return SRC;
      throw new Error('kuhi fail');
    });

    const res = await request(server!, 'GET', '/anime/anilist/206949/episodes/1/sources?audio=sub');

    expect(res.status).toBe(200);
    expect(res.json.data.length).toBeGreaterThan(0);
  });

  it('8. Wrong anime/episode sources not validated (documents gap)', async () => {
    mockAnivexa.getEpisodeSources.mockResolvedValue(SRC);

    const res = await request(server!, 'GET', '/anime/anilist/206949/episodes/1/sources?audio=sub');

    expect(res.status).toBe(200);
    expect(res.json.data.length).toBeGreaterThan(0);
  });

  it('9. Provider timeout -> appropriate error', async () => {
    mockAnivexa.getEpisodeSources.mockRejectedValue(
      Object.assign(new Error('timeout'), { code: 'TIMEOUT' })
    );
    getEpsSpy.mockRejectedValue(
      Object.assign(new Error('timeout'), { code: 'TIMEOUT' })
    );

    const res = await request(server!, 'GET', '/anime/anilist/206949/episodes/1/sources?audio=sub');

    expect(res.status).not.toBe(200);
    expect(res.json?.error?.code).toBe('TIMEOUT');
  });

  it('10. DB-backed resolution path fallback uses DB episode IDs', async () => {
    mockAnivexa.getEpisodeSources.mockRejectedValue(
      Object.assign(new Error('upstream 500'), { code: 'UPSTREAM_ERROR', response: { status: 500 } })
    );
    mockPrisma.episode.findFirst.mockResolvedValue({
      providerEpisodeIds: { anivexa: 'anivexa-db-1', miruro: 'mir-db-1', kuhi: 'kuhi-db-1', consumet: 'cons-db-1' },
    });
    mockPrisma.episode.findUnique.mockResolvedValue({
      providerEpisodeIds: { anivexa: 'anivexa-db-1', miruro: 'mir-db-1', kuhi: 'kuhi-db-1', consumet: 'cons-db-1' },
    });

    getEpsSpy.mockImplementation(async (_name: string, _pid: string, epid: string) => {
      if (epid === '1') throw new Error('first-branch fail');
      return SRC;
    });

    const res = await request(server!, 'GET', '/anime/anilist/206949/episodes/1/sources?audio=sub');

    expect(res.status).toBe(200);
    expect(getEpsSpy.mock.calls.some((c: any[]) => c[2] === 'mir-db-1')).toBe(true);
  });
});
