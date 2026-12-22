import { providerRegistry } from './index';
import { ProviderName, StreamSource, SubtitleTrack } from './Provider';

export { filterSourcesForAudio, availableAudioOf } from './Provider';

export interface NormalizedStreamSource extends StreamSource {
  url: string;
  quality: string;
  isM3U8: boolean;
  resolution?: '240p' | '360p' | '480p' | '720p' | '1080p' | '4K';
  qualityTier?: 'SD' | 'HD' | 'FHD' | 'UHD';
  sourceLabel?: string;
  provider?: string;
  subtitleTracks?: SubtitleTrack[];
  skipTimes?: StreamSource['skipTimes'];
  thumbnailUrl?: string;
  downloadUrl?: string;
  healthScore?: number;
  audioTracks?: StreamSource['audioTracks'];
}

export interface StreamResolutionError {
  code: 'NO_SOURCES' | 'PROVIDER_UNAVAILABLE' | 'CIRCUIT_BREAKER_OPEN' | 'VALIDATION_ERROR';
  failureType: 'NONE' | 'RESOLUTION' | 'SOURCE' | 'PLAYBACK';
  message: string;
  retryable: boolean;
  originalProvider?: string;
  details?: unknown;
}

export interface StreamResolutionResult {
  sources: NormalizedStreamSource[];
  error?: StreamResolutionError;
  resolvedProvider?: string;
}

export type DelayFn = (ms: number, signal?: AbortSignal) => Promise<void>;

export class StreamResolver {
  private static readonly MAX_RETRIES = 3;
  private static readonly BASE_BACKOFF_MS = 500;

  private static defaultDelay: DelayFn = (ms, signal) =>
    new Promise((resolve, reject) => {
      const timeout = setTimeout(resolve, ms);
      if (signal) {
        const onAbort = () => {
          clearTimeout(timeout);
          const err = new Error('Aborted') as Error & { name: 'AbortError' };
          err.name = 'AbortError';
          reject(err);
        };
        if (signal.aborted) {
          onAbort();
        } else {
          signal.addEventListener('abort', onAbort, { once: true });
        }
      }
    });

  async resolveSources(
    providerId: string | number,
    episode: number,
    providerEpisodeId?: string,
    options?: { signal?: AbortSignal; delay?: DelayFn; providerName?: ProviderName; audio?: 'sub' | 'dub' },
  ): Promise<StreamResolutionResult> {
    const { signal, delay = StreamResolver.defaultDelay, providerName, audio } = options || {};

    if (signal?.aborted) {
      const err = new Error('Aborted') as Error & { name: 'AbortError' };
      err.name = 'AbortError';
      throw err;
    }

    let rawSources: StreamSource[];

    try {
      if (!providerEpisodeId) {
        return {
          sources: [],
          error: {
            code: 'VALIDATION_ERROR',
            failureType: 'RESOLUTION',
            message: 'providerEpisodeId is required for episode source resolution',
            retryable: false,
          },
        };
      }
      rawSources = providerName
        ? await providerRegistry.getEpisodeSourcesFromProvider(
            providerName,
            String(providerId),
            providerEpisodeId,
            audio,
          )
        : await providerRegistry.getEpisodeSourcesWithFallback(String(providerId), providerEpisodeId, audio);
    } catch (error) {
      const err = error as Error & { code?: string; details?: unknown };
      const isCircuitBreakerOpen = err.name === 'OpenCircuitError';
      const isNoSources = err.code === 'NO_SOURCES';

      return {
        sources: [],
        error: {
          code: isCircuitBreakerOpen
            ? 'CIRCUIT_BREAKER_OPEN'
            : isNoSources
              ? 'NO_SOURCES'
              : 'PROVIDER_UNAVAILABLE',
          failureType: isNoSources ? 'RESOLUTION' : 'SOURCE',
          message: err.message || 'Unknown provider error',
          retryable: !isNoSources,
          details: err.details,
        },
      };
    }

    if (signal?.aborted) {
      const err = new Error('Aborted') as Error & { name: 'AbortError' };
      err.name = 'AbortError';
      throw err;
    }

    if (rawSources.length === 0) {
      return {
        sources: [],
        error: {
          code: 'NO_SOURCES',
          failureType: 'RESOLUTION',
          message: 'No stream sources available for this episode',
          retryable: false,
        },
      };
    }

    const normalized = this.normalizeSources(rawSources, providerName);

    return { sources: normalized };
  }

