import type {
  StreamingProvider,
  ProviderSearchResult,
  ProviderDetail,
  EpisodeInfo,
  StreamSource,
  SubtitleTrack,
} from './Provider';

/*
 * MiruroProvider — adapter for the standalone Miruro API (miruro.walterwhite-69).
 *
 * Upstream: https://github.com/walterwhite-69/Miruro-API
 * Commit:   dfb38a646e28afa5b6f14e4b4d9d542b2bf894df
 * Base URL: http://127.0.0.1:8002 (configurable via MIRURO_API_URL)
 *
 * Real API contract (verified against the running service):
 *   GET /search?query=&page=&per_page=        -> {page, perPage, total, hasNextPage, results[]}
 *   GET /info/{anilist_id}                    -> full AniList media object
 *   GET /episodes/{anilist_id}                -> {mappings, providers: {<provider>: {episodes: {sub/dub: [{id, number, ...}]}}}}
 *   GET /watch/{provider}/{anilist_id}/{category}/{slug} -> {streams[{url, type, quality}], subtitles, intro, outro}
 *   GET /                                     -> HTML home page (health)
 *
 * Episode id format from /episodes:  watch/{provider}/{anilistId}/{category}/{slug}
 *   e.g.  watch/kiwi/178005/sub/animepahe-1
 *
 * Known upstream limitation (documented in upstream README):
 *   The pipe endpoint (miruro.tv/api/secure/pipe) is behind Cloudflare. From
 *   datacenter IPs the /episodes and /watch endpoints return no providers
 *   (Cloudflare 403/404). Search and /info (which query AniList directly) work.
 *   This is an upstream restriction, not a local bug. Do not add bypasses.
 */

interface MiruroSearchTitle {
  romaji?: string;
  english?: string;
  native?: string;
}

interface MiruroSearchItem {
  id?: number;
  title?: MiruroSearchTitle | string;
  coverImage?: { large?: string; extraLarge?: string };
  bannerImage?: string;
  format?: string;
  season?: string;
  seasonYear?: number;
  episodes?: number;
  status?: string;
}

interface MiruroSearchResponse {
  page?: number;
  perPage?: number;
  total?: number;
  hasNextPage?: boolean;
  results?: MiruroSearchItem[];
}

interface MiruroEpisodeItem {
  id?: string;
  number?: number;
  title?: string;
  filler?: boolean;
}

interface MiruroProvidersData {
  [provider: string]: {
    episodes?: {
      sub?: MiruroEpisodeItem[];
      dub?: MiruroEpisodeItem[];
    };
  };
}

interface MiruroEpisodesResponse {
  mappings?: Record<string, unknown>;
  providers?: MiruroProvidersData;
}

interface MiruroInfoResponse {
  id?: number;
  idMal?: number;
  title?: MiruroSearchTitle;
  synonyms?: string[];
  coverImage?: { large?: string; extraLarge?: string };
  bannerImage?: string;
  description?: string;
  format?: string;
  season?: string;
  seasonYear?: number;
  episodes?: number;
  duration?: number;
  status?: string;
  averageScore?: number;
  meanScore?: number;
  popularity?: number;
  favourites?: number;
  genres?: string[];
  source?: string;
  countryOfOrigin?: string;
  isAdult?: boolean;
}

interface MiruroSubtitle {
  file?: string;
  url?: string;
  label?: string;
  lang?: string;
  srclang?: string;
  default?: boolean;
  kind?: string;
}

interface MiruroStream {
  url?: string;
  quality?: string;
  type?: string;
}

interface MiruroWatchResponse {
  streams?: MiruroStream[];
  sources?: MiruroStream[];
  subtitles?: MiruroSubtitle[];
  intro?: { start?: number; end?: number };
  outro?: { start?: number; end?: number };
}

function mapFormat(format?: string): 'TV' | 'MOVIE' | 'OVA' | 'SPECIAL' {
  switch ((format || '').toUpperCase()) {
    case 'TV':
      return 'TV';
    case 'MOVIE':
      return 'MOVIE';
    case 'OVA':
      return 'OVA';
    case 'SPECIAL':
      return 'SPECIAL';
    default:
      return 'TV';
  }
}

function mapStatus(status?: string): 'ongoing' | 'completed' {
  const s = (status || '').toLowerCase();
  return s === 'releasing' || s === 'ongoing' || s === 'not_yet_released'
    ? 'ongoing'
    : 'completed';
}

