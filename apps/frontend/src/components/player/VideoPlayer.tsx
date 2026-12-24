import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Play,
  Pause,
  Volume1,
  Volume2,
  VolumeX,
  Maximize,
  Minimize,
  RotateCcw,
  RotateCw,
  Captions,
  AudioLines,
  PictureInPicture2,
  Settings2,
  Check,
  SkipForward,
  Camera,
  Volume2 as VolumeBoostIcon,
  Theater,
} from 'lucide-react';
import { usePlayerStore } from '../../store/usePlayerStore';
import { useShallow } from 'zustand/react/shallow';
import type { StreamSource, SubtitleTrack } from '../../types/streaming';
import { detectSkipTimes } from '../../services/audioFingerprint';
import { useHls } from './useHls';
import { EmbedPlayer } from './EmbedPlayer';
import { useMobilePlayer } from '../../hooks/useMobilePlayer';

interface VideoPlayerProps {
  source: StreamSource | null;
  animeId?: number;
  episode?: number;
  onReady?: (player: unknown) => void;
  onError?: (error: Error) => void;
  onEnded?: () => void;
  onPause?: () => void;
  onTimeUpdate?: (currentTime: number, duration: number) => void;
  onPrevEpisode?: () => void;
  onNextEpisode?: () => void;
  initialTime?: number;
  preferredSubtitleLang?: string;
  onLevelsChange?: (levels: { height: number; bitrate: number }[]) => void;
  onSourceExpired?: () => void;
}

const QUALITY_HEIGHTS: Record<string, number> = {
  '2160p': 2160,
  '1440p': 1440,
  '1080p': 1080,
  '720p': 720,
  '480p': 480,
  '360p': 360,
  '240p': 240,
};

const ICON_SIZE = 20;

