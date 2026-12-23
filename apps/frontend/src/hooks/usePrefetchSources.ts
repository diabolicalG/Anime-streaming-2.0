import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../services/api';
import type { StreamSource } from '../types/streaming';

/**
 * Smart prefetch hook: when the user is nearing the end of an episode
 * (configurable threshold, default 80%), pre-fetch the next episode's
 * stream sources so they load instantly when the user advances.
 *
 * Stores prefetched sources in a Map keyed by `anilistId:episode`.
 */
export function usePrefetchSources(
  anilistId: number | null,
  currentEpisode: number | null,
  currentTime: number,
  duration: number,
  threshold = 0.8
) {
  const [prefetched, setPrefetched] = useState<Map<string, StreamSource[]>>(new Map());
  const [prefetching, setPrefetching] = useState(false);
  const [prefetchErrors, setPrefetchErrors] = useState<string[]>([]);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const prefetch = useCallback(async (aid: number, ep: number) => {
    const key = `${aid}:${ep}`;
    if (prefetched.has(key) || prefetching) return;
    setPrefetching(true);
    try {
      const res = await api.get(`/api/anime/anilist/${aid}/episodes/${ep}/sources`);
      const sources = res.data?.data?.sources ?? [];
      setPrefetched((prev) => new Map(prev).set(key, sources));
    } catch (err: any) {
      setPrefetchErrors((prev) => [...prev, `${aid}:${ep} - ${err.message ?? 'failed'}`]);
    } finally {
      setPrefetching(false);
    }
  }, [prefetched, prefetching]);

  useEffect(() => {
    if (!anilistId || !currentEpisode || !duration) return;

    const isNearEnd = currentTime / duration >= threshold;
    const nextEp = currentEpisode + 1;
    const key = `${anilistId}:${nextEp}`;

    if (isNearEnd && !prefetched.has(key)) {
      // Debounce prefetch to avoid hammering the API on every timeupdate
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        prefetch(anilistId, nextEp);
      }, 1500);
    }

    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [anilistId, currentEpisode, currentTime, duration, threshold, prefetched, prefetch]);

  const getPrefetched = useCallback((aid: number, ep: number): StreamSource[] => {
    return prefetched.get(`${aid}:${ep}`) ?? [];
  }, [prefetched]);

  const clearPrefetched = useCallback((aid: number, ep: number) => {
    setPrefetched((prev) => {
      const next = new Map(prev);
      next.delete(`${aid}:${ep}`);
      return next;
    });
  }, []);

  return {
    prefetch,
    getPrefetched,
    clearPrefetched,
    prefetching,
    prefetchErrors,
  };
}

export default usePrefetchSources;
