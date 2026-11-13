import { useParams, Link } from 'react-router-dom';
import { useCallback, useEffect, useRef, useState, lazy } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../services/api';
import { usePlayerStore } from '../store/usePlayerStore';
import { useAnimeDetail } from '../hooks/useAnime';
import { useEpisodeNavigation } from '../hooks/useEpisodeNavigation';
import { useAuth } from '../hooks/useAuth';
import { useWatchHistory } from '../hooks/useWatchHistory';
import { EpisodeRail } from '../components/watch/EpisodeRail';
import { QualitySelector } from '../components/watch/QualitySelector';
import { SourceSelector } from '../components/watch/SourceSelector';
import { SubtitleMenu } from '../components/watch/SubtitleMenu';
import { ResumePrompt } from '../components/watch/ResumePrompt';
import { AutoNextOverlay } from '../components/watch/AutoNextOverlay';
import type { StreamSource } from '../types/streaming';

const VideoPlayer = lazy(() =>
  import('../components/player/VideoPlayer').then((module) => ({
    default: module.VideoPlayer,
  }))
);

function cleanDescription(s: string | null | undefined): string {
  if (!s) return '';
  return s.replace(/<br\s*\/?>/gi, ' ').replace(/\s+/g, ' ').trim();
}

export default function WatchPage() {
  const { anilistId, episode } = useParams<{
    anilistId: string;
    episode: string;
  }>();
  const epNum = Number(episode);
  const animeIdNum = anilistId ? Number(anilistId) : 0;

  const {
    setSources,
    setPlaying,
    currentSource,
    currentTime,
    duration,
    setCurrentTime,
  } = usePlayerStore();

  const [sources, setSourcesState] = useState<StreamSource[]>([]);
  const [levels, setLevels] = useState<{ height: number; bitrate: number }[]>(
    []
  );

  const anime = useAnimeDetail(animeIdNum);
  const epCount = anime.data?.episodes ?? null;

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['episodeSources', 'anilist', animeIdNum, epNum],
    queryFn: async () => {
      const { data } = await api.get<{
        success: boolean;
        data: StreamSource[];
      }>(`/api/anime/anilist/${animeIdNum}/episodes/${epNum}/sources`);
      return data.data ?? [];
    },
    enabled: !!anilistId && !!epNum && animeIdNum > 0,
    retry: 1,
  });

  // Clear sources immediately on episode change so the old video doesn't flash.
  useEffect(() => {
    setSources([]);
    setSourcesState([]);
  }, [animeIdNum, epNum, setSources]);

  // Populate the store once sources arrive.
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

  const [resumeOpen, setResumeOpen] = useState(false);
  const [resumeHandled, setResumeHandled] = useState(false);
  const [initialTimeForEpisode, setInitialTimeForEpisode] = useState(0);

  // Capture resume position from history when it loads — before we clear sources.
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

  // Reset everything on episode change.
  useEffect(() => {
    setResumeOpen(false);
    setResumeHandled(false);
    setInitialTimeForEpisode(0);
    setShowAutoNext(false);
  }, [animeIdNum, epNum]);

  // ---- Watch history: throttled save ----
  const lastSavedPositionRef = useRef(0);
  useEffect(() => {
    if (!user) return;
    if (currentTime <= 0 || duration <= 0) return;
    if (Math.abs(currentTime - lastSavedPositionRef.current) < 10) return;

    const timer = window.setTimeout(() => {
      lastSavedPositionRef.current = currentTime;
      history.save.mutate({
        position: currentTime,
        completed: currentTime / duration >= 0.9,
      });
    }, 15000);
    return () => window.clearTimeout(timer);
  }, [currentTime, duration, user, animeIdNum, epNum, history.save]);

  // ---- Save final position on unmount ----
  const latestRef = useRef({ currentTime: 0, duration: 0, epNum: 0 });
  useEffect(() => {
    latestRef.current = { currentTime, duration, epNum };
  }, [currentTime, duration, epNum]);

  useEffect(() => {
    return () => {
      const { currentTime: t, duration: d } = latestRef.current;
      if (!user || t <= 0 || d <= 0) return;
      void history.save.mutate({
        position: t,
        completed: t / d >= 0.9,
      });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleEnded = useCallback(() => {
    if (user && currentTime > 0) {
      history.save.mutate({ position: currentTime, completed: true });
    }
    if (!autoPlayNext || nextEpisode == null) return;
    setShowAutoNext(true);
    setSecondsRemaining(10);
  }, [autoPlayNext, nextEpisode, user, currentTime, history.save]);

  const handleAutoNextCancel = useCallback(() => {
    setShowAutoNext(false);
  }, []);

  const handleAutoNextPlayNow = useCallback(() => {
    setShowAutoNext(false);
    setPlaying(true);
    goToNext();
  }, [goToNext, setPlaying]);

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

  // ---- Body scroll lock while ResumePrompt is open ----
  useEffect(() => {
    if (!resumeOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [resumeOpen]);

  // ---- Loading ----
  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-black">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-4 border-indigo-500 border-t-transparent mx-auto mb-4"></div>
          <p className="text-gray-400">Loading stream...</p>
        </div>
      </div>
    );
  }

  // ---- Error / empty ----
  if (error || sources.length === 0) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4 bg-black">
        <div className="card p-8 text-center max-w-md">
          <h2 className="text-xl font-semibold mb-2">Unable to Load Stream</h2>
          <p className="text-gray-400 mb-6">
            {error
              ? 'Something went wrong while fetching this episode.'
              : 'No playable sources found for this episode.'}
          </p>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'center' }}>
            <button
              type="button"
              className="btn-primary"
              onClick={() => void refetch()}
            >
              Retry
            </button>
            <Link to="/" className="btn-secondary">
              Back to Home
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="kuro-watch-shell">
      <div>
        <div className="kuro-player-frame">
          <VideoPlayer
            source={currentSource}
            initialTime={initialTimeForEpisode}
            preferredSubtitleLang={user?.preferences?.subtitleLang ?? 'en'}
            onEnded={handleEnded}
            onPause={() => {
              if (user && currentTime > 0) {
                history.save.mutate({
                  position: currentTime,
                  completed: duration > 0 && currentTime / duration >= 0.9,
                });
              }
            }}
            onTimeUpdate={(time) => setCurrentTime(time)}
            onLevelsChange={setLevels}
          />
          <AutoNextOverlay
            visible={showAutoNext && nextEpisode != null}
            secondsRemaining={secondsRemaining}
            nextEpisodeTitle={nextEpisodeTitle}
            nextEpisodeNumber={nextEpisode}
            onPlayNow={handleAutoNextPlayNow}
            onCancel={handleAutoNextCancel}
          />
        </div>
        <section className="watch-controls">
          <div className="watch-controls-row">
            <QualitySelector availableLevels={levels} />
            <SubtitleMenu />
          </div>
          <details className="watch-sources-details">
            <summary>Sources</summary>
            <SourceSelector onRetry={() => refetch()} />
          </details>
        </section>
        <section className="kuro-section">
          <h1 className="text-2xl font-bold text-white">
            {anime.isLoading
              ? 'Loading…'
              : anime.data?.title?.userPreferred ??
                anime.data?.title?.romaji ??
                'Unknown'}
          </h1>
          <p className="text-muted text-sm">Episode {epNum}</p>
          {anime.data?.description && (
            <p className="text-sm leading-relaxed text-gray-300">
              {cleanDescription(anime.data.description)}
            </p>
          )}
          <div className="watch-episode-meta">
            {prevEpisode != null && (
              <Link
                to={`/watch/${anilistId}/${prevEpisode}`}
                className="watch-episode-prev"
              >
                <span className="label">Previous Episode</span>
                <span className="title">Episode {prevEpisode}</span>
              </Link>
            )}
            {nextEpisode != null && (
              <Link
                to={`/watch/${anilistId}/${nextEpisode}`}
                className="watch-episode-next"
              >
                <span className="label">Next Episode</span>
                <span className="title">Episode {nextEpisode}</span>
              </Link>
            )}
          </div>
        </section>
      </div>
      <EpisodeRail
        anilistId={anilistId ?? ''}
        currentEpisode={epNum}
        totalEpisodes={epCount}
      />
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