export const PROVIDER_NAMES = ['consumet', 'anivexa', 'kuhi', 'miruro', 'shivra'] as const;

export type ProviderName = (typeof PROVIDER_NAMES)[number];

export interface SubtitleTrack {
  url: string;
  lang: string;
  label: string;
  default?: boolean;
  isForced?: boolean;
}

export interface SkipTimes {
  intro?: { start: number; end: number };
  outro?: { start: number; end: number };
  skipTimesSource?: 'provider' | 'detected' | 'none';
}

export interface AudioTrack {
  label: string;
  lang: string;
  url: string;
  isDefault: boolean;
}

export interface StreamSource {
  url: string;
  quality: string;
  isM3U8: boolean;
  /**
   * True when `url` is an embed page (e.g. Shivra/WCOStream), not a media
   * file. Embeds are played in a sandboxed iframe, never through the HLS
   * player or the /api/stream proxy.
   */
  isEmbed?: boolean;
  headers?: Record<string, string>;
  subtitles?: SubtitleTrack[];
  referrer?: string;
  sourceLabel?: string;
  audio?: 'sub' | 'dub';
  resolution?: string;
  qualityTier?: string;
  provider?: string;
  /** Intro/outro skip timestamps in seconds, if known. */
  skipTimes?: SkipTimes;
  /** Direct download URL when upstream provides one. */
  downloadUrl?: string;
  /** Thumbnail/sprite URL for seek preview (if available). */
  thumbnailUrl?: string;
  /** Health score 0-100 based on recent success rate. */
  healthScore?: number;
  /** All available audio tracks for this source. */
  audioTracks?: AudioTrack[];
}

export interface EpisodeInfo {
  id: string;
  number: number;
  title?: string;
  filler?: boolean;
  sources?: StreamSource[];
}

export interface ProviderSearchResult {
  id: string;
  title: string;
  image?: string;
  type?: 'TV' | 'MOVIE' | 'OVA' | 'SPECIAL';
  episodes?: number;
  status?: 'ongoing' | 'completed';
  year?: number;
  season?: string;
}

export interface ProviderDetail {
  id: string;
  title: string;
  synonyms: string[];
  image: string;
  cover: string;
  description: string;
  type: string;
  status: string;
  episodes: number;
  genres: string[];
  episodesList: EpisodeInfo[];
  season?: string;
  year?: number;
}

export interface StreamingProvider {
  readonly name: ProviderName;
  readonly baseUrl: string;
  readonly priority: number;
  readonly supportsDub: boolean;
  readonly supportsSub: boolean;

  search(query: string, page?: number): Promise<ProviderSearchResult[]>;
  getAnimeInfo(providerId: string): Promise<ProviderDetail>;
  getEpisodeSources(
    providerId: string,
    providerEpisodeId: string,
    audio?: 'sub' | 'dub'
  ): Promise<StreamSource[]>;
  healthCheck(): Promise<boolean>;
}

export type AudioKind = 'sub' | 'dub';

/**
 * Filter sources by requested audio mode.
 * - No audio requested: keep everything (provider default, backward compatible).
 * - Tagged sources: keep only matching audio, drop the opposite mode.
 * - Untagged sources: audio mode is unknown, so keep only for 'sub'
 *   (most providers' default/untagged streams are sub) and drop for 'dub'
 *   rather than presenting wrong-mode audio as dub.
 */
export function filterSourcesForAudio<T extends { audio?: AudioKind }>(
  sources: T[],
  audio?: AudioKind
): T[] {
  if (!audio) return sources;
  return sources.filter((s) => {
    if (s.audio) return s.audio === audio;
    return audio === 'sub';
  });
}

/** Distinct tagged audio values present in a source list. */
export function availableAudioOf(
  sources: Array<{ audio?: AudioKind }>
): AudioKind[] {
  const seen = new Set<AudioKind>();
  for (const s of sources) {
    if (s.audio) seen.add(s.audio);
  }
  return [...seen];
}