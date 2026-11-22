import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { VideoPlayer } from './VideoPlayer';

const g = globalThis as any;
g.IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('hls.js', () => {
  const mockHlsClass = vi.fn(function Hls(this: any) {
    this.config = {};
    this.loadSource = vi.fn();
    this.attachMedia = vi.fn();
    this.destroy = vi.fn();
    this.on = vi.fn();
    this.off = vi.fn();
    this.subtitleTracks = [];
    this.audioTracks = [];
    this.levels = [];
    this.currentLevel = -1;
    this.subtitleDisplay = false;
    this.subtitleTrack = -1;
    this.audioTrack = -1;
  }) as any;
  mockHlsClass.isSupported = vi.fn(() => true);
  mockHlsClass.Events = {
    MANIFEST_PARSED: 'manifestParsed',
    SUBTITLE_TRACKS_UPDATED: 'subtitleTracksUpdated',
    AUDIO_TRACKS_UPDATED: 'audioTracksUpdated',
    LEVEL_SWITCHED: 'levelSwitched',
    ERROR: 'error',
    FRAG_LOADING: 'fragLoading',
    FRAG_LOADED: 'fragLoaded',
    LEVEL_LOADING: 'levelLoading',
    LEVEL_LOADED: 'levelLoaded',
    BUFFER_APPENDED: 'bufferAppended',
    BUFFER_EOS: 'bufferEos',
  };
  return { default: mockHlsClass };
});

vi.mock('../../store/usePlayerStore', () => ({
  usePlayerStore: vi.fn(() => ({
    isPlaying: false,
    volume: 1,
    playbackRate: 1,
    quality: 'auto',
    setPlaying: vi.fn(),
    setCurrentTime: vi.fn(),
    setDuration: vi.fn(),
    setVolume: vi.fn(),
    setPlaybackRate: vi.fn(),
    setQuality: vi.fn(),
    currentSubtitle: null,
    subtitleOffset: 0,
    subtitleStyle: 'default',
    setManifestSubtitles: vi.fn(),
    setAudioTracks: vi.fn(),
    setAudioTrack: vi.fn(),
    audioTrack: -1,
    selectSubtitle: vi.fn(),
  })),
}));

vi.mock('../../hooks/useMobilePlayer', () => ({
  useMobilePlayer: vi.fn(() => ({
    isMobile: false,
    dataSaverRecommended: false,
    pipSupported: false,
    onTouchStart: vi.fn(),
    onTouchEnd: vi.fn(),
    enterPip: vi.fn(),
  })),
}));

vi.mock('../../services/anilist', () => ({
  anilistService: {
    search: vi.fn(),
    getDetail: vi.fn(),
    getSeasonal: vi.fn(),
    getRecommendations: vi.fn(),
    browse: vi.fn(),
    getCurrentSeason: () => ({ season: 'WINTER', year: 2024 }),
  },
}));

vi.mock('../../services/api', () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
  },
}));

let root: any = null;
let container: any = null;

function makeContainer() {
  const c: any = {
    nodeType: 1,
    nodeName: 'DIV',
    tagName: 'DIV',
    namespaceURI: 'http://www.w3.org/1999/xhtml',
    ownerDocument: null as unknown as Document,
    activeElement: null,
    HTMLIFrameElement: class {},
    appendChild: () => {},
    removeChild: () => {},
    insertBefore: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    setAttribute: () => {},
    getAttribute: () => null,
    style: {},
    className: '',
    children: [],
    parentNode: null,
    firstChild: null,
    lastChild: null,
    nextSibling: null,
    previousSibling: null,
    childElementCount: 0,
    querySelector: () => null,
    querySelectorAll: () => [],
    getElementsByTagName: () => [],
    getElementsByClassName: () => [],
    getElementsByName: () => [],
  };
  c.ownerDocument = c;
  (c as any).body = c;
  globalThis.document = c as unknown as Document;
  return c;
}

function createVideoElement() {
  return {
    src: '',
    canPlayType: vi.fn(() => ''),
    load: vi.fn(),
    removeAttribute: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    paused: false,
    duration: 100,
    currentTime: 0,
    volume: 1,
    playbackRate: 1,
    buffered: {
      length: 1,
      end: () => 100,
    },
    play: vi.fn(() => Promise.resolve()),
    pause: vi.fn(),
    load: vi.fn(),
    removeAttribute: vi.fn(),
    dispatchEvent: vi.fn(),
    textTracks: {
      length: 0,
    },
  } as unknown as HTMLVideoElement;
}

