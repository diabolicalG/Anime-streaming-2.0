import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// --- Hoisted mocks ---------------------------------------------------------
const {
  mockAxiosGet,
  mockEpisodeCacheGet,
  mockEpisodeCacheSet,
  mockMappingCacheGet,
  mockMappingCacheSet,
} = vi.hoisted(() => ({
  mockAxiosGet: vi.fn(),
  mockEpisodeCacheGet: vi.fn(),
  mockEpisodeCacheSet: vi.fn(),
  mockMappingCacheGet: vi.fn(),
  mockMappingCacheSet: vi.fn(),
}));

vi.mock('axios', () => ({
  default: {
    create: vi.fn(() => ({ get: mockAxiosGet })),
  },
}));

vi.mock('../cache', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return {
    ...actual,
    episodeCache: {
      get: mockEpisodeCacheGet,
      set: mockEpisodeCacheSet,
    },
    mappingCache: {
      get: mockMappingCacheGet,
      set: mockMappingCacheSet,
      del: vi.fn().mockResolvedValue(undefined),
    },
  };
});

import { filterSourcesForAudio, availableAudioOf } from './Provider';
import { AnivexaProvider } from './AnivexaProvider';
import { KuhiProvider } from './KuhiProvider';
import { MiruroProvider } from './MiruroProvider';
import { ConsumetProvider } from './ConsumetProvider';
import { providerRegistry } from './index';
import { providerCircuitBreakers } from './CircuitBreaker';
import { mappingService } from '../mapping';
import { streamResolver } from './StreamResolver';

const streamFixture = (url: string) => ({
  data: {
    streams: [
      {
        url,
        quality: '720p',
        type: 'hls',
        subtitles: [
          { url: 'https://cdn.example/en.vtt', lang: 'en', label: 'English' },
        ],
      },
    ],
    subtitles: [],
  },
});

describe('filterSourcesForAudio', () => {
  type Tagged = { url: string; audio?: 'sub' | 'dub' };
  const untagged: Tagged = { url: 'https://cdn.example/untagged.m3u8' };
  const sub: Tagged = { url: 'https://cdn.example/sub.m3u8', audio: 'sub' };
  const dub: Tagged = { url: 'https://cdn.example/dub.m3u8', audio: 'dub' };
  const all = [untagged, sub, dub];

  it('sub keeps untagged + sub-tagged and drops dub-tagged', () => {
    expect(filterSourcesForAudio(all, 'sub')).toEqual([untagged, sub]);
  });

  it('dub keeps only dub-tagged (untagged dropped)', () => {
    expect(filterSourcesForAudio(all, 'dub')).toEqual([dub]);
  });

  it('undefined audio passes everything through', () => {
    expect(filterSourcesForAudio(all, undefined)).toBe(all);
    expect(availableAudioOf(all)).toEqual(['sub', 'dub']);
  });
});

