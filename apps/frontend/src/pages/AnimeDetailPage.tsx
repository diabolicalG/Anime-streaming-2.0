import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Play,
  ChevronLeft,
  ChevronRight,
  AlertCircle,
  Loader2,
  X,
  Search,
} from 'lucide-react';
import { anilistApi } from '../services/anilist';
import { api } from '../services/api';
import { usePlayerStore } from '../store/usePlayerStore';
import { useShallow } from 'zustand/react/shallow';
import { VideoPlayer } from '../components/player/VideoPlayer';
import { AnimeCard } from '../components/ui/AnimeCard';
import { DetailHeader } from '../components/ui/DetailHeader';
import { MetaBadges } from '../components/ui/MetaBadges';
import { WatchlistButton } from '../components/ui/WatchlistButton';
import { PlayerControlsBar } from '../components/ui/PlayerControlsBar';
import { EpisodeGrid } from '../components/ui/EpisodeGrid';
import { RelatedRail } from '../components/ui/RelatedRail';
import { CountdownTimer } from '../components/ui/CountdownTimer';
import { CommentSection } from '../components/ui/CommentSection';
import { useKeyboardShortcuts } from '../hooks/useKeyboardShortcuts';
import { useIsCompact } from '../hooks/useIsCompact';
import { useAudioPreference } from '../hooks/useAudioPreference';
import { AudioModeToggle } from '../components/watch/AudioModeToggle';
import { DubUnavailableNotice } from '../components/watch/DubUnavailableNotice';
import { getDubUnavailable } from '../utils/sourceError';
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

  const {
    setSources,
    sources,
    currentSource,
    selectSource,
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
      sources: state.sources,
      currentSource: state.currentSource,
      selectSource: state.selectSource,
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
  const [epSearch, setEpSearch] = useState('');
  const [audioMode, setAudioModePersisted] = useAudioPreference();
  const [failedSourceUrls, setFailedSourceUrls] = useState<Set<string>>(new Set());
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

  // ---- Characters & Voice Actors ----
  const { data: charactersData } = useQuery({
    queryKey: ['characters', anilistId],
    queryFn: async () => {
      const { data } = await api.get(`/api/anime/anilist/${anilistId}/characters`);
      return data.data ?? [];
    },
    enabled: !!anilistId && activeTab === 'related',
    staleTime: 60 * 60 * 1000,
  });
  const characters = (charactersData ?? []) as any[];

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

  // Clear sources when episode or audio mode changes
  useEffect(() => {
    setSources([]);
    setFailedSourceUrls(new Set());
  }, [selectedEpisode, audioMode, setSources]);

  // Populate sources when fetch resolves
  useEffect(() => {
    if (sourceQuery.data && sourceQuery.data.length > 0) {
      setSources(sourceQuery.data);
    }
  }, [sourceQuery.data, setSources]);

  const anime = animeQuery.data;

  // ---- Recommendations (derived, no extra fetch) ----
  const recommendations: AniListMedia[] = useMemo(() => {
    const nodes = anime?.recommendations?.nodes ?? [];
    return nodes
      .map((node) => node.mediaRecommendation)
      .filter((media): media is AniListMedia => media != null);
  }, [anime?.recommendations?.nodes]);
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

  const handlePlayerError = () => {
    if (!currentSource) return;
    const failed = new Set(failedSourceUrls);
    failed.add(currentSource.url);
    setFailedSourceUrls(failed);
    const next = sources.find((s) => !failed.has(s.url));
    if (next) selectSource(next);
  };

  const handleSourceExpired = () => {
    setSources([]);
    void sourceQuery.refetch();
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
          <button className="kuro-button" onClick={() => void animeQuery.refetch()}>
            Retry
          </button>{' '}
          <button className="kuro-button" onClick={() => navigate('/anime')}>
            Back to home
          </button>
        </div>
      </div>
    );
  }

  const title = anime.title.english || anime.title.romaji || anime.title.userPreferred;
  const dubUnavailable = getDubUnavailable(sourceQuery.error);
  const bannerArt = anime.bannerImage || anime.coverImage?.extraLarge || anime.coverImage?.large;

  return (
    <div className="kuro-container kuro-page kuro-detail-page" style={{ maxWidth: 1400 }}>
      {/* Cinematic hero banner */}
      {bannerArt && (
        <section className="kuro-detail-hero">
          <div className="kuro-detail-hero-media">
            <img src={bannerArt} alt={title} loading="eager" decoding="async" />
            <div className="kuro-detail-hero-overlay" />
          </div>
          <div className="kuro-detail-hero-content">
            <div className="kuro-eyebrow">NOW STREAMING</div>
            <h1 style={{ margin: '0 0 10px 0', fontSize: 'clamp(28px, 6vw, 40px)', lineHeight: 1.1, letterSpacing: '-.02em' }}>
              {title}
            </h1>
            {anime.averageScore && (
              <span className="kuro-detail-hero-score">★ {(anime.averageScore / 10).toFixed(1)} / 10</span>
            )}
            <div className="kuro-detail-hero-actions" style={{ marginTop: 14, gap: 10, flexWrap: 'wrap' }}>
              <button
                className="kuro-button kuro-button-primary"
                onClick={() => handleEpisodeSelect(selectedEpisode)}
                style={{ minHeight: 48, padding: '0 20px', fontSize: 15 }}
              >
                <Play size={18} fill="currentColor" /> Watch Episode {selectedEpisode}
              </button>
              <WatchlistButton animeId={id} />
            </div>
          </div>
        </section>
      )}

      <DetailHeader anime={anime} />

      {/* ================= MOBILE: SINGLE COLUMN LAYOUT ================= */}
      {isCompact ? (
        <>
          {/* Player - directly under the header, above the details grid */}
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
                  {dubUnavailable ? (
                    <DubUnavailableNotice
                      availableAudio={dubUnavailable.availableAudio}
                      onWatchSub={() => setAudioModePersisted('sub')}
                    />
                  ) : (
                    <span>Could not load video source.</span>
                  )}
                  <button className="kuro-button" onClick={() => void sourceQuery.refetch()}>Retry</button>
                </div>
              ) : (
                <VideoPlayer
                  source={currentSource}
                  animeId={id}
                  episode={selectedEpisode}
                  onSourceExpired={handleSourceExpired}
                  onError={handlePlayerError}
                  onEnded={() => {
                    if (selectedEpisode < totalEpisodes) handleEpisodeSelect(selectedEpisode + 1);
                  }}
                  onTimeUpdate={(time) => setCurrentTime(time)}
                />
              )}
            </div>

            <PlayerControlsBar
              selectedEpisode={selectedEpisode}
              totalEpisodes={totalEpisodes}
              audioMode={audioMode}
              onAudioModeChange={setAudioModePersisted}
              handleEpisodeSelect={handleEpisodeSelect}
            />
          </section>

          {/* Poster with Score Overlay */}
          <div className="kuro-detail-poster">
            <img src={anime.coverImage?.large} alt={title} loading="eager" />
            {anime.averageScore && (
              <span className="kuro-detail-score">★ {(anime.averageScore / 10).toFixed(1)}</span>
            )}
          </div>

          <MetaBadges anime={anime} />

          {/* Primary Actions Full-Width */}
          <div className="kuro-detail-actions">
            <WatchlistButton animeId={id} />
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
            <CountdownTimer
              airingAt={nextAiring.airingAt}
              timeUntilAiring={nextAiring.timeUntilAiring}
              label={`Next Episode ${nextAiring.episode}`}
            />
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
            {activeTab === 'episodes' && totalEpisodes === 0 && (
              <p className="kuro-page-note">No episodes listed for this title yet.</p>
            )}
            {activeTab === 'episodes' && totalEpisodes > 0 && (
              <EpisodeGrid
                totalEpisodes={totalEpisodes}
                selectedEpisode={selectedEpisode}
                handleEpisodeSelect={handleEpisodeSelect}
                chunks={chunks}
                chunkIndex={chunkIndex}
                setChunkIndex={setChunkIndex}
                epSearch={epSearch}
                setEpSearch={setEpSearch}
                currentSubtitleLabel={currentSubtitle?.label || null}
                audioMode={audioMode}
                onOpenSubtitles={() => setSubsSheetOpen(true)}
                onOpenAudio={() => setAudioSheetOpen(true)}
                subtitlesOpen={subsSheetOpen}
                audioOpen={audioSheetOpen}
              />
            )}

            {/* Related Tab */}
            {activeTab === 'related' && (
              <div className="kuro-related-tab">
                <RelatedRail title="Related" items={anime.relations?.edges?.map(e => e.node).filter(Boolean) as AniListMedia[] || []} eyebrow="FRANCHISE" />
                <RelatedRail title="Recommendations" items={recommendations} eyebrow="MORE LIKE THIS" />

                {/* Characters & Voice Actors */}
                {characters.length > 0 && (
                  <section className="kuro-section" style={{ marginTop: 24 }}>
                    <div className="kuro-page-head">
                      <div className="kuro-eyebrow">CHARACTERS</div>
                      <h2 className="kuro-page-title" style={{ fontSize: 18 }}>Characters & Voice Actors</h2>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 12, marginTop: 12 }}>
                      {characters.slice(0, 12).map((char: any) => (
                        <div key={char.character.id} className="kuro-panel" style={{ padding: 12, display: 'flex', gap: 10, alignItems: 'center' }}>
                          <img
                            src={char.character.image}
                            alt={char.character.name}
                            style={{ width: 48, height: 48, borderRadius: '50%', objectFit: 'cover' }}
                            loading="lazy"
                          />
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: 600, fontSize: 13, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                              {char.character.name}
                            </div>
                            <div style={{ fontSize: 11, opacity: 0.6, textTransform: 'capitalize' }}>
                              {char.role?.toLowerCase()}
                            </div>
                            {char.voiceActors?.[0] && (
                              <div style={{ fontSize: 11, opacity: 0.5, marginTop: 2 }}>
                                VA: {char.voiceActors[0].name}
                              </div>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                )}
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
                        {dubUnavailable ? (
                          <DubUnavailableNotice
                            availableAudio={dubUnavailable.availableAudio}
                            onWatchSub={() => setAudioModePersisted('sub')}
                          />
                        ) : (
                          <span>Could not load video source.</span>
                        )}
                        <button className="kuro-button" onClick={() => void sourceQuery.refetch()}>Retry</button>
                      </div>
                    ) : (
                      <VideoPlayer
                        source={currentSource}
                        onSourceExpired={handleSourceExpired}
                        onError={handlePlayerError}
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
                    <AudioModeToggle audioMode={audioMode} onSelect={setAudioModePersisted} />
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
                    <WatchlistButton animeId={id} />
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

              <CommentSection animeId={id} episodeNumber={selectedEpisode} />
            </div>

            {/* RIGHT COLUMN - EPISODES SIDEBAR */}
            <aside className="kuro-episodes-panel">
              <div style={{ height: 'calc(100vh - 120px)', position: 'sticky', top: 90, display: 'flex', flexDirection: 'column' }}>
                <div style={{ padding: 16, borderBottom: '1px solid var(--kuro-border)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                    <h3 style={{ margin: 0, fontSize: 16 }}>Episodes</h3>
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
                  {totalEpisodes === 0 && (
                    <p style={{ padding: '0 16px', color: 'var(--kuro-muted)' }}>No episodes listed for this title yet.</p>
                  )}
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
