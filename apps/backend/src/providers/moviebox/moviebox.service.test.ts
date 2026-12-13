import { afterEach, describe, expect, it, vi } from 'vitest';

const originalFetch = global.fetch;

function mockFetch(responses: Map<string, { ok: boolean; status: number; json: unknown }>) {
  vi.stubGlobal('fetch', vi.fn(async (url: string | URL, _init?: RequestInit) => {
    const urlStr = url.toString();
    for (const [pattern, response] of responses.entries()) {
      if (urlStr.includes(pattern)) {
        const res = new Response(JSON.stringify(response.json), {
          status: response.status,
          statusText: response.ok ? 'OK' : 'Error',
        });
        return res;
      }
    }
    return new Response(JSON.stringify({ error: 'Not mocked' }), { status: 404 });
  }));
}

function clearFetchMock() {
  vi.unstubAllGlobals();
  global.fetch = originalFetch;
}

describe('moviebox service — fetchWithRetry', () => {
  afterEach(() => {
    clearFetchMock();
    vi.clearAllMocks();
  });

  it('succeeds on first attempt', async () => {
    mockFetch(new Map([
      ['/test', { ok: true, status: 200, json: { data: 'success' } }],
    ]));
    const { fetchWithRetry } = await import('./moviebox.service');
    const result = await fetchWithRetry(
      () => fetch('/test').then(r => r.json()),
      { maxAttempts: 3, baseDelayMs: 1, endpoint: 'test' },
    );
    expect(result).toEqual({ data: 'success' });
  });

  it('retries on transient network error', async () => {
    const responses = new Map([
      ['/test', { ok: true, status: 200, json: { data: 'success' } }],
    ]);
    let attempts = 0;
    mockFetch(responses);
    const { fetchWithRetry } = await import('./moviebox.service');
    const fn = vi.fn(async () => {
      attempts++;
      if (attempts === 1) throw new Error('ETIMEDOUT');
      return fetch('/test').then(r => r.json());
    });
    const result = await fetchWithRetry(fn, { maxAttempts: 3, baseDelayMs: 1, endpoint: 'test' });
    expect(result).toEqual({ data: 'success' });
    expect(attempts).toBe(2);
  });

  it('retries on 5xx upstream error', async () => {
    let attempts = 0;
    const responses = new Map([
      ['/test', { ok: true, status: 200, json: { data: 'success' } }],
    ]);
    mockFetch(responses);
    const { fetchWithRetry } = await import('./moviebox.service');
    const fn = vi.fn(async () => {
      attempts++;
      if (attempts === 1) throw new Error('MovieBox upstream responded with HTTP 503');
      return fetch('/test').then(r => r.json());
    });
    const result = await fetchWithRetry(fn, { maxAttempts: 3, baseDelayMs: 1, endpoint: 'test' });
    expect(result).toEqual({ data: 'success' });
    expect(attempts).toBe(2);
  });

  it('does not retry on 4xx validation error', async () => {
    let attempts = 0;
    const { fetchWithRetry } = await import('./moviebox.service');
    const fn = vi.fn(async () => {
      attempts++;
      throw new Error('MovieBox upstream responded with HTTP 400');
    });
    await expect(fetchWithRetry(fn, { maxAttempts: 3, baseDelayMs: 1, endpoint: 'test' })).rejects.toThrow('HTTP 400');
    expect(attempts).toBe(1);
  });

  it('does not retry on non-network error', async () => {
    let attempts = 0;
    const { fetchWithRetry } = await import('./moviebox.service');
    const fn = vi.fn(async () => {
      attempts++;
      throw new Error('Some random error');
    });
    await expect(fetchWithRetry(fn, { maxAttempts: 3, baseDelayMs: 1, endpoint: 'test' })).rejects.toThrow('Some random error');
    expect(attempts).toBe(1);
  });

  it('exhausts retries and throws last error', async () => {
    let attempts = 0;
    const { fetchWithRetry } = await import('./moviebox.service');
    const fn = vi.fn(async () => {
      attempts++;
      throw new Error('ETIMEDOUT');
    });
    await expect(fetchWithRetry(fn, { maxAttempts: 3, baseDelayMs: 1, endpoint: 'test' })).rejects.toThrow('ETIMEDOUT');
    expect(attempts).toBe(3);
  });

  it('uses exponential backoff', async () => {
    const { fetchWithRetry } = await import('./moviebox.service');
    let attempts = 0;
    const fn = vi.fn(async () => {
      attempts++;
      if (attempts < 3) throw new Error('ETIMEDOUT');
      return 'ok';
    });
    const start = Date.now();
    await fetchWithRetry(fn, { maxAttempts: 3, baseDelayMs: 40, endpoint: 'test' });
    const elapsed = Date.now() - start;
    // Backoff delays: 40ms then 80ms = ~120ms total.
    expect(elapsed).toBeGreaterThanOrEqual(100);
    expect(attempts).toBe(3);
  });
});

