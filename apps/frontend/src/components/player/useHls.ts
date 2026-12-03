import { useEffect, useRef, useState, useMemo } from 'react';
import Hls from 'hls.js';
import type { Level } from 'hls.js';

const isSupported = Hls.isSupported();

interface SubtitleTrackInfo {
  lang?: string;
  name?: string;
  label?: string;
  default?: boolean;
}

interface AudioTrackInfo {
  lang?: string;
  name?: string;
  label?: string;
}

interface UseHlsResult {
  hls: Hls | null;
  levels: Level[];
  currentLevel: number;
  setLevel: (level: number) => void;
  isSupported: boolean;
  error: Error | null;
  recover: () => void;
  subtitleTracks: SubtitleTrackInfo[];
  audioTracks: AudioTrackInfo[];
  setSubtitleTrack: (index: number) => void;
  setAudioTrack: (index: number) => void;
}

function mapSubtitleTracks(hls: Hls | null): SubtitleTrackInfo[] {
  const tracks = (hls as any)?.subtitleTracks ?? [];
  return tracks.map((track: any) => ({
    lang: track.lang,
    name: track.name,
    label: track.name ?? track.label,
    default: track.default ?? track.forced ?? false,
  }));
}

function mapAudioTracks(hls: Hls | null): AudioTrackInfo[] {
  const tracks = hls?.audioTracks ?? [];
  return tracks.map((track: any) => ({
    lang: track.lang,
    name: track.name,
    label: track.name ?? track.label,
  }));
}

