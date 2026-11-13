import { useEffect, useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../services/api';

export interface WatchHistoryItem {
  id: string;
  animeId: number;
  episode: number;
  position: number;
  completed: boolean;
  watchedAt: string;
}

export function useWatchHistory(animeId: number, episode: number) {
  const queryClient = useQueryClient();

  const mutation = useMutation({
    mutationFn: async (progress: { position: number; completed: boolean }) => {
      const { data } = await api.post<{ success: boolean; data: WatchHistoryItem }>(
        '/api/user/history',
        { animeId, episode, ...progress },
      );
      return data.data;
    },
    onSuccess: (updated) => {
      // Update caches directly — avoids a GET refetch on every save.
      queryClient.setQueryData(['history', animeId, episode], updated);
      queryClient.setQueryData<WatchHistoryItem[] | undefined>(
        ['history', animeId],
        (old) => {
          if (!old) return old;
          const idx = old.findIndex((h) => h.episode === episode);
          if (idx === -1) return [...old, updated];
          const next = old.slice();
          next[idx] = updated;
          return next;
        },
      );
    },
  });

  const history = useQuery({
    queryKey: ['history', animeId, episode],
    queryFn: async () => {
      const { data } = await api.get<{ success: boolean; data: WatchHistoryItem[] }>(
        '/api/user/history',
        { params: { animeId, episode } },
      );
      return data.data[0] ?? null;
    },
    enabled: animeId > 0 && episode > 0,
    retry: 1,
    staleTime: 60 * 1000,
  });

  return { history, save: mutation };
}

export function useWatchHistoryAutoSave(
  animeId: number,
  episode: number,
  currentTime: number,
  duration: number,
  isPlaying: boolean,
  enabled = true,
) {
  const { save } = useWatchHistory(animeId, episode);
  const lastSavedPositionRef = useRef(0);
  const lastSaveStartRef = useRef(0);
  const currentTimeRef = useRef(currentTime);
  const durationRef = useRef(duration);

  useEffect(() => {
    currentTimeRef.current = currentTime;
    durationRef.current = duration;
  }, [currentTime, duration]);

  // Reset baseline when episode changes.
  useEffect(() => {
    lastSavedPositionRef.current = 0;
    lastSaveStartRef.current = 0;
  }, [animeId, episode]);

  // Interval-based save — fires every 15s while playing, regardless of how often
  // currentTime updates. Replaces the old per-currentTime setTimeout that never fired.
  useEffect(() => {
    if (!enabled || !isPlaying) return;

    const interval = window.setInterval(() => {
      const t = currentTimeRef.current;
      const d = durationRef.current;
      if (t <= 0 || d <= 0) return;
      if (Math.abs(t - lastSavedPositionRef.current) < 5) return;
      if (performance.now() - lastSaveStartRef.current < 10_000) return;

      lastSavedPositionRef.current = t;
      lastSaveStartRef.current = performance.now();
      save.mutate({
        position: t,
        completed: t / d >= 0.9,
      });
    }, 15000);

    return () => window.clearInterval(interval);
  }, [animeId, episode, isPlaying, enabled, save]);

  const persist = (completed = false) => {
    const t = currentTimeRef.current;
    if (!enabled || t <= 0) return;
    save.mutate({ position: t, completed });
    lastSavedPositionRef.current = t;
  };

  return { persist, isSaving: save.isPending };
}