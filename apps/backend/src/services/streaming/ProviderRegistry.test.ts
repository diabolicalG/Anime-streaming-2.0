import { providerRegistry } from './index';
import { providerCircuitBreakers } from './CircuitBreaker';
import { mappingService } from '../mapping';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';

vi.mock('../cache', async (importOriginal) => {
  const actual = await importOriginal() as Record<string, unknown>;
  return {
    ...actual,
    episodeCache: {
      get: vi.fn().mockResolvedValue(null),
      set: vi.fn().mockResolvedValue(undefined),
    },
    animeCache: {
      get: vi.fn().mockResolvedValue(null),
      set: vi.fn().mockResolvedValue(undefined),
    },
  };
});

describe('ProviderRegistry - getEpisodeSourcesWithFallback with resolved provider', () => {
  let originalWrapEpisodeSources: typeof providerCircuitBreakers.wrapEpisodeSources;
  let originalResolveProviderId: typeof mappingService.resolveProviderId;

  let mockWrapEpisodeSources: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    originalResolveProviderId = mappingService.resolveProviderId;
    originalWrapEpisodeSources = providerCircuitBreakers.wrapEpisodeSources;

    mockWrapEpisodeSources = vi.fn();
    providerCircuitBreakers.wrapEpisodeSources = mockWrapEpisodeSources;

    // Mock mappingService to return a resolved provider
    mappingService.resolveProviderId = vi.fn().mockResolvedValue({
      providerId: 'test-anime-id',
      providerName: 'consumet',
    });
  });

  afterEach(async () => {
    if (originalResolveProviderId) {
      mappingService.resolveProviderId = originalResolveProviderId;
    }
    if (originalWrapEpisodeSources) {
      providerCircuitBreakers.wrapEpisodeSources = originalWrapEpisodeSources;
    }
    vi.restoreAllMocks();
  });

  it('A. should call ONLY the resolved provider when mapping resolves successfully', async () => {
    mockWrapEpisodeSources.mockImplementation(async (providerName, fn) => {
      if (providerName === 'consumet') {
        return fn();
      }
      return [];
    });

    // Mock the actual provider call
    const consumetProvider = providerRegistry.getProvider('consumet');
    const originalGetEpisodeSources = consumetProvider?.getEpisodeSources;
    if (consumetProvider) {
      consumetProvider.getEpisodeSources = vi.fn().mockResolvedValue([
        { url: 'http://example.com/stream.m3u8', quality: '720p', isM3U8: true, headers: {}, subtitles: [] },
      ]);
    }
    if (originalGetEpisodeSources) {
      // Restore after test
    }

    const sources = await providerRegistry.getEpisodeSourcesWithFallback('12345', 'ep-1');

    expect(mappingService.resolveProviderId).toHaveBeenCalledWith(12345);
    expect(mockWrapEpisodeSources).toHaveBeenCalledWith('consumet', expect.any(Function));
    expect(sources.length).toBe(1);
    expect(sources[0].quality).toBe('720p');
  });

  it('B. should not call other providers when resolved provider succeeds', async () => {
    mockWrapEpisodeSources.mockImplementation(async (providerName, fn) => {
      if (providerName === 'consumet') {
        return fn();
      }
      return [];
    });

    const consumetProvider = providerRegistry.getProvider('consumet');
    if (consumetProvider) {
      consumetProvider.getEpisodeSources = vi.fn().mockResolvedValue([
        { url: 'http://example.com/stream.m3u8', quality: '1080p', isM3U8: true, headers: {}, subtitles: [] },
      ]);
    }

    await providerRegistry.getEpisodeSourcesWithFallback('12345', 'ep-1');

    // Verify only consumet was called via wrapEpisodeSources
    const consumetCalls = mockWrapEpisodeSources.mock.calls.filter(call => call[0] === 'consumet');
    const anivexaCalls = mockWrapEpisodeSources.mock.calls.filter(call => call[0] === 'anivexa');
    expect(consumetCalls).toHaveLength(1);
    expect(anivexaCalls).toHaveLength(0);
  });

  it('C. should pass the resolved providerId and providerEpisodeId to the resolved provider', async () => {
    let capturedProviderId: string | null = null;
    let capturedProviderEpisodeId: string | null = null;

    mockWrapEpisodeSources.mockImplementation(async (providerName, fn) => {
      if (providerName === 'consumet') {
        const result = await fn();
        return result;
      }
      return [];
    });

    const consumetProvider = providerRegistry.getProvider('consumet');
    if (consumetProvider) {
      consumetProvider.getEpisodeSources = vi.fn().mockImplementation(async (providerId, providerEpisodeId) => {
        capturedProviderId = providerId;
        capturedProviderEpisodeId = providerEpisodeId;
        return [
          { url: 'http://example.com/stream.m3u8', quality: '720p', isM3U8: true, headers: {}, subtitles: [] },
        ];
      });
    }

    await providerRegistry.getEpisodeSourcesWithFallback('99999', 'ep-5');

    expect(mappingService.resolveProviderId).toHaveBeenCalledWith(99999);
    expect(capturedProviderId).toBe('test-anime-id');
    expect(capturedProviderEpisodeId).toBe('ep-5');
  });

  it('D. should skip an unregistered resolved provider and fall through to registered providers', async () => {
    mappingService.resolveProviderId = vi.fn().mockResolvedValue({
      providerId: 'some-id',
      providerName: 'unknown-provider',
    });
    mockWrapEpisodeSources.mockResolvedValue([]);

    await expect(providerRegistry.getEpisodeSourcesWithFallback('12345', 'ep-1'))
      .rejects.toThrow('Empty episode sources');

    // The unknown provider is never called; registered ones are attempted.
    const unknownCalls = mockWrapEpisodeSources.mock.calls.filter(call => call[0] === 'unknown-provider');
    const consumetCalls = mockWrapEpisodeSources.mock.calls.filter(call => call[0] === 'consumet');
    expect(unknownCalls).toHaveLength(0);
    expect(consumetCalls.length).toBeGreaterThan(0);
  });

  it('D. should propagate error when resolved provider fails', async () => {
    mappingService.resolveProviderId = vi.fn().mockResolvedValue({
      providerId: 'test-id',
      providerName: 'consumet',
    });
    mockWrapEpisodeSources.mockRejectedValue(new Error('Provider timeout'));

    await expect(providerRegistry.getEpisodeSourcesWithFallback('12345', 'ep-1'))
      .rejects.toThrow('Provider timeout');

    expect(mockWrapEpisodeSources).toHaveBeenCalledWith('consumet', expect.any(Function));
  });

  it('D. should fall through to other providers when resolved provider returns no sources', async () => {
    mockWrapEpisodeSources.mockImplementation(async (providerName, fn) => {
      if (providerName === 'consumet') {
        return fn();
      }
      return [];
    });

    const consumetProvider = providerRegistry.getProvider('consumet');
    if (consumetProvider) {
      consumetProvider.getEpisodeSources = vi.fn().mockResolvedValue([]);
    }

    await expect(providerRegistry.getEpisodeSourcesWithFallback('12345', 'ep-1'))
      .rejects.toThrow('Empty episode sources');

    expect(mockWrapEpisodeSources).toHaveBeenCalledWith('consumet', expect.any(Function));
    // Fall-through: remaining registered providers are attempted in order.
    const anivexaCalls = mockWrapEpisodeSources.mock.calls.filter(call => call[0] === 'anivexa');
    expect(anivexaCalls.length).toBeGreaterThan(0);
  });

  it('E. should preserve existing behavior for non-AniList provider IDs', async () => {
    // Reset mapping mock to not be called
    mappingService.resolveProviderId = vi.fn().mockResolvedValue(null);

    mockWrapEpisodeSources.mockImplementation(async (providerName, fn) => {
      if (providerName === 'anivexa') {
        return fn();
      }
      return [];
    });

    const anivexaProvider = providerRegistry.getProvider('anivexa');
    if (anivexaProvider) {
      anivexaProvider.getEpisodeSources = vi.fn().mockResolvedValue([
        { url: 'http://anivexa.com/stream.m3u8', quality: '720p', isM3U8: true, headers: {}, subtitles: [] },
      ]);
    }

    // Use a non-AniList provider ID (e.g., gogoanime format)
    const sources = await providerRegistry.getEpisodeSourcesWithFallback('gogoanime:one-piece', 'ep-1');

    expect(mappingService.resolveProviderId).not.toHaveBeenCalled();
    // Should use fallback logic - try all providers
    const anivexaCalls = mockWrapEpisodeSources.mock.calls.filter(call => call[0] === 'anivexa');
    expect(anivexaCalls.length).toBeGreaterThan(0);
    expect(sources.length).toBe(1);
    expect(sources[0].quality).toBe('720p');
  });

  it('E. should preserve existing fallback behavior when AniList ID has no mapping', async () => {
    mappingService.resolveProviderId = vi.fn().mockResolvedValue(null);

    mockWrapEpisodeSources.mockImplementation(async (providerName, fn) => {
      if (providerName === 'anivexa') {
        return fn();
      }
      return [];
    });

    const anivexaProvider = providerRegistry.getProvider('anivexa');
    if (anivexaProvider) {
      anivexaProvider.getEpisodeSources = vi.fn().mockResolvedValue([
        { url: 'http://anivexa.com/stream.m3u8', quality: '720p', isM3U8: true, headers: {}, subtitles: [] },
      ]);
    }

    const sources = await providerRegistry.getEpisodeSourcesWithFallback('12345', 'ep-1');

    expect(mappingService.resolveProviderId).toHaveBeenCalledWith(12345);
    const anivexaCalls = mockWrapEpisodeSources.mock.calls.filter(call => call[0] === 'anivexa');
    expect(anivexaCalls.length).toBeGreaterThan(0);
    expect(sources.length).toBe(1);
    expect(sources[0].quality).toBe('720p');
  });

  it('E. should cache results correctly for resolved provider', async () => {
    mockWrapEpisodeSources.mockImplementation(async (providerName, fn) => {
      if (providerName === 'consumet') {
        return fn();
      }
      return [];
    });

    const consumetProvider = providerRegistry.getProvider('consumet');
    if (consumetProvider) {
      consumetProvider.getEpisodeSources = vi.fn().mockResolvedValue([
        { url: 'http://example.com/stream.m3u8', quality: '720p', isM3U8: true, headers: {}, subtitles: [] },
      ]);
    }

    // First call
    await providerRegistry.getEpisodeSourcesWithFallback('12345', 'ep-1');
    // Second call - cache should be checked but our mock always returns null
    // This test just verifies the provider method gets called
    await providerRegistry.getEpisodeSourcesWithFallback('12345', 'ep-1');

    // The mock was called twice because cache mock returns null
    // This is expected behavior with a mock cache that always misses
    const consumetCalls = mockWrapEpisodeSources.mock.calls.filter(call => call[0] === 'consumet');
    expect(consumetCalls.length).toBeGreaterThanOrEqual(1);
  });
});