function VideoPlayerHls({
  source,
  animeId,
  episode,
  onReady,
  onError,
  onEnded,
  onPause,
  onTimeUpdate,
  onPrevEpisode,
  onNextEpisode,
  initialTime = 0,
  preferredSubtitleLang,
  onLevelsChange,
  onSourceExpired,
}: VideoPlayerProps) {
  // ---- Refs ----
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  // Guards against duplicate/conflicting play() requests from rapid clicks.
  const playRequestRef = useRef(false);
  // Debounce timer for auto-hiding controls on desktop.
  const controlsHideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ---- Store (read) ----
  const {
    isPlaying,
    volume: storeVolume,
    playbackRate,
    quality,
    currentSubtitle,
    subtitleOffset,
    subtitleStyle,
    audioTrack,
    autoSkipIntro,
    autoSkipOutro,
    audioBoost,
    theaterMode,
  } = usePlayerStore(
    useShallow((state) => ({
      isPlaying: state.isPlaying,
      volume: state.volume,
      playbackRate: state.playbackRate,
      quality: state.quality,
      currentSubtitle: state.currentSubtitle,
      subtitleOffset: state.subtitleOffset,
      subtitleStyle: state.subtitleStyle,
      audioTrack: state.audioTrack,
      autoSkipIntro: state.autoSkipIntro,
      autoSkipOutro: state.autoSkipOutro,
      audioBoost: state.audioBoost,
      theaterMode: state.theaterMode,
    }))
  );

  // ---- Store (write) ----
  const setPlaying = usePlayerStore((s) => s.setPlaying);
  const setCurrentTime = usePlayerStore((s) => s.setCurrentTime);
  const setDuration = usePlayerStore((s) => s.setDuration);
  const setVolume = usePlayerStore((s) => s.setVolume);
  const setPlaybackRate = usePlayerStore((s) => s.setPlaybackRate);
  const setQuality = usePlayerStore((s) => s.setQuality);
  const setManifestSubtitles = usePlayerStore((s) => s.setManifestSubtitles);
  const setAudioTracks = usePlayerStore((s) => s.setAudioTracks);
  const setAudioTrack = usePlayerStore((s) => s.setAudioTrack);
  const selectSubtitle = usePlayerStore((s) => s.selectSubtitle);
  const setAudioBoost = usePlayerStore((s) => s.setAudioBoost);
  const toggleTheaterMode = usePlayerStore((s) => s.toggleTheaterMode);

  // ---- HLS ----
  const {
    hls,
    levels,
    currentLevel,
    setLevel,
    error: hlsError,
    subtitleTracks: manifestSubtitleTracks,
    audioTracks: manifestAudioTracks,
    setSubtitleTrack,
    setAudioTrack: setHlsAudioTrack,
  } = useHls(videoRef.current, source?.url ?? null, {
    referrer: source?.referrer,
    headers: source?.headers,
    isM3U8: source?.isM3U8,
  });

  const callbacksRef = useRef({
    onReady,
    onError,
    onEnded,
    onPause,
    onTimeUpdate,
    onPrevEpisode,
    onNextEpisode,
  });
  callbacksRef.current = { onReady, onError, onEnded, onPause, onTimeUpdate, onPrevEpisode, onNextEpisode };

  const seekBy = useCallback(
    (delta: number) => {
      const el = videoRef.current;
      if (!el) return;
      el.currentTime = Math.max(
        0,
        Math.min(el.duration || Infinity, el.currentTime + delta)
      );
    },
    []
  );

  const mobile = useMobilePlayer({ videoElement: videoRef.current, onSeek: seekBy });

  // ---- Local UI state ----
  const [isBuffering, setIsBuffering] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [isMuted, setIsMuted] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [savedVolume, setSavedVolume] = useState(storeVolume);
  const [openMenu, setOpenMenu] = useState<'quality' | 'subtitle' | 'audio' | null>(null);
  const [seekTooltip, setSeekTooltip] = useState<{ time: number; x: number; thumbnail?: string } | null>(null);

  // ---- Derived values ----
  const el = videoRef.current;
  const duration = el?.duration || 0;
  const currentTime = el?.currentTime || 0;
  const progressPercent =
    duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;

  const levelsKey = levels.map((l) => `${l.height}-${l.bitrate}`).join(',');
  const subtitleKey = manifestSubtitleTracks
    .map((t, i) => `${i}-${t.lang ?? ''}-${t.name ?? ''}`)
    .join(',');
  const audioKey = manifestAudioTracks
    .map((t, i) => `${i}-${t.lang ?? ''}-${t.name ?? ''}`)
    .join(',');
  const sourceUrl = source?.url ?? null;

  const nativeSubtitleTracks: SubtitleTrack[] = (source?.subtitles ?? []).filter(
    (track) => !!track.url && !track.url.startsWith('hls:')
  );

  // =========================================================================
  // Playback actions
  // =========================================================================

  /**
   * Start playback on the real <video> element. Retries once the element can
   * play if the first attempt rejects (media still loading). This is the
   * single source of truth for "start playing".
   */
  const play = useCallback(async () => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    if (playRequestRef.current) return;
    if (!videoEl.paused) {
      playRequestRef.current = false;
      return;
    }
    playRequestRef.current = true;
    try {
      await videoEl.play();
    } catch {
      // Media not ready yet — retry on canplay. Also check readyState to catch
      // the case where canplay already fired between the reject and this catch.
      if (videoEl.readyState >= 2 && videoEl.paused) {
        void videoEl.play().catch(() => {});
      } else {
        const onCanPlay = () => {
          const current = videoRef.current;
          if (current && current.paused) {
            void current.play().catch(() => {});
          }
        };
        videoEl.addEventListener('canplay', onCanPlay, { once: true });
      }
    } finally {
      playRequestRef.current = false;
    }
  }, []);

  const pause = useCallback(() => {
    const videoEl = videoRef.current;
    if (videoEl && !videoEl.paused) videoEl.pause();
  }, []);

  const togglePlay = useCallback(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    if (videoEl.paused) void play();
    else pause();
  }, [play, pause]);

  // =========================================================================
  // Store ↔ element sync
  // =========================================================================

  // isPlaying → play/pause on the element.
  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    if (isPlaying) {
      if (videoEl.paused) {
        const promise = videoEl.play();
        if (promise && typeof promise.catch === 'function') promise.catch(() => {});
      }
    } else if (!videoEl.paused) {
      videoEl.pause();
    }
  }, [isPlaying]);

  // Volume sync.
  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    videoEl.muted = isMuted;
    videoEl.volume = isMuted ? 0 : storeVolume;
  }, [storeVolume, isMuted]);

  // Playback rate sync.
  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    if (videoEl.playbackRate !== playbackRate) videoEl.playbackRate = playbackRate;
  }, [playbackRate]);

  // =========================================================================
  // Media element event wiring
  // =========================================================================

  const readyFiredRef = useRef(false);
  const expiredFiredRef = useRef(false);
  const lastReportedTimeRef = useRef(0);
  const cueBaseTimesRef = useRef(
    new WeakMap<TextTrackCue, { start: number; end: number }>()
  );

  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;

    const handleTimeUpdate = () => {
      const ct = videoEl.currentTime;
      const dur = videoEl.duration;
      if (typeof ct !== 'number') return;

      callbacksRef.current.onTimeUpdate?.(ct, dur);

      if (Math.abs(ct - lastReportedTimeRef.current) >= 1) {
        lastReportedTimeRef.current = ct;
        setCurrentTime(ct);
      }
    };

    const handleLoadedMetadata = () => {
      const dur = videoEl.duration;
      if (typeof dur === 'number' && dur > 0) setDuration(dur);
      if (initialTime > 0 && Number.isFinite(initialTime)) {
        const target = Math.min(initialTime, Math.max(0, dur || initialTime));
        try {
          videoEl.currentTime = target;
          lastReportedTimeRef.current = target;
        } catch {
          /* ignore */
        }
      }
    };

    const handlePlay = () => {
      setPlaying(true);
      if (!readyFiredRef.current) {
        readyFiredRef.current = true;
        callbacksRef.current.onReady?.(videoEl);
      }
    };

    const handlePause = () => {
      setPlaying(false);
      setControlsVisible(true);
      callbacksRef.current.onPause?.();
    };

    const handleEnded = () => {
      setPlaying(false);
      setControlsVisible(true);
      callbacksRef.current.onEnded?.();
    };

    const handleError = () => {
      const err = videoEl.error;
      callbacksRef.current.onError?.(
        new Error(err?.message || `MediaError code ${err?.code ?? 'unknown'}`)
      );
    };

    const handleVolumeChange = () => {
      const vol = videoEl.volume;
      if (typeof vol === 'number' && Math.abs(vol - storeVolume) > 0.01)
        setVolume(vol);
      setIsMuted(videoEl.muted);
    };

    const handleRateChange = () => {
      const rate = videoEl.playbackRate;
      if (typeof rate === 'number' && rate !== playbackRate)
        setPlaybackRate(rate);
    };

    // Buffering state — native media events are the source of truth.
    const handleWaiting = () => setIsBuffering(true);
    const handleStalled = () => setIsBuffering(true);
    const handleSeeking = () => setIsBuffering(true);
    const handlePlaying = () => {
      setPlaying(true);
      setIsBuffering(false);
    };
    const handleSeeked = () => setIsBuffering(false);
    const handleCanPlay = () => setIsBuffering(false);
    const handleLoadStart = () => setIsBuffering(true);

    videoEl.addEventListener('timeupdate', handleTimeUpdate);
    videoEl.addEventListener('loadedmetadata', handleLoadedMetadata);
    videoEl.addEventListener('play', handlePlay);
    videoEl.addEventListener('playing', handlePlaying);
    videoEl.addEventListener('pause', handlePause);
    videoEl.addEventListener('ended', handleEnded);
    videoEl.addEventListener('error', handleError);
    videoEl.addEventListener('waiting', handleWaiting);
    videoEl.addEventListener('stalled', handleStalled);
    videoEl.addEventListener('seeking', handleSeeking);
    videoEl.addEventListener('seeked', handleSeeked);
    videoEl.addEventListener('canplay', handleCanPlay);
    videoEl.addEventListener('loadstart', handleLoadStart);
    videoEl.addEventListener('volumechange', handleVolumeChange);
    videoEl.addEventListener('ratechange', handleRateChange);

    if (videoEl.readyState >= 3) setIsBuffering(false);

    return () => {
      videoEl.removeEventListener('timeupdate', handleTimeUpdate);
      videoEl.removeEventListener('loadedmetadata', handleLoadedMetadata);
      videoEl.removeEventListener('play', handlePlay);
      videoEl.removeEventListener('playing', handlePlaying);
      videoEl.removeEventListener('pause', handlePause);
      videoEl.removeEventListener('ended', handleEnded);
      videoEl.removeEventListener('error', handleError);
      videoEl.removeEventListener('waiting', handleWaiting);
      videoEl.removeEventListener('stalled', handleStalled);
      videoEl.removeEventListener('seeking', handleSeeking);
      videoEl.removeEventListener('seeked', handleSeeked);
      videoEl.removeEventListener('canplay', handleCanPlay);
      videoEl.removeEventListener('loadstart', handleLoadStart);
      videoEl.removeEventListener('volumechange', handleVolumeChange);
      videoEl.removeEventListener('ratechange', handleRateChange);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoRef.current, initialTime, onPause, setPlaying, setCurrentTime, setDuration, setVolume, setPlaybackRate, storeVolume, playbackRate, isMuted]);

  // =========================================================================
  // HLS integration
  // =========================================================================

  // Preferred subtitle language (native sidecar tracks).
  useEffect(() => {
    if (!preferredSubtitleLang || nativeSubtitleTracks.length === 0) return;
    if (source?.audio === 'dub') return;
    const match = nativeSubtitleTracks.find(
      (track) => track.lang.toLowerCase() === preferredSubtitleLang.toLowerCase()
    );
    if (match) selectSubtitle(match);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preferredSubtitleLang, subtitleKey, selectSubtitle, source?.audio]);

  // Initialize audio track ONCE per source.
  useEffect(() => {
    if (audioTrack !== -1) return;
    if (manifestAudioTracks.length === 0) return;
    setAudioTrack(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audioKey, audioTrack, setAudioTrack]);

  // Propagate user's audio choice to hls.js.
  useEffect(() => {
    if (audioTrack < 0) return;
    if (audioTrack >= manifestAudioTracks.length) return;
    setHlsAudioTrack(audioTrack);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audioTrack, audioKey, setHlsAudioTrack]);

  // Register HLS subtitle metadata with the store.
  useEffect(() => {
    if (manifestSubtitleTracks.length === 0) return;
    setManifestSubtitles(
      manifestSubtitleTracks.map((track, index) => ({
        url: `hls:${index}`,
        lang: track.lang ?? '',
        label:
          track.label ?? track.name ?? track.lang ?? `Subtitle ${index + 1}`,
        default: Boolean(track.default),
      }))
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subtitleKey, setManifestSubtitles]);

  // Register HLS audio metadata with the store.
  useEffect(() => {
    setAudioTracks(manifestAudioTracks);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audioKey, setAudioTracks]);

  // HLS error → caller.
  useEffect(() => {
    if (!hlsError) return;
    const message = hlsError.message ?? '';
    const looksExpired =
      message.includes('410') ||
      message.includes('expired') ||
      message.includes('manifestLoadError');
    if (looksExpired && !expiredFiredRef.current && onSourceExpired) {
      expiredFiredRef.current = true;
      onSourceExpired();
      return;
    }
    callbacksRef.current.onError?.(hlsError);
  }, [hlsError, onSourceExpired]);

  // Emit available levels.
  useEffect(() => {
    if (!onLevelsChange) return;
    onLevelsChange(levels.map((l) => ({ height: l.height, bitrate: l.bitrate })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [levelsKey, onLevelsChange]);

  // Quality selection.
  useEffect(() => {
    if (levels.length === 0) return;
    if (quality === 'auto') {
      if (currentLevel !== -1) setLevel(-1);
      return;
    }
    const target = QUALITY_HEIGHTS[quality];
    if (target === undefined) return;
    const index = levels.findIndex((l) => l.height === target);
    if (index !== -1 && index !== currentLevel) setLevel(index);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quality, levelsKey, currentLevel, setLevel]);

  // =========================================================================
  // Subtitle offset
  // =========================================================================

  const offsetTimerRef = useRef<number | null>(null);
  const clearOffsetTimer = () => {
    if (offsetTimerRef.current !== null) {
      window.clearInterval(offsetTimerRef.current);
      offsetTimerRef.current = null;
    }
  };

  const applySubtitleOffset = useCallback(() => {
    const videoEl = videoRef.current;
    if (!videoEl || !currentSubtitle) return;

    const collectCues = (): TextTrackCue[] => {
      const cues: TextTrackCue[] = [];
      if (currentSubtitle.url.startsWith('hls:')) {
        const idx = Number(currentSubtitle.url.slice(4));
        const track = (hls as unknown as {
          subtitleTracks?: Array<{ cues?: TextTrackCue[] }>;
        }).subtitleTracks?.[idx];
        if (track?.cues) {
          for (let j = 0; j < track.cues.length; j += 1) cues.push(track.cues[j]);
        }
        return cues;
      }
      for (let i = 0; i < videoEl.textTracks.length; i += 1) {
        const track = videoEl.textTracks[i];
        if (
          track.label !== currentSubtitle.label &&
          track.language !== currentSubtitle.lang
        )
          continue;
        const src = track.cues;
        if (src) for (let j = 0; j < src.length; j += 1) cues.push(src[j]);
      }
      return cues;
    };

    const cues = collectCues();
    for (const cue of cues) {
      if (!cueBaseTimesRef.current.has(cue)) {
        cueBaseTimesRef.current.set(cue, {
          start: cue.startTime,
          end: cue.endTime,
        });
      }
      const base = cueBaseTimesRef.current.get(cue)!;
      cue.startTime = Math.max(0, base.start + subtitleOffset);
      cue.endTime = Math.max(cue.startTime, base.end + subtitleOffset);
    }
  }, [currentSubtitle, hls, subtitleOffset]);

  useEffect(() => {
    if (!videoRef.current || !currentSubtitle) return;
    applySubtitleOffset();
  }, [videoRef.current, currentSubtitle, applySubtitleOffset]);

  useEffect(() => {
    clearOffsetTimer();
    if (subtitleOffset !== 0) {
      offsetTimerRef.current = window.setInterval(applySubtitleOffset, 500);
    }
    return () => clearOffsetTimer();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subtitleOffset, applySubtitleOffset]);

  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl || !currentSubtitle) return;
    const handler = () => applySubtitleOffset();
    videoEl.addEventListener('cuechange', handler);
    return () => {
      videoEl.removeEventListener('cuechange', handler);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoRef.current, currentSubtitle, applySubtitleOffset]);

  // Preferred subtitle language for HLS subtitles.
  useEffect(() => {
    if (!preferredSubtitleLang || manifestSubtitleTracks.length === 0) return;
    if (source?.audio === 'dub') return;
    const index = manifestSubtitleTracks.findIndex(
      (track) =>
        String(track.lang ?? '').toLowerCase() === preferredSubtitleLang.toLowerCase()
    );
    if (index >= 0) setSubtitleTrack(index);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preferredSubtitleLang, subtitleKey, setSubtitleTrack, source?.audio]);

  // Reflect currentSubtitle selection into hls.js.
  useEffect(() => {
    if (!currentSubtitle) {
      setSubtitleTrack(-1);
      return;
    }
    if (currentSubtitle.url.startsWith('hls:')) {
      setSubtitleTrack(Number(currentSubtitle.url.slice(4)));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentSubtitle, setSubtitleTrack]);

  // =========================================================================
  // Reset on source change
  // =========================================================================

  useEffect(() => {
    readyFiredRef.current = false;
    expiredFiredRef.current = false;
    lastReportedTimeRef.current = 0;
    cueBaseTimesRef.current = new WeakMap();
    // CRITICAL: reset isPlaying so the Play button shows for the new source.
    // isPlaying persists in the store across episodes; without this reset the
    // button stays hidden on a new episode even though the new video is paused.
    setPlaying(false);
    setIsBuffering(false);
    setControlsVisible(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceUrl, setPlaying]);

  // =========================================================================
  // Audio Boost (Web Audio API)
  // =========================================================================

  const audioCtxRef = useRef<AudioContext | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);

  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;

    let ctx: AudioContext | null = null;
    let gain: GainNode | null = null;
    let source: MediaElementAudioSourceNode | null = null;

    try {
      ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
      gain = ctx.createGain();
      gain.gain.value = audioBoost ? 1.5 : 1.0;
      source = ctx.createMediaElementSource(videoEl);
      source.connect(gain);
      gain.connect(ctx.destination);
    } catch {
      // Web Audio API not supported — fall back to native volume.
    }

    audioCtxRef.current = ctx;
    gainNodeRef.current = gain;

    return () => {
      try {
        source?.disconnect();
        gain?.disconnect();
        ctx?.close();
      } catch {
        /* ignore */
      }
      audioCtxRef.current = null;
      gainNodeRef.current = null;
    };
  }, [audioBoost]);

  // Apply boost gain when toggled.
  useEffect(() => {
    const gain = gainNodeRef.current;
    const ctx = audioCtxRef.current;
    if (!gain || !ctx) return;
    gain.gain.setValueAtTime(audioBoost ? 1.5 : 1.0, ctx.currentTime);
  }, [audioBoost]);

  // =========================================================================
  // Skip Intro/Outro (Smart + Manual)
  // =========================================================================

  const providerSkipTimes = source?.skipTimes;
  const [detectedSkipTimes, setDetectedSkipTimes] = useState<{
    intro?: { start: number; end: number };
    outro?: { start: number; end: number };
  } | null>(null);
  const skipTimes = providerSkipTimes ?? detectedSkipTimes;
  const [skipButtonVisible, setSkipButtonVisible] = useState(false);
  const skipButtonTypeRef = useRef<'intro' | 'outro' | null>(null);

  // Detect intro/outro via audio fingerprinting when provider doesn't supply skip times.
  useEffect(() => {
    if (!providerSkipTimes) {
      const videoEl = videoRef.current;
      if (!videoEl || !source) return;

      // Only run skip detection once media has loaded enough to seek.
      if (videoEl.readyState < 2) return;

      let cancelled = false;
      (async () => {
        const result = await detectSkipTimes(videoEl, animeId ?? 0, episode ?? 0, providerSkipTimes);
        if (!cancelled && result) {
          setDetectedSkipTimes(result);
        }
      })();

      return () => {
        cancelled = true;
      };
    }
  }, [source, providerSkipTimes, animeId, episode]);

  // Detect intro/outro windows and show skip button.
  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;

    const checkSkip = () => {
      const ct = videoEl.currentTime;
      let show = false;
      let type: 'intro' | 'outro' | null = null;

      if (autoSkipIntro && skipTimes?.intro) {
        const { start, end } = skipTimes.intro;
        if (ct >= start && ct < end) {
          show = true;
          type = 'intro';
        }
        // Auto-skip intro
        if (ct >= start && ct < start + 2) {
          videoEl.currentTime = end;
          void videoEl.play().catch(() => {});
        }
      }
      if (!show && autoSkipOutro && skipTimes?.outro) {
        const { start, end } = skipTimes.outro;
        if (ct >= start && ct < end) {
          show = true;
          type = 'outro';
        }
      }

      setSkipButtonVisible(show);
      skipButtonTypeRef.current = type;
    };

    videoEl.addEventListener('timeupdate', checkSkip);
    return () => videoEl.removeEventListener('timeupdate', checkSkip);
  }, [skipTimes, autoSkipIntro, autoSkipOutro]);

  const handleSkipIntroOutro = useCallback(() => {
    const videoEl = videoRef.current;
    if (!videoEl || !skipButtonTypeRef.current || !skipTimes) return;
    const type = skipButtonTypeRef.current;
    const target = type === 'intro' ? skipTimes.intro?.end : skipTimes.outro?.end;
    if (target === undefined) return;
    videoEl.currentTime = target;
    void videoEl.play().catch(() => {});
  }, [skipTimes]);

  // =========================================================================
  // Screenshot capture
  // =========================================================================

  const handleScreenshot = useCallback(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    const canvas = document.createElement('canvas');
    canvas.width = videoEl.videoWidth;
    canvas.height = videoEl.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(videoEl, 0, 0, videoEl.videoWidth, videoEl.videoHeight);
    const dataUrl = canvas.toDataURL('image/png');
    const link = document.createElement('a');
    const ts = Math.floor(videoEl.currentTime);
    link.download = `anime_ep_${ts}.png`;
    link.href = dataUrl;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }, []);

  // =========================================================================
  // Theater mode
  // =========================================================================

  const containerClass = theaterMode
    ? 'kuro-video-player relative w-[90vw] aspect-video bg-black group subtitle-style-'
    : 'kuro-video-player relative w-full aspect-video bg-black group subtitle-style-';

  // =========================================================================
  // Smart Auto-Skip state
  // =========================================================================


  // =========================================================================
  // Controls visibility
  // Controls stay visible while paused, buffering, ended, or while a menu is
  // open. During normal playback they fade after inactivity and reappear when
  // the surface is touched, clicked, moved over, focused, or controlled by keyboard.
  // =========================================================================

  const suppressNextVideoClickRef = useRef(false);
  const touchRevealOnlyRef = useRef(false);

  const clearControlsHideTimer = useCallback(() => {
    if (controlsHideTimer.current) {
      clearTimeout(controlsHideTimer.current);
      controlsHideTimer.current = null;
    }
  }, []);

  const pokeControls = useCallback(() => {
    setControlsVisible(true);
    clearControlsHideTimer();
    if (isPlaying && !isBuffering && !openMenu) {
      controlsHideTimer.current = setTimeout(() => setControlsVisible(false), 3000);
    }
  }, [clearControlsHideTimer, isBuffering, isPlaying, openMenu]);

  useEffect(() => {
    clearControlsHideTimer();
    if (controlsVisible && isPlaying && !isBuffering && !openMenu) {
      controlsHideTimer.current = setTimeout(() => setControlsVisible(false), 3000);
    }
    return clearControlsHideTimer;
  }, [clearControlsHideTimer, controlsVisible, isBuffering, isPlaying, openMenu]);

  const handleMouseLeave = useCallback(() => {
    clearControlsHideTimer();
    if (isPlaying && !isBuffering && !openMenu) {
      setControlsVisible(false);
    }
  }, [clearControlsHideTimer, isBuffering, isPlaying, openMenu]);

  const handleTouchStart = useCallback(
    (event: React.TouchEvent<HTMLDivElement>) => {
      touchRevealOnlyRef.current = !controlsVisible;
      pokeControls();
      mobile.onTouchStart(event as unknown as React.TouchEvent<HTMLVideoElement>);
    },
    [controlsVisible, mobile, pokeControls],
  );

  const handleTouchEnd = useCallback(
    (event: React.TouchEvent<HTMLDivElement>) => {
      if (touchRevealOnlyRef.current) {
        suppressNextVideoClickRef.current = true;
        touchRevealOnlyRef.current = false;
      }
      pokeControls();
      mobile.onTouchEnd(event as unknown as React.TouchEvent<HTMLVideoElement>);
    },
    [mobile, pokeControls],
  );

  const handleVideoClick = useCallback(() => {
    if (suppressNextVideoClickRef.current) {
      suppressNextVideoClickRef.current = false;
      return;
    }
    pokeControls();
    void togglePlay();
  }, [pokeControls, togglePlay]);

  // =========================================================================
  // Fullscreen / PiP
  // =========================================================================

  // Track fullscreen state.
  useEffect(() => {
    const onChange = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  const toggleFullscreen = useCallback(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    const container = containerRef.current;
    try {
      if (!document.fullscreenElement && container) {
        void container.requestFullscreen();
      } else if (document.fullscreenElement) {
        void document.exitFullscreen();
      }
    } catch {
      /* ignore */
    }
  }, []);

  const togglePip = useCallback(() => {
    void mobile.enterPip();
  }, [mobile.enterPip]);

  // =========================================================================
  // Seek / volume helpers
  // =========================================================================

  const seekTo = useCallback(
    (fraction: number) => {
      const videoEl = videoRef.current;
      if (!videoEl || !videoEl.duration) return;
      videoEl.currentTime = Math.max(
        0,
        Math.min(videoEl.duration, fraction * videoEl.duration)
      );
    },
    []
  );

  const handleProgressClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      const rect = event.currentTarget.getBoundingClientRect();
      const fraction = (event.clientX - rect.left) / rect.width;
      seekTo(Math.max(0, Math.min(1, fraction)));
    },
    [seekTo]
  );

  const handleProgressChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const fraction = Number(event.target.value) / 100;
      seekTo(fraction);
    },
    [seekTo]
  );

  const handleVolumeChangeInput = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const v = Number(event.target.value);
      setIsMuted(false);
      setSavedVolume(v);
      setVolume(v);
    },
    [setVolume]
  );

  const handleVolumeClick = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      if (!next && savedVolume > 0) setVolume(savedVolume);
      else if (next) setVolume(0);
      return next;
    });
  }, [savedVolume, setVolume]);

  // =========================================================================
  // Keyboard shortcuts
  // =========================================================================

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // Ignore when user is typing in an input.
      if (
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLTextAreaElement
      )
        return;
      const handledCodes = [
        'Space',
        'KeyK',
        'ArrowLeft',
        'ArrowRight',
        'KeyM',
        'KeyF',
        'KeyJ',
        'Digit0',
        'Digit1',
        'Digit2',
        'Digit3',
        'Digit4',
        'Digit5',
        'Digit6',
        'Digit7',
        'Digit8',
        'Digit9',
        'Comma',
        'Period',
        'ShiftEnter',
        'KeyT',
        'ArrowUp',
        'ArrowDown',
        'KeyC',
        'KeyP',
        'KeyB',
        'KeyS',
        'Escape',
      ];
      if (!handledCodes.includes(event.code)) return;
      pokeControls();
      switch (event.code) {
        case 'Space':
        case 'KeyK':
          event.preventDefault();
          void togglePlay();
          break;
        case 'ArrowLeft':
          event.preventDefault();
          seekBy(-10);
          break;
        case 'ArrowRight':
          event.preventDefault();
          seekBy(10);
          break;
        case 'ArrowUp':
          event.preventDefault();
          setVolume(Math.min(1, storeVolume + 0.1));
          break;
        case 'ArrowDown':
          event.preventDefault();
          setVolume(Math.max(0, storeVolume - 0.1));
          break;
        case 'KeyM':
          event.preventDefault();
          setIsMuted((m) => !m);
          break;
        case 'KeyF':
          event.preventDefault();
          toggleFullscreen();
          break;
        case 'KeyT':
          event.preventDefault();
          toggleTheaterMode();
          break;
        case 'KeyJ':
          event.preventDefault();
          void mobile.enterPip();
          break;
        case 'KeyC':
          event.preventDefault();
          setOpenMenu((current) => (current === 'subtitle' ? null : 'subtitle'));
          break;
        case 'KeyS':
          event.preventDefault();
          void handleScreenshot();
          break;
        case 'KeyP':
          event.preventDefault();
          callbacksRef.current.onPrevEpisode?.();
          break;
        case 'KeyB':
          event.preventDefault();
          callbacksRef.current.onNextEpisode?.();
          break;
        case 'Comma':
          event.preventDefault();
          setPlaybackRate(Math.max(0.5, playbackRate - 0.25));
          break;
        case 'Period':
          event.preventDefault();
          setPlaybackRate(Math.min(2, playbackRate + 0.25));
          break;
        case 'ShiftEnter':
          event.preventDefault();
          void handleSkipIntroOutro();
          break;
        case 'Escape':
          if (document.fullscreenElement) {
            void document.exitFullscreen().catch(() => {});
          } else if (theaterMode) {
            toggleTheaterMode();
          } else if (openMenu) {
            setOpenMenu(null);
          }
          break;
        default:
          // Digit keys 0-9: jump to percentage
          if (event.code.startsWith('Digit')) {
            const pct = Number(event.code.replace('Digit', '')) / 10;
            seekTo(pct);
          }
          break;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [togglePlay, seekBy, mobile.enterPip, toggleFullscreen, pokeControls, toggleTheaterMode, handleScreenshot, handleSkipIntroOutro, theaterMode, openMenu, setOpenMenu]);

  // =========================================================================
  // Render
  // =========================================================================

  const qualityOptions = levels.map((l) => ({ label: `${l.height}p`, height: l.height }));

  // Combine HLS and native subtitle tracks for the selector menu.
  const allSubtitleTracks = [
    ...manifestSubtitleTracks.map((t, i) => ({
      url: `hls:${i}`,
      lang: t.lang ?? '',
      label: t.label ?? t.name ?? t.lang ?? `Subtitle ${i + 1}`,
      default: Boolean(t.default),
    } as SubtitleTrack)),
    ...nativeSubtitleTracks,
  ];

  return (
    <div
      ref={containerRef}
      className={`${containerClass}subtitle-style-${subtitleStyle}`}
      onPointerDown={pokeControls}
      onPointerMove={(e) => {
        if (e.pointerType !== 'touch') pokeControls();
      }}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      onMouseLeave={handleMouseLeave}
      onFocusCapture={pokeControls}
    >
      {/* Video element — no native controls; we provide our own. */}
      <video
        ref={videoRef}
        className="w-full h-full block"
        playsInline
        crossOrigin="anonymous"
        onClick={handleVideoClick}
        onDoubleClick={toggleFullscreen}
      >
        {nativeSubtitleTracks.map((track) => (
          <track
            key={track.url}
            kind="subtitles"
            src={track.url}
            srcLang={track.lang}
            label={track.label}
            default={track.default}
          />
        ))}
      </video>

      {/* Central overlay Play button — shown when paused and not buffering. */}
      {!isPlaying && !isBuffering && (
        <button
          type="button"
          data-testid="central-play-button"
          onClick={(e) => {
            e.stopPropagation();
            void play();
          }}
          aria-label="Play"
          className="kuro-video-central-play absolute left-1/2 top-1/2 z-30 flex h-[76px] w-[76px] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full shadow-2xl transition-transform"
        >
          <Play size={ICON_SIZE} fill="currentColor" />
        </button>
      )}

      {/* Skip Intro/Outro button (floating, appears during intro/outro windows). */}
      {skipButtonVisible && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            void handleSkipIntroOutro();
          }}
          aria-label={skipButtonTypeRef.current === 'intro' ? 'Skip Intro' : 'Skip Outro'}
          className="kuro-video-skip-button absolute left-1/2 top-1/4 z-40 flex -translate-x-1/2 items-center gap-2 px-4 py-2 rounded-full bg-black/80 backdrop-blur-sm border border-white/20 text-white"
        >
          <SkipForward size={16} fill="currentColor" />
          <span className="text-sm font-medium">
            {skipButtonTypeRef.current === 'intro' ? 'Skip Intro' : 'Skip Outro'}
          </span>
        </button>
      )}

      {/* Buffering overlay. */}
      {isBuffering && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/60">
          <div className="flex flex-col items-center gap-2">
            <div className="animate-spin rounded-full h-10 w-10 border-4 border-indigo-500 border-t-transparent" />
            <span className="text-sm text-white font-medium">Loading…</span>
          </div>
        </div>
      )}

      {/* Control bar — hidden after inactivity on desktop, always on mobile. */}
      <div
        className={`kuro-video-controls absolute inset-x-0 bottom-0 z-30 ${
          controlsVisible ? 'is-visible' : 'is-hidden'
        }`}
      >
        {/* Background gradient for readability. */}
        <div className="kuro-video-controls-gradient" />

        <div className="kuro-video-control-row">
          <div className="kuro-video-control-group">
          {/* Play / Pause. */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void togglePlay();
            }}
            aria-label={isPlaying ? 'Pause' : 'Play'}
            className="kuro-video-control-button kuro-video-play-button"
          >
            {isPlaying ? (
              <Pause size={ICON_SIZE} fill="currentColor" />
            ) : (
              <Play size={ICON_SIZE} fill="currentColor" />
            )}
          </button>

          {/* Skip back / forward. */}
          <button
            type="button"
            onClick={() => void seekBy(-10)}
            aria-label="Skip back 10 seconds"
            className="kuro-video-control-button kuro-video-skip-button"
          >
            <RotateCcw size={18} />
            <span>10</span>
          </button>
          <button
            type="button"
            onClick={() => void seekBy(10)}
            aria-label="Skip forward 10 seconds"
            className="kuro-video-control-button kuro-video-skip-button"
          >
            <RotateCw size={18} />
            <span>10</span>
          </button>

          {/* Volume. */}
          <div className="kuro-video-volume">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                void handleVolumeClick();
              }}
              aria-label={isMuted ? 'Unmute' : 'Mute'}
              className="kuro-video-control-button"
            >
              {isMuted || savedVolume === 0 ? (
                <VolumeX size={ICON_SIZE} fill="currentColor" />
              ) : savedVolume <= 0.5 ? (
                <Volume1 size={ICON_SIZE} fill="currentColor" />
              ) : (
                <Volume2 size={ICON_SIZE} fill="currentColor" />
              )}
            </button>
            <input
              type="range"
              min="0"
              max="1"
              step="0.05"
              value={isMuted ? 0 : savedVolume}
              onChange={handleVolumeChangeInput}
              aria-label="Volume"
              className="kuro-video-volume-input"
            />
          </div>

          {/* Time display. */}
          <span className="kuro-video-time">
            {currentTime > 0
              ? `${Math.floor(currentTime / 60)}:${String(
                  Math.floor(currentTime % 60)
                ).padStart(2, '0')}`
              : '0:00'}
            <span aria-hidden="true"> / </span>
            {duration > 0
              ? `${Math.floor(duration / 60)}:${String(
                  Math.floor(duration % 60)
                ).padStart(2, '0')}`
              : '0:00'}
          </span>
          </div>

          {/* Progress bar. */}
          <div
            className="kuro-video-progress"
            onClick={handleProgressClick}
            onMouseMove={(e: React.MouseEvent<HTMLDivElement>) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const x = e.clientX - rect.left;
              const fraction = Math.max(0, Math.min(1, x / rect.width));
              const time = fraction * duration;
              setSeekTooltip({
                time,
                x,
                thumbnail: source?.thumbnailUrl,
              });
            }}
            onMouseLeave={() => setSeekTooltip(null)}
          >
            <input
              type="range"
              min="0"
              max={duration > 0 ? 100 : 100}
              value={progressPercent}
              onChange={handleProgressChange}
              aria-label="Seek"
              className="kuro-video-progress-input"
              style={{ '--kuro-progress-percent': `${progressPercent}%` } as React.CSSProperties}
            />
            {seekTooltip && (
              <div
                className="kuro-video-seek-tooltip"
                style={{
                  left: seekTooltip.x,
                  transform: 'translateX(-50%)',
                }}
              >
                {seekTooltip.thumbnail && (
                  <img
                    src={seekTooltip.thumbnail}
                    alt="preview"
                    style={{
                      width: 120,
                      height: 68,
                      objectFit: 'cover',
                      borderRadius: 4,
                      boxShadow: '0 4px 12px rgba(0,0,0,0.5)',
                    }}
                  />
                )}
                <span>
                  {Math.floor(seekTooltip.time / 60)}:{String(
                    Math.floor(seekTooltip.time % 60)
                  ).padStart(2, '0')}
                </span>
              </div>
            )}
          </div>

          <div className="kuro-video-control-group kuro-video-control-group-end">
          {/* Quality selector. */}
          {levels.length > 0 && (
            <div className="relative group">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setOpenMenu((current) => (current === 'quality' ? null : 'quality'));
                }}
                aria-label="Quality"
                aria-haspopup="menu"
                aria-expanded={openMenu === 'quality'}
                className={`kuro-video-control-button ${openMenu === 'quality' ? 'is-active' : ''}`}
              >
                <Settings2 size={ICON_SIZE} />
              </button>
              {openMenu === 'quality' && (
                <div className="kuro-video-menu" role="menu" aria-label="Quality">
                  {qualityOptions.map((q) => {
                    const isActive = quality === (q.label === 'auto' ? 'auto' : q.label);
                    return (
                      <button
                        key={q.label}
                        type="button"
                        role="menuitemradio"
                        aria-checked={isActive}
                        onClick={(e) => {
                          e.stopPropagation();
                          setQuality(q.label === 'auto' ? 'auto' : q.label);
                          setOpenMenu(null);
                        }}
                        className={`kuro-video-menu-item ${isActive ? 'is-active' : ''}`}
                      >
                        <span>{q.label}</span>
                        {isActive && <Check size={14} />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Subtitle selector. */}
          {allSubtitleTracks.length > 0 && (
            <div className="relative group">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setOpenMenu((current) => (current === 'subtitle' ? null : 'subtitle'));
                }}
                aria-label="Subtitles"
                aria-haspopup="menu"
                aria-expanded={openMenu === 'subtitle'}
                className={`kuro-video-control-button ${openMenu === 'subtitle' || currentSubtitle ? 'is-active' : ''}`}
              >
                <Captions size={ICON_SIZE} />
              </button>
              {openMenu === 'subtitle' && (
                <div className="kuro-video-menu kuro-video-menu-wide" role="menu" aria-label="Subtitles">
                  <button
                    type="button"
                    role="menuitemradio"
                    aria-checked={!currentSubtitle}
                    onClick={(e) => {
                      e.stopPropagation();
                      selectSubtitle(null);
                      setOpenMenu(null);
                    }}
                    className={`kuro-video-menu-item ${!currentSubtitle ? 'is-active' : ''}`}
                  >
                    <span>Off</span>
                    {!currentSubtitle && <Check size={14} />}
                  </button>
                  {allSubtitleTracks
                    .filter(
                      (t, i, arr) =>
                        arr.findIndex(
                          (x) => x.lang === t.lang && x.label === t.label
                        ) === i
                    )
                    .map((track) => {
                      const isActive =
                        currentSubtitle?.lang === track.lang &&
                        currentSubtitle?.label === track.label;
                      return (
                        <button
                          key={`${track.lang}-${track.label}`}
                          type="button"
                          role="menuitemradio"
                          aria-checked={isActive}
                          onClick={(e) => {
                            e.stopPropagation();
                            selectSubtitle(track);
                            setOpenMenu(null);
                          }}
                          className={`kuro-video-menu-item ${isActive ? 'is-active' : ''}`}
                        >
                          <span>{track.label || track.lang}</span>
                          {isActive && <Check size={14} />}
                        </button>
                      );
                    })}
                </div>
              )}
            </div>
          )}

          {/* Audio track selector. */}
          {manifestAudioTracks.length > 1 && (
            <div className="relative group">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setOpenMenu((current) => (current === 'audio' ? null : 'audio'));
                }}
                aria-label="Audio track"
                aria-haspopup="menu"
                aria-expanded={openMenu === 'audio'}
                className={`kuro-video-control-button ${openMenu === 'audio' ? 'is-active' : ''}`}
              >
                <AudioLines size={ICON_SIZE} />
              </button>
              {openMenu === 'audio' && (
                <div className="kuro-video-menu kuro-video-menu-wide" role="menu" aria-label="Audio track">
                  {manifestAudioTracks.map((track, i) => {
                    const isActive = audioTrack === i;
                    return (
                      <button
                        key={i}
                        type="button"
                        role="menuitemradio"
                        aria-checked={isActive}
                        onClick={(e) => {
                          e.stopPropagation();
                          setAudioTrack(i);
                          setOpenMenu(null);
                        }}
                        className={`kuro-video-menu-item ${isActive ? 'is-active' : ''}`}
                      >
                        <span>{track.label || track.lang || `Audio ${i + 1}`}</span>
                        {isActive && <Check size={14} />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Picture in Picture. */}
          {mobile.pipSupported && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                void togglePip();
              }}
              aria-label="Picture in Picture"
              className="kuro-video-control-button"
            >
              <PictureInPicture2 size={ICON_SIZE} />
            </button>
          )}

          {/* Theater mode. */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void toggleTheaterMode();
            }}
            aria-label={theaterMode ? 'Exit theater mode' : 'Theater mode'}
            className={`kuro-video-control-button ${theaterMode ? 'is-active' : ''}`}
          >
            <Theater size={ICON_SIZE} />
          </button>

          {/* Audio boost. */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setAudioBoost(!audioBoost);
            }}
            aria-label={audioBoost ? 'Disable audio boost' : 'Audio boost'}
            className={`kuro-video-control-button ${audioBoost ? 'is-active' : ''}`}
          >
            <VolumeBoostIcon size={ICON_SIZE} />
          </button>

          {/* Screenshot. */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void handleScreenshot();
            }}
            aria-label="Screenshot"
            className="kuro-video-control-button"
          >
            <Camera size={ICON_SIZE} />
          </button>

          {/* Fullscreen. */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void toggleFullscreen();
            }}
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
            className="kuro-video-control-button"
          >
            {isFullscreen ? (
              <Minimize size={ICON_SIZE} />
            ) : (
              <Maximize size={ICON_SIZE} />
            )}
          </button>
          </div>
        </div>
      </div>

      {mobile.isMobile && mobile.dataSaverRecommended && (
        <div className="mobile-data-saver" role="status">
          <span>Data Saver is enabled.</span>
          <button type="button" onClick={() => setQuality('480p')}>
            Use 480p
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * Entry point used by pages. Embed sources (Shivra/WCOStream fallback) are
 * played in the separate sandboxed-iframe EmbedPlayer; everything else
 * goes through the HLS/file VideoPlayerHls above.
 */
export function VideoPlayer(props: VideoPlayerProps) {
  if (props.source?.isEmbed) {
    return <EmbedPlayer source={props.source} />;
  }
  return <VideoPlayerHls {...props} />;
}
