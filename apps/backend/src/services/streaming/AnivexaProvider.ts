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
    subtitles?: Array<{
      url: string;
      label?: string;
      srclang?: string;
      lang?: string;
    }>;
  }>;
  subtitles?: Array<{
    url: string;
    label?: string;
    srclang?: string;
    lang?: string;
  }>;
  [key: string]: unknown;
}

export class AnivexaProvider implements StreamingProvider {
  readonly name = 'anivexa' as const;
  readonly baseUrl: string;
  readonly priority = 2;
  readonly supportsDub = true;
  readonly supportsSub = true;

  // Ordered list of providers to try. anizone works today; animeonsen is
  // the fallback for anime that anizone doesn't carry. Both are handled by
  // the single anivexa-api service on port 4000.
  private static readonly PROVIDER_PATHS = [
    'anipm',
    'anizone',
    'animeonsen',
  ] as const;

  private client: AxiosInstance;

  constructor(
    baseUrl: string = process.env.ANIVEXA_API_URL ?? 'http://localhost:4000'
  ) {
    this.baseUrl = baseUrl;
    this.client = axios.create({
      baseURL: this.baseUrl,
      timeout: 30000,
      headers: { 'User-Agent': 'anime-streaming/1.0' },
    });
  }

  async search(_query: string, _page = 1): Promise<ProviderSearchResult[]> {
    return [];
  }

  async getAnimeInfo(providerId: string): Promise<ProviderDetail> {
    const anilistId = Number(providerId);
    if (!Number.isFinite(anilistId) || anilistId <= 0) {
      throw new Error(
        `AnivexaProvider needs a numeric AniList ID, got: ${providerId}`
      );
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
    const stripped = providerEpisodeId.replace(/^\/+/, '');
    if (stripped.startsWith('watch/')) {
      return this.fetchOnePath(stripped);
    }

    const epNum = parseInt(stripped, 10);
    if (!Number.isFinite(epNum) || epNum <= 0) {
      throw new Error(`AnivexaProvider: cannot resolve episode '${providerEpisodeId}'`);
    }
    const anilistId = providerId.replace(/[^0-9]/g, '');
    if (!anilistId) {
      throw new Error(`AnivexaProvider: cannot resolve AniList ID`);
    }

    const audioOrder = ['dub', 'sub'] as const;
    let lastError: Error | null = null;

    for (const prov of AnivexaProvider.PROVIDER_PATHS) {
      for (const audio of audioOrder) {
        const path = `watch/${prov}/${anilistId}/${audio}/${prov}-${epNum}`;
        try {
          const sources = await this.fetchOnePath(path);
          if (sources.length > 0) {
            console.log(`[AnivexaProvider] resolved via ${prov}/${audio}`);
            return sources;
          }
        } catch (err) {
          lastError = err as Error;
          console.warn(
            `[AnivexaProvider] ${prov}/${audio} failed:`,
            (err as Error).message
          );
        }
      }
    }
    throw lastError || new Error('No sources from any Anivexa provider/audio');
  }

  async healthCheck(): Promise<boolean> {
    try {
      await this.client.get('/watch/anizone/21/sub/anizone-1', {
        timeout: 8000,
      });
      return true;
    } catch {
      return false;
    }
  }

  private async fetchOnePath(path: string): Promise<StreamSource[]> {
    console.log(`[AnivexaProvider] GET ${this.baseUrl}/${path}`);
    const started = Date.now();
    const { data } = await this.client.get<AnivexaWatchResponse>(`/${path}`);
    console.log(
      `[AnivexaProvider] /${path} keys=${Object.keys(data).join(',')} (${Date.now() - started}ms)`
    );

    const rawStreams = data.streams ?? [];
    const topLevelSubs = data.subtitles ?? [];

    // Referer required by the resolved provider's CDN.
    const defaultReferer = path.startsWith('watch/anizone/')
      ? 'https://anizone.to/'
      : path.startsWith('watch/animeonsen/')
      ? 'https://animeonsen.xyz/'
      : 'https://embed.settlar.io/';

    const audioMatch = path.match(/\/watch\/[^/]+\/[^/]+\/(sub|dub)\//);
    const audio: 'sub' | 'dub' = audioMatch?.[1] === 'dub' ? 'dub' : 'sub';

    return rawStreams.map((s) => {
      const subs = s.subtitles ?? topLevelSubs;
      const headers: Record<string, string> = { ...(s.headers ?? {}) };
      const referrer = s.referer ?? defaultReferer;
      if (referrer) headers['Referer'] = referrer;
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
          label:
            sub.label ?? (sub.lang ?? sub.srclang ?? 'EN').toUpperCase(),
        })),
        referrer,
        audio,
      } as StreamSource;
    });
  }
}