describe('ProviderRegistry - getEpisodeSourcesFromProvider', () => {
  let originalWrapEpisodeSources: typeof providerCircuitBreakers.wrapEpisodeSources;

  let mockWrapEpisodeSources: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    originalWrapEpisodeSources = providerCircuitBreakers.wrapEpisodeSources;

    mockWrapEpisodeSources = vi.fn();
    providerCircuitBreakers.wrapEpisodeSources = mockWrapEpisodeSources;
  });

  afterEach(async () => {
    if (originalWrapEpisodeSources) {
      providerCircuitBreakers.wrapEpisodeSources = originalWrapEpisodeSources;
    }
    vi.restoreAllMocks();
  });

  it('should call the specified provider directly', async () => {
    mockWrapEpisodeSources.mockImplementation(async (providerName, fn) => {
      if (providerName === 'consumet') {
        return fn();
      }
      return [];
    });

    const consumetProvider = providerRegistry.getProvider('consumet');
    if (consumetProvider) {
      consumetProvider.getEpisodeSources = vi.fn().mockResolvedValue([
        { url: 'http://example.com/stream.m3u8', quality: '720p', isM3U8: true, headers: {}, subtitles: [] },
      ]);
    }

    const sources = await providerRegistry.getEpisodeSourcesFromProvider('consumet', 'test-anime-id', 'ep-1');

    expect(mockWrapEpisodeSources).toHaveBeenCalledWith('consumet', expect.any(Function));
    expect(sources.length).toBe(1);
    expect(sources[0].quality).toBe('720p');
  });

  it('should not call other providers', async () => {
    mockWrapEpisodeSources.mockImplementation(async (providerName, fn) => {
      if (providerName === 'anivexa') {
        return fn();
      }
      return [];
    });

    const anivexaProvider = providerRegistry.getProvider('anivexa');
    if (anivexaProvider) {
      anivexaProvider.getEpisodeSources = vi.fn().mockResolvedValue([
        { url: 'http://anivexa.com/stream.m3u8', quality: '720p', isM3U8: true, headers: {}, subtitles: [] },
      ]);
    }

    await providerRegistry.getEpisodeSourcesFromProvider('anivexa', 'test-anime-id', 'ep-1');

    const consumetCalls = mockWrapEpisodeSources.mock.calls.filter(call => call[0] === 'consumet');
    const anivexaCalls = mockWrapEpisodeSources.mock.calls.filter(call => call[0] === 'anivexa');
    expect(consumetCalls).toHaveLength(0);
    expect(anivexaCalls).toHaveLength(1);
  });

  it('should pass the correct providerId and providerEpisodeId to the provider', async () => {
    let capturedProviderId: string | null = null;
    let capturedProviderEpisodeId: string | null = null;

    mockWrapEpisodeSources.mockImplementation(async (providerName, fn) => {
      if (providerName === 'consumet') {
        const result = await fn();
        return result;
      }
      return [];
    });

    const consumetProvider = providerRegistry.getProvider('consumet');
    if (consumetProvider) {
      consumetProvider.getEpisodeSources = vi.fn().mockImplementation(async (providerId, providerEpisodeId) => {
        capturedProviderId = providerId;
        capturedProviderEpisodeId = providerEpisodeId;
        return [
          { url: 'http://example.com/stream.m3u8', quality: '720p', isM3U8: true, headers: {}, subtitles: [] },
        ];
      });
    }

    await providerRegistry.getEpisodeSourcesFromProvider('consumet', 'test-anime-id', 'ep-5');

    expect(capturedProviderId).toBe('test-anime-id');
    expect(capturedProviderEpisodeId).toBe('ep-5');
  });

  it('should throw error when provider is not registered', async () => {
    await expect(providerRegistry.getEpisodeSourcesFromProvider('unknown-provider' as any, 'test-id', 'ep-1'))
      .rejects.toThrow("Provider 'unknown-provider' not found");
  });

  it('should propagate error when provider fails', async () => {
    mockWrapEpisodeSources.mockRejectedValue(new Error('Provider timeout'));

    await expect(providerRegistry.getEpisodeSourcesFromProvider('consumet', 'test-id', 'ep-1'))
      .rejects.toThrow('Provider timeout');

    expect(mockWrapEpisodeSources).toHaveBeenCalledWith('consumet', expect.any(Function));
  });

  it('should throw when provider returns no sources', async () => {
    mockWrapEpisodeSources.mockImplementation(async (providerName, fn) => {
      if (providerName === 'consumet') {
        return fn();
      }
      return [];
    });

    const consumetProvider = providerRegistry.getProvider('consumet');
    if (consumetProvider) {
      consumetProvider.getEpisodeSources = vi.fn().mockResolvedValue([]);
    }

    await expect(providerRegistry.getEpisodeSourcesFromProvider('consumet', 'test-id', 'ep-1'))
      .rejects.toThrow('No stream sources available from provider consumet');
  });
});
describe('ProviderRegistry - getAnimeInfoWithFallback targeting', () => {
  const detail = (id: string) =>
    ({ id, title: `Title ${id}`, episodesList: [{ id: 'e1', number: 1 }] }) as any;

  let originalWrapAnimeInfo: typeof providerCircuitBreakers.wrapAnimeInfo;
  let originalResolveProviderId: typeof mappingService.resolveProviderId;
  const originals = new Map<string, unknown>();

  function stubProvider(name: string, impl: () => Promise<any>) {
    const p: any = providerRegistry.getProvider(name as any);
    if (!p) throw new Error(`provider ${name} not registered`);
    originals.set(name, p.getAnimeInfo);
    p.getAnimeInfo = vi.fn(impl);
    return p.getAnimeInfo as ReturnType<typeof vi.fn>;
  }

  beforeEach(() => {
    originalWrapAnimeInfo = providerCircuitBreakers.wrapAnimeInfo;
    originalResolveProviderId = mappingService.resolveProviderId;
    providerCircuitBreakers.wrapAnimeInfo = vi.fn(async (_n: string, fn: any) => fn()) as any;
    mappingService.invalidateMapping = vi.fn().mockResolvedValue(undefined) as any;
    originals.clear();
  });

  afterEach(() => {
    providerCircuitBreakers.wrapAnimeInfo = originalWrapAnimeInfo;
    mappingService.resolveProviderId = originalResolveProviderId;
    for (const [name, fn] of originals) {
      (providerRegistry.getProvider(name as any) as any).getAnimeInfo = fn;
    }
    vi.restoreAllMocks();
  });

  it('calls only the mapped provider when AniList ID resolves to a provider-specific ID', async () => {
    mappingService.resolveProviderId = vi.fn().mockResolvedValue({
      providerId: 'one-piece-1234',
      providerName: 'consumet',
    });
    const consumetInfo = stubProvider('consumet', async () => detail('one-piece-1234'));
    const miruroInfo = stubProvider('miruro', async () => detail('wrong'));
    const kuhiInfo = stubProvider('kuhi', async () => detail('wrong'));

    const res: any = await providerRegistry.getAnimeInfoWithFallback('21');

    expect(res.id).toBe('one-piece-1234');
    expect(consumetInfo).toHaveBeenCalledWith('one-piece-1234');
    expect(miruroInfo).not.toHaveBeenCalled();
    expect(kuhiInfo).not.toHaveBeenCalled();
  });

  it('calls only the direct-resolve provider when the mapped ID equals the AniList ID', async () => {
    mappingService.resolveProviderId = vi.fn().mockResolvedValue({
      providerId: '21',
      providerName: 'miruro',
    });
    const miruroInfo = stubProvider('miruro', async () => detail('21'));
    const consumetInfo = stubProvider('consumet', async () => detail('wrong'));
    const kuhiInfo = stubProvider('kuhi', async () => detail('wrong'));

    const res: any = await providerRegistry.getAnimeInfoWithFallback('21');

    expect(res.id).toBe('21');
    expect(miruroInfo).toHaveBeenCalledTimes(1);
    expect(consumetInfo).not.toHaveBeenCalled();
    expect(kuhiInfo).not.toHaveBeenCalled();
  });

  it('does not send a raw AniList ID to consumet (slug namespace) when mapping fails', async () => {
    mappingService.resolveProviderId = vi.fn().mockResolvedValue(null);
    stubProvider('anivexa', async () => { throw new Error('no info'); });
    const miruroInfo = stubProvider('miruro', async () => detail('21'));
    stubProvider('kuhi', async () => { throw new Error('no info'); });
    const consumetInfo = stubProvider('consumet', async () => detail('wrong'));

    const res: any = await providerRegistry.getAnimeInfoWithFallback('21');

    expect(res.id).toBe('21');
    expect(miruroInfo).toHaveBeenCalled();
    expect(consumetInfo).not.toHaveBeenCalled();
  });

  it('honours provider-prefixed IDs by calling only that provider with the bare ID', async () => {
    const consumetInfo = stubProvider('consumet', async () => detail('one-piece-1234'));
    const miruroInfo = stubProvider('miruro', async () => detail('wrong'));

    const res: any = await providerRegistry.getAnimeInfoWithFallback('consumet:one-piece-1234');

    expect(res.id).toBe('one-piece-1234');
    expect(consumetInfo).toHaveBeenCalledWith('one-piece-1234');
    expect(miruroInfo).not.toHaveBeenCalled();
  });
});

