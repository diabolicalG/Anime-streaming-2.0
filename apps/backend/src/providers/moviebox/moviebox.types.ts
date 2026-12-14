import type { ProviderSearchResult, StreamSource } from '../../services/streaming/Provider';

export type MovieboxProviderResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; code?: MovieboxErrorCode };

/**
 * Structured error codes returned by the MovieBox service layer.
 * `TIMEOUT` and `CANCELLED` indicate client/upstream interruption — safe to retry
 * at the UI level if desired. `UPSTREAM_ERROR` indicates a 5xx from Python.
 * `VALIDATION_ERROR` and `NOT_FOUND` are permanent — never retry.
 */
export type MovieboxErrorCode =
  | 'MOVIEBOX_ERROR'
  | 'TIMEOUT'
  | 'CANCELLED'
  | 'UPSTREAM_ERROR'
  | 'VALIDATION_ERROR'
  | 'NOT_FOUND';

export interface MovieboxSearchItem extends ProviderSearchResult {
  source: 'moviebox';
  detailPath: string;
}

export interface MovieboxStream extends StreamSource {
  source: 'moviebox';
  detailPath: string;
  isHls: boolean;
  qualityList: string[];
  cookie: string;
  referrer: string;
  /** Python `/stream` spelling of `referrer`; frontend consumes this name. */
  referer: string;
  sourceLabel: string;
  audio: 'sub' | 'dub';
  /** Python `/stream` metadata, when present. */
  duration?: number;
  subtitleUrl?: string | null;
  subtitle_url?: string | null;
  /** Server-side /api/stream URL carrying cookie+referer when allowlisted. */
  proxiedUrl?: string;
  streamId?: string | null;
  season?: number;
  episode?: number;
}

/**
 * Normalized MovieBox action types derived from the upstream deepLink.
 * Only `movie`/`series` are directly playable; the rest navigate elsewhere.
 */
export type MovieboxActionType =
  | 'movie'
  | 'series'
  | 'category'
  | 'playlist'
  | 'actor'
  | 'post'
  | 'unknown';

/**
 * Normalized MovieBox item. Mirrors the Python `map_item()` output while
 * preserving any unknown upstream fields via the index signature.
 */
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
  /** Unknown upstream fields are preserved verbatim. */
  [key: string]: unknown;
}

/** A titled group of MovieBox items as returned by `/movies`. */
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

/** Normalized detail object returned by `/detail/{subjectId}`. */
export interface MovieboxDetail extends MovieboxItem {
  postCount?: string;
  cast: MovieboxCastMember[];
  languages: MovieboxLanguage[];
  collectionItems?: MovieboxItem[];
}

export interface MovieboxEpisodesResult {
  seasons: MovieboxSeason[];
}