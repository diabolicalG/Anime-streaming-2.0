import { beforeEach, describe, expect, it } from 'vitest';
import { usePlayerStore } from './usePlayerStore';
import type { StreamSource } from '../types/streaming';

const subtitle = { url: 'https://cdn.example/en.vtt', lang: 'en', label: 'English', default: true };

const dubSource: StreamSource = {
  url: 'https://cdn.example/dub.m3u8',
  quality: 'auto',
  isM3U8: true,
  audio: 'dub',
  subtitles: [subtitle],
};

const subSource: StreamSource = {
  url: 'https://cdn.example/sub.m3u8',
  quality: '720p',
  isM3U8: true,
  audio: 'sub',
  subtitles: [subtitle],
};

describe('usePlayerStore sub/dub resets', () => {
  beforeEach(() => {
    usePlayerStore.getState().reset();
    localStorage.clear();
  });

  it('setSources with a dub source clears the subtitle and resets the audio track', () => {
    const store = usePlayerStore.getState();
    store.setAudioTrack(2);
    store.setAudioTracks([{ lang: 'ja', label: 'Japanese' }]);

    store.setSources([dubSource]);

    const state = usePlayerStore.getState();
    expect(state.currentSource?.url).toBe(dubSource.url);
    expect(state.currentSubtitle).toBeNull();
    expect(state.audioTrack).toBe(-1);
    expect(state.audioTracks).toEqual([]);
  });

  it('selectSource preserves the previously set quality and resets audio track', () => {
    const store = usePlayerStore.getState();
    store.setQuality('720p');
    store.setAudioTrack(3);
    store.setAudioTracks([{ lang: 'ja' }]);

    store.selectSource(subSource);

    const state = usePlayerStore.getState();
    expect(state.quality).toBe('720p');
    expect(state.audioTrack).toBe(-1);
    expect(state.audioTracks).toEqual([]);
    // Sub sources keep the default subtitle.
    expect(state.currentSubtitle?.url).toBe(subtitle.url);
  });

  it('persists audioMode to localStorage', () => {
    usePlayerStore.getState().setAudioMode('dub');

    const raw = localStorage.getItem('kuro-player-storage');
    expect(raw).toBeTruthy();
    const parsed = JSON.parse(raw!);
    expect(parsed.state.audioMode).toBe('dub');
  });
});
