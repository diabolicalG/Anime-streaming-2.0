import { useQuery, useInfiniteQuery } from '@tanstack/react-query';
import { anilistApi } from '../services/anilist';
import type { AniListMedia } from '../types/streaming';

export function useAnimeSearch(query: string, page = 1, perPage = 20) {
  return useQuery({
    queryKey: ['anime', 'search', query, page],
    queryFn: async () => {
      return anilistApi.search({ search: query, page, perPage });
    },
    enabled: !!query && query.length >= 2,
    staleTime: 5 * 60 * 1000,
  });
}

export function useInfiniteAnimeSearch(query: string) {
  return useInfiniteQuery({
    queryKey: ['anime', 'search', 'infinite', query],
    queryFn: async ({ pageParam = 1 }) => {
      return anilistApi.search({ search: query, page: pageParam, perPage: 20 });
    },
    getNextPageParam: (lastPage) =>
      lastPage.pageInfo.hasNextPage
        ? lastPage.pageInfo.currentPage + 1
        : undefined,
    initialPageParam: 1,
    enabled: !!query && query.length >= 2,
    staleTime: 5 * 60 * 1000,
  });
}

export function useAnimeDetail(anilistId: number | null) {
  return useQuery({
    queryKey: ['anime', 'detail', anilistId],
    queryFn: async () => {
      const result = await anilistApi.detail(anilistId!);
      return result.media;
    },
    enabled: !!anilistId,
    staleTime: 60 * 60 * 1000,
  });
}

export function useSeasonal(season: string, year: number, page = 1) {
  return useQuery({
    queryKey: ['anime', 'seasonal', season, year, page],
    queryFn: async () => {
      return anilistApi.seasonal(season, year, page, 20);
    },
    staleTime: 60 * 60 * 1000,
  });
}

export function useInfiniteSeasonal(season: string, year: number) {
  return useInfiniteQuery({
    queryKey: ['anime', 'seasonal', 'infinite', season, year],
    queryFn: async ({ pageParam = 1 }) => {
      return anilistApi.seasonal(season, year, pageParam, 20);
    },
    getNextPageParam: (lastPage) =>
      lastPage.pageInfo.hasNextPage
        ? lastPage.pageInfo.currentPage + 1
        : undefined,
    initialPageParam: 1,
    staleTime: 60 * 60 * 1000,
  });
}

export function useBrowse(filters: {
  genre?: string;
  status?: string;
  format?: string;
  season?: string;
  seasonYear?: number;
  page?: number;
}) {
  return useQuery({
    queryKey: ['anime', 'browse', filters],
    queryFn: async () => {
      return anilistApi.browse({
        genre: filters.genre,
        status: filters.status,
        format: filters.format,
        season: filters.season,
        seasonYear: filters.seasonYear,
        page: filters.page || 1,
        perPage: 20,
      });
    },
    staleTime: 60 * 60 * 1000,
  });
}

export function useInfiniteBrowse(filters: {
  genre?: string;
  status?: string;
  format?: string;
  season?: string;
  seasonYear?: number;
}) {
  return useInfiniteQuery({
    queryKey: ['anime', 'browse', 'infinite', filters],
    queryFn: async ({ pageParam = 1 }) => {
      return anilistApi.browse({
        genre: filters.genre,
        status: filters.status,
        format: filters.format,
        season: filters.season,
        seasonYear: filters.seasonYear,
        page: pageParam,
        perPage: 20,
      });
    },
    getNextPageParam: (lastPage) =>
      lastPage.pageInfo.hasNextPage
        ? lastPage.pageInfo.currentPage + 1
        : undefined,
    initialPageParam: 1,
    staleTime: 60 * 60 * 1000,
  });
}

/**
 * @deprecated recommendations are already in `useAnimeDetail().data.recommendations.nodes`.
 * This hook is kept for backward compatibility — it delegates to `detail()`.
 */
export function useRecommendations(anilistId: number | null) {
  return useQuery({
    queryKey: ['anime', 'recommendations', anilistId],
    queryFn: async () => {
      const result = await anilistApi.detail(anilistId!);
      const nodes = result.media.recommendations?.nodes ?? [];
      return nodes
        .map((node) => node.mediaRecommendation)
        .filter((m): m is AniListMedia => m != null);
    },
    enabled: !!anilistId,
    staleTime: 60 * 60 * 1000,
  });
}