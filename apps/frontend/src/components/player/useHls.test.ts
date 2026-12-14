import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const g = globalThis as any;
g.window = g;
g.IS_REACT_ACT_ENVIRONMENT = true;
g.HTMLIFrameElement = class {};
Object.defineProperty(g, 'navigator', {
  value: { userAgent: 'jsdom-free-test' },
  configurable: true,
});

import { act } from 'react';
import React from 'react';
import { createRoot } from 'react-dom/client';

const makeContainer = () => {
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
  };
  c.ownerDocument = c;
  g.document = c as unknown as Document;
  return c;
};

const mockIsSupported = vi.fn();
const mockLoadSource = vi.fn();
const mockAttachMedia = vi.fn();
const mockDestroy = vi.fn();
const mockOn = vi.fn();
const mockRecoverMediaError = vi.fn();
const mockStartLoad = vi.fn();

const mockHlsClass = vi.fn(function Hls(this: any) {
  this.config = {};
  this.loadSource = mockLoadSource;
  this.attachMedia = mockAttachMedia;
  this.destroy = mockDestroy;
  this.on = mockOn;
  this.recoverMediaError = mockRecoverMediaError;
  this.startLoad = mockStartLoad;
  this.subtitleTracks = [];
  this.audioTracks = [];
  this.levels = [];
  this.currentLevel = -1;
  this.subtitleDisplay = false;
  this.subtitleTrack = -1;
  this.audioTrack = -1;
}) as any;
mockHlsClass.isSupported = mockIsSupported;
mockHlsClass.Events = {
  MANIFEST_PARSED: 'manifestParsed',
  SUBTITLE_TRACKS_UPDATED: 'subtitleTracksUpdated',
  AUDIO_TRACKS_UPDATED: 'audioTracksUpdated',
  LEVEL_SWITCHED: 'levelSwitched',
  FRAG_LOADED: 'fragLoaded',
  FRAG_BUFFERED: 'fragBuffered',
  ERROR: 'error',
};
mockHlsClass.ErrorTypes = {
  NETWORK_ERROR: 'networkError',
  MEDIA_ERROR: 'mediaError',
};

vi.mock('hls.js', () => ({
  default: mockHlsClass,
}));

function createVideoElement() {
  return {
    src: '',
    canPlayType: vi.fn(() => ''),
    load: vi.fn(),
    removeAttribute: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    paused: false,
    play: vi.fn(() => Promise.resolve()),
  } as unknown as HTMLVideoElement;
}

async function importUseHls() {
  const mod = await import('./useHls');
  return mod.useHls as (
    videoElement: HTMLVideoElement | null,
    src: string | null,
    config?: { referrer?: string; headers?: Record<string, string>; isM3U8?: boolean },
  ) => any;
}

async function render({
  videoElement,
  src,
  isSupported,
  nativeHls,
  isM3U8,
}: {
  videoElement: HTMLVideoElement | null;
  src: string | null;
  isSupported: boolean;
  nativeHls: boolean;
  isM3U8?: boolean;
}) {
  mockIsSupported.mockReturnValue(isSupported);
  (videoElement!.canPlayType as any).mockReturnValue(nativeHls ? 'probably' : '');

  const useHls = await importUseHls();
  let result: any = null;

  function Harness() {
    result = useHls(videoElement, src, isM3U8 === undefined ? undefined : { isM3U8 });
    return null;
  }

  const container = makeContainer();
  let root: any = null;
  await act(async () => {
    root = createRoot(container);
    root.render(React.createElement(Harness));
  });

  const rerender = (nextSrc: string | null) => {
    // eslint-disable-next-line react-hooks/rules-of-hooks
    function NextHarness() {
      result = useHls(videoElement, nextSrc);
      return null;
    }
    return act(async () => {
      root.render(React.createElement(NextHarness));
    });
  };

  const unmount = () => act(async () => root.unmount());

  return {
    result,
    getResult: () => result,
    video: videoElement!,
    rerender,
    unmount,
    hlsClass: mockHlsClass,
  };
}