describe('moviebox service — dedupe', () => {
  afterEach(() => {
    clearFetchMock();
    vi.clearAllMocks();
  });

  it('deduplicates concurrent calls with same key', async () => {
    let callCount = 0;
    const { dedupe } = await import('./moviebox.service');
    const fn = vi.fn(async () => {
      callCount++;
      await new Promise(r => setTimeout(r, 10));
      return 'result';
    });
    const [r1, r2, r3] = await Promise.all([
      dedupe('key1', fn),
      dedupe('key1', fn),
      dedupe('key1', fn),
    ]);
    expect(r1).toBe('result');
    expect(r2).toBe('result');
    expect(r3).toBe('result');
    expect(callCount).toBe(1);
  });

  it('does not deduplicate different keys', async () => {
    let callCount = 0;
    const { dedupe } = await import('./moviebox.service');
    const fn = vi.fn(async () => {
      callCount++;
      return 'result';
    });
    await Promise.all([
      dedupe('key1', fn),
      dedupe('key2', fn),
      dedupe('key3', fn),
    ]);
    expect(callCount).toBe(3);
  });

  it('allows new call after previous completes', async () => {
    let callCount = 0;
    const { dedupe } = await import('./moviebox.service');
    const fn = vi.fn(async () => {
      callCount++;
      return 'result';
    });
    await dedupe('key1', fn);
    await dedupe('key1', fn);
    expect(callCount).toBe(2);
  });
});

describe('moviebox service — failure classification', () => {
  afterEach(() => {
    clearFetchMock();
    vi.clearAllMocks();
  });

  it('classifies AbortError as transient', async () => {
    const { isTransientError } = await import('./moviebox.service');
    const err = new Error('Aborted');
    err.name = 'AbortError';
    expect(isTransientError(err)).toBe(true);
  });

  it('classifies timeout/aborted messages as transient', async () => {
    const { isTransientError } = await import('./moviebox.service');
    expect(isTransientError(new Error('timeout'))).toBe(true);
    expect(isTransientError(new Error('The operation was aborted'))).toBe(true);
  });

  it('classifies ETIMEDOUT as transient', async () => {
    const { isTransientError } = await import('./moviebox.service');
    expect(isTransientError(new Error('ETIMEDOUT'))).toBe(true);
  });

  it('classifies 5xx upstream as transient', async () => {
    const { isTransientError } = await import('./moviebox.service');
    expect(isTransientError(new Error('MovieBox upstream responded with HTTP 500'))).toBe(true);
    expect(isTransientError(new Error('MovieBox upstream responded with HTTP 502'))).toBe(true);
    expect(isTransientError(new Error('MovieBox upstream responded with HTTP 503'))).toBe(true);
    expect(isTransientError(new Error('MovieBox upstream responded with HTTP 504'))).toBe(true);
  });

  it('classifies 4xx as permanent', async () => {
    const { isTransientError } = await import('./moviebox.service');
    expect(isTransientError(new Error('MovieBox upstream responded with HTTP 400'))).toBe(false);
    expect(isTransientError(new Error('MovieBox upstream responded with HTTP 404'))).toBe(false);
    expect(isTransientError(new Error('MovieBox upstream responded with HTTP 422'))).toBe(false);
  });

  it('classifies generic error as permanent', async () => {
    const { isTransientError } = await import('./moviebox.service');
    expect(isTransientError(new Error('Some random error'))).toBe(false);
  });
});

