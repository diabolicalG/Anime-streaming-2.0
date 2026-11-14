import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Play, Plus, X, Loader2, AlertCircle, Check } from 'lucide-react';
import { anilistApi } from '../services/anilist';
import { api } from '../services/api';
import { usePlayerStore } from '../store/usePlayerStore';
import { useAuthStore } from '../store/useAuthStore';
import { VideoPlayer } from '../components/player/VideoPlayer';
import { AnimeCard } from '../components/ui/AnimeCard';
import { useKeyboardShortcuts } from '../hooks/useKeyboardShortcuts';
import type { AniListMedia } from '../types/streaming';
import type { StreamSource } from '../types/streaming';

type SaveState = 'idle' | 'saving' | 'saved' | 'error';

export default function AnimeDetailPage() {
  const { anilistId } = useParams<{ anilistId: string }>();
  const id = Number(anilistId);
  const navigate = useNavigate();

  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);

  const {
    setSources,
    currentSource,
    subtitles,
    currentSubtitle,
    selectSubtitle,
    setCurrentTime,
  } = usePlayerStore();

  const [showPlayer, setShowPlayer] = useState(false);
  const [selectedEpisode, setSelectedEpisode] = useState<number>(1);
  const [showEpisodePanel, setShowEpisodePanel] = useState(true);
  const [saveState, setSaveState] = useState<SaveState>('idle');

  // ---- Detail query ----
  const animeQuery = useQuery({
    queryKey: ['anime', 'detail', id],
    queryFn: async () => {
      const result = await anilistApi.detail(id);
      return result.media;
    },
    enabled: id > 0,
    staleTime: 60 * 60 * 1000,
  });

  // ---- Recommendations (derived, no extra fetch) ----
  const recommendations: AniListMedia[] = useMemo(() => {
    const nodes = animeQuery.data?.recommendations?.nodes ?? [];
    return nodes
      .map((node) => node.mediaRecommendation)
      .filter((media): media is AniListMedia => media != null);
  }, [animeQuery.data?.recommendations?.nodes]);

  // ---- Episode sources ----
  // Gated on showPlayer + selectedEpisode so we don't fetch on page load.
  const sourceQuery = useQuery({
    queryKey: ['episodeSources', 'anilist', id, selectedEpisode],
    queryFn: async () => {
      const response = await api.get<{ success: boolean; data: StreamSource[] }>(
        `/api/anime/anilist/${id}/episodes/${selectedEpisode}/sources`
      );
      return response.data.data ?? [];
    },
    enabled: id > 0 && showPlayer && selectedEpisode > 0,
    staleTime: 20 * 1000,
    gcTime: 20 * 1000,
    retry: 1,
  });

  // ---- Clear sources on episode change so the player doesn't show stale content ----
  useEffect(() => {
    if (!showPlayer) return;
    // Empty the store immediately when the episode changes.
    setSources([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedEpisode, showPlayer]);

  // ---- Populate sources when the fetch resolves ----
  useEffect(() => {
    if (sourceQuery.data && sourceQuery.data.length > 0) {
      setSources(sourceQuery.data);
    }
  }, [sourceQuery.data, setSources]);

  const anime = animeQuery.data;
  const totalEpisodes = anime?.episodes ?? 0;

  const handleEpisodeSelect = (episode: number) => {
    setSelectedEpisode(episode);
    setShowPlayer(true);
  };

  const closePlayer = () => {
    setShowPlayer(false);
    setSources([]);
  };

  useKeyboardShortcuts(
    {
      onPlayPause: () => {
        const v = document.querySelector('video');
        if (!v) return;
        if (v.paused) void v.play().catch(() => {});
        else v.pause();
      },
      onSeekBackward: () => {
        const v = document.querySelector('video');
        if (!v) return;
        v.currentTime = Math.max(0, v.currentTime - 5);
      },
      onSeekForward: () => {
        const v = document.querySelector('video');
        if (!v) return;
        v.currentTime = Math.min(v.duration || Infinity, v.currentTime + 5);
      },
      onVolumeUp: () => {
        const v = document.querySelector('video');
        if (!v) return;
        v.volume = Math.min(1, v.volume + 0.1);
      },
      onVolumeDown: () => {
        const v = document.querySelector('video');
        if (!v) return;
        v.volume = Math.max(0, v.volume - 0.1);
      },
      onMute: () => {
        const v = document.querySelector('video');
        if (!v) return;
        v.muted = !v.muted;
      },
      onFullscreen: () => {
        const v = document.querySelector('video');
        if (!v) return;
        if (document.fullscreenElement) {
          void document.exitFullscreen().catch(() => {});
        } else {
          void v.requestFullscreen().catch(() => {});
        }
      },
      onEscape: closePlayer,
      onNextEpisode: () => {
        if (selectedEpisode < totalEpisodes) handleEpisodeSelect(selectedEpisode + 1);
      },
      onPrevEpisode: () => {
        if (selectedEpisode > 1) handleEpisodeSelect(selectedEpisode - 1);
      },
    },
    showPlayer,
  );

  const saveToList = async () => {
    if (!id || !Number.isFinite(id)) return;

    if (!isAuthenticated) {
      navigate(`/login?from=${encodeURIComponent(`/anime/${id}`)}`);
      return;
    }

    setSaveState('saving');
    try {
      await api.post('/api/user/watchlist', { animeId: id, status: 'PLANNING' });
      setSaveState('saved');
    } catch {
      setSaveState('error');
    }
  };

  // ---- Loading / error states ----
  if (animeQuery.isLoading) {
    return (
      <div className="kuro-container kuro-page">
        <div className="kuro-page-note">Loading title…</div>
      </div>
    );
  }

  if (animeQuery.isError || !anime) {
    return (
      <div className="kuro-container kuro-page">
        <div className="kuro-page-note">
          This title could not be loaded.{' '}
          <button className="kuro-button" onClick={() => navigate('/')}>
            Back to home
          </button>
        </div>
      </div>
    );
  }

  // ---- Player body (loading / error / video) ----
  const renderPlayerContent = () => {
    if (sourceQuery.isLoading || sourceQuery.isFetching) {
      return (
        <div
          style={{
            width: '100%',
            height: '100%',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 12,
            color: 'var(--kuro-muted)',
          }}
        >
          <Loader2 size={32} className="animate-spin" />
          <span>Loading episode {selectedEpisode}…</span>
        </div>
      );
    }

    if (sourceQuery.isError) {
      return (
        <div
          style={{
            width: '100%',
            height: '100%',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 12,
            color: 'var(--kuro-muted)',
            padding: 24,
            textAlign: 'center',
          }}
        >
          <AlertCircle size={32} />
          <span>Could not load sources for this episode.</span>
          <button
            type="button"
            className="kuro-button"
            onClick={() => void sourceQuery.refetch()}
          >
            Retry
          </button>
        </div>
      );
    }

    if (!sourceQuery.data || sourceQuery.data.length === 0) {
      return (
        <div
          style={{
            width: '100%',
            height: '100%',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 12,
            color: 'var(--kuro-muted)',
            padding: 24,
            textAlign: 'center',
          }}
        >
          <AlertCircle size={32} />
          <span>No sources available for episode {selectedEpisode}.</span>
          {selectedEpisode > 1 && (
            <button
              type="button"
              className="kuro-button"
              onClick={() => handleEpisodeSelect(selectedEpisode - 1)}
            >
              Try previous episode
            </button>
          )}
        </div>
      );
    }

    return (
      <VideoPlayer
        source={currentSource}
        onSourceExpired={() => void sourceQuery.refetch()}
        onEnded={() => {
          if (selectedEpisode < totalEpisodes) {
            handleEpisodeSelect(selectedEpisode + 1);
          } else {
            closePlayer();
          }
        }}
        onTimeUpdate={(time) => setCurrentTime(time)}
      />
    );
  };

  // ---- Save button label ----
  const saveButtonLabel = () => {
    switch (saveState) {
      case 'saving':
        return 'Saving…';
      case 'saved':
        return 'Added to My List';
      case 'error':
        return 'Try again';
      default:
        return 'My List';
    }
  };

  return (
    <div className="kuro-container kuro-page">
      <div className="kuro-eyebrow">KURO ORIGINAL</div>
      <section className="kuro-detail">
        <aside>
          <img
            className="kuro-cover"
            src={anime.coverImage.extraLarge || anime.coverImage.large}
            alt={anime.title.userPreferred}
          />
          <button
            className="kuro-button kuro-button-primary"
            style={{ width: '100%', marginTop: 10 }}
            onClick={() => handleEpisodeSelect(1)}
            disabled={!totalEpisodes}
          >
            <Play size={15} fill="currentColor" /> Play from Beginning
          </button>
          <button
            className="kuro-button"
            style={{ width: '100%', marginTop: 8 }}
            onClick={() => void saveToList()}
            disabled={saveState === 'saving' || saveState === 'saved'}
          >
            {saveState === 'saved' ? <Check size={15} /> : <Plus size={15} />}
            {saveButtonLabel()}
          </button>
        </aside>

        <div>
          <div className="kuro-eyebrow">THE STORY</div>
          <h1>{anime.title.userPreferred}</h1>
          <p className="kuro-history-meta">
            {anime.title.english || anime.title.romaji} · {anime.season ?? '—'}{' '}
            {anime.seasonYear ?? ''}
          </p>
          <div className="kuro-chip-row">
            {anime.genres.slice(0, 6).map((genre) => (
              <span className="kuro-chip" key={genre}>
                {genre}
              </span>
            ))}
            <span className="kuro-chip">{anime.format}</span>
            {anime.episodes ? (
              <span className="kuro-chip">{anime.episodes} episodes</span>
            ) : null}
            {anime.averageScore ? (
              <span className="kuro-chip">
                ★ {(anime.averageScore / 10).toFixed(1)}
              </span>
            ) : null}
          </div>
          <p className="kuro-page-copy" style={{ maxWidth: 780 }}>
            {anime.description?.replace(/<[^>]*>/g, '') ||
              'No description available.'}
          </p>

          <section className="kuro-section" style={{ marginTop: 30 }}>
            <div className="kuro-section-head">
              <div>
                <div className="kuro-eyebrow">EPISODES</div>
                <h2>Season and episode states</h2>
              </div>
            </div>
            <div className="kuro-episode-grid">
              {Array.from({ length: totalEpisodes }, (_, index) => index + 1).map(
                (episode) => (
                  <button
                    key={episode}
                    type="button"
                    className={
                      selectedEpisode === episode && showPlayer
                        ? 'kuro-button kuro-button-primary'
                        : 'kuro-button'
                    }
                    onClick={() => handleEpisodeSelect(episode)}
                  >
                    {episode}
                  </button>
                )
              )}
            </div>
          </section>

          {recommendations.length > 0 && (
            <section className="kuro-section">
              <div className="kuro-section-head">
                <div>
                  <div className="kuro-eyebrow">MORE LIKE THIS</div>
                  <h2>Recommendations</h2>
                </div>
              </div>
              <div className="kuro-card-grid">
                {recommendations.slice(0, 6).map((item) => (
                  <AnimeCard key={item.id} anime={item} compact />
                ))}
              </div>
            </section>
          )}
        </div>
      </section>

      {showPlayer && (
        <div
          className="fixed inset-0 z-[200] flex items-center justify-center p-4"
          style={{ background: 'rgba(0,0,0,.86)' }}
        >
          <div
            style={{
              width: 'min(1400px, 100%)',
              height: 'min(85vh, 900px)',
              display: 'flex',
              gap: 12,
            }}
          >
            <div
              style={{
                flex: 1,
                minWidth: 0,
                display: 'flex',
                flexDirection: 'column',
              }}
            >
              <div className="kuro-watch-header">
                <p className="kuro-watch-title">
                  {anime.title.userPreferred}{' '}
                  <span>· Episode {selectedEpisode}</span>
                </p>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className="kuro-button"
                    onClick={() => setShowEpisodePanel((v) => !v)}
                  >
                    {showEpisodePanel ? 'Hide Episodes' : 'Show Episodes'}
                  </button>
                  <button
                    type="button"
                    className="kuro-icon-button"
                    onClick={closePlayer}
                    aria-label="Close player"
                  >
                    <X size={18} />
                  </button>
                </div>
              </div>

              <div
                className="kuro-player-frame"
                style={{ flex: 1, minHeight: 0 }}
              >
                {renderPlayerContent()}
              </div>

              {subtitles.length > 0 && (
                <div
                  className="kuro-toolbar"
                  style={{
                    marginTop: 10,
                    border: '1px solid var(--kuro-border)',
                    borderRadius: 12,
                    background: 'rgba(17,20,27,.94)',
                  }}
                >
                  {subtitles.map((track) => (
                    <button
                      key={track.url}
                      type="button"
                      className={
                        currentSubtitle?.url === track.url
                          ? 'kuro-filter is-active'
                          : 'kuro-filter'
                      }
                      onClick={() => selectSubtitle(track)}
                    >
                      {track.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {showEpisodePanel && (
              <aside
                style={{
                  width: 280,
                  flexShrink: 0,
                  background: 'rgba(17,20,27,.94)',
                  border: '1px solid var(--kuro-border)',
                  borderRadius: 12,
                  padding: 14,
                  overflowY: 'auto',
                  color: 'var(--kuro-text)',
                }}
              >
                <div className="kuro-eyebrow" style={{ marginBottom: 8 }}>
                  EPISODES
                </div>
                <div className="kuro-episode-grid">
                  {Array.from(
                    { length: totalEpisodes },
                    (_, index) => index + 1
                  ).map((episode) => (
                    <button
                      key={episode}
                      type="button"
                      className={
                        selectedEpisode === episode
                          ? 'kuro-button kuro-button-primary'
                          : 'kuro-button'
                      }
                      onClick={() => handleEpisodeSelect(episode)}
                    >
                      {episode}
                    </button>
                  ))}
                </div>
              </aside>
            )}
          </div>
        </div>
      )}
    </div>
  );
}