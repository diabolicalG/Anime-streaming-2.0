import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { AggregatorService } from '../../src/services/aggregator';
import type { AggregatorExecuteRequest } from '../../src/services/aggregator/aggregator.types';

function jsonResponse(status: number, body: unknown, ok?: boolean) {
  return {
      ok: ok ?? (status >= 200 && status < 300),
    status,
    json: async () => body,
  } as Response;
}

describe('AggregatorService - Integration', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  const baseConfig = {
    baseUrl: 'http://localhost:8006',
    serviceUsername: 'aggregator-service',
    servicePassword: 'test-password',
    requestTimeoutMs: 5000,
    tokenCacheTtlMs: 10 * 60 * 1000,
  };

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  // ------------------------------------------------------------------
  // Successful execution
  // ------------------------------------------------------------------

  it('returns stream sources and provider attribution on successful aggregation', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(200, { accessToken: 'test-access-token', refreshToken: 'refresh' }))
      .mockResolvedValueOnce(
        jsonResponse(200, {
          data: [
            { url: 'https://example.com/stream1.m3u8', quality: '1080p', isM3U8: true },
            { url: 'https://example.com/stream2.m3u8', quality: '720p', isM3U8: true },
          ],
          sources: [
            { provider: 'anivexa', endpoint: '/api/anime/anilist/1/episodes/1/sources', status: 200, latencyMs: 120, fields: ['url'], error: null, note: null },
            { provider: 'kuhi', endpoint: '/api/anime/anilist/1/episodes/1/sources', status: 200, latencyMs: 80, fields: ['url'], error: null, note: null },
          ],
          aggregatedAt: '2026-12-17T22:00:00.000Z',
          degraded: false,
          errors: [],
        }),
      );

    const service = new AggregatorService(baseConfig);
    const result = await service.resolveEpisodeSources(1, 1, 'sub', ['anivexa', 'kuhi']);

    expect(result.sources).toHaveLength(2);
    expect(result.sources[0]).toMatchObject({ url: 'https://example.com/stream1.m3u8', quality: '1080p', isM3U8: true });
    expect(result.sources[1]).toMatchObject({ url: 'https://example.com/stream2.m3u8', quality: '720p', isM3U8: true });
    expect(result.degraded).toBe(false);
    expect(result.errors).toEqual([]);
    expect(result.providerAttribution).toHaveLength(2);
    expect(result.providerAttribution[0]).toMatchObject({ provider: 'anivexa', status: 200 });
    expect(result.providerAttribution[1]).toMatchObject({ provider: 'kuhi', status: 200 });

    // Verify login was called with service credentials
    const loginCall = fetchMock.mock.calls[0];
    expect(loginCall[0]).toBe('http://localhost:8006/api/auth/login');
    const loginBody = JSON.parse(loginCall[1].body as string);
    expect(loginBody.username).toBe('aggregator-service');
    expect(loginBody.password).toBe('test-password');

    // Verify aggregate call used the Bearer token
    const aggCall = fetchMock.mock.calls[1];
    expect(aggCall[0]).toBe('http://localhost:8006/api/aggregate');
    const aggHeaders = aggCall[1].headers as Record<string, string>;
    expect(aggHeaders.Authorization).toBe('Bearer test-access-token');
  });

  it('propagates provider attribution and partial failures', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(200, { accessToken: 'token-123' }))
      .mockResolvedValueOnce(
        jsonResponse(200, {
          data: [{ url: 'https://example.com/stream.m3u8', quality: '480p', isM3U8: true }],
          sources: [
            { provider: 'anivexa', endpoint: '/path', status: 200, latencyMs: 50, fields: ['url'], error: null, note: null },
            { provider: 'kuhi', endpoint: '/path', status: 500, latencyMs: 300, fields: [], error: 'HTTP 500', note: null },
          ],
          aggregatedAt: '2026-12-17T22:00:00.000Z',
          degraded: true,
          errors: [{ provider: 'kuhi', error: 'HTTP 500' }],
        }),
      );

    const service = new AggregatorService(baseConfig);
    const result = await service.resolveEpisodeSources(1, 1, 'sub', ['anivexa', 'kuhi']);

    expect(result.sources).toHaveLength(1);
    expect(result.degraded).toBe(true);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatchObject({ provider: 'kuhi', error: 'HTTP 500' });
    expect(result.providerAttribution).toHaveLength(2);
    expect(result.providerAttribution[0]).toMatchObject({ provider: 'anivexa', status: 200, error: null });
    expect(result.providerAttribution[1]).toMatchObject({ provider: 'kuhi', status: 500, error: 'HTTP 500' });
  });

  it('token is cached and reused across calls', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(200, { accessToken: 'cached-token' }))
      .mockResolvedValueOnce(
        jsonResponse(200, { data: [], sources: [], aggregatedAt: '2026-12-17T22:00:00.000Z', degraded: false, errors: [] }),
      )
      .mockResolvedValueOnce(
        jsonResponse(200, { data: [], sources: [], aggregatedAt: '2026-12-17T22:00:00.000Z', degraded: false, errors: [] }),
      );

    const service = new AggregatorService(baseConfig);
    await service.resolveEpisodeSources(1, 1, 'sub', ['anivexa']);
    await service.resolveEpisodeSources(2, 1, 'sub', ['anivexa']);

    // Only one login call despite two execute calls
    const loginCalls = fetchMock.mock.calls.filter((c) => c[0].includes('/api/auth/login'));
    expect(loginCalls).toHaveLength(1);
  });

  it('refreshes token on 401 from aggregate', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(200, { accessToken: 'first-token' }))
      .mockResolvedValueOnce(jsonResponse(401, { detail: 'Invalid token' }))
      .mockResolvedValueOnce(jsonResponse(200, { accessToken: 'refreshed-token' }))
      .mockResolvedValueOnce(
        jsonResponse(200, { data: [], sources: [], aggregatedAt: '2026-12-17T22:00:00.000Z', degraded: false, errors: [] }),
      );

    const service = new AggregatorService(baseConfig);
    await service.resolveEpisodeSources(1, 1, 'sub', ['anivexa']);

    const loginCalls = fetchMock.mock.calls.filter((c) => c[0].includes('/api/auth/login'));
    expect(loginCalls).toHaveLength(2);
  });

  // ------------------------------------------------------------------
  // Timeout
  // ------------------------------------------------------------------

  it('returns AGGREGATOR_TIMEOUT error when request times out', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { accessToken: 'token' }));
    const timeoutErr = new Error('The operation timed out') as Error & { name: 'AbortError' };
    timeoutErr.name = 'AbortError';
    fetchMock.mockRejectedValueOnce(timeoutErr);

    const service = new AggregatorService({ ...baseConfig, requestTimeoutMs: 100 });
    const result = await service.resolveEpisodeSources(1, 1, 'sub', ['anivexa']);

    expect(result.sources).toHaveLength(0);
    expect(result.degraded).toBe(true);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].error).toContain('timed out');
  });

  // ------------------------------------------------------------------
  // Aggregator unavailability
  // ------------------------------------------------------------------

  it('returns AGGREGATOR_UNAVAILABLE when service is not configured', async () => {
    const service = new AggregatorService({ baseUrl: '', serviceUsername: '', servicePassword: '', requestTimeoutMs: 5000 });
    const result = await service.resolveEpisodeSources(1, 1, 'sub', ['anivexa']);

    expect(result.sources).toHaveLength(0);
    expect(result.degraded).toBe(true);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].error).toContain('not configured');
  });

  it('returns AGGREGATOR_UNAVAILABLE when aggregator is unreachable', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed to connect to localhost:8006'));

    const service = new AggregatorService(baseConfig);
    const result = await service.resolveEpisodeSources(1, 1, 'sub', ['anivexa']);

    expect(result.sources).toHaveLength(0);
    expect(result.degraded).toBe(true);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].error).toContain('unreachable');
  });

  it('returns error when aggregator authentication fails', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(401, { detail: 'Invalid credentials' }));

    const service = new AggregatorService(baseConfig);
    const result = await service.resolveEpisodeSources(1, 1, 'sub', ['anivexa']);

    expect(result.sources).toHaveLength(0);
    expect(result.degraded).toBe(true);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].error).toContain('authentication failed');
  });

  // ------------------------------------------------------------------
  // Request validation
  // ------------------------------------------------------------------

  it('rejects invalid timeout values below minimum', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { accessToken: 'token' }));

    const service = new AggregatorService(baseConfig);
    // @ts-expect-error - testing invalid input
    await expect(
      service.execute({ providerIds: ['a'], strategy: 'priority', path: '/', timeoutMs: 1 }),
    ).rejects.toThrow();
  });

  it('rejects invalid timeout values above maximum', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { accessToken: 'token' }));

    const service = new AggregatorService(baseConfig);
    // @ts-expect-error - testing invalid input
    await expect(
      service.execute({ providerIds: ['a'], strategy: 'priority', path: '/', timeoutMs: 999999 }),
    ).rejects.toThrow();
  });

  it('rejects unsupported strategy', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { accessToken: 'token' }));

    const service = new AggregatorService(baseConfig);
    // @ts-expect-error - testing invalid input
    await expect(
      service.execute({ providerIds: ['a'], strategy: 'bogus' as any, path: '/' }),
    ).rejects.toThrow();
  });

  // ------------------------------------------------------------------
  // Empty / malformed responses
  // ------------------------------------------------------------------

  it('handles empty data array gracefully', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(200, { accessToken: 'token' }))
      .mockResolvedValueOnce(
        jsonResponse(200, { data: [], sources: [], aggregatedAt: '2026-12-17T22:00:00.000Z', degraded: false, errors: [] }),
      );

    const service = new AggregatorService(baseConfig);
    const result = await service.resolveEpisodeSources(1, 1, 'sub', ['anivexa']);

    expect(result.sources).toHaveLength(0);
    expect(result.degraded).toBe(false);
  });

  it('handles malformed aggregator response (invalid JSON shape)', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(200, { accessToken: 'token' }))
      .mockResolvedValueOnce(
        jsonResponse(200, { not: 'a valid aggregation response' }),
      );

    const service = new AggregatorService(baseConfig);
    const result = await service.resolveEpisodeSources(1, 1, 'sub', ['anivexa']);

    expect(result.sources).toHaveLength(0);
    expect(result.degraded).toBe(true);
    expect(result.errors).toHaveLength(1);
  });

  // ------------------------------------------------------------------
  // Simultaneous successes
  // ------------------------------------------------------------------

  it('handles simultaneous successes from multiple providers', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(200, { accessToken: 'token' }))
      .mockResolvedValueOnce(
        jsonResponse(200, {
          data: [
            { url: 'https://p1.example.com/stream.m3u8', quality: '1080p', isM3U8: true },
            { url: 'https://p2.example.com/stream.m3u8', quality: '720p', isM3U8: true },
            { url: 'https://p3.example.com/stream.m3u8', quality: '480p', isM3U8: true },
          ],
          sources: [
            { provider: 'anivexa', endpoint: '/path', status: 200, latencyMs: 10, fields: ['url'], error: null, note: null },
            { provider: 'kuhi', endpoint: '/path', status: 200, latencyMs: 12, fields: ['url'], error: null, note: null },
            { provider: 'miruro', endpoint: '/path', status: 200, latencyMs: 15, fields: ['url'], error: null, note: null },
          ],
          aggregatedAt: '2026-12-17T22:00:00.000Z',
          degraded: false,
          errors: [],
        }),
      );

    const service = new AggregatorService(baseConfig);
    const result = await service.resolveEpisodeSources(1, 1, 'sub', ['anivexa', 'kuhi', 'miruro']);

    expect(result.sources).toHaveLength(3);
    expect(result.degraded).toBe(false);
    expect(result.errors).toEqual([]);
    expect(result.providerAttribution).toHaveLength(3);
    expect(result.providerAttribution.every((p) => p.status === 200 && !p.error)).toBe(true);
  });
});
