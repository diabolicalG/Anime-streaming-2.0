export const PROVIDER_NAMES = ['consumet', 'anivexa', 'kuhi', 'miruro'] as const;

export type ProviderName = (typeof PROVIDER_NAMES)[number];

export interface SubtitleTrack {
  url: string;
  lang: string;
  label: string;
  default?: boolean;
}

export interface StreamSource {
  url: string;
  quality: string;
  isM3U8: boolean;
  headers?: Record<string, string>;
  subtitles?: SubtitleTrack[];
  referrer?: string;
  sourceLabel?: string;
  audio?: 'sub' | 'dub';
}

export interface EpisodeInfo {
  id: string;
  number: number;
  title?: string;
  filler?: boolean;
  sources?: StreamSource[];
}

export interface ProviderSearchResult {
  id: string;
  title: string;
  image?: string;
  type?: 'TV' | 'MOVIE' | 'OVA' | 'SPECIAL';
  episodes?: number;
  status?: 'ongoing' | 'completed';
  year?: number;
  season?: string;
}

export interface ProviderDetail {
  id: string;
  title: string;
  synonyms: string[];
  image: string;
  cover: string;
  description: string;
  type: string;
  status: string;
  episodes: number;
  genres: string[];
  episodesList: EpisodeInfo[];
  season?: string;
  year?: number;
}

export interface StreamingProvider {
  readonly name: ProviderName;
  readonly baseUrl: string;
  readonly priority: number;
  readonly supportsDub: boolean;
  readonly supportsSub: boolean;

  search(query: string, page?: number): Promise<ProviderSearchResult[]>;
  getAnimeInfo(providerId: string): Promise<ProviderDetail>;
  getEpisodeSources(
    providerId: string,
    providerEpisodeId: string
  ): Promise<StreamSource[]>;
  healthCheck(): Promise<boolean>;
}