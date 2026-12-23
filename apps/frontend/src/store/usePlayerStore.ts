import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { StreamSource, SubtitleTrack } from '../types/streaming';

interface AudioTrackInfo {
  lang?: string;
  name?: string;
  label?: string;
}

export type SubtitleStyle = 'default' | 'large' | 'high-contrast';

export type PlayerTheme = 'default' | 'midnight' | 'sakura' | 'neon' | 'retro' | 'forest';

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
  theaterMode: boolean;
  resumePosition: number;
  subtitleOffset: number;
  subtitleStyle: SubtitleStyle;
  audioTrack: number;
  audioTracks: AudioTrackInfo[];
  audioMode: 'sub' | 'dub';
  autoSkipIntro: boolean;
  autoSkipOutro: boolean;
  autoNextDelay: number;
  forceMaxQuality: boolean;
  audioBoost: boolean;
  accentColor: string;
  theme: 'light' | 'dark' | 'system';
  playerTheme: PlayerTheme;
  reducedMotion: boolean;
  highContrast: boolean;
  dyslexiaFont: boolean;
  colorblindMode: 'protanopia' | 'deuteranopia' | 'tritanopia' | null;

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
  toggleTheaterMode: () => void;
  setTheaterMode: (enabled: boolean) => void;
  setAutoSkipIntro: (enabled: boolean) => void;
  setAutoSkipOutro: (enabled: boolean) => void;
  setAutoNextDelay: (delay: number) => void;
  setForceMaxQuality: (enabled: boolean) => void;
  setAudioBoost: (enabled: boolean) => void;
  setAccentColor: (color: string) => void;
  setTheme: (theme: 'light' | 'dark' | 'system') => void;
  setPlayerTheme: (theme: PlayerTheme) => void;
  setReducedMotion: (enabled: boolean) => void;
  setHighContrast: (enabled: boolean) => void;
  setDyslexiaFont: (enabled: boolean) => void;
  setColorblindMode: (mode: 'protanopia' | 'deuteranopia' | 'tritanopia' | null) => void;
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
  theaterMode: false,
  resumePosition: 0,
  subtitleOffset: 0,
  subtitleStyle: 'default' as SubtitleStyle,
  audioTrack: -1,
  audioTracks: [] as AudioTrackInfo[],
  audioMode: 'sub' as 'sub' | 'dub',
  autoSkipIntro: true,
  autoSkipOutro: true,
  autoNextDelay: 5,
  forceMaxQuality: false,
  audioBoost: false,
  accentColor: '#6366f1',
  theme: 'system' as 'light' | 'dark' | 'system',
  playerTheme: 'default' as PlayerTheme,
  reducedMotion: false,
  highContrast: false,
  dyslexiaFont: false,
  colorblindMode: null as 'protanopia' | 'deuteranopia' | 'tritanopia' | null,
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
      toggleTheaterMode: () => set((state) => ({ theaterMode: !state.theaterMode })),
      setTheaterMode: (enabled) => set({ theaterMode: enabled }),
      setResumePosition: (resumePosition) => set({ resumePosition }),
      setSubtitleOffset: (subtitleOffset) => set({ subtitleOffset }),
      setSubtitleStyle: (subtitleStyle) => set({ subtitleStyle }),
      setAudioTrack: (audioTrack) => set({ audioTrack }),
      setPlayerTheme: (theme: PlayerTheme) => set({ playerTheme: theme }),
      setAutoSkipIntro: (enabled) => set({ autoSkipIntro: enabled }),
      setAutoSkipOutro: (enabled) => set({ autoSkipOutro: enabled }),
      setAutoNextDelay: (delay) => set({ autoNextDelay: delay }),
      setForceMaxQuality: (enabled) => set({ forceMaxQuality: enabled }),
      setAudioBoost: (enabled) => set({ audioBoost: enabled }),
      setAccentColor: (color) => set({ accentColor: color }),
      setTheme: (theme) => set({ theme }),
      setReducedMotion: (enabled) => set({ reducedMotion: enabled }),
      setHighContrast: (enabled) => set({ highContrast: enabled }),
      setDyslexiaFont: (enabled) => set({ dyslexiaFont: enabled }),
      setColorblindMode: (mode) => set({ colorblindMode: mode }),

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
      version: 2,
      partialize: (state) => ({
        volume: state.volume,
        playbackRate: state.playbackRate,
        subtitleStyle: state.subtitleStyle,
        quality: state.quality,
        audioMode: state.audioMode,
        autoSkipIntro: state.autoSkipIntro,
        autoSkipOutro: state.autoSkipOutro,
        autoNextDelay: state.autoNextDelay,
        forceMaxQuality: state.forceMaxQuality,
        audioBoost: state.audioBoost,
        theaterMode: state.theaterMode,
        accentColor: state.accentColor,
        theme: state.theme,
        playerTheme: state.playerTheme,
        reducedMotion: state.reducedMotion,
        highContrast: state.highContrast,
        dyslexiaFont: state.dyslexiaFont,
        colorblindMode: state.colorblindMode,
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
          autoSkipIntro: typeof p.autoSkipIntro === 'boolean' ? p.autoSkipIntro : current.autoSkipIntro,
          autoSkipOutro: typeof p.autoSkipOutro === 'boolean' ? p.autoSkipOutro : current.autoSkipOutro,
          autoNextDelay: typeof p.autoNextDelay === 'number' ? p.autoNextDelay : current.autoNextDelay,
          forceMaxQuality: typeof p.forceMaxQuality === 'boolean' ? p.forceMaxQuality : current.forceMaxQuality,
          audioBoost: typeof p.audioBoost === 'boolean' ? p.audioBoost : current.audioBoost,
          theaterMode: typeof p.theaterMode === 'boolean' ? p.theaterMode : current.theaterMode,
          accentColor: typeof p.accentColor === 'string' ? p.accentColor : current.accentColor,
          theme: p.theme ?? current.theme,
          playerTheme:
            (p.playerTheme as PlayerTheme | undefined) ?? current.playerTheme,
          reducedMotion: typeof p.reducedMotion === 'boolean' ? p.reducedMotion : current.reducedMotion,
          highContrast: typeof p.highContrast === 'boolean' ? p.highContrast : current.highContrast,
          dyslexiaFont: typeof p.dyslexiaFont === 'boolean' ? p.dyslexiaFont : current.dyslexiaFont,
          colorblindMode: p.colorblindMode ?? current.colorblindMode,
        };
      },
    }
  )
);