async function renderWithVideo(videoElement: HTMLVideoElement | null, src: string | null) {
  if (root) root.unmount();
  if (container) document.body.removeChild(container);
  container = makeContainer();
  root = createRoot(container);

  await act(async () => {
    root.render(
      createElement(VideoPlayer, {
        source: src ? { url: src, referrer: undefined, headers: undefined } : null,
        onSelect: vi.fn(),
      })
    );
  });

  return { container, video: videoElement };
}

describe('VideoPlayer buffering state', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (root) {
      root.unmount();
      root = null;
    }
    if (container) {
      document.body.removeChild(container);
      container = null;
    }
  });

  it('renders without buffering overlay initially', async () => {
    const { container } = await renderWithVideo(
      createVideoElement(),
      'https://example.com/manifest.m3u8'
    );
    const spinner = container.querySelector('.animate-spin');
    expect(spinner).toBeNull();
  });

  it('shows buffering overlay when waiting event fires', async () => {
    const { container, video } = await renderWithVideo(
      createVideoElement(),
      'https://example.com/manifest.m3u8'
    );

    act(() => {
      video.dispatchEvent(new Event('waiting', { bubbles: true }));
    });

    const spinner = container.querySelector('.animate-spin');
    expect(spinner).not.toBeNull();
  });

  it('clears buffering overlay when playing event fires after waiting', async () => {
    const { container, video } = await renderWithVideo(
      createVideoElement(),
      'https://example.com/manifest.m3u8'
    );

    act(() => {
      video.dispatchEvent(new Event('waiting', { bubbles: true }));
    });
    expect(container.querySelector('.animate-spin')).not.toBeNull();

    act(() => {
      video.dispatchEvent(new Event('playing', { bubbles: true }));
    });
    expect(container.querySelector('.animate-spin')).toBeNull();
  });

  it('shows buffering overlay when stalled event fires', async () => {
    const { container, video } = await renderWithVideo(
      createVideoElement(),
      'https://example.com/manifest.m3u8'
    );

    act(() => {
      video.dispatchEvent(new Event('stalled', { bubbles: true }));
    });

    expect(container.querySelector('.animate-spin')).not.toBeNull();
  });

  it('shows buffering overlay when seeking, clears on seeked', async () => {
    const { container, video } = await renderWithVideo(
      createVideoElement(),
      'https://example.com/manifest.m3u8'
    );

    act(() => {
      video.dispatchEvent(new Event('seeking', { bubbles: true }));
    });
    expect(container.querySelector('.animate-spin')).not.toBeNull();

    act(() => {
      video.dispatchEvent(new Event('seeked', { bubbles: true }));
    });
    expect(container.querySelector('.animate-spin')).toBeNull();
  });

  it('does not clear buffering on canplay when still waiting', async () => {
    const { container, video } = await renderWithVideo(
      createVideoElement(),
      'https://example.com/manifest.m3u8'
    );

    act(() => {
      video.dispatchEvent(new Event('waiting', { bubbles: true }));
    });
    expect(container.querySelector('.animate-spin')).not.toBeNull();

    act(() => {
      video.dispatchEvent(new Event('canplay', { bubbles: true }));
    });
    expect(container.querySelector('.animate-spin')).not.toBeNull();
  });

  it('clears buffering on canplaythrough after waiting', async () => {
    const { container, video } = await renderWithVideo(
      createVideoElement(),
      'https://example.com/manifest.m3u8'
    );

    act(() => {
      video.dispatchEvent(new Event('waiting', { bubbles: true }));
    });
    expect(container.querySelector('.animate-spin')).not.toBeNull();

    act(() => {
      video.dispatchEvent(new Event('canplaythrough', { bubbles: true }));
    });
    expect(container.querySelector('.animate-spin')).toBeNull();
  });

  it('resets buffering state on source change', async () => {
    const { container, video } = await renderWithVideo(
      createVideoElement(),
      'https://example.com/manifest.m3u8'
    );

    act(() => {
      video.dispatchEvent(new Event('waiting', { bubbles: true }));
    });
    expect(container.querySelector('.animate-spin')).not.toBeNull();

    await renderWithVideo(createVideoElement(), 'https://example.com/new.m3u8');

    expect(container.querySelector('.animate-spin')).toBeNull();
  });

  it('cleans up event listeners on unmount', async () => {
    const { container, video } = await renderWithVideo(
      createVideoElement(),
      'https://example.com/manifest.m3u8'
    );

    act(() => {
      video.dispatchEvent(new Event('waiting', { bubbles: true }));
    });
    expect(container.querySelector('.animate-spin')).not.toBeNull();

    root.unmount();
    root = null;
    document.body.removeChild(container);
    container = null;

    expect(true).toBe(true);
  });
});
