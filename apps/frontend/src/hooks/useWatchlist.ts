import { useCallback, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../services/api';
import { useAuthStore } from '../store/useAuthStore';

export interface WatchlistItem {
  animeId: number;
  status: string;
  progress: number;
  updatedAt: string | Date;
}

async function fetchWatchlist(): Promise<WatchlistItem[]> {
  const response = await api.get<{ success: boolean; data: WatchlistItem[] }>('/api/user/watchlist');
  return Array.isArray(response.data.data) ? response.data.data : [];
}

export function useWatchlistIds() {
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const query = useQuery({
    queryKey: ['watchlist'],
    queryFn: fetchWatchlist,
    enabled: isAuthenticated,
    staleTime: 60 * 1000,
  });

  const ids = useMemo(
    () => new Set((query.data ?? []).map((item) => item.animeId)),
    [query.data],
  );

  return { ids, isLoading: isAuthenticated && query.isLoading, query };
}

export function useWatchlistToggle(animeId: number) {
  const queryClient = useQueryClient();
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const { ids, isLoading } = useWatchlistIds();
  const [failed, setFailed] = useState(false);
  const saved = ids.has(animeId);

  const toggle = useCallback(async () => {
    if (!isAuthenticated || !Number.isFinite(animeId) || animeId <= 0) return false;

    setFailed(false);
    const previous = queryClient.getQueryData<WatchlistItem[]>(['watchlist']) ?? [];
    const isSaved = previous.some((item) => item.animeId === animeId);
    const next = isSaved
      ? previous.filter((item) => item.animeId !== animeId)
      : [...previous, { animeId, status: 'PLANNING', progress: 0, updatedAt: new Date() }];

    queryClient.setQueryData<WatchlistItem[]>(['watchlist'], next);

    try {
      if (isSaved) {
        await api.delete(`/api/user/watchlist/${animeId}`);
      } else {
        await api.post('/api/user/watchlist', { animeId, status: 'PLANNING' });
      }
      await queryClient.invalidateQueries({ queryKey: ['watchlist'] });
      return true;
    } catch {
      queryClient.setQueryData<WatchlistItem[]>(['watchlist'], previous);
      setFailed(true);
      return false;
    }
  }, [animeId, isAuthenticated, queryClient]);

  return { saved, isLoading, failed, toggle, isAuthenticated };
}
