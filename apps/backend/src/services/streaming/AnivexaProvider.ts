import axios, { AxiosInstance } from 'axios';
import {
  StreamingProvider,
  StreamSource,
  ProviderSearchResult,
  ProviderDetail,
  EpisodeInfo,
} from './Provider';

interface AnivexaWatchResponse {
  streams?: Array<{
    url: string;
    type?: string;
    server?: string;
    referer?: string;
    embed?: string;
    subtitleType?: string;
    audioLang?: string;
    quality?: string;
    isM3U8?: boolean;
    is_m3u8?: boolean;
    headers?: Record<string, string>;
    subtitles?: Array<{ url: string; label?: string; srclang?: string; lang?: string }>;
  }>;
  subtitles?: Array<{ url: string; label?: string; srclang?: string; lang?: string }>;
  [key: string]: unknown;
}

export class AnivexaProvider implements StreamingProvider {
  readonly name = 'anivexa' as const;
  readonly baseUrl: string;
  readonly priority = 2;
  readonly supportsDub = true;
  readonly supportsSub = true;

  private client: AxiosInstance;

  constructor(
    baseUrl: string = process.env.ANIVEXA_API_URL ?? 'http://localhost:4000'
  ) {
    this.baseUrl = baseUrl;
    this.client = axios.create({
      baseURL: this.baseUrl,
      timeout: 20000,
      headers: { 'User-Agent': 'anime-streaming/1.0' },
    });
  }

  async search(_query: string, _page = 1): Promise<ProviderSearchResult[]> {
    return [];
  }

  async getAnimeInfo(providerId: string): Promise<ProviderDetail> {
    const anilistId = Number(providerId);
    if (!Number.isFinite(anilistId) || anilistId <= 0) {
      throw new Error(`AnivexaProvider needs a numeric AniList ID, got: ${providerId}`);
    }
    const episodesList: EpisodeInfo[] = [];
    return {
      id: providerId,
      title: `AniList ${providerId}`,
      synonyms: [],
      image: '',
      cover: '',
      description: '',
      type: 'TV',
      status: 'RELEASING',
      episodes: 0,
      genres: [],
      episodesList,
    };
  }

  async getEpisodeSources(
    providerId: string,
    providerEpisodeId: string
  ): Promise<StreamSource[]> {
    const path = this.resolveWatchPath(providerId, providerEpisodeId);
    console.log(`[AnivexaProvider] GET ${this.baseUrl}/${path}`);
    const started = Date.now();
    const { data } = await this.client.get<AnivexaWatchResponse>(`/${path}`);
    console.log(
      `[AnivexaProvider] /${path} keys=${Object.keys(data).join(',')} (${Date.now() - started}ms)`
    );

    const rawStreams = data.streams ?? [];
    const topLevelSubs = data.subtitles ?? [];

    return rawStreams.map((s) => {
      const subs = s.subtitles ?? topLevelSubs;
      const headers: Record<string, string> = { ...(s.headers ?? {}) };
      if (s.referer) headers['Referer'] = s.referer;
      if (s.embed) headers['X-Embed'] = s.embed;

      return {
        url: s.url,
        quality: s.quality ?? s.server ?? 'auto',
        isM3U8:
          s.isM3U8 ??
          s.is_m3u8 ??
          (s.type === 'hls' || s.url.includes('.m3u8')),
        headers: Object.keys(headers).length > 0 ? headers : undefined,
        subtitles: subs.map((sub) => ({
          url: sub.url,
          lang: sub.lang ?? sub.srclang ?? 'en',
          label: sub.label ?? (sub.lang ?? sub.srclang ?? 'EN').toUpperCase(),
        })),
        referrer: s.referer,
      } as StreamSource;
    });
  }

  async healthCheck(): Promise<boolean> {
    try {
      await this.client.get('/watch/anizone/21/sub/anizone-1', { timeout: 8000 });
      return true;
    } catch {
      return false;
    }
  }

  private resolveWatchPath(providerId: string, providerEpisodeId: string): string {
    const stripped = providerEpisodeId.replace(/^\/+/, '');
    if (stripped.startsWith('watch/')) return stripped;

    const epNum = parseInt(stripped, 10);
    if (!Number.isFinite(epNum) || epNum <= 0) {
      throw new Error(
        `AnivexaProvider: cannot resolve episode '${providerEpisodeId}' for anime '${providerId}'`
      );
    }
    const anilistId = providerId.replace(/[^0-9]/g, '');
    if (!anilistId) {
      throw new Error(`AnivexaProvider: cannot resolve AniList ID from '${providerId}'`);
    }
    return `watch/anizone/${anilistId}/sub/anizone-${epNum}`;
  }
}