  private parseHeight(quality: string): number | undefined {
    const match = quality.match(/(\d{3,4})\s*p/i) ?? quality.match(/^\s*(\d{3,4})\s*$/);
    return match ? Number(match[1]) : undefined;
  }

  private resolutionFromHeight(height: number): NormalizedStreamSource['resolution'] {
    if (height >= 2160) return '4K';
    if (height === 1080) return '1080p';
    if (height === 720) return '720p';
    if (height === 480) return '480p';
    if (height === 360) return '360p';
    if (height === 240) return '240p';
    return undefined;
  }

  private hostnameOf(url?: string): string | undefined {
    if (!url) return undefined;
    try {
      return new URL(url).hostname || undefined;
    } catch {
      return undefined;
    }
  }

  private normalizeSources(
    sources: StreamSource[],
    providerName?: ProviderName,
  ): NormalizedStreamSource[] {
    const seenUrls = new Set<string>();
    const deduped: NormalizedStreamSource[] = [];

    for (const source of sources) {
      if (seenUrls.has(source.url)) continue;
      seenUrls.add(source.url);

      const height = this.parseHeight(source.quality);
      const qualityTier = height === undefined ? undefined : this.classifyQuality(height);
      const resolution = height === undefined ? undefined : this.resolutionFromHeight(height);

      const subtitles: SubtitleTrack[] = source.subtitles?.map(st => ({
        url: st.url,
        lang: st.lang,
        label: st.label || st.lang.toUpperCase(),
        default: st.default,
      })) || [];

      deduped.push({
        ...source,
        subtitles,
        resolution,
        qualityTier,
        sourceLabel: this.hostnameOf(source.referrer),
        provider: providerName,
        skipTimes: source.skipTimes,
        thumbnailUrl: source.thumbnailUrl,
        downloadUrl: source.downloadUrl,
        healthScore: source.healthScore,
        audioTracks: source.audioTracks,
      });
    }

    return deduped.sort((a, b) => {
      if (a.isM3U8 !== b.isM3U8) return a.isM3U8 ? -1 : 1;
      const height = (value?: string) => (value ? (this.parseHeight(value) ?? 0) : 0);
      return height(b.quality) - height(a.quality);
    });
  }

  private classifyQuality(height: number): 'SD' | 'HD' | 'FHD' | 'UHD' {
    if (height <= 360) return 'SD';
    if (height <= 720) return 'HD';
    if (height <= 1080) return 'FHD';
    return 'UHD';
  }

  async resolveWithRetry(
    providerId: string | number,
    episode: number,
    retries = StreamResolver.MAX_RETRIES,
    providerEpisodeId?: string,
    options?: { signal?: AbortSignal; delay?: DelayFn; providerName?: ProviderName; audio?: 'sub' | 'dub' },
  ): Promise<StreamResolutionResult> {
    const { signal, delay = StreamResolver.defaultDelay, providerName, audio } = options || {};

    let lastError: StreamResolutionError | undefined;

    for (let attempt = 0; attempt < retries; attempt++) {
      if (signal?.aborted) {
        const err = new Error('Aborted') as Error & { name: 'AbortError' };
        err.name = 'AbortError';
        throw err;
      }

      const result = await this.resolveSources(providerId, episode, providerEpisodeId, { signal, delay, providerName, audio });
      if (!result.error) return result;
      lastError = result.error;

      const shouldRetry = result.error!.retryable && attempt < retries - 1;

      if (shouldRetry) {
        const backoff = StreamResolver.BASE_BACKOFF_MS * Math.pow(2, attempt);
        await delay(backoff, signal);
        if (signal?.aborted) {
          const err = new Error('Aborted') as Error & { name: 'AbortError' };
          err.name = 'AbortError';
          throw err;
        }
      }
    }

    return {
      sources: [],
      error: lastError!,
    };
  }
}

export const streamResolver = new StreamResolver();