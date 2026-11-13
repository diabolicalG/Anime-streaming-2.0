import { useQuery } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { api } from '../services/api';
import { anilistApi } from '../services/anilist';
import { AnimeCard } from '../components/ui/AnimeCard';
import type { AniListMedia } from '../types/streaming';

interface WatchlistItem {
  animeId: number;
  status: string;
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

  const details = items.map((item) => ({
    item,
    query: useQuery({
      queryKey: ['anime', 'detail', item.animeId],
      queryFn: async () => {
        const result = await anilistApi.detail(item.animeId);
        return result.media;
      },
      enabled: item.animeId > 0,
      staleTime: 60 * 60 * 1000,
    }),
  }));

  const entries = details
    .map(({ item, query }) => ({
      item,
      anime: query.data as AniListMedia | undefined,
    }))
    .filter((entry): entry is { item: WatchlistItem; anime: AniListMedia } =>
      entry.anime != null
    );

  const remove = async (animeId: number) => {
    await api.delete('/api/user/watchlist', { params: { animeId } });
    await list.refetch();
  };

  return (
    <div className="kuro-container kuro-page">
      <div className="kuro-eyebrow">OBSIDIAN / 08</div>
      <div className="kuro-section-head">
        <div>
          <h1 className="kuro-page-title">Watchlist & Favorites</h1>
          <p className="kuro-page-copy">
            Saved titles become a calm, sortable library. Selection tools stay
            quiet until you need them.
          </p>
        </div>
        <a className="kuro-small-button" href="/browse">
          Add titles
        </a>
      </div>

      <section className="kuro-section">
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
            <div key={item.animeId} className="relative" style={{ position: 'relative' }}>
              <AnimeCard anime={anime} compact />
              <button
                type="button"
                onClick={() => void remove(item.animeId)}
                className="absolute right-2 top-2 z-10 kuro-icon-button bg-black/70"
                title="Remove from My List"
                aria-label="Remove from My List"
                style={{ position: 'absolute', right: 8, top: 8 }}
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