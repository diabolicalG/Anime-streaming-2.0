import { useParams, Link, useNavigate } from 'react-router-dom';
import { useCallback, useEffect, useMemo, useRef, useState, lazy, Suspense } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ChevronLeft,
  ChevronRight,
  ThumbsUp,
  ThumbsDown,
  Server as ServerIcon,
  Bookmark,
  BookmarkCheck,
  CheckCircle2,
  Info,
  Plus,
  ChevronDown,
  X,
} from 'lucide-react';
import { api, API_BASE_URL } from '../services/api';
import { usePlayerStore } from '../store/usePlayerStore';
import { useAnimeDetail } from '../hooks/useAnime';
import { useEpisodeNavigation } from '../hooks/useEpisodeNavigation';
import { useAuth } from '../hooks/useAuth';
import { useWatchHistory } from '../hooks/useWatchHistory';
import { useProviderMapping } from '../hooks/useProviderMapping';
import { useAnimeInfo } from '../hooks/useStream';
import { useEpisodeReactions } from '../hooks/useEpisodeReactions';
import { QualitySelector } from '../components/watch/QualitySelector';
import { SourceSelector } from '../components/watch/SourceSelector';
import { SubtitleMenu } from '../components/watch/SubtitleMenu';
import { ResumePrompt } from '../components/watch/ResumePrompt';
import { AutoNextOverlay } from '../components/watch/AutoNextOverlay';
import { AnimeRail } from '../components/ui/AnimeRail';
import { PlayerErrorBoundary } from '../components/player/PlayerErrorBoundary';
import { useKeyboardShortcuts } from '../hooks/useKeyboardShortcuts';
import { useIsCompact } from '../hooks/useIsCompact';
import { useAudioPreference } from '../hooks/useAudioPreference';
import { AudioModeToggle } from '../components/watch/AudioModeToggle';
import { DubUnavailableNotice } from '../components/watch/DubUnavailableNotice';
import { getDubUnavailable } from '../utils/sourceError';
import type { StreamSource, AniListMedia } from '../types/streaming';

const VideoPlayer = lazy(() =>
  import('../components/player/VideoPlayer').then((module) => ({
    default: module.VideoPlayer,
  }))
);

const CHUNK_SIZE = 100;

const ENABLE_SOURCE_AUTO_FALLBACK = true;

function cleanDescription(s: string | null | undefined): string {
  if (!s) return '';
  return s.replace(/<br\s*\/?>/gi, ' ').replace(/\s+/g, ' ').trim();
}