describe('AnivexaProvider audio paths', () => {
  beforeEach(() => {
    mockAxiosGet.mockReset();
    mockAxiosGet.mockImplementation(async (url: string) =>
      streamFixture(`https://cdn.example${url}.m3u8`),
    );
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("audio='sub' requests only /sub/ paths", async () => {
    const provider = new AnivexaProvider('http://anivexa.test');
    const sources = await provider.getEpisodeSources('21', '1', 'sub');

    const urls = mockAxiosGet.mock.calls.map((c) => String(c[0]));
    expect(urls.length).toBeGreaterThan(0);
    expect(urls.every((u) => u.includes('/sub/'))).toBe(true);
    expect(urls.some((u) => u.includes('/dub/'))).toBe(false);
    expect(sources.every((s) => s.audio === 'sub')).toBe(true);
  });

  it("audio='dub' requests only /dub/ paths", async () => {
    const provider = new AnivexaProvider('http://anivexa.test');
    const sources = await provider.getEpisodeSources('21', '1', 'dub');

    const urls = mockAxiosGet.mock.calls.map((c) => String(c[0]));
    expect(urls.length).toBeGreaterThan(0);
    expect(urls.every((u) => u.includes('/dub/'))).toBe(true);
    expect(urls.some((u) => u.includes('/sub/'))).toBe(false);
    expect(sources.every((s) => s.audio === 'dub')).toBe(true);
  });

  it('getAnimeInfo throws instead of returning a fabricated stub', async () => {
    const provider = new AnivexaProvider('http://anivexa.test');
    await expect(provider.getAnimeInfo('21')).rejects.toThrow(
      'does not provide anime info',
    );
    expect(mockAxiosGet).not.toHaveBeenCalled();
  });
});

describe('KuhiProvider audio tagging', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("audio='dub' sends type=dub and tags returned sources 'dub'", async () => {
    const mockFetch = vi.fn(async (_url: unknown) => ({
      ok: true,
      status: 200,
      json: async () => ({
        streams: [
          {
            url: 'https://cdn.example/kuhi.m3u8',
            type: 'hls',
            subtitles: [
              { url: 'https://cdn.example/en.vtt', label: 'English', srclang: 'en' },
            ],
          },
        ],
        subtitles: [],
      }),
    }));
    vi.stubGlobal('fetch', mockFetch);

    const provider = new KuhiProvider('http://kuhi.test');
    const sources = await provider.getEpisodeSources('21', '3', 'dub');

    const urls = mockFetch.mock.calls.map((c) => String(c[0]));
    expect(urls.length).toBeGreaterThan(0);
    expect(urls.every((u) => u.includes('type=dub'))).toBe(true);
    expect(sources.length).toBeGreaterThan(0);
    expect(sources.every((s) => s.audio === 'dub')).toBe(true);
  });
});

describe('MiruroProvider audio category order', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const bothAudioEpisodes = {
    providers: {
      kiwi: {
        episodes: {
          sub: [{ id: 'watch/kiwi/21/sub/animepahe-1', number: 1 }],
          dub: [{ id: 'watch/kiwi/21/dub/animepahe-1', number: 1 }],
        },
      },
    },
  };

  const watchResponse = {
    streams: [
      { url: 'https://cdn.example/miruro.m3u8', quality: '720p', type: 'hls' },
    ],
    subtitles: [
      { url: 'https://cdn.example/en.vtt', lang: 'en', label: 'English' },
    ],
  };

  function stubFetch(episodes: unknown) {
    const mockFetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes('/episodes/')) {
        return { ok: true, status: 200, json: async () => episodes };
      }
      if (u.includes('/watch/')) {
        return { ok: true, status: 200, json: async () => watchResponse };
      }
      throw new Error(`unexpected fetch: ${u}`);
    });
    vi.stubGlobal('fetch', mockFetch);
    return mockFetch;
  }

  it("audio='dub' with both sub+dub episodes uses '/dub/' watch URL and tags sources 'dub'", async () => {
    const mockFetch = stubFetch(bothAudioEpisodes);

    const provider = new MiruroProvider('http://miruro.test');
    const sources = await provider.getEpisodeSources('21', '1', 'dub');

    const urls = mockFetch.mock.calls.map((c) => String(c[0]));
    expect(urls).toHaveLength(2);
    expect(urls[0]).toContain('/episodes/21');
    expect(urls[1]).toContain('/watch/kiwi/21/dub/');
    expect(sources).toHaveLength(1);
    expect(sources.every((s) => s.audio === 'dub')).toBe(true);
  });

  it("audio='dub' with only sub episodes returns [] after exactly 1 fetch (no sub watch call)", async () => {
    const subOnlyEpisodes = {
      providers: {
        kiwi: {
          episodes: {
            sub: [{ id: 'watch/kiwi/21/sub/animepahe-1', number: 1 }],
          },
        },
      },
    };
    const mockFetch = stubFetch(subOnlyEpisodes);

    const provider = new MiruroProvider('http://miruro.test');
    const sources = await provider.getEpisodeSources('21', '1', 'dub');

    expect(sources).toEqual([]);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(String(mockFetch.mock.calls[0][0])).toContain('/episodes/21');
  });

  it("audio omitted prefers sub ('/sub/' watch URL)", async () => {
    const mockFetch = stubFetch(bothAudioEpisodes);

    const provider = new MiruroProvider('http://miruro.test');
    const sources = await provider.getEpisodeSources('21', '1');

    const urls = mockFetch.mock.calls.map((c) => String(c[0]));
    expect(urls).toHaveLength(2);
    expect(urls[1]).toContain('/watch/kiwi/21/sub/');
    expect(sources).toHaveLength(1);
    expect(sources.every((s) => s.audio === 'sub')).toBe(true);
  });
});

describe('ConsumetProvider audio capability', () => {
  it('declares supportsDub=false', () => {
    const provider = new ConsumetProvider('https://consumet.test');
    expect(provider.supportsDub).toBe(false);
    expect(provider.supportsSub).toBe(true);
  });
});

