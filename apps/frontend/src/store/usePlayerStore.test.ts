import { create } from 'zustand';
import type { StreamSource } from '../types/streaming';

export interface SubtitleTrack {
  url: string;
  lang: string;
  label: string;
  default?: boolean;
}

export type SubtitleStyle = 'default' | 'high-contrast' | 'large' | 'small' | string;

interface PlayerState {
  sources: StreamSource[];
  currentSource: StreamSource | null;
  subtitles: SubtitleTrack[];
  currentSubtitle: SubtitleTrack | null;

  currentTime: number;
  duration: number;

  subtitleOffset: number;
  subtitleStyle: SubtitleStyle;
  audioTrack: number | null;
  resumePosition: number;

  setSources: (sources: StreamSource[]) => void;
  selectSubtitle: (track: SubtitleTrack) => void;
  setCurrentTime: (time: number) => void;
  setDuration: (duration: number) => void;
  setSubtitleOffset: (offset: number) => void;
  setSubtitleStyle: (style: SubtitleStyle) => void;
  setAudioTrack: (track: number | null) => void;
  setResumePosition: (position: number) => void;
  reset: () => void;
}

const initialState = {
  sources: [] as StreamSource[],
  currentSource: null as StreamSource | null,
  subtitles: [] as SubtitleTrack[],
  currentSubtitle: null as SubtitleTrack | null,
  currentTime: 0,
  duration: 0,
  subtitleOffset: 0,
  subtitleStyle: 'default' as SubtitleStyle,
  audioTrack: null as number | null,
  resumePosition: 0,
};

export const usePlayerStore = create<PlayerState>()((set) => ({
  ...initialState,

  setSources: (sources) => {
    const first = sources[0] ?? null;
    const subtitles = first?.subtitles ?? [];
    const defaultSubtitle =
      subtitles.find((s) => s.default) ?? subtitles[0] ?? null;

    set({
      sources,
      currentSource: first,
      subtitles,
      currentSubtitle: defaultSubtitle,
      currentTime: 0,
      duration: 0,
    });
  },

  selectSubtitle: (track) => set({ currentSubtitle: track }),

  setCurrentTime: (time) => set({ currentTime: time }),

  setDuration: (duration) => set({ duration }),

  setSubtitleOffset: (offset) => set({ subtitleOffset: offset }),

  setSubtitleStyle: (style) => set({ subtitleStyle: style }),

  setAudioTrack: (track) => set({ audioTrack: track }),

  setResumePosition: (position) => set({ resumePosition: position }),

  reset: () => set({ ...initialState }),
}));