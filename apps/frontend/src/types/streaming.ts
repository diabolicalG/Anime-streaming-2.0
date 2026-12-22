export interface SkipTimes {
  intro?: { start: number; end: number };
  outro?: { start: number; end: number };
  skipTimesSource?: 'provider' | 'detected' | 'none';
}

export interface AudioTrack {
  label: string;
  lang: string;
  url: string;
  isDefault: boolean;
}

export interface StreamSource {
  url: string;
  quality: string;
  isM3U8: boolean;
  /** Embed page (e.g. Shivra/WCOStream) — play in sandboxed iframe, not HLS. */
  isEmbed?: boolean;
  headers?: Record<string, string>;
  subtitles?: SubtitleTrack[];
  referrer?: string;
  sourceLabel?: string;
  audio?: 'sub' | 'dub';
  resolution?: string;
  qualityTier?: string;
  provider?: string;
  /** Intro/outro skip timestamps in seconds, if known. */
  skipTimes?: SkipTimes;
  /** Direct download URL when upstream provides one. */
  downloadUrl?: string;
  /** Thumbnail/sprite URL for seek preview (if available). */
  thumbnailUrl?: string;
  /** Health score 0-100 based on recent success rate. */
  healthScore?: number;
  /** All available audio tracks for this source. */
  audioTracks?: AudioTrack[];
}

export interface SubtitleTrack {
  url: string;
  lang: string;
  label: string;
  default?: boolean;
  isForced?: boolean;
}

export interface Episode {
  number: number;
  title?: string;
  filler?: boolean;
  sources?: StreamSource[];
}

export interface AnimeInfo {
  id: string;
  title: string;
  synonyms: string[];
  image: string;
  cover?: string;
  description: string;
  type: string;
  status: string;
  episodes: number;
  genres: string[];
  season?: string;
  year?: number;
  episodesList: Episode[];
}

export interface ProviderSearchResult {
  id: string;
  title: string;
  image?: string;
  type: 'TV' | 'MOVIE' | 'OVA' | 'SPECIAL';
  episodes?: number;
  status?: 'ongoing' | 'completed';
}

// Re-export AniListMedia from anilist.ts to ensure type consistency
export type { AniListMedia, AniListPageInfo, AniListSearchResult, AniListDetailResult, AniListSeasonalResult, AniListBrowseResult, AniListRecommendationsResult, MediaSeason, MediaStatus, MediaFormat } from '../types/anilist';
