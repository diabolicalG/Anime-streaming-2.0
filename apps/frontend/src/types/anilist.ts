export interface AniListMedia {
  id: number;
  idMal?: number;
  title: {
    romaji: string;
    english?: string | null;
    native: string;
    userPreferred: string;
  };
  synonyms: string[];
  coverImage: {
    large: string;
    medium: string;
    extraLarge?: string | null;
    color?: string | null;
  };
  bannerImage?: string | null;
  description?: string | null;
  status: 'FINISHED' | 'RELEASING' | 'NOT_YET_RELEASED' | 'CANCELLED' | 'HIATUS';
  format:
    | 'TV'
    | 'TV_SHORT'
    | 'MOVIE'
    | 'SPECIAL'
    | 'OVA'
    | 'ONA'
    | 'MUSIC'
    | 'MANGA'
    | 'NOVEL'
    | 'ONE_SHOT';
  episodes?: number | null;
  duration?: number | null;
  season?: 'WINTER' | 'SPRING' | 'SUMMER' | 'FALL' | null;
  seasonYear?: number | null;
  genres: string[];
  averageScore?: number | null;
  meanScore?: number | null;
  popularity?: number | null;
  startDate?: {
    year?: number | null;
    month?: number | null;
    day?: number | null;
  } | null;
  endDate?: {
    year?: number | null;
    month?: number | null;
    day?: number | null;
  } | null;
  studios?: {
    nodes: Array<{ name: string }>;
  } | null;
  trailer?: {
    id?: string | null;
    site?: string | null;
    thumbnail?: string | null;
  } | null;
  recommendations?: {
    nodes: Array<{
      mediaRecommendation: AniListMedia | null;  // ← the fix
      rating?: number | null;
    }>;
  } | null;
  relations?: {
    edges: Array<{
      relationType: string;
      node: AniListMedia;
    }>;
  } | null;
  tags?: Array<{
    id: number;
    name: string;
    category?: string;
    rank?: number;
    isGeneralSpoiler?: boolean;
    isMediaSpoiler?: boolean;
    isAdult?: boolean;
  }> | null;
  nextAiringEpisode?: {
    airingAt: number;
    timeUntilAiring: number;
    episode: number;
  } | null;
  source?: string;
} 

export interface AniListPageInfo {
  total: number;
  currentPage: number;
  lastPage: number;
  hasNextPage: boolean;
  perPage: number;
}

export interface AniListSearchResponse {
  Page: {
    pageInfo: AniListPageInfo;
    media: AniListMedia[];
  };
}

export interface AniListDetailResponse {
  Media: AniListMedia;
}

export interface AniListSeasonalResponse {
  Page: {
    pageInfo: AniListPageInfo;
    media: AniListMedia[];
  };
}

export interface AniListBrowseResponse {
  Page: {
    pageInfo: AniListPageInfo;
    media: AniListMedia[];
  };
}

export interface AniListRecommendationsResponse {
  Media: {
    recommendations: {
      nodes: Array<{
        mediaRecommendation: AniListMedia | null;  // ← also fixed
        rating?: number | null;
      }>;
    };
  };
}

export type MediaSeason = 'WINTER' | 'SPRING' | 'SUMMER' | 'FALL';
export type MediaStatus =
  | 'FINISHED'
  | 'RELEASING'
  | 'NOT_YET_RELEASED'
  | 'CANCELLED'
  | 'HIATUS';
export type MediaFormat =
  | 'TV'
  | 'TV_SHORT'
  | 'MOVIE'
  | 'SPECIAL'
  | 'OVA'
  | 'ONA'
  | 'MUSIC'
  | 'MANGA'
  | 'NOVEL'
  | 'ONE_SHOT';

export type MediaSource =
  | 'ORIGINAL'
  | 'MANGA'
  | 'LIGHT_NOVEL'
  | 'VISUAL_NOVEL'
  | 'VIDEO_GAME'
  | 'OTHER'
  | 'NOVEL'
  | 'DOUJINSHI'
  | 'ANIME';

export interface AniListSearchResult {
  media: AniListMedia[];
  pageInfo: AniListPageInfo;
}

export interface AniListDetailResult {
  media: AniListMedia;
}

export interface AniListSeasonalResult {
  media: AniListMedia[];
  pageInfo: AniListPageInfo;
}

export interface AniListBrowseResult {
  media: AniListMedia[];
  pageInfo: AniListPageInfo;
}

export interface AniListRecommendationsResult {
  recommendations: Array<{
    media: AniListMedia;
    rating?: number | null;
  }>;
}