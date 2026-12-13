export type MovieboxActionType =
  | 'movie'
  | 'series'
  | 'category'
  | 'playlist'
  | 'actor'
  | 'post'
  | 'unknown';

export interface MovieboxItem {
  subjectId: string;
  id: string;
  title: string;
  cover: string;
  poster: string;
  score: string;
  releaseTime: string;
  /** 1 = movie, 2 = series (upstream may use other codes). */
  subjectType: number;
  runtime: string | null;
  season: number | null;
  episode: number | null;
  description: string;
  actionType: MovieboxActionType;
  categoryId: string | null;
  deepLink: string;
  isPost: boolean;
  streamUrl: string;
  isCollection: boolean;
  items: unknown[];
  [key: string]: unknown;
}

export interface MovieboxSection {
  title: string;
  type?: string;
  items: MovieboxItem[];
}

export interface MovieboxCastMember {
  name: string;
  role: string;
  avatar: string;
}

export interface MovieboxLanguage {
  id: string | number | null;
  subjectId: string | null;
  name: string;
  type: string;
}

export interface MovieboxEpisode {
  episodeNumber: string;
  title: string;
  id: string;
}

export interface MovieboxSeason {
  seasonNumber: number;
  episodes: MovieboxEpisode[];
}

export interface MovieboxDetail extends MovieboxItem {
  postCount?: string;
  cast: MovieboxCastMember[];
  languages: MovieboxLanguage[];
  collectionItems?: MovieboxItem[];
}

export interface MovieboxEpisodesResult {
  seasons: MovieboxSeason[];
}

export interface MovieboxStream {
  url: string;
  /** Media proxy URL for non-HLS playback (backend-provided). */
  proxiedUrl?: string;
  isHls: boolean;
  isM3U8?: boolean;
  cookie?: string;
  referer?: string;
  /** Backend alias for `referer` (`StreamSource.referrer`); service normalizes both. */
  referrer?: string;
  headers?: Record<string, string>;
  qualityList?: string[];
  subtitles?: SubtitleTrack[];
  duration?: number;
}

export interface SubtitleTrack {
  url: string;
  lang: string;
  label: string;
  default?: boolean;
}

/** Resolve the best available artwork URL: poster, then cover, then fallback. */
export function movieboxArtwork(item: {
  poster?: string | null;
  cover?: string | null;
}): string | null {
  const poster = item.poster?.trim();
  if (poster) return poster;
  const cover = item.cover?.trim();
  if (cover) return cover;
  return null;
}

export function isSeries(item: { subjectType?: number }): boolean {
  return item.subjectType === 2;
}

export function isPlayable(item: { actionType?: string }): boolean {
  return item.actionType === 'movie' || item.actionType === 'series';
}

export function isCollectionLike(item: {
  actionType?: string;
  isCollection?: boolean;
}): boolean {
  return (
    item.actionType === 'category' ||
    item.actionType === 'playlist' ||
    item.isCollection === true
  );
}