function mapSubtitle(sub: MiruroSubtitle): SubtitleTrack | null {
  const url = sub.url ?? sub.file;
  if (!url) return null;
  return {
    url,
    lang: sub.lang ?? sub.srclang ?? 'und',
    label: sub.label ?? sub.srclang ?? 'Unknown',
    default: sub.default ?? false,
  };
}

export class MiruroProvider implements StreamingProvider {
  readonly name = 'miruro';
  readonly baseUrl: string;
  readonly priority = 12;
  readonly supportsDub = true;
  readonly supportsSub = true;

  private static readonly SEARCH_TIMEOUT_MS = 15000;
  private static readonly INFO_TIMEOUT_MS = 15000;
  private static readonly EXTRACT_TIMEOUT_MS = 30000;
  private static readonly HEALTH_TIMEOUT_MS = 5000;

  // Verified against the real upstream API (commit dfb38a6).
  private static readonly ENDPOINTS = {
    health: '/',
    search: '/search',
    info: '/info',
    episodes: '/episodes',
    watch: '/watch',
  } as const;

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  private async fetchJson<T>(
    path: string,
    timeoutMs: number,
    operation: string,
  ): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}${path}`, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw new Error(
        `[miruro] ${operation} request failed: ${(error as Error).message}`,
      );
    }
    if (!res.ok) {
      throw new Error(`[miruro] ${operation} failed: HTTP ${res.status}`);
    }
    try {
      return (await res.json()) as T;
    } catch (error) {
      throw new Error(
        `[miruro] ${operation} returned invalid JSON: ${(error as Error).message}`,
      );
    }
  }

  private mapSearchItem(item: MiruroSearchItem): ProviderSearchResult | null {
    const id = String(item.id ?? '');
    if (!id) return null;

    const title =
      typeof item.title === 'string'
        ? item.title
        : item.title?.english ?? item.title?.romaji ?? '';

    return {
      id,
      title,
      image: item.coverImage?.large ?? item.bannerImage ?? undefined,
      type: mapFormat(item.format),
      episodes: item.episodes ?? undefined,
      status: mapStatus(item.status),
      year: item.seasonYear ?? undefined,
      season: item.season ?? undefined,
    };
  }

  async search(query: string, page = 1): Promise<ProviderSearchResult[]> {
    const data = await this.fetchJson<MiruroSearchResponse>(
      `${MiruroProvider.ENDPOINTS.search}` +
        `?query=${encodeURIComponent(query)}&page=${page}`,
      MiruroProvider.SEARCH_TIMEOUT_MS,
      'search',
    );

    const items = data.results ?? [];
    return items
      .map((item) => this.mapSearchItem(item))
      .filter((item): item is ProviderSearchResult => item !== null);
  }

  private mapAnimeInfo(
    providerId: string,
    data: MiruroInfoResponse,
  ): ProviderDetail {
    return {
      id: String(data.id ?? providerId),
      title:
        typeof data.title === 'string'
          ? data.title
          : data.title?.english ?? data.title?.romaji ?? '',
      synonyms: data.synonyms ?? [],
      image: data.coverImage?.large ?? data.bannerImage ?? '',
      cover: data.coverImage?.large ?? data.bannerImage ?? '',
      description: data.description ?? '',
      type: data.format ?? '',
      status: data.status ?? '',
      episodes: data.episodes ?? 0,
      genres: data.genres ?? [],
      // /info does not return per-episode entries. Episode titles are resolved
      // via /episodes in getEpisodeSources. Left empty here to avoid a heavy
      // secondary request; the episode count is carried by `episodes` above.
      episodesList: [],
      season: data.season ?? undefined,
      year: data.seasonYear ?? undefined,
    };
  }

  async getAnimeInfo(providerId: string): Promise<ProviderDetail> {
    const data = await this.fetchJson<MiruroInfoResponse>(
      `${MiruroProvider.ENDPOINTS.info}/${encodeURIComponent(providerId)}`,
      MiruroProvider.INFO_TIMEOUT_MS,
      'info',
    );

    return this.mapAnimeInfo(providerId, data);
  }

  /*
   * Resolve a single episode's id (watch/{provider}/{anilistId}/{category}/{slug})
   * from the /episodes listing for the given episode number.
   * Tries sub first, then dub, across all providers.
   */
  private findEpisodeId(
    data: MiruroEpisodesResponse,
    episodeNumber: number,
    audio?: 'sub' | 'dub',
  ): { provider: string; category: string; slug: string } | null {
    const providers = data.providers ?? {};
    const categories: Array<'sub' | 'dub'> = audio ? [audio] : ['sub', 'dub'];

    for (const provider of Object.keys(providers)) {
      const providerData = providers[provider];
      if (!providerData) continue;
      for (const category of categories) {
        const list = providerData.episodes?.[category];
        if (!Array.isArray(list)) continue;
        const ep = list.find((e) => e.number === episodeNumber);
        if (ep && ep.id) {
          const parsed = this.parseEpisodeId(ep.id);
          if (parsed) return parsed;
        }
      }
    }
    return null;
  }

  /*
   * Parse "watch/{provider}/{anilistId}/{category}/{slug}" into parts.
   */
  private parseEpisodeId(
    id: string,
  ): { provider: string; category: string; slug: string } | null {
    const parts = id.split('/');
    // watch / provider / anilistId / category / slug
    if (parts.length >= 5 && parts[0] === 'watch') {
      return {
        provider: parts[1],
        category: parts[3],
        slug: parts.slice(4).join('/'),
      };
    }
    return null;
  }

  private mapStream(stream: MiruroStream): StreamSource | null {
    if (!stream.url) return null;
    return {
      url: stream.url,
      quality: stream.quality ?? 'auto',
      isM3U8: stream.url.includes('.m3u8') || stream.type === 'hls',
      headers: undefined,
      subtitles: [],
      referrer: undefined,
      sourceLabel: undefined,
      audio: undefined,
    };
  }

  private mapStreams(data: MiruroWatchResponse): StreamSource[] {
    const streams = data.streams ?? data.sources ?? [];
    const subtitles = (data.subtitles ?? []).map(mapSubtitle).filter(
      (t): t is SubtitleTrack => t !== null,
    );
    const out: StreamSource[] = [];
    for (const stream of streams) {
      const s = this.mapStream(stream);
      if (!s) continue;
      out.push({ ...s, subtitles });
    }
    return out;
  }

  async getEpisodeSources(
    providerId: string,
    providerEpisodeId: string,
    audio?: 'sub' | 'dub',
  ): Promise<StreamSource[]> {
    const anilistId = Number(providerId);
    const episodeNumber = Number(providerEpisodeId);

    if (!Number.isFinite(anilistId) || anilistId <= 0) {
      throw new Error(
        `MiruroProvider needs a numeric AniList ID, got: ${providerId}`,
      );
    }
    if (!Number.isFinite(episodeNumber) || episodeNumber <= 0) {
      throw new Error(
        `MiruroProvider: cannot resolve episode '${providerEpisodeId}'`,
      );
    }

    // Step 1: list episodes across providers.
    const episodes = await this.fetchJson<MiruroEpisodesResponse>(
      `${MiruroProvider.ENDPOINTS.episodes}/${encodeURIComponent(anilistId)}`,
      MiruroProvider.EXTRACT_TIMEOUT_MS,
      'episodes',
    );

    const resolved = this.findEpisodeId(episodes, episodeNumber, audio);
    if (!resolved) {
      return [];
    }

    // Step 2: resolve stream sources for the specific episode.
    const data = await this.fetchJson<MiruroWatchResponse>(
      `${MiruroProvider.ENDPOINTS.watch}/${resolved.provider}/${encodeURIComponent(anilistId)}/${resolved.category}/${encodeURIComponent(resolved.slug)}`,
      MiruroProvider.EXTRACT_TIMEOUT_MS,
      'watch',
    );

    const sources = this.mapStreams(data);
    // Tag each source with the audio category the episode was found under.
    for (const s of sources) {
      s.audio = resolved.category === 'dub' ? 'dub' : 'sub';
    }
    return sources;
  }

  async healthCheck(): Promise<boolean> {
    try {
      const res = await fetch(
        `${this.baseUrl}${MiruroProvider.ENDPOINTS.health}`,
        { signal: AbortSignal.timeout(MiruroProvider.HEALTH_TIMEOUT_MS) },
      );
      return res.ok;
    } catch {
      return false;
    }
  }
}
