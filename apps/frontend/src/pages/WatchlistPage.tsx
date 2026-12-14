import { useQuery, useQueries } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { api } from '../services/api';
import { anilistApi } from '../services/anilist';
import { AnimeCard } from '../components/ui/AnimeCard';
import type { AniListMedia } from '../types/streaming';

interface WatchlistItem {
  animeId: number;
  status: string;
  progress: number;
  updatedAt: string | Date;
}

export default function WatchlistPage() {
  const list = useQuery({
    queryKey: ['watchlist'],
    queryFn: async () =>
      (
        await api.get<{ success: boolean; data: WatchlistItem[] }>(
          '/api/user/watchlist'
        )
      ).data.data,
    staleTime: 60 * 1000,
  });

  const items = (list.data ?? []).slice(0, 30);

  // useQueries (not useQuery inside map) — hooks must not be called in loops.
  const detailResults = useQueries({
    queries: items.map((item) => ({
      queryKey: ['anime', 'detail', item.animeId],
      queryFn: async () => {
        const result = await anilistApi.detail(item.animeId);
        return result.media;
      },
      enabled: item.animeId > 0,
      staleTime: 60 * 60 * 1000,
    })),
  });

  const entries = items
    .map((item, index) => ({
      item,
      anime: detailResults[index]?.data as AniListMedia | undefined,
    }))
    .filter((entry): entry is { item: WatchlistItem; anime: AniListMedia } =>
      entry.anime != null
    );

  const remove = async (animeId: number) => {
    try {
      await api.delete('/api/user/watchlist', { params: { animeId } });
      await list.refetch();
    } catch {
      // removal failed; leave list as-is
    }
  };

  return (
    <div className="kuro-container kuro-page">
      <div className="kuro-page-head">
        <div className="kuro-eyebrow">MY LIST</div>
        <h1 className="kuro-page-title">Watchlist & Favorites</h1>
        <p className="kuro-page-copy">
          Saved titles become a calm, sortable library. Selection tools stay
          quiet until you need them.
        </p>
      </div>

      <section className="kuro-section kuro-panel">
        <div className="kuro-toolbar">
          <div className="kuro-filter-row">
            {['Recently added', 'A–Z', 'Series'].map((filter, index) => (
              <button
                className={index === 0 ? 'kuro-filter is-active' : 'kuro-filter'}
                key={filter}
                type="button"
              >
                {index === 2 ? 'Filter: ' + filter : filter}
              </button>
            ))}
          </div>
          <span className="kuro-history-meta">{entries.length} saved</span>
        </div>

        {list.isLoading && (
          <div className="kuro-page-note">Loading watchlist…</div>
        )}
        {!list.isLoading && entries.length === 0 && (
          <div className="kuro-page-note">
            Your list is empty. Browse a title and save it here.
          </div>
        )}

        <div className="kuro-card-grid">
          {entries.map(({ item, anime }) => (
            <div key={item.animeId} style={{ position: 'relative' }}>
              <AnimeCard anime={anime} compact />
              <button
                type="button"
                onClick={() => void remove(item.animeId)}
                className="kuro-icon-button"
                title="Remove from My List"
                aria-label="Remove from My List"
                style={{ position: 'absolute', right: 8, top: 8, background: 'rgba(0,0,0,.65)' }}
              >
                <Trash2 size={15} />
              </button>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}