export function useHls(
  videoElement: HTMLVideoElement | null,
  src: string | null,
  config?: { referrer?: string; headers?: Record<string, string> },
): UseHlsResult {
  const hlsRef = useRef<Hls | null>(null);
  const [hlsInstance, setHlsInstance] = useState<Hls | null>(null);
  const [levels, setLevels] = useState<Level[]>([]);
  const [currentLevel, setCurrentLevel] = useState<number>(-1);
  const [error, setError] = useState<Error | null>(null);
  const recoveryAttempted = useRef(false);
  const networkRetryRef = useRef(0);
  const [subtitleTracks, setSubtitleTracks] = useState<SubtitleTrackInfo[]>([]);
  const [audioTracks, setAudioTracks] = useState<AudioTrackInfo[]>([]);

  const configKey = config
    ? JSON.stringify([config.referrer ?? '', config.headers ?? null])
    : '';

  useEffect(() => {
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
      setHlsInstance(null);
    }

    if (!videoElement || !src) {
      setLevels([]);
      setCurrentLevel(-1);
      setError(null);
      setSubtitleTracks([]);
      setAudioTracks([]);
      recoveryAttempted.current = false;
      return;
    }

    networkRetryRef.current = 0;

    const nativeHls = videoElement.canPlayType('application/vnd.apple.mpegurl');

    if (isSupported) {
      const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
      const dataSaver = Boolean(connection?.saveData);

      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false, // lowLatencyMode causes timing glitches on VOD, not LL streams
        capLevelToPlayerSize: true,
        abrEwmaDefaultEstimate: 500000, // ~500kbps default for weak/mid-range networks
        maxBufferLength: 30,
        maxMaxBufferLength: 60,
        backBufferLength: 30,
        startFragPrefetch: true,
        // Retry settings for flaky mobile networks.
        fragLoadingMaxRetry: 4,
        fragLoadingTimeOut: 15_000,
        fragLoadingRetryDelay: 1000,
        manifestLoadingMaxRetry: 3,
        manifestLoadingTimeOut: 15_000,
        manifestLoadingRetryDelay: 2000,
      });
      hlsRef.current = hls;
      setHlsInstance(hls);

      if (config?.headers || config?.referrer) {
        hls.config.xhrSetup = (xhr: XMLHttpRequest) => {
          if (config.headers) {
            for (const [k, v] of Object.entries(config.headers)) {
              try {
                xhr.setRequestHeader(k, v);
              } catch {
                /* header rejected by browser — skip */
              }
            }
          }
          if (config.referrer) {
            try {
              xhr.setRequestHeader('Referer', config.referrer);
            } catch {
              /* Referer is forbidden header in browsers */
            }
          }
        };
      }

      const syncTracks = () => {
        setSubtitleTracks(mapSubtitleTracks(hls));
        setAudioTracks(mapAudioTracks(hls));
      };

      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        setLevels(hls.levels || []);
        setCurrentLevel(-1);
        syncTracks();
        // Data saver: start capped at 480p on slow/metered connections.
        if (dataSaver && hls.levels.length > 0) {
          const level480 = hls.levels.findIndex((l) => l.height <= 480);
          if (level480 >= 0) {
            hls.currentLevel = level480;
            setCurrentLevel(level480);
          }
        }
      });

      hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, syncTracks);
      hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, syncTracks);

      hls.on(Hls.Events.LEVEL_SWITCHED, () => {
        if (hls.currentLevel !== -1 && hls.currentLevel < hls.levels.length) {
          setCurrentLevel(hls.currentLevel);
        }
      });


      const MAX_NETWORK_RETRIES = 3;

      // Reset recovery state on successful fragment load so later blips can recover.
      hls.on(Hls.Events.FRAG_LOADED, () => {
        recoveryAttempted.current = false;
        networkRetryRef.current = 0;
      });

      hls.on(Hls.Events.ERROR, (_, data) => {
        if (!data.fatal) {
          const fragInfo = data.frag ? `level=${data.frag.level}` : '';
          console.warn(
            `[hls.js] Non-fatal error: ${data.type} - ${data.details}`,
            fragInfo
          );
          return;
        }

        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          if (networkRetryRef.current < MAX_NETWORK_RETRIES) {
            networkRetryRef.current += 1;
            const delay = Math.pow(2, networkRetryRef.current) * 1000; // backoff
            setTimeout(() => {
              if (hlsRef.current) hlsRef.current.startLoad();
            }, delay);
            return;
          }
          // Exhausted retries — expose fatal error for source fallback.
          setError(new Error(`HLS network error exhausted: ${data.details}`));
          return;
        }

        if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          if (!recoveryAttempted.current) {
            recoveryAttempted.current = true;
            hls.recoverMediaError();
            return;
          }
          // Second MEDIA_ERROR: swap audio codec, then recover again.
          try {
            hls.swapAudioCodec();
            hls.recoverMediaError();
            return;
          } catch {
            /* fall through to exposed error */
          }
          setError(new Error(`HLS media error: ${data.details}`));
          return;
        }

        setError(new Error(`HLS Error: ${data.type} - ${data.details}`));
      });

      hls.loadSource(src);
      hls.attachMedia(videoElement);

      return () => {
        hls.destroy();
        hlsRef.current = null;
        setHlsInstance(null);
        setLevels([]);
        setCurrentLevel(-1);
        setError(null);
        setSubtitleTracks([]);
        setAudioTracks([]);
        recoveryAttempted.current = false;
        networkRetryRef.current = 0;
      };
    }

    if (nativeHls) {
      videoElement.src = src;
      return () => {
        videoElement.removeAttribute('src');
        videoElement.load();
      };
    }

    setError(
      new Error(
        'Unsupported playback: neither hls.js nor native HLS is supported in this browser'
      )
    );
    return;
  }, [videoElement, src, configKey]);

  const setLevel = (level: number) => {
    if (hlsRef.current) {
      hlsRef.current.currentLevel = level;
      setCurrentLevel(level);
    }
  };

  const setSubtitleTrack = (index: number) => {
    if (hlsRef.current) {
      // Setting subtitleDisplay enables cue rendering. Without this,
      // hls.js parses cues but never shows them.
      hlsRef.current.subtitleDisplay = index >= 0;
      hlsRef.current.subtitleTrack = index;
    }
  };

  const setAudioTrack = (index: number) => {
    if (hlsRef.current) hlsRef.current.audioTrack = index;
  };

  const recover = () => {
    if (hlsRef.current) {
      hlsRef.current.recoverMediaError();
      setError(null);
      recoveryAttempted.current = false;
    }
  };

  return useMemo(
    () => ({
      hls: hlsInstance,
      levels,
      currentLevel,
      setLevel,
      isSupported,
      error,
      recover,
      subtitleTracks,
      audioTracks,
      setSubtitleTrack,
      setAudioTrack,
    }),
    [hlsInstance, levels, currentLevel, error, subtitleTracks, audioTracks]
  );
}