import { useQuery, useQueries } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Trash2 } from 'lucide-react';
import { api } from '../services/api';
import { anilistApi } from '../services/anilist';
import type { AniListMedia } from '../types/streaming';

interface HistoryItem {
  id: string;
  animeId: number;
  episode: number;
  position: number;
  completed: boolean;
  watchedAt: string;
}

export default function HistoryPage() {
  const list = useQuery({
    queryKey: ['history', 'all'],
    queryFn: async () =>
      (
        await api.get<{ success: boolean; data: HistoryItem[] }>(
          '/api/user/history'
        )
      ).data.data,
    staleTime: 60 * 1000,
  });

  const items = (list.data ?? []).slice(0, 30);

  // useQueries (not useQuery inside map) — hooks must not be called in loops.
  const detailQueries = useQueries({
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

  const remove = async (id: string) => {
    try {
      await api.delete(`/api/user/history/${id}`);
      await list.refetch();
    } catch {
      // deletion failed; leave list as-is
    }
  };

  return (
    <div className="kuro-container kuro-page">
      <div className="kuro-page-head">
        <div className="kuro-eyebrow">HISTORY</div>
        <h1 className="kuro-page-title">Watch History</h1>
        <p className="kuro-page-copy">
          Every episode you've started, in order. Pick up where you left off.
        </p>
      </div>

      <section className="kuro-section kuro-panel">
        {list.isLoading && (
          <div className="kuro-page-note">Loading history…</div>
        )}
        {list.isError && (
          <div className="kuro-page-note">Unable to load history.</div>
        )}
        {!list.isLoading && items.length === 0 && (
          <div className="kuro-page-note">
            No history yet. Start watching to build this list.
          </div>
        )}
        <div className="kuro-history-list">
          {items.map((item, index) => {
            const anime: AniListMedia | undefined =
              detailQueries[index]?.data;
            return (
              <div key={item.animeId + '-' + item.episode} className="kuro-history-item">
                {anime?.coverImage?.large ? (
                  <img
                    className="kuro-thumb"
                    src={anime.coverImage.large}
                    alt={anime.title.userPreferred}
                  />
                ) : (
                  <div className="kuro-thumb" />
                )}
                <div>
                  <Link
                    to={`/watch/${item.animeId}/${item.episode}`}
                    className="kuro-history-title"
                  >
                    {anime?.title.userPreferred ?? `Anime ${item.animeId}`}
                  </Link>
                  <p className="kuro-history-meta">
                    Episode {item.episode} ·{' '}
                    {item.completed
                      ? 'Completed'
                      : `${Math.round(item.position / 60)} min watched`}
                  </p>
                  <div className="kuro-progress">
                    <span
                      style={{
                        width: item.completed
                          ? '100%'
                          : Math.min(92, Math.max(7, item.position / 15)) + '%',
                      }}
                    />
                  </div>
                </div>
                <button
                  type="button"
                  className="kuro-icon-button"
                  onClick={() => void remove(item.id)}
                  aria-label="Remove from history"
                >
                  <Trash2 size={16} />
                </button>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}