import { api } from './api';
import type {
  MovieboxDetail,
  MovieboxEpisodesResult,
  MovieboxItem,
  MovieboxSection,
} from '../types/moviebox';

interface ApiEnvelope<T> {
  success: boolean;
  data: T;
}

async function get<T>(path: string): Promise<T> {
  const { data } = await api.get<ApiEnvelope<T>>(path);
  if (!data.success) throw new Error('MovieBox request failed');
  return data.data;
}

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
};

export type MovieboxApi = typeof movieboxApi;