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
  nativeHls: boolean;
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

/** Redact the query string (signed tokens) from a URL for safe logging. */
function redactUrl(url: string | undefined): string {
  if (!url) return '(no url)';
  try {
    const u = new URL(url, 'http://localhost');
    return `${u.origin}${u.pathname}?[redacted]`;
  } catch {
    return '(invalid url)';
  }
}

/** Classify an hls.js error into a coarse category for diagnostics. */
function classifyHlsError(data: { type?: string; details?: string }): string {
  const details = data.details ?? '';
  if (details === 'FRAG_LOAD_TIMEOUT') return 'FRAGMENT_LOAD_TIMEOUT';
  if (details.includes('MANIFEST')) return 'MANIFEST_LOAD_OR_PARSE';
  if (details.includes('FRAG_PARSING') || details.includes('FRAG_DECRYPT'))
    return 'FRAGMENT_PARSE_OR_DEMUX';
  if (details.includes('BUFFER_APPEND')) return 'BUFFER_APPEND';
  if (details.includes('BUFFER_INCOMPATIBLE') || details.includes('BUFFER_ADD'))
    return 'MEDIA_OR_DECODE';
  if (data.type === 'networkError') return 'HTTP_OR_NETWORK';
  if (data.type === 'mediaError') return 'MEDIA_OR_DECODE';
  return 'OTHER';
}

/** Pick the highest level at or below the target height; fall back to lowest. */
function pickInitialLevel(levels: Level[], targetHeight: number): number {
  if (levels.length === 0) return -1;
  let bestIdx = -1;
  let bestHeight = -Infinity;
  for (let i = 0; i < levels.length; i++) {
    const h = levels[i].height ?? 0;
    if (h <= targetHeight && h > bestHeight) {
      bestHeight = h;
      bestIdx = i;
    }
  }
  return bestIdx === -1 ? levels.length - 1 : bestIdx;
}

export function useHls(
  videoElement: HTMLVideoElement | null,
  src: string | null,
  config?: { referrer?: string; headers?: Record<string, string>; isM3U8?: boolean },
): UseHlsResult {
  const hlsRef = useRef<Hls | null>(null);
  const [hlsInstance, setHlsInstance] = useState<Hls | null>(null);
  const [levels, setLevels] = useState<Level[]>([]);
  const [currentLevel, setCurrentLevel] = useState<number>(-1);
  const [error, setError] = useState<Error | null>(null);
  const recoveryAttempted = useRef(false);
  const networkRetryRef = useRef(0);
  const pendingAutoRestoreRef = useRef(false);
  const [subtitleTracks, setSubtitleTracks] = useState<SubtitleTrackInfo[]>([]);
  const [audioTracks, setAudioTracks] = useState<AudioTrackInfo[]>([]);

  const configKey = config
    ? JSON.stringify([config.referrer ?? '', config.headers ?? null, config.isM3U8 ?? null])
    : '';

  const nativeHls = videoElement?.canPlayType('application/vnd.apple.mpegurl') === 'probably';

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
      pendingAutoRestoreRef.current = false;
      return;
    }

    networkRetryRef.current = 0;

    // Explicit non-HLS source: play natively instead of feeding hls.js.
    // Omitted/undefined isM3U8 keeps the previous behavior (MovieBoxPlayer).
    if (config?.isM3U8 === false) {
      videoElement.src = src;
      return () => {
        videoElement.removeAttribute('src');
        videoElement.load();
      };
    }

    if (isSupported) {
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
        syncTracks();
        // Start at the highest level at or below 480p (else the lowest) so hls.js
        // does not fetch the huge 1080p (level-0) segments that exceed the fragment
        // load timeout on slow connections. ABR is restored after the first buffered
        // fragment (see FRAG_BUFFERED below).
        const targetHeight = 480;
        const startIdx = pickInitialLevel(hls.levels || [], targetHeight);
        if (startIdx >= 0 && startIdx < (hls.levels || []).length) {
          hls.currentLevel = startIdx;
          setCurrentLevel(startIdx);
          pendingAutoRestoreRef.current = true;
          console.info(
            `[hls] initial level=${startIdx} (${hls.levels[startIdx]?.height ?? '?'}p) of ${hls.levels.length}; ABR resumes after first buffered fragment`
          );
        } else {
          setCurrentLevel(-1);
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

      // After the first media fragment is successfully buffered, restore automatic
      // ABR selection so the player can increase quality dynamically. This keeps the
      // low initial level only for startup (avoids the level-0 1080p timeout).
      hls.on(Hls.Events.FRAG_BUFFERED, () => {
        if (pendingAutoRestoreRef.current) {
          pendingAutoRestoreRef.current = false;
          hls.currentLevel = -1;
          setCurrentLevel(-1);
          console.info(
            '[hls] first fragment buffered; restored automatic ABR (currentLevel=-1)'
          );
        }
      });

      hls.on(Hls.Events.ERROR, (_, data) => {
        const frag = data.frag as
          | { level?: number; duration?: number; url?: string }
          | undefined;
        const level = frag?.level ?? data.level;
        const duration = frag?.duration;
        const status = (data as { response?: { code?: number } }).response?.code;
        const url = redactUrl(frag?.url ?? (data as { url?: string }).url);
        const category = classifyHlsError(data);
        const logLine = `[hls] ${data.fatal ? 'FATAL' : 'non-fatal'} ${category}: type=${data.type} details=${data.details} level=${level} duration=${duration} status=${status} url=${url}`;
        if (!data.fatal) {
          console.warn(logLine);
          return;
        }

        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          // HTTP 410 from the stream proxy = signed source URL expired.
          // Retrying the same URL cannot help; surface expiry immediately
          // so the caller refetches sources. This covers segment (frag)
          // load errors as well as manifest load errors. The message must
          // contain '410'/'expired' — VideoPlayer detects expiry from them.
          if (status === 410) {
            setError(new Error(`HLS source expired (HTTP 410): ${data.details}`));
            return;
          }
          if (networkRetryRef.current < MAX_NETWORK_RETRIES) {
            networkRetryRef.current += 1;
            const delay = Math.pow(2, networkRetryRef.current) * 1000; // backoff
            setTimeout(() => {
              if (hlsRef.current) hlsRef.current.startLoad();
            }, delay);
            return;
          }
          // Exhausted retries — expose fatal error for source fallback.
          setError(
            new Error(
              `HLS network error exhausted: ${data.details}${status != null ? ` (HTTP ${status})` : ''}`
            )
          );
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
        pendingAutoRestoreRef.current = false;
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
      nativeHls,
      error,
      recover,
      subtitleTracks,
      audioTracks,
      setSubtitleTrack,
      setAudioTrack,
    }),
    [hlsInstance, levels, currentLevel, error, subtitleTracks, audioTracks, nativeHls]
  );
}