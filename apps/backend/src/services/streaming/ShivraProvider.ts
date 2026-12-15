import type {
  StreamingProvider,
  ProviderSearchResult,
  ProviderDetail,
  StreamSource,
} from './Provider';

interface ShivraStreamEnvelope {
  success: boolean;
  data?: {
    streamUrl?: string;
    verified?: boolean;
    verificationLevel?: string;
    quality?: string;
    animeId?: string;
    episode?: number;
  } | null;
  error?: string | null;
}

/**
 * Shivra (apps/shivra-api) — dub-only embed fallback provider.
 *
 * Uses ONLY Shivra's stream endpoint (GET /anime/{id}/stream/{episode}),
 * which scrapes an English-dubbed WCOStream page and returns a verified
 * embed-page URL (not HLS). Sources are marked `isEmbed` so the frontend
 * plays them in a sandboxed iframe instead of the HLS player.
 *
 * Registered with the lowest priority (40) so the episode fallback chain
 * only reaches it after every HLS provider has failed. Dub gating happens
 * here: any non-dub request returns [] without touching the network.
 * No cookies, tokens, or user headers are ever sent to Shivra.
 */
export class ShivraProvider implements StreamingProvider {
  readonly name = 'shivra';
  readonly priority = 40;
  readonly supportsDub = true;
  readonly supportsSub = false;

  readonly baseUrl: string;

  private static readonly TIMEOUT_MS = 15_000;

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  async search(): Promise<ProviderSearchResult[]> {
    // Stream-only provider; metadata/search stay with the other providers.
    return [];
  }

  async getAnimeInfo(): Promise<ProviderDetail> {
    throw new Error('[shivra] getAnimeInfo not supported (stream-only provider)');
  }

  async getEpisodeSources(
    providerId: string,
    providerEpisodeId: string,
    audio?: 'sub' | 'dub'
  ): Promise<StreamSource[]> {
    // Dub-only: never call the service for sub/unspecified audio.
    if (audio !== 'dub') return [];

    const episode = parseInt(providerEpisodeId, 10);
    if (!Number.isInteger(episode) || episode < 1) return [];

    const url =
      `${this.baseUrl}/anime/${encodeURIComponent(providerId)}/stream/${episode}` +
      `?quality=1080p`;

    const res = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(ShivraProvider.TIMEOUT_MS),
    });

    // 404 = Shivra could not verify a stream for this title/episode.
    // That is an expected miss, not a provider failure.
    if (res.status === 404) return [];
    if (!res.ok) {
      throw new Error(`[shivra] stream lookup failed with status ${res.status}`);
    }

    const body = (await res.json()) as ShivraStreamEnvelope;
    const streamUrl = body?.data?.streamUrl;
    if (!body?.success || body?.data?.verified !== true || !streamUrl) {
      return [];
    }

    let parsed: URL;
    try {
      parsed = new URL(streamUrl);
    } catch {
      return [];
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return [];
    }

    return [
      {
        url: streamUrl,
        // No quality label for embeds (the embed page decides its own quality).
        quality: '',
        isM3U8: false,
        isEmbed: true,
        subtitles: [],
        audio: 'dub',
        sourceLabel: 'Shivra embed',
      },
    ];
  }

  async healthCheck(): Promise<boolean> {
    try {
      const res = await fetch(`${this.baseUrl}/health`, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(5_000),
      });
      return res.ok;
    } catch {
      return false;
    }
  }
}
