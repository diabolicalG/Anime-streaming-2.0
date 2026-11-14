import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Play,
  Plus,
  Check,
  Search,
  ChevronLeft,
  ChevronRight,
  AlertCircle,
  Loader2,
} from 'lucide-react';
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
  const userPrefs = useAuthStore((state) => state.user?.preferences);
  const setUser = useAuthStore((state) => state.setUser);

  const {
    setSources,
    currentSource,
    subtitles,
    currentSubtitle,
    selectSubtitle,
    setCurrentTime,
  } = usePlayerStore();

  const [selectedEpisode, setSelectedEpisode] = useState<number>(1);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [epSearch, setEpSearch] = useState('');
  const [audioMode, setAudioMode] = useState<'sub' | 'dub'>(
    userPrefs?.audioPreference === 'dub' ? 'dub' : 'sub'
  );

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
  const sourceQuery = useQuery({
    queryKey: ['episodeSources', 'anilist', id, selectedEpisode, audioMode],
    queryFn: async () => {
      const response = await api.get<{ success: boolean; data: StreamSource[] }>(
        `/api/anime/anilist/${id}/episodes/${selectedEpisode}/sources`,
        { params: { audio: audioMode } }
      );
      return response.data.data ?? [];
    },
    enabled: id > 0 && selectedEpisode > 0,
    staleTime: 20 * 1000,
    gcTime: 20 * 1000,
    retry: 1,
  });

  // Clear sources when episode changes
  useEffect(() => {
    setSources([]);
  }, [selectedEpisode, setSources]);

  // Populate sources when fetch resolves
  useEffect(() => {
    if (sourceQuery.data && sourceQuery.data.length > 0) {
      setSources(sourceQuery.data);
    }
  }, [sourceQuery.data, setSources]);

  const anime = animeQuery.data;
  const totalEpisodes = anime?.episodes ?? 0;

  const handleEpisodeSelect = (episode: number) => {
    setSelectedEpisode(episode);
  };

  // Keyboard shortcuts for in-page player
  useKeyboardShortcuts({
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
    onFullscreen: () => {
      const v = document.querySelector('video');
      if (!v) return;
      if (document.fullscreenElement) {
        void document.exitFullscreen().catch(() => {});
      } else {
        void v.requestFullscreen().catch(() => {});
      }
    },
    onNextEpisode: () => {
      if (selectedEpisode < totalEpisodes) handleEpisodeSelect(selectedEpisode + 1);
    },
    onPrevEpisode: () => {
      if (selectedEpisode > 1) handleEpisodeSelect(selectedEpisode - 1);
    },
  });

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

  const toggleAudioMode = () => {
    const next = audioMode === 'sub' ? 'dub' : 'sub';
    setAudioMode(next);
    // Optional: save to user prefs if they're logged in
    if (isAuthenticated && userPrefs) {
      void api.post('/api/user/preferences', { ...userPrefs, audioPreference: next })
        .then((res) => {
          if (res.data?.data?.user) setUser(res.data.data.user);
        })
        .catch(() => {});
    }
  };

  // ---- Loading / Error states ----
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

  const filteredEpisodes = Array.from({ length: totalEpisodes }, (_, i) => i + 1)
    .filter((ep) => epSearch === '' || ep.toString().includes(epSearch));

  return (
    <div className="kuro-container kuro-page" style={{ maxWidth: 1400 }}>
      {/* Top Breadcrumb / Title Bar */}
      <div style={{ marginBottom: 20 }}>
        <h1 style={{ fontSize: 24, margin: 0 }}>{anime.title.english || anime.title.romaji || anime.title.userPreferred}</h1>
        <p className="kuro-history-meta">
          {(anime.title.english ? anime.title.romaji : anime.title.native) || ''} · {anime.season ?? '—'}{' '}
          {anime.seasonYear ?? ''} · {anime.format}
        </p>
      </div>

      {/* Main Two-Column Layout */}
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 320px', gap: 24, alignItems: 'start' }}>
        
        {/* ================= LEFT COLUMN (PLAYER & INFO) ================= */}
        <div>
          {/* Video Player */}
          <div
            className="kuro-player-frame"
            style={{
              aspectRatio: '16/9',
              width: '100%',
              background: '#000',
              borderRadius: 12,
              overflow: 'hidden',
              position: 'relative',
            }}
          >
            {sourceQuery.isLoading || sourceQuery.isFetching ? (
              <div style={{ display: 'flex', height: '100%', alignItems: 'center', justifyContent: 'center', color: 'var(--kuro-muted)', flexDirection: 'column', gap: 12 }}>
                <Loader2 size={32} className="animate-spin" />
                <span>Loading episode {selectedEpisode}…</span>
              </div>
            ) : sourceQuery.isError || !sourceQuery.data?.length ? (
              <div style={{ display: 'flex', height: '100%', alignItems: 'center', justifyContent: 'center', color: 'var(--kuro-muted)', flexDirection: 'column', gap: 12 }}>
                <AlertCircle size={32} />
                <span>Could not load video source.</span>
                <button className="kuro-button" onClick={() => void sourceQuery.refetch()}>Retry</button>
              </div>
            ) : (
              <VideoPlayer
                source={currentSource}
                onSourceExpired={() => void sourceQuery.refetch()}
                onEnded={() => {
                  if (selectedEpisode < totalEpisodes) handleEpisodeSelect(selectedEpisode + 1);
                }}
                onTimeUpdate={(time) => setCurrentTime(time)}
              />
            )}
          </div>

          {/* Server / Audio Controls Bar */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '12px 16px',
              background: 'var(--kuro-surface)',
              border: '1px solid var(--kuro-border)',
              borderTop: 'none',
              borderRadius: '0 0 12px 12px',
              flexWrap: 'wrap',
              gap: 12,
            }}
          >
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <button
                className="kuro-button"
                onClick={() => handleEpisodeSelect(selectedEpisode - 1)}
                disabled={selectedEpisode <= 1}
                style={{ padding: '0 12px', minHeight: 32 }}
              >
                <ChevronLeft size={16} /> Prev
              </button>
              <button
                className="kuro-button"
                onClick={() => handleEpisodeSelect(selectedEpisode + 1)}
                disabled={selectedEpisode >= totalEpisodes}
                style={{ padding: '0 12px', minHeight: 32 }}
              >
                Next <ChevronRight size={16} />
              </button>
            </div>

            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <span style={{ fontSize: 12, color: 'var(--kuro-muted)' }}>Audio:</span>
              <button
                onClick={toggleAudioMode}
                className="kuro-button kuro-button-primary"
                style={{ minHeight: 32, padding: '0 16px' }}
              >
                {audioMode.toUpperCase()}
              </button>
              
              <span style={{ fontSize: 12, color: 'var(--kuro-muted)', marginLeft: 12 }}>Server:</span>
              <button className="kuro-button kuro-button-primary" style={{ minHeight: 32, padding: '0 16px' }}>
                HD-1
              </button>
            </div>
          </div>

          {/* Subtitle Tracks */}
          {subtitles.length > 0 && (
            <div style={{ marginTop: 12, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 12, color: 'var(--kuro-muted)', alignSelf: 'center' }}>Subs:</span>
              {subtitles.map((track) => (
                <button
                  key={track.url}
                  type="button"
                  className={currentSubtitle?.url === track.url ? 'kuro-filter is-active' : 'kuro-filter'}
                  onClick={() => selectSubtitle(track)}
                >
                  {track.label}
                </button>
              ))}
            </div>
          )}

          {/* Show Info / Actions */}
          <div style={{ marginTop: 24, display: 'flex', gap: 20, alignItems: 'flex-start' }}>
            <img
              src={anime.coverImage.large}
              alt=""
              style={{ width: 120, borderRadius: 8, border: '1px solid var(--kuro-border)' }}
            />
            <div style={{ flex: 1 }}>
              <h2 style={{ margin: '0 0 8px 0', fontSize: 20 }}>Watching Episode {selectedEpisode}</h2>
              <p className="kuro-page-copy" style={{ fontSize: 14, marginBottom: 16 }}>
                {anime.description?.replace(/<[^>]*>/g, '') || 'No description available.'}
              </p>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  className={saveState === 'saved' ? 'kuro-button' : 'kuro-button kuro-button-primary'}
                  onClick={() => void saveToList()}
                  disabled={saveState === 'saving' || saveState === 'saved'}
                >
                  {saveState === 'saved' ? <Check size={16} /> : <Plus size={16} />}
                  {saveState === 'saved' ? 'In My List' : 'Add to List'}
                </button>
                <button className="kuro-button" onClick={() => window.scrollTo(0, 0)}>
                  <Play size={16} /> Watch from Start
                </button>
              </div>
            </div>
          </div>

          {/* Recommendations (Moved below player) */}
          {recommendations.length > 0 && (
            <section className="kuro-section" style={{ marginTop: 40 }}>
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

        {/* ================= RIGHT COLUMN (EPISODES SIDEBAR) ================= */}
        <aside
          style={{
            background: 'var(--kuro-surface)',
            border: '1px solid var(--kuro-border)',
            borderRadius: 12,
            display: 'flex',
            flexDirection: 'column',
            height: 'calc(100vh - 120px)',
            position: 'sticky',
            top: 90,
          }}
        >
          {/* Sidebar Header */}
          <div style={{ padding: 16, borderBottom: '1px solid var(--kuro-border)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <h3 style={{ margin: 0, fontSize: 16 }}>Episodes</h3>
              <button
                className="kuro-small-button"
                style={{ width: 'auto', flex: 'none' }}
                onClick={toggleAudioMode}
              >
                {audioMode === 'sub' ? 'Sub | Dub' : 'Sub | Dub'}
              </button>
            </div>
            <div style={{ position: 'relative' }}>
              <Search size={14} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--kuro-muted)' }} />
              <input
                type="text"
                placeholder="Find episode..."
                value={epSearch}
                onChange={(e) => setEpSearch(e.target.value)}
                className="kuro-field-input"
                style={{ paddingLeft: 34, width: '100%', background: 'var(--kuro-bg-soft)' }}
              />
            </div>
          </div>

          {/* Episode List */}
          <div style={{ flex: 1, overflowY: 'auto', padding: '8px 0' }}>
            {filteredEpisodes.map((ep) => (
              <button
                key={ep}
                onClick={() => {
                  handleEpisodeSelect(ep);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  width: '100%',
                  padding: '12px 16px',
                  background: selectedEpisode === ep ? 'rgba(155,108,255,.15)' : 'transparent',
                  border: 'none',
                  borderLeft: selectedEpisode === ep ? '3px solid var(--kuro-accent)' : '3px solid transparent',
                  color: selectedEpisode === ep ? '#fff' : 'var(--kuro-muted)',
                  cursor: 'pointer',
                  textAlign: 'left',
                  transition: 'background 0.15s',
                }}
                onMouseEnter={(e) => {
                  if (selectedEpisode !== ep) e.currentTarget.style.background = 'rgba(255,255,255,.03)';
                }}
                onMouseLeave={(e) => {
                  if (selectedEpisode !== ep) e.currentTarget.style.background = 'transparent';
                }}
              >
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    width: 28,
                    height: 28,
                    borderRadius: 6,
                    background: selectedEpisode === ep ? 'var(--kuro-accent)' : 'rgba(255,255,255,.05)',
                    color: selectedEpisode === ep ? '#fff' : 'inherit',
                    fontSize: 11,
                    fontWeight: 600,
                    marginRight: 12,
                    flexShrink: 0,
                  }}
                >
                  {ep}
                </span>
                <span style={{ fontSize: 13, fontWeight: selectedEpisode === ep ? 600 : 400 }}>
                  Episode {ep}
                </span>
              </button>
            ))}
          </div>
        </aside>
      </div>
    </div>
  );
}