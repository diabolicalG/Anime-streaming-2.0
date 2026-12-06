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
  ChevronDown,
  Bookmark,
  BookmarkCheck,
  Clock,
  Calendar,
  Tv,
  Film,
  BadgeCheck,
  Star,
  X,
} from 'lucide-react';
import { anilistApi } from '../services/anilist';
import { api } from '../services/api';
import { usePlayerStore } from '../store/usePlayerStore';
import { useShallow } from 'zustand/react/shallow';
import { useAuthStore } from '../store/useAuthStore';
import { VideoPlayer } from '../components/player/VideoPlayer';
import { AnimeCard } from '../components/ui/AnimeCard';
import { AnimeRail } from '../components/ui/AnimeRail';
import { useKeyboardShortcuts } from '../hooks/useKeyboardShortcuts';
import { useIsCompact } from '../hooks/useIsCompact';
import type { AniListMedia } from '../types/streaming';
import type { StreamSource } from '../types/streaming';

function clampDescription(s: string, maxLines = 3): string {
  if (!s) return '';
  const words = s.replace(/<[^>]*>/g, '').split(' ');
  let result = '';
  let lineCount = 0;
  for (const word of words) {
    const test = result + (result ? ' ' : '') + word;
    if (test.length > 120) {
      lineCount++;
      if (lineCount >= maxLines) {
        return result + '…';
      }
      result += '\n' + word;
    } else {
      result = test;
    }
  }
  return result;
}

