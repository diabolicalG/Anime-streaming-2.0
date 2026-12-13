import { api } from './api';
import type {
  MovieboxDetail,
  MovieboxEpisodesResult,
  MovieboxItem,
  MovieboxSection,
  MovieboxStream,
} from '../types/moviebox';

interface ApiEnvelope<T> {
  success: boolean;
  data: T;
}

async function get<T>(path: string, params?: Record<string, string | number | undefined>): Promise<T> {
  const { data } = await api.get<ApiEnvelope<T>>(path, { params });
  if (!data.success) throw new Error('MovieBox request failed');
  return data.data;
}

export interface MovieboxStreamParams {
  season: number;
  episode: number;
  quality?: string;
}

/** Alias kept for existing importers; canonical shape lives in types/moviebox. */
export type MovieboxStreamResult = MovieboxStream;

/** Backend may send `referrer`/`isM3U8` instead of the frontend `referer`/`isHls`. */
type RawMovieboxStream = MovieboxStream & { isM3U8?: boolean };

export const movieboxApi = {
  discovery: () => get<MovieboxItem[]>('/api/moviebox/discovery'),
  trending: () => get<MovieboxItem[]>('/api/moviebox/trending'),
  movies: (page = 1) =>
    get<MovieboxSection[]>(`/api/moviebox/movies?page=${page}`),
  search: (q: string) =>
    get<MovieboxItem[]>(`/api/moviebox/search?q=${encodeURIComponent(q)}`),
  detail: (subjectId: string) =>
    get<MovieboxDetail>(`/api/moviebox/detail/${encodeURIComponent(subjectId)}`),
  episodes: (subjectId: string) =>
    get<MovieboxEpisodesResult>(
      `/api/moviebox/episodes/${encodeURIComponent(subjectId)}`
    ),
  stream: async (subjectId: string, params: MovieboxStreamParams): Promise<MovieboxStreamResult> => {
    const query = new URLSearchParams();
    query.set('season', String(params.season));
    query.set('episode', String(params.episode));
    if (params.quality) query.set('quality', params.quality);
    const raw = await get<RawMovieboxStream>(
      `/api/moviebox/stream/${encodeURIComponent(subjectId)}?${query.toString()}`
    );
    const referer = raw.referer || raw.referrer || undefined;
    return {
      ...raw,
      proxiedUrl: raw.proxiedUrl,
      referer,
      referrer: referer,
      isHls:
        raw.isHls ??
        raw.isM3U8 ??
        (raw.url ? /\.m3u8(?:[?#]|$)/i.test(raw.url) : false),
    };
  },
};

export type MovieboxApi = typeof movieboxApi;