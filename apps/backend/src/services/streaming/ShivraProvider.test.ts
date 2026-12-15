import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ShivraProvider } from './ShivraProvider';

const EMBED_URL =
  'https://embed.wcostream.com/inc/embed/index.php?file=Naruto%20-%20001.flv&pid=46712&h=abc&t=1797307071&embed=neptun';

function jsonResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

function verifiedEnvelope() {
  return {
    success: true,
    data: {
      streamUrl: EMBED_URL,
      verified: true,
      verificationLevel: 'embed_discovered',
      quality: '1080p',
      animeId: '20',
      episode: 1,
    },
    error: null,
  };
}

describe('ShivraProvider', () => {
  let provider: ShivraProvider;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    provider = new ShivraProvider('http://127.0.0.1:8005');
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('is dub-only capable and lowest priority', () => {
    expect(provider.supportsDub).toBe(true);
    expect(provider.supportsSub).toBe(false);
    expect(provider.priority).toBe(40);
  });

  it('returns an embed source (no quality label) for verified dub streams', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, verifiedEnvelope()));

    const sources = await provider.getEpisodeSources('20', '1', 'dub');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toContain('/anime/20/stream/1');
    expect(sources).toHaveLength(1);
    expect(sources[0]).toMatchObject({
      url: EMBED_URL,
      quality: '',
      isM3U8: false,
      isEmbed: true,
      audio: 'dub',
    });
    expect(sources[0].headers).toBeUndefined();
  });

  it('treats direct m3u8 results as HLS (not embed) with WCO referer for the proxy', async () => {
    const m3u8 = 'https://cdn.example-cdn.net/hls/deathnote/playlist.m3u8?token=x';
    fetchMock.mockResolvedValue(
      jsonResponse(200, {
        success: true,
        data: { streamUrl: m3u8, verified: true, verificationLevel: 'direct_media' },
        error: null,
      })
    );

    const sources = await provider.getEpisodeSources('1535', '1', 'dub');

    expect(sources).toHaveLength(1);
    expect(sources[0]).toMatchObject({
      url: m3u8,
      quality: '',
      isM3U8: true,
      isEmbed: false,
      referrer: 'https://www.wcostream.tv/',
      audio: 'dub',
    });
  });

  it('never calls the service for sub or unspecified audio', async () => {
    await expect(provider.getEpisodeSources('20', '1', 'sub')).resolves.toEqual([]);
    await expect(provider.getEpisodeSources('20', '1')).resolves.toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns [] for 404 unverified streams (expected miss)', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(404, { success: false, data: null, error: 'Stream not found or unverified' })
    );
    await expect(provider.getEpisodeSources('1735', '1', 'dub')).resolves.toEqual([]);
  });

  it('returns [] when the envelope is not verified', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(200, { success: true, data: { streamUrl: EMBED_URL, verified: false }, error: null })
    );
    await expect(provider.getEpisodeSources('20', '1', 'dub')).resolves.toEqual([]);
  });

  it('throws on upstream 5xx so the circuit breaker can count it', async () => {
    fetchMock.mockResolvedValue(jsonResponse(503, { success: false, data: null, error: 'down' }));
    await expect(provider.getEpisodeSources('20', '1', 'dub')).rejects.toThrow(/503/);
  });

  it('propagates network/timeout failures', async () => {
    fetchMock.mockRejectedValue(new Error('fetch failed'));
    await expect(provider.getEpisodeSources('20', '1', 'dub')).rejects.toThrow(/fetch failed/);
  });

  it('returns [] without a network call for non-numeric episode ids', async () => {
    await expect(provider.getEpisodeSources('20', 'ep-1', 'dub')).resolves.toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('healthCheck reflects /health', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { success: true }));
    await expect(provider.healthCheck()).resolves.toBe(true);
    fetchMock.mockRejectedValue(new Error('down'));
    await expect(provider.healthCheck()).resolves.toBe(false);
  });
});