describe('moviebox service — stream methods (integration shape)', () => {
  afterEach(async () => {
    const { clearMovieboxStreamCache } = await import('./moviebox.service');
    clearMovieboxStreamCache();
    clearFetchMock();
    vi.clearAllMocks();
  });

  const movieStreamResponse = {
    url: 'https://cdn.example.com/video.m3u8',
    quality: '1080p',
    isM3U8: true,
    headers: { 'User-Agent': 'MovieBox' },
    subtitles: [{ url: 'https://cdn.example.com/sub.vtt', lang: 'en', label: 'English' }],
    referrer: 'https://moviebox.example.com',
    sourceLabel: 'MovieBox',
    audio: 'sub',
    cookie: 'session=abc123',
    isHls: true,
    qualityList: ['1080p', '720p', '480p'],
  };

  const episodeStreamResponse = {
    ...movieStreamResponse,
    url: 'https://cdn.example.com/episode2.m3u8',
  };

  it('getMovieStream returns normalized MovieboxStream shape', async () => {
    mockFetch(new Map([
      ['/stream/123', { ok: true, status: 200, json: { code: 0, data: movieStreamResponse } }],
    ]));
    const { getMovieStream } = await import('./moviebox.service');
    const result = await getMovieStream('123');
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.url).toBe('https://cdn.example.com/video.m3u8');
      expect(result.data.isHls).toBe(true);
      expect(result.data.qualityList).toEqual(['1080p', '720p', '480p']);
      expect(result.data.subtitles).toHaveLength(1);
      expect(result.data.cookie).toBe('session=abc123');
      expect(result.data.referrer).toBe('https://moviebox.example.com');
      expect(result.data.headers).toEqual({ 'User-Agent': 'MovieBox' });
      expect(result.data.source).toBe('moviebox');
      expect(result.data.detailPath).toBe('123');
    }
  });

  it('getMovieStream returns NOT_FOUND for missing subject', async () => {
    mockFetch(new Map([
      ['/stream/999', { ok: true, status: 200, json: { code: 1, msg: 'Not found' } }],
    ]));
    const { getMovieStream } = await import('./moviebox.service');
    const result = await getMovieStream('999');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('NOT_FOUND');
    }
  });

  it('getMovieStream returns MOVIEBOX_ERROR for 5xx', async () => {
    mockFetch(new Map([
      ['/stream/123', { ok: false, status: 502, json: { error: 'Bad gateway' } }],
    ]));
    const { getMovieStream } = await import('./moviebox.service');
    const result = await getMovieStream('123');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('MOVIEBOX_ERROR');
    }
  });

  it('getMovieStream returns CANCELLED for abort', async () => {
    mockFetch(new Map([
      ['/stream/123', { ok: false, status: 0, json: { error: 'Aborted' } }],
    ]));
    const { getMovieStream } = await import('./moviebox.service');
    const controller = new AbortController();
    controller.abort();
    const result = await getMovieStream('123', { signal: controller.signal });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('CANCELLED');
    }
  });

  it('getMovieStream returns TIMEOUT for timeout', async () => {
    // Upstream that hangs until fetchJson's timeout aborts it.
    vi.stubGlobal('fetch', vi.fn((_url: string | URL, init?: RequestInit) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        const err = new Error('The operation was aborted');
        err.name = 'AbortError';
        reject(err);
      });
    })));
    const { getMovieStream } = await import('./moviebox.service');
    const result = await getMovieStream('123', { timeoutMs: 50 });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('TIMEOUT');
    }
  });

  it('getEpisodeStream returns episode-specific stream with season/episode', async () => {
    mockFetch(new Map([
      ['/stream/123?season=1&episode=2', { ok: true, status: 200, json: { code: 0, data: episodeStreamResponse } }],
    ]));
    const { getEpisodeStream } = await import('./moviebox.service');
    const result = await getEpisodeStream('123', { season: 1, episode: 2 });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.url).toBe('https://cdn.example.com/episode2.m3u8');
      expect(result.data.source).toBe('moviebox');
      expect(result.data.detailPath).toBe('123');
    }
  });

  it('getEpisodeStream passes season/episode as query params', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL) => {
      urls.push(url.toString());
      return new Response(JSON.stringify({ code: 0, data: episodeStreamResponse }), { status: 200 });
    }));
    const { getEpisodeStream } = await import('./moviebox.service');
    await getEpisodeStream('123', { season: 2, episode: 5 });
    expect(urls.some((u) => u.includes('/stream/123?season=2&episode=5'))).toBe(true);
  });

  it('getEpisodeStream handles missing episode (404)', async () => {
    mockFetch(new Map([
      ['/stream/123?season=1&episode=99', { ok: true, status: 200, json: { code: 1, msg: 'Episode not found' } }],
    ]));
    const { getEpisodeStream } = await import('./moviebox.service');
    const result = await getEpisodeStream('123', { season: 1, episode: 99 });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('NOT_FOUND');
    }
  });

  it('getEpisodeStream handles upstream error (502)', async () => {
    mockFetch(new Map([
      ['/stream/123?season=1&episode=1', { ok: false, status: 502, json: { error: 'Python error' } }],
    ]));
    const { getEpisodeStream } = await import('./moviebox.service');
    const result = await getEpisodeStream('123', { season: 1, episode: 1 });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('MOVIEBOX_ERROR');
    }
  });

  it('getEpisodeStream handles timeout', async () => {
    vi.stubGlobal('fetch', vi.fn((_url: string | URL, init?: RequestInit) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        const err = new Error('The operation was aborted');
        err.name = 'AbortError';
        reject(err);
      });
    })));
    const { getEpisodeStream } = await import('./moviebox.service');
    const result = await getEpisodeStream('123', { season: 1, episode: 1, timeoutMs: 50 });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('TIMEOUT');
    }
  });

  it('getEpisodeStream handles client abort', async () => {
    const { getEpisodeStream } = await import('./moviebox.service');
    const controller = new AbortController();
    // Stub fetch that honours cancellation like a real fetch: rejects when
    // fetchJson's internal controller aborts (triggered by the external
    // listener), and immediately if the client already aborted (retries).
    // Without this stub the pre-aborted signal never fires fetchJson's
    // 'abort' listener (already aborted) and real fetch hangs.
    vi.stubGlobal('fetch', vi.fn((_url: string | URL, init?: RequestInit) => new Promise((_resolve, reject) => {
      const abortErr = () => {
        const err = new Error('The operation was aborted');
        err.name = 'AbortError';
        reject(err);
      };
      if (controller.signal.aborted) return abortErr();
      init?.signal?.addEventListener('abort', abortErr, { once: true });
    })));
    const promise = getEpisodeStream('123', { season: 1, episode: 1, signal: controller.signal });
    // Abort mid-flight so fetchJson's external listener aborts its controller.
    setTimeout(() => controller.abort(), 10);
    const result = await promise;
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('CANCELLED');
    }
  });
});

describe('moviebox service — cookie forwarding', () => {
  afterEach(async () => {
    const { clearMovieboxStreamCache } = await import('./moviebox.service');
    clearMovieboxStreamCache();
    clearFetchMock();
    vi.clearAllMocks();
  });

  it('forwards cookie header to upstream', async () => {
    const fetchSpy = vi.fn(async (_url: string, init?: RequestInit) => {
      expect(init?.headers).toEqual({ cookie: 'session=xyz' });
      return new Response(JSON.stringify({ code: 0, data: { url: 'test' } }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchSpy);
    const { getMovieStream } = await import('./moviebox.service');
    await getMovieStream('123', { cookie: 'session=xyz' });
    expect(fetchSpy).toHaveBeenCalled();
  });

  it('does not send cookie header when not provided', async () => {
    const fetchSpy = vi.fn(async (_url: string, init?: RequestInit) => {
      expect(init?.headers).toEqual({});
      return new Response(JSON.stringify({ code: 0, data: { url: 'test' } }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchSpy);
    const { getMovieStream } = await import('./moviebox.service');
    await getMovieStream('123');
    expect(fetchSpy).toHaveBeenCalled();
  });
});