function clampDescription(s: string, maxLines = 3): string {
  const words = s.split(' ');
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

export default function WatchPage() {
  const { anilistId, episode } = useParams<{
    anilistId: string;
    episode: string;
  }>();
  const navigate = useNavigate();
  const epNum = Number(episode);
  const animeIdNum = anilistId ? Number(anilistId) : 0;

  const currentSource = usePlayerStore(
    useShallow((state) => ({ currentSource: state.currentSource }))
  ).currentSource;
  const setSources = usePlayerStore((s) => s.setSources);
  const setPlaying = usePlayerStore((s) => s.setPlaying);
  const setCurrentTime = usePlayerStore((s) => s.setCurrentTime);
  const selectSource = usePlayerStore((s) => s.selectSource);
  const isPlaying = usePlayerStore((s) => s.isPlaying);

  const [sources, setSourcesState] = useState<StreamSource[]>([]);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [jumpValue, setJumpValue] = useState('');
  const [chunkIndex, setChunkIndex] = useState(0);
  const [savingList, setSavingList] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [failedSourceUrls, setFailedSourceUrls] = useState<Set<string>>(new Set());
  const [switchedServerNotice, setSwitchedServerNotice] = useState<string | null>(null);
  const [synopsisExpanded, setSynopsisExpanded] = useState(false);
  const [episodesSheetOpen, setEpisodesSheetOpen] = useState(false);
  const [subDubOpen, setSubDubOpen] = useState(false);

  // Audio tracks from player store (populated from HLS manifest)
  const { audioTracks, audioTrack } = usePlayerStore(
    useShallow((state) => ({
      audioTracks: state.audioTracks,
      audioTrack: state.audioTrack,
    }))
  );
  const setAudioTrack = usePlayerStore((s) => s.setAudioTrack);

  const [audioMode, setAudioModePersisted] = useAudioPreference();

  const { reactions, setReaction } = useEpisodeReactions(animeIdNum, epNum);
  const mine = reactions.data?.mine ?? null;

  const isCompact = useIsCompact();

  const anime = useAnimeDetail(animeIdNum);
  const epCount = anime.data?.episodes ?? null;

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
    onNextEpisode: () => {
      if (nextEpisode != null) goToNext();
    },
    onPrevEpisode: () => {
      if (prevEpisode != null) {
        navigate(`/watch/${anilistId}/${prevEpisode}`);
      }
    },
  });

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['episodeSources', 'anilist', animeIdNum, epNum, audioMode],
    queryFn: async () => {
      const { data } = await api.get<{
        success: boolean;
        data: StreamSource[];
      }>(`/api/anime/anilist/${animeIdNum}/episodes/${epNum}/sources`, {
        params: { audio: audioMode },
      });
      return data.data ?? [];
    },
    enabled: !!anilistId && !!epNum && animeIdNum > 0,
    staleTime: 20 * 1000,
    gcTime: 20 * 1000,
    retry: 1,
  });

  useEffect(() => {
    setSources([]);
    setSourcesState([]);
    setFailedSourceUrls(new Set());
    setSwitchedServerNotice(null);
  }, [animeIdNum, epNum, setSources]);

  useEffect(() => {
    if (!data || data.length === 0) return;
    setSourcesState(data);
    setSources(data);
  }, [data, setSources]);

  const { nextEpisode, nextEpisodeTitle, prevEpisode, goToNext } =
    useEpisodeNavigation({
      anilistId: anilistId ?? '',
      currentEpisode: epNum,
      totalEpisodes: epCount,
    });

  const [showAutoNext, setShowAutoNext] = useState(false);
  const [secondsRemaining, setSecondsRemaining] = useState(0);

  const { user } = useAuth();
  const autoPlayNext = user?.preferences?.autoPlayNext ?? true;
  const history = useWatchHistory(animeIdNum, epNum);
  const queryClient = useQueryClient();

  const [resumeOpen, setResumeOpen] = useState(false);
  const [resumeHandled, setResumeHandled] = useState(false);
  const [initialTimeForEpisode, setInitialTimeForEpisode] = useState(0);

  useEffect(() => {
    const saved = history.history.data;
    if (!resumeHandled && saved && saved.position > 10 && !saved.completed) {
      setInitialTimeForEpisode(saved.position);
      setResumeOpen(true);
      setResumeHandled(true);
    } else if (!resumeHandled) {
      setInitialTimeForEpisode(0);
      setResumeHandled(true);
    }
  }, [history.history.data, resumeHandled]);

  useEffect(() => {
    setResumeOpen(false);
    setResumeHandled(false);
    setInitialTimeForEpisode(0);
    setShowAutoNext(false);
    setSavingList('idle');
  }, [animeIdNum, epNum]);

  const lastSavedPositionRef = useRef(0);
  const lastSaveStartRef = useRef(0);
  const currentTimeRef = useRef(0);
  const durationRef = useRef(0);
  const prefetchedNextRef = useRef<number | null>(null);
  const userRef = useRef(user);
  userRef.current = user;
  const historySaveRef = useRef(history.save);
  historySaveRef.current = history.save;

  useEffect(() => {
    currentTimeRef.current = 0;
    durationRef.current = 0;
    prefetchedNextRef.current = null;
  }, [animeIdNum, epNum]);

  useEffect(() => {
    if (!isPlaying) return;

    const interval = window.setInterval(() => {
      const t = currentTimeRef.current;
      const d = durationRef.current;
      if (t <= 0 || d <= 0) return;
      if (Math.abs(t - lastSavedPositionRef.current) < 10) return;
      if (performance.now() - lastSaveStartRef.current < 10_000) return;

      if (!userRef.current) return;
      lastSavedPositionRef.current = t;
      lastSaveStartRef.current = performance.now();
      historySaveRef.current.mutate({
        position: t,
        completed: t / d >= 0.9,
      });
    }, 15000);

    return () => window.clearInterval(interval);
  }, [isPlaying]);

  const sendBeaconSave = useCallback(
    (completed: boolean) => {
      const t = currentTimeRef.current;
      const d = durationRef.current;
      if (!user || t <= 0 || d <= 0) return;
      const body = JSON.stringify({
        animeId: animeIdNum,
        episode: epNum,
        position: t,
        completed,
      });
      void fetch(`${API_BASE_URL}/api/user/history`, {
        method: 'POST',
        keepalive: true,
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body,
      });
    },
    [user, animeIdNum, epNum]
  );
  const sendBeaconSaveRef = useRef(sendBeaconSave);
  sendBeaconSaveRef.current = sendBeaconSave;

  useEffect(() => {
    const onHide = () => sendBeaconSave(false);
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') onHide();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', onHide);
    };
  }, [sendBeaconSave]);

  useEffect(() => {
    return () => {
      const t = currentTimeRef.current;
      const d = durationRef.current;
      if (!userRef.current || t <= 0 || d <= 0) return;
      void historySaveRef.current.mutate({
        position: t,
        completed: t / d >= 0.9,
      });
      sendBeaconSaveRef.current(false);
    };
  }, []);

  const handleEnded = useCallback(() => {
    if (user && currentTimeRef.current > 0) {
      history.save.mutate({ position: currentTimeRef.current, completed: true });
    }
    if (!autoPlayNext || nextEpisode == null) return;
    setShowAutoNext(true);
    setSecondsRemaining(10);
  }, [autoPlayNext, nextEpisode, user, history.save]);

  const handleAutoNextCancel = useCallback(() => {
    setShowAutoNext(false);
  }, []);

  const handleAutoNextPlayNow = useCallback(() => {
    setShowAutoNext(false);
    setPlaying(true);
    goToNext();
  }, [goToNext, setPlaying]);

  const handlePlayerError = useCallback(
    (_err: Error) => {
      if (!ENABLE_SOURCE_AUTO_FALLBACK) return;

      const currentUrl = currentSource?.url;
      if (currentUrl) {
        setFailedSourceUrls((prev) => new Set([...prev, currentUrl]));
      }

      const nextIdx = sources.findIndex(
        (s) => !failedSourceUrls.has(s.url) && s.url !== currentUrl
      );
      const nextSource = nextIdx >= 0 ? sources[nextIdx] : null;
      if (nextSource) {
        const label = (() => {
          try {
            const hostname = new URL(nextSource.url).hostname.replace(/^www\./, '');
            return hostname.split('.')[0];
          } catch {
            return `Server ${nextIdx + 1}`;
          }
        })();
        selectSource(nextSource);
        setSwitchedServerNotice(`Switched server: ${label}`);
        setTimeout(() => setSwitchedServerNotice(null), 3000);
        return;
      }
    },
    [sources, currentSource, selectSource, failedSourceUrls, ENABLE_SOURCE_AUTO_FALLBACK]
  );

  const checkPrefetch = useCallback(() => {
    if (!autoPlayNext || nextEpisode == null) return;
    const t = currentTimeRef.current;
    const d = durationRef.current;
    if (t <= 0 || d <= 0) return;
    if (t / d < 0.7) return;
    if (prefetchedNextRef.current === nextEpisode) return;

    const nextKey = ['episodeSources', 'anilist', animeIdNum, nextEpisode, audioMode];
    queryClient.prefetchQuery({
      queryKey: nextKey,
      queryFn: async () => {
        const { data } = await api.get<{
          success: boolean;
          data: StreamSource[];
        }>(`/api/anime/anilist/${animeIdNum}/episodes/${nextEpisode}/sources`, {
          params: { audio: audioMode },
        });
        return data.data ?? [];
      },
      staleTime: 20 * 1000,
      gcTime: 20 * 1000,
      retry: 1,
    });
    prefetchedNextRef.current = nextEpisode;
  }, [autoPlayNext, nextEpisode, animeIdNum, queryClient, audioMode]);

  useEffect(() => {
    if (!showAutoNext) return;
    if (secondsRemaining <= 0) {
      setShowAutoNext(false);
      setPlaying(true);
      goToNext();
      return;
    }
    const timer = setTimeout(() => {
      setSecondsRemaining((s) => s - 1);
    }, 1000);
    return () => clearTimeout(timer);
  }, [showAutoNext, secondsRemaining, goToNext, setPlaying]);

  useEffect(() => {
    if (!showAutoNext) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleAutoNextCancel();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [showAutoNext, handleAutoNextCancel]);

  useEffect(() => {
    if (!resumeOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [resumeOpen]);

  const { data: mapping } = useProviderMapping(animeIdNum);
  const providerId = mapping?.providerId ?? null;
  const { data: animeInfo } = useAnimeInfo(providerId);
  const providerCount = animeInfo?.episodesList?.length ?? 0;
  const fallbackTotal = epCount ?? (providerCount > 0 ? providerCount : 0);
  const allEpisodeNumbers = useMemo(
    () => Array.from({ length: fallbackTotal }, (_, i) => i + 1),
    [fallbackTotal]
  );

  const chunks = useMemo(() => {
    const result: { start: number; end: number }[] = [];
    for (let i = 0; i < allEpisodeNumbers.length; i += CHUNK_SIZE) {
      result.push({
        start: allEpisodeNumbers[i],
        end: Math.min(allEpisodeNumbers[i] + CHUNK_SIZE - 1, fallbackTotal),
      });
    }
    return result.length > 0 ? result : [{ start: 1, end: fallbackTotal }];
  }, [allEpisodeNumbers, fallbackTotal]);

  useEffect(() => {
    const idx = chunks.findIndex((c) => epNum >= c.start && epNum <= c.end);
    if (idx >= 0) setChunkIndex(idx);
  }, [epNum, chunks]);

  const visibleEpisodes = useMemo(() => {
    const c = chunks[chunkIndex] ?? chunks[0];
    return allEpisodeNumbers.filter((n) => n >= c.start && n <= c.end);
  }, [allEpisodeNumbers, chunks, chunkIndex]);

  const handleJumpGo = () => {
    const n = Number(jumpValue);
    if (Number.isFinite(n) && n >= 1 && n <= fallbackTotal) {
      navigate(`/watch/${anilistId}/${n}`);
      setJumpValue('');
    }
  };

  const addToWatchlist = async () => {
    if (!user) {
      navigate(`/login?from=${encodeURIComponent(`/watch/${anilistId}/${epNum}`)}`);
      return;
    }
    setSavingList('saving');
    try {
      await api.post('/api/user/watchlist', { animeId: animeIdNum, status: 'PLANNING' });
      setSavingList('saved');
    } catch {
      setSavingList('idle');
    }
  };

  const toggleCompleted = () => {
    if (!user) return;
    const isCompleted = history.history.data?.completed === true;
    history.save.mutate({
      position: isCompleted ? currentTimeRef.current : durationRef.current || currentTimeRef.current,
      completed: !isCompleted,
    });
  };

  const franchise: AniListMedia[] = useMemo(() => {
    const edges = anime.data?.relations?.edges ?? [];
    return edges
      .filter((e) =>
        ['PREQUEL', 'SEQUEL', 'SIDE_STORY', 'PARENT', 'ALTERNATIVE'].includes(
          e.relationType
        )
      )
      .map((e) => e.node)
      .filter((m): m is AniListMedia => m != null);
  }, [anime.data?.relations?.edges]);

  const recommendations: AniListMedia[] = useMemo(() => {
    const nodes = anime.data?.recommendations?.nodes ?? [];
    return nodes
      .map((n) => n.mediaRecommendation)
      .filter((m): m is AniListMedia => m != null);
  }, [anime.data?.recommendations?.nodes]);

  const isCompleted = history.history.data?.completed === true;
  const dubUnavailable = getDubUnavailable(error);

  if (isLoading) {
    return (
      <div className="kuro-container kuro-page" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: '60vh' }}>
        <div className="kuro-panel" style={{ padding: 40, textAlign: 'center', maxWidth: 420 }}>
          <div className="skeleton" style={{ width: 48, height: 48, borderRadius: '50%', margin: '0 auto 16px', border: '2px solid var(--kuro-border)', borderTopColor: 'var(--kuro-accent)' }} />
          <p className="kuro-page-copy" style={{ margin: 0 }}>Loading stream…</p>
        </div>
      </div>
    );
  }

  if (error || sources.length === 0) {
    return (
      <div className="kuro-container kuro-page" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: '60vh' }}>
        <div className="kuro-panel" style={{ padding: 32, textAlign: 'center', maxWidth: 420 }}>
          <h2 style={{ margin: '0 0 12px 0', color: '#fff', fontSize: 20 }}>Unable to Load Stream</h2>
          {dubUnavailable ? (
            <div style={{ margin: '0 0 24px 0' }}>
              <DubUnavailableNotice
                availableAudio={dubUnavailable.availableAudio}
                onWatchSub={() => setAudioModePersisted('sub')}
              />
            </div>
          ) : (
            <p className="kuro-page-copy" style={{ margin: '0 0 24px 0' }}>
              {error
                ? 'Something went wrong while fetching this episode.'
                : 'No playable sources found for this episode.'}
            </p>
          )}
          <div style={{ display: 'flex', gap: 8, justifyContent: 'center' }}>
            <button
              type="button"
              className="kuro-button kuro-button-primary"
              onClick={() => void refetch()}
            >
              Retry
            </button>
            <Link to="/anime" className="kuro-button">
              Back to Home
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const title =
    anime.data?.title?.english ?? anime.data?.title?.romaji ?? anime.data?.title?.userPreferred ?? 'Unknown';
  const coverImg = anime.data?.coverImage?.large ?? anime.data?.coverImage?.medium;

  return (
    <div className={`kuro-watch-shell ${isCompact ? 'kuro-watch-shell-compact' : ''}`}>
      {isCompact ? (
        <>
          {/* Mobile: single column, player first */}
          <main className="kuro-watch-main">
            {/* Player frame - full width 16:9 */}
            <div className="kuro-player-frame kuro-player-frame-mobile">
              <PlayerErrorBoundary onReset={() => void refetch()}>
                <Suspense
                  fallback={
                    <div className="kuro-player-frame-skeleton">
                      <div className="skeleton" style={{ width: '100%', height: '56%', margin: 'auto' }} />
                    </div>
                  }
                >
                  <VideoPlayer
                    source={currentSource}
                    onSourceExpired={() => {
                      setSources([]);
                      void refetch();
                    }}
                    initialTime={initialTimeForEpisode}
                    preferredSubtitleLang={user?.preferences?.subtitleLang ?? 'en'}
                    onEnded={handleEnded}
                    onPause={() => {
                      if (user && currentTimeRef.current > 0) {
                        history.save.mutate({
                          position: currentTimeRef.current,
                          completed: durationRef.current > 0 && currentTimeRef.current / durationRef.current >= 0.9,
                        });
                      }
                    }}
                    onTimeUpdate={(ct, dur) => {
                      currentTimeRef.current = ct;
                      durationRef.current = dur;
                      checkPrefetch();
                    }}
                    onError={handlePlayerError}
                  />
                </Suspense>
              </PlayerErrorBoundary>
              <AutoNextOverlay
                visible={showAutoNext && nextEpisode != null}
                secondsRemaining={secondsRemaining}
                nextEpisodeTitle={nextEpisodeTitle}
                nextEpisodeNumber={nextEpisode}
                onPlayNow={handleAutoNextPlayNow}
                onCancel={handleAutoNextCancel}
              />
            </div>

            {/* Switched server notice */}
            {switchedServerNotice && (
              <div className="kuro-chip-row" style={{ marginTop: 10, gap: 8, alignItems: 'center' }}>
                <span className="kuro-chip" style={{ background: 'rgba(34,211,238,.15)', color: '#22d3ee' }}>
                  {switchedServerNotice}
                </span>
              </div>
            )}

            {/* Compact control row - horizontal scroll */}
            <section className="kuro-watch-controls-row">
              <div className="kuro-watch-controls-inner">
                <button
                  type="button"
                  className={savingList !== 'idle' ? 'kuro-watch-control-pill is-active' : 'kuro-watch-control-pill'}
                  onClick={() => void addToWatchlist()}
                  disabled={savingList === 'saving'}
                >
                  <Plus size={14} /> {savingList === 'saved' ? 'In watchlist' : 'Add Bookmark'}
                </button>
                <Link
                  to={prevEpisode != null ? `/watch/${anilistId}/${prevEpisode}` : '#'}
                  className="kuro-watch-control-pill"
                  aria-disabled={prevEpisode == null}
                  onClick={(e) => prevEpisode == null && e.preventDefault()}
                >
                  <ChevronLeft size={14} /> Prev
                </Link>
                <Link
                  to={nextEpisode != null ? `/watch/${anilistId}/${nextEpisode}` : '#'}
                  className="kuro-watch-control-pill kuro-watch-control-pill-primary"
                  aria-disabled={nextEpisode == null}
                  onClick={(e) => nextEpisode == null && e.preventDefault()}
                >
                  Next <ChevronRight size={14} />
                </Link>
              </div>
            </section>

            {/* Next episode line */}
            {nextEpisode != null && (
              <div className="kuro-next-episode-line">
                <span className="kuro-next-episode-label">Next episode</span>
                <Link to={`/watch/${anilistId}/${nextEpisode}`} className="kuro-next-episode-link">
                  {nextEpisodeTitle ? `EP ${nextEpisode} · ${nextEpisodeTitle}` : `Episode ${nextEpisode}`}
                </Link>
              </div>
            )}

            {/* Source / Quality / Subtitle / Sub-Dub compact rows */}
            <section className="kuro-watch-selectors">
              <div className="kuro-selector-row">
                <SourceSelectorMobile
                  sources={sources}
                  currentSource={currentSource}
                  onSelect={selectSource}
                  onRetry={() => void refetch()}
                  failedSourceUrls={failedSourceUrls}
                />
              </div>
              <div className="kuro-selector-row">
                <QualitySelector />
              </div>
              <div className="kuro-selector-row">
                <SubtitleMenuMobile />
              </div>
              <div className="kuro-selector-row">
                <AudioModeToggle audioMode={audioMode} onSelect={setAudioModePersisted} />
              </div>
              <div className="kuro-selector-row">
                <button
                  type="button"
                  className={`kuro-watch-control-pill ${subDubOpen ? 'is-active' : ''}`}
                  onClick={() => setSubDubOpen((v) => !v)}
                  aria-expanded={subDubOpen}
                >
                  Audio <ChevronDown size={12} />
                </button>
              </div>
            </section>

            {/* Audio track bottom sheet */}
            {subDubOpen && (
              <div className="kuro-subdub-sheet" onClick={() => setSubDubOpen(false)}>
                <div className="kuro-subdub-sheet__panel" onClick={(e) => e.stopPropagation()}>
                  <button type="button" className="kuro-subdub-sheet__close" onClick={() => setSubDubOpen(false)}>
                    <X size={20} />
                  </button>
                  <h3>Audio</h3>
                  <div className="kuro-subdub-sheet__list">
                    {audioTracks.length > 0 ? (
                      audioTracks.map((track, index) => (
                        <button
                          key={`${index}-${track.lang}-${track.name}`}
                          type="button"
                          className={audioTrack === index ? 'kuro-subdub-sheet__item is-active' : 'kuro-subdub-sheet__item'}
                          onClick={() => { setAudioTrack(index); setSubDubOpen(false); }}
                        >
                          {track.label ?? track.name ?? track.lang ?? `Audio ${index + 1}`}
                        </button>
                      ))
                    ) : (
                      <button type="button" className="kuro-subdub-sheet__item" disabled>
                        No audio tracks available
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Anime info block */}
            <section className="kuro-watch-info">
              <div className="kuro-watch-info-inner">
                <div className="kuro-watch-info-poster">
                  {coverImg && <img src={coverImg} alt={title} loading="lazy" />}
                </div>
                <div className="kuro-watch-info-content">
                  <h1 className="kuro-watch-info-title">{title}</h1>
                  <div className="kuro-watch-info-badges">
                    {anime.data?.format && <span className="kuro-chip">{anime.data.format}</span>}
                    {anime.data?.status && <span className="kuro-chip">{anime.data.status.replace(/_/g, ' ')}</span>}
                    {anime.data?.episodes && <span className="kuro-chip">{anime.data.episodes} eps</span>}
                    {anime.data?.averageScore && (
                      <span className="kuro-chip" style={{ color: '#e9ddff' }}>★ {(anime.data.averageScore / 10).toFixed(1)}</span>
                    )}
                    {anime.data?.duration && <span className="kuro-chip">{anime.data.duration} min</span>}
                  </div>
                  <p
                    className={`kuro-watch-info-synopsis ${synopsisExpanded ? 'expanded' : ''}`}
                    style={{ maxHeight: synopsisExpanded ? 'none' : '4.5em', overflow: 'hidden' }}
                  >
                    {anime.data?.description ? clampDescription(cleanDescription(anime.data.description)) : 'No description available.'}
                  </p>
                  {anime.data?.description && (
                    <button
                      type="button"
                      className="kuro-watch-info-readmore"
                      onClick={() => setSynopsisExpanded((v) => !v)}
                    >
                      {synopsisExpanded ? 'Read less' : 'Read more'}
                    </button>
                  )}
                  <div className="kuro-watch-info-facts">
                    {anime.data?.season && <span><strong>Season:</strong> {anime.data.season} {anime.data.seasonYear}</span>}
                    {anime.data?.studios?.nodes?.[0] && <span><strong>Studio:</strong> {anime.data.studios.nodes[0].name}</span>}
                    {anime.data?.source && <span><strong>Source:</strong> {anime.data.source}</span>}
                  </div>
                </div>
              </div>
            </section>

            {/* Episodes grid */}
            <section className="kuro-watch-episodes">
              <div className="kuro-watch-episodes-head">
                <h2>Episodes</h2>
                <div className="kuro-watch-episodes-controls">
                  {chunks.length > 1 && (
                    <select
                      value={chunkIndex}
                      onChange={(e) => setChunkIndex(Number(e.target.value))}
                      className="kuro-watch-chunk-select"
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
                    value={jumpValue}
                    onChange={(e) => setJumpValue(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleJumpGo()}
                    className="kuro-watch-find-input"
                  />
                </div>
              </div>
              <div className="kuro-watch-episodes-grid">
                {visibleEpisodes.map((n) => {
                  const watched = n < epNum || (n === epNum && isCompleted);
                  return (
                    <button
                      key={n}
                      type="button"
                      className={`kuro-watch-episode-card ${n === epNum ? 'is-current' : ''} ${watched ? 'is-watched' : ''}`}
                      onClick={() => navigate(`/watch/${anilistId}/${n}`)}
                    >
                      <span className="kuro-watch-episode-number">EP {n}</span>
                      {watched && <span className="kuro-watch-episode-watched">✓</span>}
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Recommendations */}
            {recommendations.length > 0 && (
              <AnimeRail title="More Like This" items={recommendations} eyebrow="RECOMMENDED" />
            )}
          </main>
        </>
      ) : (
        <>
          {/* Desktop: two-column layout (existing) */}
          <div className="kuro-watch-grid">
            {/* Main column */}
            <div>
              <div className="kuro-player-frame">
                <PlayerErrorBoundary onReset={() => void refetch()}>
                  <Suspense
                    fallback={
                      <div className="kuro-player-frame-skeleton">
                        <div className="skeleton" style={{ width: '100%', height: '56%', margin: 'auto' }} />
                      </div>
                    }
                  >
                    <VideoPlayer
                      source={currentSource}
                      onSourceExpired={() => {
                      setSources([]);
                      void refetch();
                    }}
                      initialTime={initialTimeForEpisode}
                      preferredSubtitleLang={user?.preferences?.subtitleLang ?? 'en'}
                      onEnded={handleEnded}
                      onPause={() => {
                        if (user && currentTimeRef.current > 0) {
                          history.save.mutate({
                            position: currentTimeRef.current,
                            completed: durationRef.current > 0 && currentTimeRef.current / durationRef.current >= 0.9,
                          });
                        }
                      }}
                      onTimeUpdate={(ct, dur) => {
                        currentTimeRef.current = ct;
                        durationRef.current = dur;
                        checkPrefetch();
                      }}
                      onError={handlePlayerError}
                    />
                  </Suspense>
                </PlayerErrorBoundary>
                <AutoNextOverlay
                  visible={showAutoNext && nextEpisode != null}
                  secondsRemaining={secondsRemaining}
                  nextEpisodeTitle={nextEpisodeTitle}
                  nextEpisodeNumber={nextEpisode}
                  onPlayNow={handleAutoNextPlayNow}
                  onCancel={handleAutoNextCancel}
                />
              </div>

              {switchedServerNotice && (
                <div className="kuro-chip-row" style={{ marginTop: 10, gap: 8, alignItems: 'center' }}>
                  <span className="kuro-chip" style={{ background: 'rgba(34,211,238,.15)', color: '#22d3ee' }}>
                    {switchedServerNotice}
                  </span>
                </div>
              )}

              <section className="watch-controls">
                <div className="watch-controls-row">
                  <QualitySelector />
                  <SubtitleMenu />
                </div>
              </section>

              <section className="kuro-section" style={{ marginTop: 20 }}>
                <div className="kuro-page-head">
                  <div className="kuro-eyebrow">NOW PLAYING</div>
                  <h1 className="kuro-page-title">
                    {title} <span style={{ fontWeight: 400, fontSize: 14, color: 'var(--kuro-muted)' }}>· Episode {epNum}</span>
                  </h1>
                </div>

                <div className="kuro-watch-actions">
                  <div className="kuro-watch-action-group">
                    <button
                      type="button"
                      className={mine === 'LIKE' ? 'kuro-watch-action is-active' : 'kuro-watch-action'}
                      onClick={() => setReaction.mutate(mine === 'LIKE' ? null : 'LIKE')}
                      title="Like"
                    >
                      <ThumbsUp size={14} /> {reactions.data?.likes ?? 0}
                    </button>
                    <button
                      type="button"
                      className={mine === 'DISLIKE' ? 'kuro-watch-action is-active' : 'kuro-watch-action'}
                      onClick={() => setReaction.mutate(mine === 'DISLIKE' ? null : 'DISLIKE')}
                      title="Dislike"
                    >
                      <ThumbsDown size={14} /> {reactions.data?.dislikes ?? 0}
                    </button>
                  </div>

                  <button
                    type="button"
                    className={sourcesOpen ? 'kuro-watch-action is-active' : 'kuro-watch-action'}
                    onClick={() => setSourcesOpen((v) => !v)}
                  >
                    <ServerIcon size={14} /> Server
                  </button>

                  <AudioModeToggle audioMode={audioMode} onSelect={setAudioModePersisted} />

                  <button
                    type="button"
                    className={savingList !== 'idle' ? 'kuro-watch-action is-active' : 'kuro-watch-action'}
                    onClick={() => void addToWatchlist()}
                    disabled={savingList === 'saving'}
                  >
                    {savingList === 'saved' ? <BookmarkCheck size={14} /> : <Bookmark size={14} />}
                    {savingList === 'saved' ? 'In your watchlist' : 'Watchlist'}
                  </button>

                  {user && (
                    <button
                      type="button"
                      className={isCompleted ? 'kuro-watch-action is-active' : 'kuro-watch-action'}
                      onClick={toggleCompleted}
                    >
                      <CheckCircle2 size={14} /> {isCompleted ? 'Completed' : 'Mark completed'}
                    </button>
                  )}

                  <button
                    type="button"
                    className={detailsOpen ? 'kuro-watch-action is-active' : 'kuro-watch-action'}
                    onClick={() => setDetailsOpen((v) => !v)}
                  >
                    <Info size={14} /> Details
                  </button>
                </div>

                {sourcesOpen && (
                  <div className="watch-sources-details" style={{ marginTop: 8 }}>
                    <SourceSelector onRetry={() => refetch()} />
                  </div>
                )}

                {anime.data?.description && (
                  <p className="kuro-page-copy" style={{ marginTop: 10, fontSize: 13 }}>
                    {cleanDescription(anime.data.description)}
                  </p>
                )}

                {detailsOpen && anime.data && (
                  <div className="kuro-chip-row">
                    <span className="kuro-chip">{anime.data.format}</span>
                    <span className="kuro-chip">{anime.data.status.replace(/_/g, ' ')}</span>
                    {anime.data.season && (
                      <span className="kuro-chip">{anime.data.season} {anime.data.seasonYear}</span>
                    )}
                    {anime.data.studios?.nodes?.[0] && (
                      <span className="kuro-chip">{anime.data.studios.nodes[0].name}</span>
                    )}
                    {anime.data.averageScore ? (
                      <span className="kuro-chip">★ {(anime.data.averageScore / 10).toFixed(1)}</span>
                    ) : null}
                  </div>
                )}
              </section>

              {/* Jump to episode */}
              <div className="kuro-jump-panel">
                <div className="kuro-jump-panel-head">
                  <h3>Jump to Episode</h3>
                  <div className="kuro-jump-panel-find">
                    {chunks.length > 1 && (
                      <select
                        value={chunkIndex}
                        onChange={(e) => setChunkIndex(Number(e.target.value))}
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
                      placeholder="Find number"
                      value={jumpValue}
                      onChange={(e) => setJumpValue(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && handleJumpGo()}
                    />
                    <button type="button" onClick={handleJumpGo}>
                      Go
                    </button>
                  </div>
                </div>
                <div className="kuro-jump-grid">
                  {visibleEpisodes.map((n) => (
                    <button
                      key={n}
                      type="button"
                      className={n === epNum ? 'kuro-jump-cell is-current' : 'kuro-jump-cell'}
                      onClick={() => navigate(`/watch/${anilistId}/${n}`)}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </div>

              {/* Horizontal episode strip */}
              <section className="kuro-section">
                <div className="kuro-section-head">
                  <div>
                    <div className="kuro-eyebrow">EPISODES</div>
                    <h2>{fallbackTotal} total</h2>
                  </div>
                </div>
                <div className="kuro-episode-strip-track">
                  {visibleEpisodes.map((n) => {
                    const isWatched = n === epNum && isCompleted;
                    const cls =
                      n === epNum
                        ? 'kuro-episode-strip-card is-current' +
                          (isWatched ? ' is-watched' : '')
                        : 'kuro-episode-strip-card';
                    return (
                      <button
                        key={n}
                        type="button"
                        className={cls}
                        onClick={() => navigate(`/watch/${anilistId}/${n}`)}
                      >
                        <div className="kuro-episode-strip-thumb">
                          {coverImg && (
                            <img
                              src={coverImg}
                              alt={`Episode ${n}`}
                              loading="lazy"
                            />
                          )}
                          <div className="kuro-card-scrim" />
                          <span className="kuro-episode-strip-badge">EP {n}</span>
                          <div className="kuro-episode-strip-play">▶</div>
                        </div>
                        <div className="kuro-episode-strip-label">Episode {n}</div>
                      </button>
                    );
                  })}
                </div>
              </section>

              {franchise.length > 0 && (
                <AnimeRail title="Related" items={franchise} eyebrow="FRANCHISE" />
              )}

              {recommendations.length > 0 && (
                <AnimeRail title="More Like This" items={recommendations} eyebrow="RECOMMENDED" />
              )}
            </div>

            {/* Sidebar: Now Playing (desktop only) */}
            <aside className="kuro-nowplaying">
              <div className="kuro-nowplaying-label">Now Playing</div>
              <div className="kuro-nowplaying-ep">
                {epNum}
                <span>of {fallbackTotal}</span>
              </div>
              <div className="kuro-nowplaying-nav">
                <Link
                  to={prevEpisode != null ? `/watch/${anilistId}/${prevEpisode}` : '#'}
                  className="kuro-button"
                  aria-disabled={prevEpisode == null}
                  onClick={(e) => prevEpisode == null && e.preventDefault()}
                >
                  <ChevronLeft size={15} /> Prev EP
                </Link>
                <Link
                  to={nextEpisode != null ? `/watch/${anilistId}/${nextEpisode}` : '#'}
                  className="kuro-button kuro-button-primary"
                  aria-disabled={nextEpisode == null}
                  onClick={(e) => nextEpisode == null && e.preventDefault()}
                >
                  Next EP <ChevronRight size={15} />
                </Link>
              </div>
              <div className="kuro-nowplaying-jump">
                <input
                  type="number"
                  placeholder={String(epNum)}
                  value={jumpValue}
                  onChange={(e) => setJumpValue(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleJumpGo()}
                />
                <button type="button" onClick={handleJumpGo}>
                  GO
                </button>
              </div>
            </aside>
          </div>
        </>
      )}

      {/* Bottom sheets (shared) */}
      {episodesSheetOpen && (
        <div className="kuro-bottom-sheet" onClick={() => setEpisodesSheetOpen(false)}>
          <div className="kuro-bottom-sheet__panel" onClick={(e) => e.stopPropagation()}>
            <div className="kuro-bottom-sheet__handle"></div>
            <h3>Episodes</h3>
            <p>Select an episode to play</p>
            <div className="kuro-bottom-sheet__list">
              {allEpisodeNumbers.map((n) => (
                <button
                  key={n}
                  type="button"
                  className={`kuro-episode-row${n === epNum ? ' is-current' : ''}`}
                  onClick={() => {
                    setEpisodesSheetOpen(false);
                    navigate(`/watch/${anilistId}/${n}`);
                  }}
                >
                  <div className="kuro-episode-thumb">
                    {coverImg && <img src={coverImg} alt={`Episode ${n}`} loading="lazy" />}
                  </div>
                  <div className="kuro-episode-info">
                    <div className="kuro-episode-title">Episode {n}</div>
                    <div className="kuro-episode-sub">{anime.data?.title.userPreferred ?? 'Episode ' + n}</div>
                  </div>
                  <div className="kuro-episode-num">{n}</div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      <ResumePrompt
        open={resumeOpen}
        currentTime={initialTimeForEpisode}
        onResume={() => {
          setResumeOpen(false);
          setPlaying(true);
        }}
        onRestart={() => {
          setInitialTimeForEpisode(0);
          setCurrentTime(0);
          setResumeOpen(false);
          history.save.mutate({ position: 0, completed: false });
          setPlaying(true);
        }}
        onDismiss={() => setResumeOpen(false)}
      />
    </div>
  );
}

// Mobile Source Selector - horizontal chips
function SourceSelectorMobile({
  sources,
  currentSource,
  onSelect,
  onRetry,
  failedSourceUrls,
}: {
  sources: StreamSource[];
  currentSource: StreamSource | null;
  onSelect: (s: StreamSource) => void;
  onRetry: () => void;
  failedSourceUrls: Set<string>;
}) {
  function sourceLabel(source: StreamSource, index: number): string {
    if (source.sourceLabel) return source.sourceLabel;
    try {
      const hostname = new URL(source.url).hostname;
      const cleaned = hostname.replace(/^www\./, '');
      const firstSegment = cleaned.split('.')[0];
      return firstSegment.charAt(0).toUpperCase() + firstSegment.slice(1);
    } catch {
      return `Source ${index + 1}`;
    }
  }

  return (
    <div className="source-selector-mobile" role="radiogroup" aria-label="Source">
      {sources.length > 0 ? (
        sources.map((s, i) => {
          const isActive = currentSource?.url === s.url;
          const isFailed = failedSourceUrls.has(s.url);
          return (
            <button
              key={s.url}
              type="button"
              role="radio"
              aria-checked={isActive}
              className={`source-chip ${isActive ? 'is-active' : ''} ${isFailed ? 'is-failed' : ''}`}
              onClick={() => !isFailed && onSelect(s)}
              disabled={isFailed}
            >
              {sourceLabel(s, i)}
              <span className="source-chip-quality">{s.quality}</span>
              {isFailed && <span className="source-chip-failed">Failed</span>}
            </button>
          );
        })
      ) : (
        <span className="source-selector-empty">No sources available</span>
      )}
      <button type="button" className="source-retry-btn" onClick={onRetry}>
        Retry
      </button>
    </div>
  );
}

// Mobile Subtitle Menu - compact trigger + bottom sheet
function SubtitleMenuMobile() {
  const {
    subtitles,
    currentSubtitle,
    subtitleOffset,
    subtitleStyle,
    audioTracks,
    audioTrack,
  } = usePlayerStore(
    useShallow((state) => ({
      subtitles: state.subtitles,
      currentSubtitle: state.currentSubtitle,
      subtitleOffset: state.subtitleOffset,
      subtitleStyle: state.subtitleStyle,
      audioTracks: state.audioTracks,
      audioTrack: state.audioTrack,
    }))
  );
  const selectSubtitle = usePlayerStore((s) => s.selectSubtitle);
  const setSubtitleOffset = usePlayerStore((s) => s.setSubtitleOffset);
  const setSubtitleStyle = usePlayerStore((s) => s.setSubtitleStyle);
  const setAudioTrack = usePlayerStore((s) => s.setAudioTrack);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [open]);

  return (
    <div className="subtitle-menu-mobile" ref={ref}>
      <button
        type="button"
        className="subtitle-menu-mobile-trigger"
        onClick={() => setOpen((o) => !o)}
        disabled={subtitles.length === 0 && audioTracks.length === 0}
        aria-expanded={open}
      >
        <span>Subs</span>
        <span className="subtitle-menu-current">
          {currentSubtitle ? currentSubtitle.label : 'Off'}
        </span>
      </button>
      {open && (
        <div className="subtitle-menu-mobile-panel">
          <section>
            <div className="subtitle-section-title">Subtitles</div>
            <button
              type="button"
              role="menuitemradio"
              aria-checked={!currentSubtitle}
              className={!currentSubtitle ? 'subtitle-row is-active' : 'subtitle-row'}
              onClick={() => { selectSubtitle(null); setOpen(false); }}
            >
              Off
            </button>
            {subtitles.map((t) => (
              <button
                key={t.url}
                type="button"
                role="menuitemradio"
                aria-checked={currentSubtitle?.url === t.url}
                className={currentSubtitle?.url === t.url ? 'subtitle-row is-active' : 'subtitle-row'}
                onClick={() => { selectSubtitle(t); setOpen(false); }}
              >
                {t.label}
              </button>
            ))}
          </section>

          {audioTracks.length > 0 && (
            <section>
              <div className="subtitle-section-title">Audio</div>
              {audioTracks.map((track, index) => (
                <button
                  key={`audio-${index}`}
                  type="button"
                  role="menuitemradio"
                  aria-checked={audioTrack === index}
                  className={audioTrack === index ? 'subtitle-row is-active' : 'subtitle-row'}
                  onClick={() => { setAudioTrack(index); setOpen(false); }}
                >
                  {track.label ?? track.name ?? track.lang ?? `Audio ${index + 1}`}
                </button>
              ))}
            </section>
          )}

          {currentSubtitle && (
            <section>
              <div className="subtitle-section-title">Offset</div>
              <input
                aria-label="Subtitle offset"
                type="range"
                min="-5"
                max="5"
                step="0.25"
                value={subtitleOffset}
                onChange={(e) => setSubtitleOffset(Number(e.target.value))}
              />
              <span className="subtitle-offset-value">{subtitleOffset.toFixed(2)}s</span>
            </section>
          )}

          <section>
            <div className="subtitle-section-title">Style</div>
            {(['default', 'large', 'high-contrast'] as const).map((style) => (
              <button
                key={style}
                type="button"
                className={subtitleStyle === style ? 'subtitle-row is-active' : 'subtitle-row'}
                onClick={() => { setSubtitleStyle(style); setOpen(false); }}
              >
                {style.replace('-', ' ')}
              </button>
            ))}
          </section>
        </div>
      )}
    </div>
  );
}
