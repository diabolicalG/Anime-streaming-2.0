import { useCallback, useEffect, useRef, useState } from 'react';
import { Play, Pause, Volume2, VolumeX, Maximize, Minimize, Expand, SkipBack, SkipForward, Lock } from 'lucide-react';
import { useHls } from '../player/useHls';
import type { SubtitleTrack } from '../../types/moviebox';

interface MovieBoxPlayerProps {
  streamUrl: string | null;
  title: string;
  cover?: string | null;
  onReady?: (player: HTMLVideoElement) => void;
  onError?: (error: Error) => void;
  onEnded?: () => void;
  initialTime?: number;
  cookie?: string;
  referer?: string;
  headers?: Record<string, string>;
  qualityList?: string[];
  subtitles?: SubtitleTrack[];
  /** Overrides .m3u8 URL sniffing when the caller knows the stream kind. */
  isHls?: boolean;
}

const ICON_SIZE = 18;

export function MovieBoxPlayer({
  streamUrl,
  title,
  cover,
  onReady,
  onError,
  onEnded,
  initialTime = 0,
  cookie,
  referer,
  headers,
  qualityList,
  subtitles,
  isHls: isHlsProp,
}: MovieBoxPlayerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [videoEl, setVideoEl] = useState<HTMLVideoElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [isMuted, setIsMuted] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [savedVolume, setSavedVolume] = useState(0.8);
  const [currentTime, setCurrentTimeState] = useState(0);
  const [duration, setDurationState] = useState(0);
  const [selectedQuality, setSelectedQuality] = useState<string | null>(null);

  const isHls = isHlsProp ?? Boolean(streamUrl && /\.m3u8(?:[?#]|$)/i.test(streamUrl));
  // Browsers forbid setting Cookie/Referer via fetch/XHR — those headers are
  // applied server-side by the /api/stream proxy (see backend proxiedUrl).
  // Strip them here so we never rely on headers the browser will drop.
  const combinedHeaders: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers ?? {})) {
    const lower = key.toLowerCase();
    if (lower === 'cookie' || lower === 'referer' || lower === 'referrer') continue;
    combinedHeaders[key] = value;
  }
  void cookie;
  const { error: hlsError, levels, setLevel } = useHls(videoEl, streamUrl && isHls ? streamUrl : null, {
    referrer: referer,
    headers: Object.keys(combinedHeaders).length > 0 ? combinedHeaders : undefined,
    isM3U8: isHls,
  });

  const callbacksRef = useRef({ onReady, onError, onEnded, initialTime });
  callbacksRef.current = { onReady, onError, onEnded, initialTime };

  const setVideoRef = useCallback(
    (node: HTMLVideoElement | null) => {
      videoRef.current = node;
      setVideoEl(node);
      if (!node) {
        setCurrentTimeState(0);
        setDurationState(0);
      }
    },
    [],
  );

  const progressPercent = duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;

  const controlsHideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const resetControlsTimer = useCallback(() => {
    if (controlsHideTimer.current) clearTimeout(controlsHideTimer.current);
    setControlsVisible(true);
    controlsHideTimer.current = setTimeout(() => setControlsVisible(false), 3000);
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    container.addEventListener('mousemove', resetControlsTimer);
    container.addEventListener('mouseleave', resetControlsTimer);
    return () => {
      container.removeEventListener('mousemove', resetControlsTimer);
      container.removeEventListener('mouseleave', resetControlsTimer);
      if (controlsHideTimer.current) clearTimeout(controlsHideTimer.current);
    };
  }, [resetControlsTimer]);

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) v.play().catch(() => {});
    else v.pause();
  }, []);

  const seekTo = useCallback((fraction: number) => {
    const v = videoRef.current;
    if (!v || !v.duration) return;
    v.currentTime = Math.max(0, Math.min(v.duration, fraction * v.duration));
    setCurrentTimeState(v.currentTime);
  }, []);

  const seekBy = useCallback((delta: number) => {
    const v = videoRef.current;
    if (!v) return;
    v.currentTime = Math.max(0, Math.min(v.duration || Infinity, v.currentTime + delta));
    setCurrentTimeState(v.currentTime);
  }, []);

  const toggleFullscreen = useCallback(() => {
    const v = videoRef.current;
    const c = containerRef.current;
    if (!v || !c) return;
    try {
      if (!document.fullscreenElement) void c.requestFullscreen();
      else void document.exitFullscreen();
    } catch {
      /* ignore */
    }
  }, []);

  const togglePip = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    try {
      if (document.pictureInPictureElement) {
        void document.exitPictureInPicture();
      } else {
        void v.requestPictureInPicture().catch(() => {});
      }
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    const onChange = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  useEffect(() => {
    const v = videoEl;
    if (!v) return;

    const handleLoadedMetadata = () => {
      setDurationState(Number.isFinite(v.duration) ? v.duration : 0);
      const { initialTime: startTime } = callbacksRef.current;
      if (startTime > 0) {
        try { v.currentTime = Math.min(startTime, v.duration || startTime); } catch { /* ignore */ }
      }
    };

    const handlePlay = () => {
      setIsPlaying(true);
      callbacksRef.current.onReady?.(v);
    };
    const handlePause = () => setIsPlaying(false);
    const handleEnded = () => {
      setIsPlaying(false);
      callbacksRef.current.onEnded?.();
    };
    const handleError = () => {
      const err = v.error;
      callbacksRef.current.onError?.(new Error(err?.message || `MediaError code ${err?.code ?? 'unknown'}`));
    };
    const handleWaiting = () => setIsBuffering(true);
    const handlePlaying = () => setIsBuffering(false);
    const handleSeeking = () => setIsBuffering(true);
    const handleSeeked = () => {
      setIsBuffering(false);
      setCurrentTimeState(v.currentTime || 0);
    };
    const handleCanPlay = () => setIsBuffering(false);
    const handleLoadStart = () => setIsBuffering(true);
    const handleVolumeChange = () => setIsMuted(v.muted);
    const handleTimeUpdate = () => setCurrentTimeState(v.currentTime || 0);
    const handleDurationChange = () => setDurationState(Number.isFinite(v.duration) ? v.duration : 0);

    v.addEventListener('loadedmetadata', handleLoadedMetadata);
    v.addEventListener('durationchange', handleDurationChange);
    v.addEventListener('timeupdate', handleTimeUpdate);
    v.addEventListener('play', handlePlay);
    v.addEventListener('playing', handlePlaying);
    v.addEventListener('pause', handlePause);
    v.addEventListener('ended', handleEnded);
    v.addEventListener('error', handleError);
    v.addEventListener('waiting', handleWaiting);
    v.addEventListener('stalled', handleWaiting);
    v.addEventListener('seeking', handleSeeking);
    v.addEventListener('seeked', handleSeeked);
    v.addEventListener('canplay', handleCanPlay);
    v.addEventListener('loadstart', handleLoadStart);
    v.addEventListener('volumechange', handleVolumeChange);

    return () => {
      v.removeEventListener('loadedmetadata', handleLoadedMetadata);
      v.removeEventListener('durationchange', handleDurationChange);
      v.removeEventListener('timeupdate', handleTimeUpdate);
      v.removeEventListener('play', handlePlay);
      v.removeEventListener('playing', handlePlaying);
      v.removeEventListener('pause', handlePause);
      v.removeEventListener('ended', handleEnded);
      v.removeEventListener('error', handleError);
      v.removeEventListener('waiting', handleWaiting);
      v.removeEventListener('stalled', handleWaiting);
      v.removeEventListener('seeking', handleSeeking);
      v.removeEventListener('seeked', handleSeeked);
      v.removeEventListener('canplay', handleCanPlay);
      v.removeEventListener('loadstart', handleLoadStart);
      v.removeEventListener('volumechange', handleVolumeChange);
    };
  }, [videoEl]);

  useEffect(() => {
    if (hlsError) callbacksRef.current.onError?.(hlsError);
  }, [hlsError]);

  useEffect(() => {
    const v = videoEl;
    if (!v) return;
    v.muted = isMuted;
    v.volume = isMuted ? 0 : savedVolume;
  }, [videoEl, isMuted, savedVolume]);

  const nativeSubtitleTracks = subtitles?.filter((t) => t.url && !t.url.startsWith('hls:')) ?? [];

  return (
    <div
      ref={containerRef}
      className={`relative w-full aspect-video bg-black group`}
      onTouchStart={() => setControlsVisible((prev) => !prev)}
      aria-label={title}
    >
      {cover && (
        <div className="absolute inset-0 z-0 bg-gray-800">
          <img
            src={cover}
            alt=""
            className="w-full h-full object-cover opacity-40"
            loading="lazy"
          />
        </div>
      )}

      <video
        ref={setVideoRef}
        src={streamUrl && !isHls ? streamUrl : undefined}
        poster={cover || undefined}
        className="w-full h-full block"
        playsInline
        crossOrigin="anonymous"
        onClick={togglePlay}
        onDoubleClick={toggleFullscreen}
      >
        {nativeSubtitleTracks.map((track, idx) => (
          <track
            key={idx}
            kind="subtitles"
            src={track.url}
            srcLang={track.lang}
            label={track.label}
            default={track.default ?? false}
          />
        ))}
      </video>
      {!streamUrl && (
        <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-black/40">
          <Lock size={ICON_SIZE} fill="currentColor" />
          <p className="mt-3 text-sm text-gray-300">
            No stream available for this title.
          </p>
        </div>
      )}

      {!isPlaying && !isBuffering && streamUrl && (
        <button
          type="button"
          data-testid="central-play-button"
          onClick={(e) => {
            e.stopPropagation();
            void togglePlay();
          }}
          aria-label="Play"
          className="absolute left-1/2 top-1/2 z-30 flex h-24 w-24 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white/95 text-black shadow-2xl transition-opacity flex-col gap-1"
        >
          <Play size={ICON_SIZE} fill="currentColor" />
          <span className="text-[10px] font-semibold">Play</span>
        </button>
      )}

      {isBuffering && streamUrl && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/60">
          <div className="flex flex-col items-center gap-2">
            <div className="animate-spin rounded-full h-10 w-10 border-4 border-indigo-500 border-t-transparent" />
            <span className="text-sm text-white font-medium">Loading…</span>
          </div>
        </div>
      )}

      <div
        className={`absolute inset-x-0 bottom-0 z-30 px-4 pb-4 pt-2 ${
          controlsVisible || isBuffering || !streamUrl
            ? 'opacity-100 pointer-events-auto transition-opacity duration-300'
            : 'opacity-0 pointer-events-none transition-opacity duration-300'
        }`}
      >
        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/40 to-transparent pointer-events-none" />

        <div className="relative flex items-center gap-3 max-w-[1200px] mx-auto">
          <button
            type="button"
            disabled={!streamUrl}
            onClick={(e) => {
              e.stopPropagation();
              void togglePlay();
            }}
            aria-label={isPlaying ? 'Pause' : 'Play'}
            className={`flex h-9 w-9 items-center justify-center rounded-full bg-white/90 text-black hover:bg-white transition-colors ${
              !streamUrl ? 'opacity-50 cursor-not-allowed' : ''
            }`}
          >
            {isPlaying ? <Pause size={ICON_SIZE} fill="currentColor" /> : <Play size={ICON_SIZE} fill="currentColor" />}
          </button>

          <div className="relative flex-1 min-w-0">
            <input
              type="range"
              min="0"
              max={duration > 0 ? 100 : 100}
              value={progressPercent}
              disabled={!streamUrl}
              onChange={(evt) => seekTo(Number(evt.target.value) / 100)}
              className="w-full h-1 bg-gray-600 rounded-lg appearance-none cursor-pointer accent-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed"
            />
            <div className="absolute top-0 left-0 h-1 bg-indigo-500 rounded-lg pointer-events-none" style={{ width: `${progressPercent}%` }} />
          </div>

          <span className="text-xs text-gray-300 w-16 text-right tabular-nums">
            {currentTime > 0 ? `${Math.floor(currentTime / 60)}:${String(Math.floor(currentTime % 60)).padStart(2, '0')}` : '0:00'}
          </span>
          <span className="text-xs text-gray-500 w-16 text-right tabular-nums">
            {duration > 0 ? `-${Math.floor((duration - currentTime) / 60)}:${String(Math.floor((duration - currentTime) % 60)).padStart(2, '0')}` : '-0:00'}
          </span>

          <button
            type="button"
            disabled={!streamUrl}
            onClick={() => void seekBy(-10)}
            aria-label="Skip back 10 seconds"
            className={`flex h-7 w-7 items-center justify-center rounded bg-white/10 text-white hover:bg-white/20 transition-colors disabled:opacity-50 disabled:cursor-not-allowed`}
          >
            <SkipBack size={ICON_SIZE} fill="currentColor" />
          </button>
          <button
            type="button"
            disabled={!streamUrl}
            onClick={() => void seekBy(10)}
            aria-label="Skip forward 10 seconds"
            className={`flex h-7 w-7 items-center justify-center rounded bg-white/10 text-white hover:bg-white/20 transition-colors disabled:opacity-50 disabled:cursor-not-allowed`}
          >
            <SkipForward size={ICON_SIZE} fill="currentColor" />
          </button>

          <div className="relative">
            <button
              type="button"
              disabled={!streamUrl}
              onClick={(e) => {
                e.stopPropagation();
                setIsMuted((p) => !p);
              }}
              aria-label={isMuted ? 'Unmute' : 'Mute'}
              className={`flex h-7 w-7 items-center justify-center rounded bg-white/10 text-white hover:bg-white/20 transition-colors disabled:opacity-50 disabled:cursor-not-allowed`}
            >
              {isMuted ? <VolumeX size={ICON_SIZE} fill="currentColor" /> : <Volume2 size={ICON_SIZE} fill="currentColor" />}
            </button>
            <input
              type="range"
              min="0"
              max="1"
              step="0.05"
              value={isMuted ? 0 : savedVolume}
              disabled={!streamUrl || isMuted}
              onChange={(evt) => {
                setIsMuted(false);
                setSavedVolume(Number(evt.target.value));
              }}
              className="absolute bottom-[-28px] right-1/2 w-24 h-1.5 bg-gray-600 rounded-lg appearance-none cursor-pointer accent-indigo-500 translate-x-1/2 mb-2 disabled:opacity-50 disabled:cursor-not-allowed"
            />
          </div>

          {qualityList && qualityList.length > 0 && (
            <div className="relative">
              <button
                type="button"
                disabled={!streamUrl}
                onClick={(e) => {
                  e.stopPropagation();
                  const currentIdx = qualityList.indexOf(selectedQuality ?? '');
                  const nextIdx = (currentIdx + 1) % qualityList.length;
                  setSelectedQuality(qualityList[nextIdx]);
                  if (levels.length > 0) {
                    const targetHeight = parseInt(qualityList[nextIdx].replace('p', ''), 10);
                    const levelIdx = levels.findIndex((l) => l.height === targetHeight);
                    if (levelIdx >= 0) setLevel(levelIdx);
                  }
                }}
                aria-label="Quality"
                className={`flex h-7 w-7 items-center justify-center rounded bg-white/10 text-white hover:bg-white/20 transition-colors disabled:opacity-50 disabled:cursor-not-allowed`}
                title={selectedQuality || 'Auto'}
              >
                <Maximize size={ICON_SIZE} fill="currentColor" />
              </button>
            </div>
          )}

          <button
            type="button"
            disabled={!streamUrl || !document.pictureInPictureEnabled}
            onClick={(e) => {
              e.stopPropagation();
              void togglePip();
            }}
            aria-label="Picture in Picture"
            className={`flex h-7 w-7 items-center justify-center rounded bg-white/10 text-white hover:bg-white/20 transition-colors disabled:opacity-50 disabled:cursor-not-allowed`}
          >
            <Expand size={ICON_SIZE} fill="currentColor" />
          </button>

          <button
            type="button"
            disabled={!streamUrl}
            onClick={(e) => {
              e.stopPropagation();
              void toggleFullscreen();
            }}
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
            className={`flex h-7 w-7 items-center justify-center rounded bg-white/10 text-white hover:bg-white/20 transition-colors disabled:opacity-50 disabled:cursor-not-allowed`}
          >
            {isFullscreen ? <Minimize size={ICON_SIZE} fill="currentColor" /> : <Maximize size={ICON_SIZE} fill="currentColor" />}
          </button>
        </div>
      </div>
    </div>
  );
}

export default MovieBoxPlayer;