export default function AnimeDetailPage() {
  const { anilistId } = useParams<{ anilistId: string }>();
  const id = Number(anilistId);
  const navigate = useNavigate();
  const isCompact = useIsCompact();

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
    audioTracks,
    audioTrack,
    setAudioTrack,
  } = usePlayerStore(
    useShallow((state) => ({
      setSources: state.setSources,
      currentSource: state.currentSource,
      subtitles: state.subtitles,
      currentSubtitle: state.currentSubtitle,
      selectSubtitle: state.selectSubtitle,
      setCurrentTime: state.setCurrentTime,
      audioTracks: state.audioTracks,
      audioTrack: state.audioTrack,
      setAudioTrack: state.setAudioTrack,
    }))
  );

  const [selectedEpisode, setSelectedEpisode] = useState<number>(1);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [epSearch, setEpSearch] = useState('');
  const [audioMode, setAudioMode] = useState<'sub' | 'dub'>(
    userPrefs?.audioPreference === 'dub' ? 'dub' : 'sub'
  );
  const [activeTab, setActiveTab] = useState<'episodes' | 'related'>('episodes');
  const [synopsisExpanded, setSynopsisExpanded] = useState(false);
  const [chunkIndex, setChunkIndex] = useState(0);
  const [subsSheetOpen, setSubsSheetOpen] = useState(false);
  const [audioSheetOpen, setAudioSheetOpen] = useState(false);

  const CHUNK_SIZE = 50;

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
  const nextAiring = anime?.nextAiringEpisode;

  const handleEpisodeSelect = (episode: number) => {
    setSelectedEpisode(episode);
    window.scrollTo({ top: 0, behavior: 'smooth' });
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
    if (isAuthenticated && userPrefs) {
      void api.post('/api/user/preferences', { ...userPrefs, audioPreference: next })
        .then((res) => {
          if (res.data?.data?.user) setUser(res.data.data.user);
        })
        .catch(() => {});
    }
  };

  const filteredEpisodes = Array.from({ length: totalEpisodes }, (_, i) => i + 1)
    .filter((ep) => epSearch === '' || ep.toString().includes(epSearch));

  const chunks = useMemo(() => {
    const result: { start: number; end: number }[] = [];
    for (let i = 0; i < filteredEpisodes.length; i += CHUNK_SIZE) {
      result.push({
        start: filteredEpisodes[i],
        end: Math.min(filteredEpisodes[i] + CHUNK_SIZE - 1, filteredEpisodes[filteredEpisodes.length - 1]),
      });
    }
    return result.length > 0 ? result : [{ start: 1, end: totalEpisodes }];
  }, [filteredEpisodes, totalEpisodes]);

  useEffect(() => {
    const idx = chunks.findIndex((c) => selectedEpisode >= c.start && selectedEpisode <= c.end);
    if (idx >= 0) setChunkIndex(idx);
  }, [selectedEpisode, chunks]);

  const visibleEpisodes = useMemo(() => {
    const c = chunks[chunkIndex] ?? chunks[0];
    return filteredEpisodes.filter((n) => n >= c.start && n <= c.end);
  }, [filteredEpisodes, chunks, chunkIndex]);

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
          <button className="kuro-button" onClick={() => navigate('/anime')}>
            Back to home
          </button>
        </div>
      </div>
    );
  }

  const title = anime.title.english || anime.title.romaji || anime.title.userPreferred;

  return (
    <div className="kuro-container kuro-page kuro-detail-page" style={{ maxWidth: 1400 }}>
      <div className="kuro-page-head">
        <div className="kuro-eyebrow">NOW SHOWING</div>
        <h1 className="kuro-page-title">{title}</h1>
        <p className="kuro-page-copy">
          {(anime.title.english ? anime.title.romaji : anime.title.native) || ''} · {anime.season ?? '—'}{' '}
          {anime.seasonYear ?? ''} · {anime.format}
        </p>
      </div>

      {/* ================= MOBILE: SINGLE COLUMN LAYOUT ================= */}
      {isCompact ? (
        <>
          {/* Poster with Score Overlay */}
          <div className="kuro-detail-poster">
            <img src={anime.coverImage?.large} alt={title} loading="eager" />
            {anime.averageScore && (
              <span className="kuro-detail-score">★ {(anime.averageScore / 10).toFixed(1)}</span>
            )}
          </div>

          {/* Metadata Badges Row */}
          <div className="kuro-meta-badges">
            {anime.averageScore && (
              <span className="kuro-badge"><Star size={12} /> {(anime.averageScore / 10).toFixed(1)}</span>
            )}
            <span className="kuro-badge"><Tv size={12} /> {anime.format}</span>
            <span className="kuro-badge"><BadgeCheck size={12} /> {anime.status.replace(/_/g, ' ')}</span>
            {anime.episodes && <span className="kuro-badge"><Film size={12} /> {anime.episodes} eps</span>}
            {anime.duration && <span className="kuro-badge"><Clock size={12} /> {anime.duration} min</span>}
            {anime.season && anime.seasonYear && (
              <span className="kuro-badge"><Calendar size={12} /> {anime.season} {anime.seasonYear}</span>
            )}
          </div>

          {/* Primary Actions Full-Width */}
          <div className="kuro-detail-actions">
            <button
              className={saveState === 'saved' ? 'kuro-button kuro-button-primary' : 'kuro-button kuro-button-primary'}
              onClick={() => void saveToList()}
              disabled={saveState === 'saving' || saveState === 'saved'}
              style={{ width: '100%', minHeight: 52 }}
            >
              {saveState === 'saved' ? <BookmarkCheck size={18} /> : <Bookmark size={18} />}
              {saveState === 'saved' ? 'In My List' : 'Add to List'}
            </button>
            <button
              className="kuro-button kuro-button-primary"
              onClick={() => handleEpisodeSelect(selectedEpisode)}
              style={{ width: '100%', minHeight: 52 }}
            >
              <Play size={18} /> Watch Episode {selectedEpisode}
            </button>
          </div>

          {/* Synopsis Clamp + Read More */}
          <section className="kuro-detail-synopsis">
            <h3 className="kuro-section-title">Synopsis</h3>
            <p className={synopsisExpanded ? 'expanded' : ''} style={{ maxHeight: synopsisExpanded ? 'none' : '4.5em', overflow: 'hidden' }}>
              {anime.description ? clampDescription(anime.description) : 'No description available.'}
            </p>
            {anime.description && (
              <button
                type="button"
                className="kuro-readmore"
                onClick={() => setSynopsisExpanded((v) => !v)}
              >
                {synopsisExpanded ? 'Read less' : 'Read more'}
              </button>
            )}
          </section>

          {/* Next Episode Countdown */}
          {nextAiring && (
            <section className="kuro-next-airing">
              <h3 className="kuro-section-title">Next Episode</h3>
              <div className="kuro-next-airing-card">
                <span className="kuro-next-airing-ep">Episode {anime.episodes && selectedEpisode < anime.episodes ? selectedEpisode + 1 : '?'}</span>
                <span className="kuro-next-airing-time">
                  Airs in {Math.ceil(nextAiring.timeUntilAiring / 3600)}h {Math.ceil((nextAiring.timeUntilAiring % 3600) / 60)}m
                </span>
              </div>
            </section>
          )}

          {/* Details Key-Value Block */}
          <section className="kuro-detail-facts">
            <h3 className="kuro-section-title">Details</h3>
            <div className="kuro-facts-grid">
              {anime.title.english && <div><strong>English Title</strong> {anime.title.english}</div>}
              {anime.title.native && <div><strong>Native Title</strong> {anime.title.native}</div>}
              {anime.format && <div><strong>Format</strong> {anime.format}</div>}
              {anime.status && <div><strong>Status</strong> {anime.status.replace(/_/g, ' ')}</div>}
              {anime.episodes && <div><strong>Episodes</strong> {anime.episodes}</div>}
              {anime.duration && <div><strong>Duration</strong> {anime.duration} min/ep</div>}
              {anime.season && anime.seasonYear && <div><strong>Season</strong> {anime.season} {anime.seasonYear}</div>}
              {anime.source && <div><strong>Source</strong> {anime.source}</div>}
              {anime.studios?.nodes?.length && <div><strong>Studio</strong> {anime.studios.nodes.map(s => s.name).join(', ')}</div>}
              {anime.averageScore && <div><strong>Score</strong> {(anime.averageScore / 10).toFixed(1)} / 10</div>}
              {anime.popularity && <div><strong>Popularity</strong> #{anime.popularity}</div>}
              {anime.genres?.length && <div><strong>Genres</strong> {anime.genres.join(', ')}</div>}
              {anime.tags?.length && <div><strong>Tags</strong> {anime.tags.slice(0, 5).map(t => t.name).join(', ')}</div>}
            </div>
          </section>

          {/* Episodes/Related Tabs */}
          <section className="kuro-detail-tabs-section">
            <div className="kuro-tabs" role="tablist">
              <button
                role="tab"
                aria-selected={activeTab === 'episodes'}
                className={activeTab === 'episodes' ? 'is-active' : ''}
                onClick={() => setActiveTab('episodes')}
              >
                Episodes {totalEpisodes && `(${totalEpisodes})`}
              </button>
              <button
                role="tab"
                aria-selected={activeTab === 'related'}
                className={activeTab === 'related' ? 'is-active' : ''}
                onClick={() => setActiveTab('related')}
              >
                Related
              </button>
            </div>

            {/* Episodes Tab */}
            {activeTab === 'episodes' && (
              <div className="kuro-episodes-tab">
                {/* Subtitle/Audio Selectors */}
                <div className="kuro-episode-selectors">
                  <button
                    type="button"
                    className="kuro-episode-selector"
                    onClick={() => setSubsSheetOpen(true)}
                    aria-expanded={subsSheetOpen}
                  >
                    <span>Subs</span>
                    <span>{currentSubtitle?.label || 'Off'}</span>
                    <ChevronDown size={14} />
                  </button>
                  <button
                    type="button"
                    className="kuro-episode-selector"
                    onClick={() => setAudioSheetOpen(true)}
                    aria-expanded={audioSheetOpen}
                  >
                    <span>Audio</span>
                    <span>{audioMode.toUpperCase()}</span>
                    <ChevronDown size={14} />
                  </button>
                </div>

                {/* Chunk Selector + Find */}
                <div className="kuro-episode-controls">
                  {chunks.length > 1 && (
                    <select
                      value={chunkIndex}
                      onChange={(e) => setChunkIndex(Number(e.target.value))}
                      className="kuro-chunk-select"
                    >
                      {chunks.map((c, i) => (
                        <option key={i} value={i}>
                          {String(c.start).padStart(3, '0')}-{String(c.end).padStart(3, '0')}
                        </option>
                      ))}
                    </select>
                  )}
                  <input
                    type="number"
                    placeholder="Find"
                    value={epSearch}
                    onChange={(e) => setEpSearch((e.target as HTMLInputElement).value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleEpisodeSelect(Number((e.target as HTMLInputElement).value))}
                    className="kuro-ep-find"
                  />
                </div>

                {/* Episode Grid */}
                <div className="kuro-episode-grid-mobile">
                  {visibleEpisodes.map((ep) => (
                    <button
                      key={ep}
                      type="button"
                      className={`kuro-episode-card ${selectedEpisode === ep ? 'is-current' : ''}`}
                      onClick={() => handleEpisodeSelect(ep)}
                    >
                      <span className="kuro-episode-number">EP {ep}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Related Tab */}
            {activeTab === 'related' && (
              <div className="kuro-related-tab">
                <AnimeRail title="Related" items={anime.relations?.edges?.map(e => e.node).filter(Boolean) as AniListMedia[] || []} eyebrow="FRANCHISE" />
                <AnimeRail title="Recommendations" items={recommendations} eyebrow="RECOMMENDED" />
              </div>
            )}
          </section>

          {/* Subtitles Bottom Sheet */}
          {subsSheetOpen && (
            <div className="kuro-subs-sheet" onClick={() => setSubsSheetOpen(false)}>
              <div className="kuro-subs-sheet__panel" onClick={(e) => e.stopPropagation()}>
                <button type="button" className="kuro-subs-sheet__close" onClick={() => setSubsSheetOpen(false)}>
                  <X size={20} />
                </button>
                <h3>Subtitles</h3>
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={!currentSubtitle}
                  className={!currentSubtitle ? 'is-active' : ''}
                  onClick={() => { selectSubtitle(null); setSubsSheetOpen(false); }}
                >
                  Off
                </button>
                {subtitles.map((t) => (
                  <button
                    key={t.url}
                    type="button"
                    role="menuitemradio"
                    aria-checked={currentSubtitle?.url === t.url}
                    className={currentSubtitle?.url === t.url ? 'is-active' : ''}
                    onClick={() => { selectSubtitle(t); setSubsSheetOpen(false); }}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Audio Bottom Sheet */}
          {audioSheetOpen && (
            <div className="kuro-audio-sheet" onClick={() => setAudioSheetOpen(false)}>
              <div className="kuro-audio-sheet__panel" onClick={(e) => e.stopPropagation()}>
                <button type="button" className="kuro-audio-sheet__close" onClick={() => setAudioSheetOpen(false)}>
                  <X size={20} />
                </button>
                <h3>Audio</h3>
                {audioTracks.length > 0 ? (
                  audioTracks.map((track, index) => (
                    <button
                      key={`${index}-${track.lang}-${track.name}`}
                      type="button"
                      className={audioTrack === index ? 'is-active' : ''}
                      onClick={() => { setAudioTrack(index); setAudioSheetOpen(false); }}
                    >
                      {track.label ?? track.name ?? track.lang ?? `Audio ${index + 1}`}
                    </button>
                  ))
                ) : (
                  <button type="button" className="kuro-audio-sheet__item" disabled>
                    No audio tracks available
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Player - positioned below all content on mobile, or at top if preferred */}
          <section className="kuro-detail-player">
            <div className="kuro-player-frame kuro-player-frame-mobile">
              {sourceQuery.isLoading || sourceQuery.isFetching ? (
                <div className="kuro-player-skeleton">
                  <Loader2 size={32} className="kuro-spin" />
                  <span>Loading episode {selectedEpisode}…</span>
                </div>
              ) : sourceQuery.isError || !sourceQuery.data?.length ? (
                <div className="kuro-player-error">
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

            {/* Player Controls */}
            <div className="kuro-player-controls-mobile">
              <button
                className="kuro-player-control-btn"
                onClick={() => handleEpisodeSelect(selectedEpisode - 1)}
                disabled={selectedEpisode <= 1}
              >
                <ChevronLeft size={20} />
              </button>
              <button
                className="kuro-player-control-btn"
                onClick={() => handleEpisodeSelect(selectedEpisode + 1)}
                disabled={selectedEpisode >= totalEpisodes}
              >
                <ChevronRight size={20} />
              </button>
              <button
                className={`kuro-player-control-btn ${audioMode === 'dub' ? 'is-active' : ''}`}
                onClick={toggleAudioMode}
              >
                {audioMode.toUpperCase()}
              </button>
            </div>
          </section>
        </>
      ) : (
        <>
          {/* ================= DESKTOP: TWO-COLUMN LAYOUT (EXISTING) ================= */}
          <div className="kuro-detail-layout">
            {/* LEFT COLUMN */}
            <div>
              <div className="kuro-panel kuro-player-wrapper">
                <div className="kuro-player-frame">
                  <div style={{ aspectRatio: '16/9', width: '100%', background: '#000', borderRadius: 12, overflow: 'hidden', position: 'relative' }}>
                    {sourceQuery.isLoading || sourceQuery.isFetching ? (
                      <div style={{ display: 'flex', height: '100%', alignItems: 'center', justifyContent: 'center', color: 'var(--kuro-muted)', flexDirection: 'column', gap: 12 }}>
                        <Loader2 size={32} className="kuro-spin" />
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
                </div>

                <div className="kuro-player-controls-bar">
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
              </div>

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

              <div className="kuro-show-info">
                <img
                  src={anime.coverImage.large}
                  alt=""
                  className="kuro-detail-cover"
                />
                <div>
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

            {/* RIGHT COLUMN - EPISODES SIDEBAR */}
            <aside className="kuro-episodes-panel">
              <div style={{ height: 'calc(100vh - 120px)', position: 'sticky', top: 90, display: 'flex', flexDirection: 'column' }}>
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
              </div>
            </aside>
          </div>
        </>
      )}
    </div>
  );
}
