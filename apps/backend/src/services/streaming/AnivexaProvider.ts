import axios, { AxiosInstance } from 'axios';
import {
  StreamingProvider,
  StreamSource,
  ProviderSearchResult,
  ProviderDetail,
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

export const PROVIDER_CAPABILITIES: Record<string, { sub: boolean; dub: boolean }> = {
  anipm: { sub: true, dub: true },
  anizone: { sub: true, dub: true },
  animeonsen: { sub: true, dub: false },
};

export class AnivexaProvider implements StreamingProvider {
  readonly name = 'anivexa' as const;
  readonly baseUrl: string;
  readonly priority = 2;
  readonly supportsDub = true;
  readonly supportsSub = true;

  static readonly PROVIDER_CAPABILITIES = PROVIDER_CAPABILITIES;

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

  async getAnimeInfo(_providerId: string): Promise<ProviderDetail> {
    throw new Error('AnivexaProvider does not provide anime info (use search instead)');
  }

  async getEpisodeSources(
    providerId: string,
    providerEpisodeId: string,
    audio?: 'sub' | 'dub'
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

    const audioOrder = audio ? [audio] : (['dub', 'sub'] as const);
    let lastError: (Error & { code?: string }) | null = null;

    for (const prov of AnivexaProvider.PROVIDER_PATHS) {
      for (const audio of audioOrder) {
        const cap = PROVIDER_CAPABILITIES[prov];
        if (cap && cap[audio] === false) {
          console.log(`[AnivexaProvider] skip ${prov}/${audio}: not supported`);
          continue;
        }
        const path = `watch/${prov}/${anilistId}/${audio}/${prov}-${epNum}`;
        try {
          const sources = await this.fetchOnePath(path);
          if (sources.length > 0) {
            console.log(`[AnivexaProvider] resolved via ${prov}/${audio}`);
            return sources;
          }
        } catch (err) {
          lastError = err as Error & { code?: string };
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
    let data: AnivexaWatchResponse;
    try {
      const res = await this.client.get<AnivexaWatchResponse>(`/${path}`);
      data = res.data;
    } catch (err) {
      const error = err as Error & {
        code?: string;
        response?: { status?: number };
        name?: string;
      };
      const status = error.response?.status;
      let code: string;
      if (status !== undefined) {
        if (status >= 500) code = 'UPSTREAM_ERROR';
        else if (status === 404) code = 'NOT_FOUND';
        else if (status === 400) code = 'VALIDATION_ERROR';
        else code = 'UPSTREAM_ERROR';
      } else if (
        error.code === 'ECONNABORTED' ||
        error.code === 'ETIMEDOUT' ||
        /timeout/i.test(error.code ?? '') ||
        /timeout/i.test(error.message ?? '')
      ) {
        code = 'TIMEOUT';
      } else if (
        error.name === 'AbortError' ||
        error.name === 'CanceledError' ||
        error.code === 'ERR_CANCELED' ||
        /cancel/i.test(error.code ?? '') ||
        /cancel/i.test(error.message ?? '')
      ) {
        code = 'CANCELLED';
      } else {
        code = 'UPSTREAM_ERROR';
      }
      error.code = code;
      throw error;
    }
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

    const audioMatch = path.match(/(?:^|\/)watch\/[^/]+\/[^/]+\/(sub|dub)\//);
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