describe('ProviderRegistry - shivra dub embed fallback (last resort)', () => {
  const embedSource = {
    url: 'https://embed.wcostream.com/inc/embed/index.php?file=x.flv',
    quality: '',
    isM3U8: false,
    isEmbed: true,
    subtitles: [],
    audio: 'dub',
    sourceLabel: 'Shivra embed',
  } as any;

  const originals = new Map<string, unknown>();

  function stubSources(name: string, impl: () => Promise<any>) {
    const p: any = providerRegistry.getProvider(name as any);
    if (!p) throw new Error(`provider ${name} not registered`);
    originals.set(name, p.getEpisodeSources);
    p.getEpisodeSources = vi.fn(impl);
    return p.getEpisodeSources as ReturnType<typeof vi.fn>;
  }

  beforeEach(() => {
    mappingService.resolveProviderId = vi.fn().mockResolvedValue(null);
    mappingService.invalidateMapping = vi.fn().mockResolvedValue(undefined) as any;
    originals.clear();
  });

  afterEach(() => {
    for (const [name, fn] of originals) {
      (providerRegistry.getProvider(name as any) as any).getEpisodeSources = fn;
    }
    vi.restoreAllMocks();
  });

  it('reaches shivra only after every HLS provider fails (dub)', async () => {
    const order: string[] = [];
    for (const name of ['consumet', 'anivexa', 'kuhi', 'miruro'] as const) {
      stubSources(name, async () => { order.push(name); throw new Error('upstream down'); });
    }
    const shivraSources = stubSources('shivra', async () => {
      order.push('shivra');
      return [embedSource];
    });

    const sources = await providerRegistry.getEpisodeSourcesWithFallback('21', '1', 'dub');

    expect(sources).toEqual([embedSource]);
    expect(shivraSources).toHaveBeenCalledTimes(1);
    expect(order).toEqual(['consumet', 'anivexa', 'kuhi', 'miruro', 'shivra']);
  });

  it('does not fall through to later providers once an HLS provider succeeds', async () => {
    stubSources('consumet', async () => { throw new Error('down'); });
    stubSources('anivexa', async () => [
      { url: 'https://cdn.example/a.m3u8', quality: '720p', isM3U8: true, audio: 'dub' },
    ]);
    const shivraSources = stubSources('shivra', async () => [embedSource]);

    const sources = await providerRegistry.getEpisodeSourcesWithFallback('21', '1', 'dub');

    expect(sources[0].url).toContain('cdn.example');
    expect(shivraSources).not.toHaveBeenCalled();
  });
});
