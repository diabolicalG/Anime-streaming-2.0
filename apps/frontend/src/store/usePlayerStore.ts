import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { StreamSource, SubtitleTrack } from '../types/streaming';

interface AudioTrackInfo {
  lang?: string;
  name?: string;
  label?: string;
}

export type SubtitleStyle = 'default' | 'large' | 'high-contrast';

interface PlayerState {
  sources: StreamSource[];
  currentSource: StreamSource | null;
  subtitles: SubtitleTrack[];
  currentSubtitle: SubtitleTrack | null;
  quality: string;
  isPlaying: boolean;
  volume: number;
  playbackRate: number;
  currentTime: number;
  duration: number;
  fullscreen: boolean;
  pip: boolean;
  resumePosition: number;
  subtitleOffset: number;
  subtitleStyle: SubtitleStyle;
  audioTrack: number;
  audioTracks: AudioTrackInfo[];
  audioMode: 'sub' | 'dub';

  setAudioMode: (mode: 'sub' | 'dub') => void;
  setManifestSubtitles: (tracks: SubtitleTrack[]) => void;
  setAudioTracks: (tracks: AudioTrackInfo[]) => void;
  setResumePosition: (position: number) => void;
  setSubtitleOffset: (offset: number) => void;
  setSubtitleStyle: (style: SubtitleStyle) => void;
  setAudioTrack: (track: number) => void;

  setSources: (sources: StreamSource[]) => void;
  selectSource: (source: StreamSource) => void;
  selectSubtitle: (subtitle: SubtitleTrack | null) => void;
  setQuality: (quality: string) => void;
  setPlaying: (playing: boolean) => void;
  setVolume: (volume: number) => void;
  setPlaybackRate: (rate: number) => void;
  setCurrentTime: (time: number) => void;
  setDuration: (duration: number) => void;
  toggleFullscreen: () => void;
  togglePip: () => void;
  reset: () => void;
}

const pickDefaultSubtitle = (tracks: SubtitleTrack[]): SubtitleTrack | null =>
  tracks.find((t) => t.default) ?? tracks[0] ?? null;

const initialState = {
  sources: [] as StreamSource[],
  currentSource: null as StreamSource | null,
  subtitles: [] as SubtitleTrack[],
  currentSubtitle: null as SubtitleTrack | null,
  quality: 'auto',
  isPlaying: false,
  volume: 0.5,
  playbackRate: 1,
  currentTime: 0,
  duration: 0,
  fullscreen: false,
  pip: false,
  resumePosition: 0,
  subtitleOffset: 0,
  subtitleStyle: 'default' as SubtitleStyle,
  audioTrack: -1,
  audioTracks: [] as AudioTrackInfo[],
  audioMode: 'sub' as 'sub' | 'dub',
};

export const usePlayerStore = create<PlayerState>()(
  persist(
    (set) => ({
      ...initialState,

      setAudioMode: (audioMode) => set({ audioMode }),

      setSources: (sources) => {
        const first = sources[0] ?? null;
        const subtitles = first?.subtitles ?? [];
        set({
          sources,
          currentSource: first,
          subtitles,
          currentSubtitle:
            first?.audio === 'dub' ? null : pickDefaultSubtitle(subtitles),
          currentTime: 0,
          duration: 0,
          audioTrack: -1,
          audioTracks: [],
        });
      },

      selectSource: (source) => {
        const subtitles = source.subtitles ?? [];
        set({
          currentSource: source,
          subtitles,
          currentSubtitle:
            source.audio === 'dub' ? null : pickDefaultSubtitle(subtitles),
          audioTrack: -1,
          audioTracks: [],
        });
      },

      selectSubtitle: (subtitle) => set({ currentSubtitle: subtitle }),
      setQuality: (quality) => set({ quality }),
      setPlaying: (isPlaying) => set({ isPlaying }),
      setVolume: (volume) => set({ volume }),
      setPlaybackRate: (playbackRate) => set({ playbackRate }),
      setCurrentTime: (currentTime) => set({ currentTime }),
      setDuration: (duration) => set({ duration }),
      toggleFullscreen: () => set((state) => ({ fullscreen: !state.fullscreen })),
      togglePip: () => set((state) => ({ pip: !state.pip })),
      setResumePosition: (resumePosition) => set({ resumePosition }),
      setSubtitleOffset: (subtitleOffset) => set({ subtitleOffset }),
      setSubtitleStyle: (subtitleStyle) => set({ subtitleStyle }),
      setAudioTrack: (audioTrack) => set({ audioTrack }),

      setManifestSubtitles: (tracks) =>
        set({
          subtitles: tracks,
          currentSubtitle: pickDefaultSubtitle(tracks),
        }),

      setAudioTracks: (audioTracks) => set({ audioTracks }),

      reset: () => {
        set({ ...initialState });
        try {
          localStorage.removeItem('kuro-player-storage');
        } catch {
          /* ignore */
        }
      },
    }),
    {
      name: 'kuro-player-storage',
      version: 1,
      partialize: (state) => ({
        volume: state.volume,
        playbackRate: state.playbackRate,
        subtitleStyle: state.subtitleStyle,
        quality: state.quality,
        audioMode: state.audioMode,
      }),
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<PlayerState>;
        return {
          ...current,
          volume: typeof p.volume === 'number' ? p.volume : current.volume,
          playbackRate:
            typeof p.playbackRate === 'number' ? p.playbackRate : current.playbackRate,
          subtitleStyle:
            (p.subtitleStyle as
              | 'default'
              | 'large'
              | 'high-contrast'
              | undefined) ?? current.subtitleStyle,
          quality: p.quality ?? current.quality,
          audioMode:
            p.audioMode === 'sub' || p.audioMode === 'dub'
              ? p.audioMode
              : current.audioMode,
        };
      },
    }
  )
);