beforeEach(() => {
  vi.resetModules();
  mockIsSupported.mockReset();
  mockLoadSource.mockClear();
  mockAttachMedia.mockClear();
  mockDestroy.mockClear();
  mockOn.mockClear();
  mockRecoverMediaError.mockClear();
  mockStartLoad.mockClear();
  mockHlsClass.mockClear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('useHls', () => {
  describe('playback initialization order', () => {
    it('uses hls.js when hls.js is supported (native also supported)', async () => {
      const video = createVideoElement();
      const { result, hlsClass } = await render({
        videoElement: video,
        src: 'https://example.com/manifest.m3u8',
        isSupported: true,
        nativeHls: true,
      });

      expect(result.isSupported).toBe(true);
      expect(hlsClass).toHaveBeenCalledTimes(1);
      expect(mockLoadSource).toHaveBeenCalledTimes(1);
      expect(mockLoadSource).toHaveBeenCalledWith('https://example.com/manifest.m3u8');
      expect(mockAttachMedia).toHaveBeenCalledWith(video);
      // hls.js path does not assign the manifest URL to the video element.
      expect(video.src).toBe('');
      expect(result.hls).toBeTruthy();
    });

    it('uses hls.js when hls.js is supported but native HLS is not', async () => {
      const video = createVideoElement();
      const { result, hlsClass } = await render({
        videoElement: video,
        src: 'https://example.com/manifest.m3u8',
        isSupported: true,
        nativeHls: false,
      });

      expect(result.isSupported).toBe(true);
      expect(hlsClass).toHaveBeenCalledTimes(1);
      expect(mockLoadSource).toHaveBeenCalledWith('https://example.com/manifest.m3u8');
      expect(video.src).toBe('');
      expect(result.hls).toBeTruthy();
    });

    it('falls back to native HLS when hls.js is unsupported but native HLS is supported', async () => {
      const video = createVideoElement();
      const { result, hlsClass } = await render({
        videoElement: video,
        src: 'https://example.com/manifest.m3u8',
        isSupported: false,
        nativeHls: true,
      });

      expect(result.isSupported).toBe(false);
      expect(hlsClass).not.toHaveBeenCalled();
      expect(mockLoadSource).not.toHaveBeenCalled();
      expect(mockAttachMedia).not.toHaveBeenCalled();
      // The manifest URL is assigned directly to the video element so the
      // existing player lifecycle drives native playback.
      expect(video.src).toBe('https://example.com/manifest.m3u8');
      expect(result.hls).toBeNull();
      expect(result.error).toBeNull();
    });

    it('plays non-HLS sources natively (isM3U8=false) without creating an Hls instance', async () => {
      const video = createVideoElement();
      const { result, hlsClass } = await render({
        videoElement: video,
        src: 'https://example.com/movie.mp4',
        isSupported: true,
        nativeHls: false,
        isM3U8: false,
      });

      expect(hlsClass).not.toHaveBeenCalled();
      expect(mockLoadSource).not.toHaveBeenCalled();
      expect(mockAttachMedia).not.toHaveBeenCalled();
      // The direct media URL is assigned to the video element.
      expect(video.src).toBe('https://example.com/movie.mp4');
      expect(result.hls).toBeNull();
      expect(result.error).toBeNull();
    });

    it('reports an unsupported-playback error when neither is supported', async () => {
      const video = createVideoElement();
      const { result, hlsClass } = await render({
        videoElement: video,
        src: 'https://example.com/manifest.m3u8',
        isSupported: false,
        nativeHls: false,
      });

      expect(result.isSupported).toBe(false);
      expect(hlsClass).not.toHaveBeenCalled();
      expect(mockLoadSource).not.toHaveBeenCalled();
      expect(video.src).toBe('');
      expect(result.hls).toBeNull();
      expect(result.error).not.toBeNull();
      expect((result.error as Error).message).toContain('Unsupported playback');
    });
  });

  describe('source expiry (segment 410)', () => {
    it('surfaces an expired-source error immediately on HTTP 410 frag errors without retrying the dead URL', async () => {
      const video = createVideoElement();
      const { getResult } = await render({
        videoElement: video,
        src: 'https://example.com/manifest.m3u8',
        isSupported: true,
        nativeHls: false,
      });

      const errorCall = mockOn.mock.calls.find(([event]) => event === 'error');
      expect(errorCall, 'hls ERROR handler registered').toBeTruthy();
      const onError = errorCall![1] as (event: unknown, data: unknown) => void;

      await act(async () => {
        onError(null, {
          fatal: true,
          type: 'networkError',
          details: 'fragLoadError',
          frag: { level: 0, duration: 10, url: 'https://example.com/seg.ts' },
          response: { code: 410 },
        });
      });

      const err = getResult().error as Error | null;
      expect(err).not.toBeNull();
      // VideoPlayer expiry detection keys off these substrings.
      expect(err!.message).toContain('410');
      expect(err!.message).toContain('expired');
      expect(mockStartLoad).not.toHaveBeenCalled();
    });
  });

  describe('cleanup', () => {
    it('destroys the previous Hls instance when the source changes (no duplicate instances)', async () => {
      const video = createVideoElement();
      const { rerender, hlsClass } = await render({
        videoElement: video,
        src: 'https://example.com/a.m3u8',
        isSupported: true,
        nativeHls: false,
      });

      expect(hlsClass).toHaveBeenCalledTimes(1);
      expect(mockLoadSource).toHaveBeenCalledWith('https://example.com/a.m3u8');

      await rerender('https://example.com/b.m3u8');

      // The previous instance is destroyed before the new one is created.
      expect(mockDestroy).toHaveBeenCalledTimes(1);
      expect(hlsClass).toHaveBeenCalledTimes(2);
      expect(mockLoadSource).toHaveBeenCalledWith('https://example.com/b.m3u8');
      expect(mockLoadSource).toHaveBeenCalledTimes(2);
    });

    it('destroys Hls on unmount', async () => {
      const video = createVideoElement();
      const { unmount, hlsClass } = await render({
        videoElement: video,
        src: 'https://example.com/manifest.m3u8',
        isSupported: true,
        nativeHls: false,
      });

      expect(hlsClass).toHaveBeenCalledTimes(1);
      await unmount();
      expect(mockDestroy).toHaveBeenCalledTimes(1);
    });

    it('cleans up the native video src on unmount', async () => {
      const video = createVideoElement();
      const { unmount, video: renderVideo } = await render({
        videoElement: video,
        src: 'https://example.com/manifest.m3u8',
        isSupported: false,
        nativeHls: true,
      });

      expect(renderVideo).toBe(video);
      expect(video.src).toBe('https://example.com/manifest.m3u8');
      await unmount();
      expect(video.removeAttribute).toHaveBeenCalledWith('src');
      expect(video.load).toHaveBeenCalledTimes(1);
    });
  });

  describe('error handling', () => {
    it('logs non-fatal HLS errors instead of silently ignoring them', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const video = createVideoElement();
      const { result } = await render({
        videoElement: video,
        src: 'https://example.com/manifest.m3u8',
        isSupported: true,
        nativeHls: false,
      });

      // Find the ERROR event handler registered via hls.on
      const errorCall = mockOn.mock.calls.find(
        (call) => call[0] === 'error'
      );
      expect(errorCall).toBeDefined();
      const errorHandler = errorCall![1] as (
        event: string,
        data: {
          fatal: boolean;
          type: string;
          details: string;
          frag?: { level: number };
        }
      ) => void;

      // Simulate a non-fatal buffer append error
      errorHandler('error', {
        fatal: false,
        type: 'MEDIA_ERROR',
        details: 'bufferAppendError',
        frag: { level: 1 },
      });

      expect(warnSpy).toHaveBeenCalled();
      // Non-fatal errors should not set the error state
      expect(result.error).toBeNull();

      warnSpy.mockRestore();
    });

    it('handles fatal HLS errors via recovery', async () => {
      const video = createVideoElement();
      await render({
        videoElement: video,
        src: 'https://example.com/manifest.m3u8',
        isSupported: true,
        nativeHls: false,
      });

      const errorCall = mockOn.mock.calls.find(
        (call) => call[0] === 'error'
      );
      expect(errorCall).toBeDefined();
      const errorHandler = errorCall![1] as (
        event: string,
        data: { fatal: boolean; type: string; details: string }
      ) => void;

      // Fatal media error should trigger recoverMediaError
      act(() => {
        errorHandler('error', {
          fatal: true,
          type: 'mediaError',
          details: 'bufferAppendError',
        });
      });

      expect(mockRecoverMediaError).toHaveBeenCalledTimes(1);
    });
  });

  describe('initial level selection (480p startup)', () => {
    const getHandler = (event: string) => {
      const call = mockOn.mock.calls.find((c) => c[0] === event);
      return call?.[1] as (e: string, d?: any) => void;
    };

    it('selects the highest level at or below 480p on MANIFEST_PARSED', async () => {
      const video = createVideoElement();
      await render({
        videoElement: video,
        src: 'https://example.com/manifest.m3u8',
        isSupported: true,
        nativeHls: false,
      });

      const hls = (mockHlsClass as any).mock.instances[0];
      hls.levels = [
        { height: 1080 },
        { height: 720 },
        { height: 480 },
        { height: 360 },
        { height: 240 },
        { height: 144 },
      ];

      const onManifest = getHandler('manifestParsed');
      act(() => {
        onManifest('manifestParsed');
      });

      // Highest level at or below 480p is index 2 (480p).
      expect(hls.currentLevel).toBe(2);
    });

    it('falls back to the lowest level when none is at or below 480p', async () => {
      const video = createVideoElement();
      await render({
        videoElement: video,
        src: 'https://example.com/manifest.m3u8',
        isSupported: true,
        nativeHls: false,
      });

      const hls = (mockHlsClass as any).mock.instances[0];
      hls.levels = [{ height: 1080 }, { height: 720 }];

      const onManifest = getHandler('manifestParsed');
      act(() => {
        onManifest('manifestParsed');
      });

      // No level <= 480 -> lowest available (last index).
      expect(hls.currentLevel).toBe(1);
    });

    it('restores automatic ABR (currentLevel=-1) after the first buffered fragment', async () => {
      const video = createVideoElement();
      await render({
        videoElement: video,
        src: 'https://example.com/manifest.m3u8',
        isSupported: true,
        nativeHls: false,
      });

      const hls = (mockHlsClass as any).mock.instances[0];
      hls.levels = [{ height: 1080 }, { height: 720 }, { height: 480 }];

      const onManifest = getHandler('manifestParsed');
      act(() => {
        onManifest('manifestParsed');
      });
      expect(hls.currentLevel).toBe(2);

      const onFragBuffered = getHandler('fragBuffered');
      act(() => {
        onFragBuffered('fragBuffered');
      });

      // After the first buffered fragment, ABR is restored.
      expect(hls.currentLevel).toBe(-1);
    });
  });
});
