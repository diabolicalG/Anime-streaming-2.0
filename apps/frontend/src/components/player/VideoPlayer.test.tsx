// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

// The player store uses zustand `persist` (localStorage). jsdom does not expose
// localStorage at module-eval time, so provide a shim before any import runs.
vi.hoisted(() => {
  const mem = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
      setItem: (k: string, v: string) => void mem.set(k, String(v)),
      removeItem: (k: string) => void mem.delete(k),
      clear: () => void mem.clear(),
    },
  });
});

const mocks = vi.hoisted(() => ({
  setLevel: vi.fn(),
  setSubtitleTrack: vi.fn(),
  setAudioTrack: vi.fn(),
}));

vi.mock('./useHls', () => ({
  useHls: () => ({
    hls: null,
    levels: [],
    currentLevel: -1,
    setLevel: mocks.setLevel,
    error: null,
    recover: vi.fn(),
    subtitleTracks: [],
    audioTracks: [],
    setSubtitleTrack: mocks.setSubtitleTrack,
    setAudioTrack: mocks.setAudioTrack,
  }),
}));

vi.mock('../../hooks/useMobilePlayer', () => ({
  useMobilePlayer: () => ({
    isMobile: false,
    dataSaverRecommended: false,
    pipSupported: false,
    onTouchStart: vi.fn(),
    onTouchEnd: vi.fn(),
    enterPip: vi.fn(),
  }),
}));

import { VideoPlayer } from './VideoPlayer';
import { usePlayerStore } from '../../store/usePlayerStore';
import type { StreamSource } from '../../types/streaming';

const source: StreamSource = {
  url: '/api/stream?src=abc',
  quality: '480p',
  isM3U8: true,
};

function getVideo(): HTMLVideoElement {
  return document.querySelector('video') as HTMLVideoElement;
}

function getCentralPlayButton() {
  return screen.getByTestId('central-play-button');
}

describe('VideoPlayer central play button', () => {
  let playSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    playSpy = vi
      .spyOn(HTMLMediaElement.prototype, 'play')
      .mockResolvedValue(undefined);
  });

  afterEach(() => {
    cleanup();
    usePlayerStore.setState({ isPlaying: false });
    vi.restoreAllMocks();
  });

  it('calls video.play() when the central button is clicked', () => {
    render(<VideoPlayer source={source} />);
    fireEvent.click(getCentralPlayButton());
    expect(playSpy).toHaveBeenCalled();
  });

  it('hides the central button only after the "playing" event', () => {
    render(<VideoPlayer source={source} />);
    expect(getCentralPlayButton()).toBeTruthy();

    act(() => {
      getVideo().dispatchEvent(new Event('playing'));
    });

    expect(screen.queryByTestId('central-play-button')).toBeNull();
  });

  it('keeps the button visible and does not mark playing when play() rejects', async () => {
    playSpy.mockRejectedValue(new Error('autoplay blocked'));
    render(<VideoPlayer source={source} />);

    await act(async () => {
      fireEvent.click(getCentralPlayButton());
    });

    // play() rejected -> "playing" never fired -> button stays visible.
    expect(getCentralPlayButton()).toBeTruthy();
  });

  it('restores the central button when the video is paused', () => {
    render(<VideoPlayer source={source} />);
    const video = getVideo();

    act(() => {
      video.dispatchEvent(new Event('playing'));
    });
    expect(screen.queryByTestId('central-play-button')).toBeNull();

    act(() => {
      video.dispatchEvent(new Event('pause'));
    });
    expect(getCentralPlayButton()).toBeTruthy();
  });

  it('does not issue conflicting play() requests on repeated clicks', () => {
    render(<VideoPlayer source={source} />);
    const btn = getCentralPlayButton();

    fireEvent.click(btn);
    fireEvent.click(btn);
    fireEvent.click(btn);

    // The playRequestRef guard collapses the burst: at most one direct play()
    // from the handler plus one idempotent play() from the isPlaying effect.
    expect(playSpy.mock.calls.length).toBeLessThanOrEqual(2);
  });

  it('hides controls after playback starts and inactivity', () => {
    vi.useFakeTimers();
    try {
      const { container } = render(<VideoPlayer source={source} />);
      const controls = container.querySelector('.kuro-video-controls');
      expect(controls?.classList.contains('is-visible')).toBe(true);

      act(() => {
        getVideo().dispatchEvent(new Event('playing'));
      });
      act(() => {
        vi.advanceTimersByTime(3000);
      });

      expect(controls?.classList.contains('is-hidden')).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows hidden controls on touch without toggling playback on that tap', () => {
    vi.useFakeTimers();
    const pauseSpy = vi
      .spyOn(HTMLMediaElement.prototype, 'pause')
      .mockImplementation(() => {});
    try {
      const { container } = render(<VideoPlayer source={source} />);
      const controls = container.querySelector('.kuro-video-controls')!;

      act(() => {
        getVideo().dispatchEvent(new Event('playing'));
      });
      Object.defineProperty(getVideo(), 'paused', { configurable: true, get: () => false });
      act(() => {
        vi.advanceTimersByTime(3000);
      });
      expect(controls.classList.contains('is-hidden')).toBe(true);
      playSpy.mockClear();

      fireEvent.touchStart(controls.parentElement!, {
        changedTouches: [{ clientX: 100, clientY: 100 }],
      });
      fireEvent.touchEnd(controls.parentElement!, {
        changedTouches: [{ clientX: 100, clientY: 100 }],
      });
      expect(controls.classList.contains('is-visible')).toBe(true);

      fireEvent.click(getVideo());
      expect(pauseSpy).not.toHaveBeenCalled();
      expect(playSpy).not.toHaveBeenCalled();

      fireEvent.click(getVideo());
      expect(pauseSpy).toHaveBeenCalledTimes(1);
    } finally {
      pauseSpy.mockRestore();
      vi.useRealTimers();
    }
  });
});

describe('VideoPlayer embed routing', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders the sandboxed embed player (not HLS) for isEmbed sources', () => {
    render(
      <VideoPlayer
        source={{
          url: 'https://embed.wcostream.com/inc/embed/index.php?file=x.flv',
          quality: '',
          isM3U8: false,
          isEmbed: true,
          audio: 'dub',
        }}
      />
    );

    expect(screen.getByTestId('embed-player')).toBeTruthy();
    expect(screen.getByTitle('Stream embed')).toBeTruthy();
    expect(document.querySelector('video')).toBeNull();
  });
});
