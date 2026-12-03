import { useCallback, useEffect, useRef, useState } from 'react';
import { usePlayerStore } from '../../store/usePlayerStore';
import { useShallow } from 'zustand/react/shallow';
import type { StreamSource, SubtitleTrack } from '../../types/streaming';
import { useHls } from './useHls';
import { useMobilePlayer } from '../../hooks/useMobilePlayer';

interface VideoPlayerProps {
  source: StreamSource | null;
  onReady?: (player: unknown) => void;
  onError?: (error: Error) => void;
  onEnded?: () => void;
  onPause?: () => void;
  onTimeUpdate?: (currentTime: number, duration: number) => void;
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

export function VideoPlayer({
  source,
  onReady,
  onError,
  onEnded,
  onPause,
  onTimeUpdate,
  initialTime = 0,
  preferredSubtitleLang,
  onLevelsChange,
  onSourceExpired,
}: VideoPlayerProps) {
  const [videoElement, setVideoElement] = useState<HTMLVideoElement | null>(null);
  const [isBuffering, setIsBuffering] = useState(false);

  const {
    isPlaying,
    volume,
    playbackRate,
    quality,
    currentSubtitle,
    subtitleOffset,
    subtitleStyle,
    audioTrack,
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
    }))
  );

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
  } = useHls(videoElement, source?.url ?? null, {
    referrer: source?.referrer,
    headers: source?.headers,
  });

  const callbacksRef = useRef({
    onReady,
    onError,
    onEnded,
    onPause,
    onTimeUpdate,
  });
  callbacksRef.current = { onReady, onError, onEnded, onPause, onTimeUpdate };

  const seekBy = (delta: number) => {
    if (!videoElement) return;
    videoElement.currentTime = Math.max(
      0,
      Math.min(videoElement.duration || Infinity, videoElement.currentTime + delta)
    );
  };

  const mobile = useMobilePlayer({ videoElement, onSeek: seekBy });

  const readyFiredRef = useRef(false);
  const expiredFiredRef = useRef(false);
  const lastReportedTimeRef = useRef(0);
  const cueBaseTimesRef = useRef(
    new WeakMap<TextTrackCue, { start: number; end: number }>()
  );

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

  // ---- Preferred subtitle language (native sidecar tracks) ----
  useEffect(() => {
    if (!preferredSubtitleLang || nativeSubtitleTracks.length === 0) return;
    if (source?.audio === 'dub') return;
    const match = nativeSubtitleTracks.find(
      (track) => track.lang.toLowerCase() === preferredSubtitleLang.toLowerCase()
    );
    if (match) selectSubtitle(match);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preferredSubtitleLang, subtitleKey, selectSubtitle, source?.audio]);

  // ---- Initialize audio track ONCE per source ----
  useEffect(() => {
    if (audioTrack !== -1) return;
    if (manifestAudioTracks.length === 0) return;
    setAudioTrack(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audioKey, audioTrack, setAudioTrack]);

  // ---- Propagate user's audio choice to hls.js ----
  useEffect(() => {
    if (audioTrack < 0) return;
    if (audioTrack >= manifestAudioTracks.length) return;
    setHlsAudioTrack(audioTrack);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audioTrack, audioKey, setHlsAudioTrack]);

  // ---- Register HLS subtitle metadata with the store ----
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

  // ---- Register HLS audio metadata with the store ----
  useEffect(() => {
    setAudioTracks(manifestAudioTracks);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audioKey, setAudioTracks]);

  // ---- HLS error → caller ----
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

  // ---- Emit available levels ----
  useEffect(() => {
    if (!onLevelsChange) return;
    onLevelsChange(levels.map((l) => ({ height: l.height, bitrate: l.bitrate })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [levelsKey, onLevelsChange]);

  // ---- Quality selection ----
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

  // ---- Subtitle offset: one-shot apply on cue load, optional poll when offset !== 0 ----
  const offsetTimerRef = useRef<number | null>(null);
  const clearOffsetTimer = () => {
    if (offsetTimerRef.current !== null) {
      window.clearInterval(offsetTimerRef.current);
      offsetTimerRef.current = null;
    }
  };

  const applySubtitleOffset = useCallback(() => {
    const video = videoElement;
    if (!video || !currentSubtitle) return;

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
      for (let i = 0; i < video.textTracks.length; i += 1) {
        const track = video.textTracks[i];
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
  }, [videoElement, currentSubtitle, hls, subtitleOffset]);

  // One-shot apply whenever offset, subtitle, or hls changes.
  useEffect(() => {
    if (!videoElement || !currentSubtitle) return;
    applySubtitleOffset();
  }, [videoElement, currentSubtitle, applySubtitleOffset]);

  // Poll only when offset is nonzero (late-loaded cues may not exist yet).
  useEffect(() => {
    clearOffsetTimer();
    if (subtitleOffset !== 0) {
      offsetTimerRef.current = window.setInterval(applySubtitleOffset, 500);
    }
    return () => clearOffsetTimer();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subtitleOffset, applySubtitleOffset]);

  // cuechange-driven apply so late-loaded cues get the offset without polling.
  useEffect(() => {
    const video = videoElement;
    if (!video || !currentSubtitle) return;
    const handler = () => applySubtitleOffset();
    video.addEventListener('cuechange', handler);
    return () => {
      if (video) video.removeEventListener('cuechange', handler);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoElement, currentSubtitle, applySubtitleOffset]);

  // ---- Preferred subtitle language for HLS subtitles ----
  useEffect(() => {
    if (!preferredSubtitleLang || manifestSubtitleTracks.length === 0) return;
    if (source?.audio === 'dub') return;
    const index = manifestSubtitleTracks.findIndex(
      (track) =>
        String(track.lang ?? '').toLowerCase() ===
        preferredSubtitleLang.toLowerCase()
    );
    if (index >= 0) setSubtitleTrack(index);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preferredSubtitleLang, subtitleKey, setSubtitleTrack, source?.audio]);

  // ---- Reflect currentSubtitle selection into hls.js ----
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

  // ---- Media element event wiring ----
  useEffect(() => {
    const video = videoElement;
    if (!video) return;

    const handleTimeUpdate = () => {
      const ct = video.currentTime;
      const dur = video.duration;
      if (typeof ct !== 'number') return;

      callbacksRef.current.onTimeUpdate?.(ct, dur);

      if (Math.abs(ct - lastReportedTimeRef.current) >= 1) {
        lastReportedTimeRef.current = ct;
        setCurrentTime(ct);
      }
    };

    const handleLoadedMetadata = () => {
      const dur = video.duration;
      if (typeof dur === 'number' && dur > 0) setDuration(dur);
      if (initialTime > 0 && Number.isFinite(initialTime)) {
        const target = Math.min(initialTime, Math.max(0, dur || initialTime));
        try {
          video.currentTime = target;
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
        callbacksRef.current.onReady?.(video);
      }
    };

    const handlePause = () => {
      setPlaying(false);
      callbacksRef.current.onPause?.();
    };

    const handleEnded = () => {
      setPlaying(false);
      callbacksRef.current.onEnded?.();
    };

    const handleError = () => {
      const err = video.error;
      callbacksRef.current.onError?.(
        new Error(err?.message || `MediaError code ${err?.code ?? 'unknown'}`)
      );
    };

    const handleVolumeChange = () => {
      const vol = video.volume;
      if (typeof vol === 'number' && Math.abs(vol - volume) > 0.01)
        setVolume(vol);
    };

    const handleRateChange = () => {
      const rate = video.playbackRate;
      if (typeof rate === 'number' && rate !== playbackRate)
        setPlaybackRate(rate);
    };

    // Buffering state handlers - native media events are the source of truth
    // hls.js fragment/level loading events fire during normal pipeline operation
    // and do not indicate actual buffering, so they are intentionally NOT used.
    const handleWaiting = () => setIsBuffering(true);
    const handleStalled = () => setIsBuffering(true);
    const handleSeeking = () => setIsBuffering(true);
    const handlePlaying = () => setIsBuffering(false);
    const handleSeeked = () => setIsBuffering(false);
    const handleCanPlay = () => setIsBuffering(false);
    const handleLoadStart = () => setIsBuffering(true);

    video.addEventListener('timeupdate', handleTimeUpdate);
    video.addEventListener('loadedmetadata', handleLoadedMetadata);
    video.addEventListener('play', handlePlay);
    video.addEventListener('playing', handlePlaying);
    video.addEventListener('pause', handlePause);
    video.addEventListener('ended', handleEnded);
    video.addEventListener('error', handleError);
    video.addEventListener('waiting', handleWaiting);
    video.addEventListener('stalled', handleStalled);
    video.addEventListener('seeking', handleSeeking);
    video.addEventListener('seeked', handleSeeked);
    video.addEventListener('canplay', handleCanPlay);
    video.addEventListener('loadstart', handleLoadStart);
    video.addEventListener('volumechange', handleVolumeChange);
    video.addEventListener('ratechange', handleRateChange);

    // Immediate check: if video already has enough data buffered, don't show spinner
    if (video.readyState >= 3) {
      setIsBuffering(false);
    }

    return () => {
      if (!video) return;
      video.removeEventListener('timeupdate', handleTimeUpdate);
      video.removeEventListener('loadedmetadata', handleLoadedMetadata);
      video.removeEventListener('play', handlePlay);
      video.removeEventListener('playing', handlePlaying);
      video.removeEventListener('pause', handlePause);
      video.removeEventListener('ended', handleEnded);
      video.removeEventListener('error', handleError);
      video.removeEventListener('waiting', handleWaiting);
      video.removeEventListener('stalled', handleStalled);
      video.removeEventListener('seeking', handleSeeking);
      video.removeEventListener('seeked', handleSeeked);
      video.removeEventListener('canplay', handleCanPlay);
      video.removeEventListener('loadstart', handleLoadStart);
      video.removeEventListener('volumechange', handleVolumeChange);
      video.removeEventListener('ratechange', handleRateChange);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoElement, initialTime, onPause]);

  // ---- isPlaying → play/pause ----
  useEffect(() => {
    const video = videoElement;
    if (!video) return;
    if (isPlaying) {
      if (video.paused) {
        const promise = video.play();
        if (promise && typeof promise.catch === 'function') promise.catch(() => {});
      }
    } else if (!video.paused) {
      video.pause();
    }
  }, [isPlaying, videoElement]);

  // ---- Autoplay on source change if store says playing ----
  useEffect(() => {
    const video = videoElement;
    if (!video || !source) return;

    const startIfPlaying = () => {
      if (usePlayerStore.getState().isPlaying && video.paused) {
        const promise = video.play();
        if (promise && typeof promise.catch === 'function') promise.catch(() => {});
      }
    };

    video.addEventListener('loadedmetadata', startIfPlaying);
    return () => {
      if (video) video.removeEventListener('loadedmetadata', startIfPlaying);
    };
  }, [videoElement, source]);

  // ---- Store → element sync ----
  useEffect(() => {
    const video = videoElement;
    if (!video) return;
    if (Math.abs(video.volume - volume) > 0.01) video.volume = volume;
  }, [volume, videoElement]);

  useEffect(() => {
    const video = videoElement;
    if (!video) return;
    if (video.playbackRate !== playbackRate) video.playbackRate = playbackRate;
  }, [playbackRate, videoElement]);

  // ---- Reset on source change ----
  useEffect(() => {
    readyFiredRef.current = false;
    lastReportedTimeRef.current = 0;
    cueBaseTimesRef.current = new WeakMap();
  }, [sourceUrl]);

  useEffect(() => {
    expiredFiredRef.current = false;
  }, [sourceUrl]);

  return (
    <div className={`w-full aspect-video bg-black subtitle-style-${subtitleStyle}`}>
      <video
        ref={setVideoElement}
        className="w-full h-full"
        onTouchStart={mobile.onTouchStart}
        onTouchEnd={mobile.onTouchEnd}
        playsInline
        controls
        crossOrigin="anonymous"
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

      {isBuffering && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/40 z-10">
          <div className="animate-spin rounded-full h-8 w-8 border-4 border-indigo-500 border-t-transparent"></div>
          <span className="ml-2 text-sm text-white font-medium">Buffering…</span>
        </div>
      )}

      {mobile.isMobile && mobile.dataSaverRecommended && (
        <div className="mobile-data-saver" role="status">
          <span>Data Saver is enabled.</span>
          <button type="button" onClick={() => setQuality('480p')}>
            Use 480p
          </button>
        </div>
      )}

      {mobile.isMobile && mobile.pipSupported && (
        <button
          type="button"
          className="mobile-pip-button"
          onClick={() => void mobile.enterPip()}
          aria-label="Picture in Picture"
        >
          PiP
        </button>
      )}
    </div>
  );
}