describe('ProviderRegistry sequential fall-through', () => {
  let originalResolveProviderId: typeof mappingService.resolveProviderId;
  let originalWrap: typeof providerCircuitBreakers.wrapEpisodeSources;
  const providerOriginals = new Map<string, unknown>();

  const stubProvider = (name: 'consumet' | 'anivexa', impl: unknown) => {
    const p = providerRegistry.getProvider(name)!;
    if (!providerOriginals.has(name)) providerOriginals.set(name, p.getEpisodeSources);
    (p as { getEpisodeSources: unknown }).getEpisodeSources = impl;
    return p.getEpisodeSources as ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    mockEpisodeCacheGet.mockReset().mockResolvedValue(null);
    mockEpisodeCacheSet.mockReset().mockResolvedValue(undefined);

    originalResolveProviderId = mappingService.resolveProviderId;
    originalWrap = providerCircuitBreakers.wrapEpisodeSources;
    mappingService.resolveProviderId = vi.fn().mockResolvedValue({
      providerId: 'mapped-id',
      providerName: 'consumet',
    });
    providerCircuitBreakers.wrapEpisodeSources = vi.fn(
      async (_name: string, fn: () => Promise<unknown>) => fn(),
    ) as typeof providerCircuitBreakers.wrapEpisodeSources;
  });

  afterEach(() => {
    mappingService.resolveProviderId = originalResolveProviderId;
    providerCircuitBreakers.wrapEpisodeSources = originalWrap;
    for (const name of ['consumet', 'anivexa'] as const) {
      const p = providerRegistry.getProvider(name);
      const orig = providerOriginals.get(name);
      if (p && orig) (p as { getEpisodeSources: unknown }).getEpisodeSources = orig;
    }
    providerOriginals.clear();
    vi.restoreAllMocks();
  });

  it('falls through to the next provider when the resolved provider throws', async () => {
    stubProvider('consumet', vi.fn().mockRejectedValue(new Error('consumet down')));
    stubProvider(
      'anivexa',
      vi.fn().mockResolvedValue([
        { url: 'https://cdn.example/anivexa.m3u8', quality: '720p', isM3U8: true, audio: 'sub' },
      ]),
    );

    const sources = await providerRegistry.getEpisodeSourcesWithFallback('12345', 'ep-1');

    expect(sources).toHaveLength(1);
    expect(sources[0].url).toBe('https://cdn.example/anivexa.m3u8');
    // Cache key carries the audio bucket ('any' when unspecified).
    expect(mockEpisodeCacheSet).toHaveBeenCalledWith(
      'ep:anivexa:12345:ep-1:any',
      expect.anything(),
      expect.anything(),
    );
  });

  it('falls through when explicit dub filters out sub-tagged sources from the first provider', async () => {
    stubProvider(
      'consumet',
      vi.fn().mockResolvedValue([
        { url: 'https://cdn.example/sub-only.m3u8', quality: '720p', isM3U8: true, audio: 'sub' },
      ]),
    );
    const anivexaFn = stubProvider(
      'anivexa',
      vi.fn().mockResolvedValue([
        { url: 'https://cdn.example/dub.m3u8', quality: '720p', isM3U8: true, audio: 'dub' },
      ]),
    );

    const sources = await providerRegistry.getEpisodeSourcesWithFallback('12345', 'ep-1', 'dub');

    expect(sources).toHaveLength(1);
    expect(sources[0].audio).toBe('dub');
    expect(anivexaFn).toHaveBeenCalledWith('12345', 'ep-1', 'dub');
    expect(mockEpisodeCacheSet).toHaveBeenCalledWith(
      'ep:anivexa:12345:ep-1:dub',
      expect.anything(),
      expect.anything(),
    );
  });
});

describe('mapping direct-resolve does not cache', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    mockMappingCacheGet.mockReset().mockResolvedValue(null);
    mockMappingCacheSet.mockReset().mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns the direct-resolve provider without writing the mapping cache', async () => {
    // Deterministic: both direct providers are unverifiable here, so the
    // first unverifiable candidate (anivexa) is the fallback. (With a live
    // Miruro, its title-verified result would legitimately win instead.)
    const anivexa = {
      name: 'anivexa',
      getAnimeInfo: vi.fn().mockRejectedValue(new Error('no info endpoint')),
    };
    const miruro = {
      name: 'miruro',
      getAnimeInfo: vi.fn().mockRejectedValue(new Error('upstream down')),
    };
    vi.spyOn(providerRegistry, 'getAllProviders').mockReturnValue([anivexa, miruro] as any);

    const resolved = await mappingService.resolveProviderId(21);

    expect(resolved).toEqual({ providerId: '21', providerName: 'anivexa' });
    expect(mockMappingCacheSet).not.toHaveBeenCalled();
  });
});

describe('StreamResolver honest resolution', () => {
  let originalResolve: typeof providerRegistry.getEpisodeSourcesWithFallback;

  beforeEach(() => {
    originalResolve = providerRegistry.getEpisodeSourcesWithFallback;
  });

  afterEach(() => {
    providerRegistry.getEpisodeSourcesWithFallback = originalResolve;
  });

  it("quality 'auto' yields undefined resolution/qualityTier (no fabrication)", async () => {
    providerRegistry.getEpisodeSourcesWithFallback = async () => [
      { url: 'https://cdn.example/auto.m3u8', quality: 'auto', isM3U8: true, subtitles: [] },
    ];

    const result = await streamResolver.resolveSources(21, 1, 'ep-1');

    expect(result.error).toBeUndefined();
    expect(result.sources).toHaveLength(1);
    expect(result.sources[0].resolution).toBeUndefined();
    expect(result.sources[0].qualityTier).toBeUndefined();
  });

  it("quality '720p' yields resolution '720p'", async () => {
    providerRegistry.getEpisodeSourcesWithFallback = async () => [
      { url: 'https://cdn.example/720.m3u8', quality: '720p', isM3U8: true, subtitles: [] },
    ];

    const result = await streamResolver.resolveSources(21, 1, 'ep-1');

    expect(result.sources[0].resolution).toBe('720p');
    expect(result.sources[0].qualityTier).toBe('HD');
  });
});
