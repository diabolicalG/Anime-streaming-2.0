import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const g = globalThis as any;
g.IS_REACT_ACT_ENVIRONMENT = true;

import { act } from 'react';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import HomePage, { eligibleMedia } from './HomePage';
import type { AniListMedia } from '../types/anilist';

const media = (overrides: Record<string, unknown> = {}) => ({
  id: 1,
  title: { romaji: 'Test', english: 'Test', native: 'テスト', userPreferred: 'Test Anime' },
  status: 'RELEASING',
  coverImage: { large: 'https://example.com/large.jpg', medium: 'https://example.com/medium.jpg', extraLarge: 'https://example.com/xl.jpg' },
  bannerImage: 'https://example.com/banner.jpg',
  description: '<p>A test anime.</p>',
  episodes: 12,
  averageScore: 85,
  ...overrides,
}) as AniListMedia;

const hoisted = vi.hoisted(() => ({
  mockSeasonal: vi.fn(),
  mockHistory: vi.fn(),
}));

vi.mock('../services/anilist', () => ({
  anilistApi: { seasonal: hoisted.mockSeasonal },
}));
vi.mock('../services/api', () => ({
  api: { get: hoisted.mockHistory },
}));

let root: ReturnType<typeof createRoot> | null = null;

async function renderHome(items: ReturnType<typeof media>[]) {
  hoisted.mockSeasonal.mockReset();
  hoisted.mockHistory.mockReset();
  hoisted.mockSeasonal.mockResolvedValue({
    media: items,
    pageInfo: { total: items.length, currentPage: 1, lastPage: 1, hasNextPage: false, perPage: 18 },
  });
  hoisted.mockHistory.mockResolvedValue({ data: { data: [] } });

  if (root) root.unmount();
  document.body.innerHTML = '';
  root = createRoot(document.body);

  await act(async () => {
    root!.render(
      React.createElement(
        QueryClientProvider,
        { client: new QueryClient() },
        React.createElement(HomePage)
      )
    );
  });

  // Flush the async react-query resolution so the hero renders with data.
  // Timeout-based polling (real timers; works without fake timers).
  for (let i = 0; i < 100 && !document.body.querySelector('h1'); i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

function headingText() {
  return document.body.querySelector('h1')?.textContent ?? '';
}
function imageSrc() {
  return document.body.querySelector('img')?.getAttribute('src') ?? '';
}
function navButtons() {
  return Array.from(
    document.body.querySelectorAll('button[aria-label]')
  ) as HTMLButtonElement[];
}

beforeEach(() => {
  hoisted.mockSeasonal.mockReset();
  hoisted.mockHistory.mockReset();
  if (root) root.unmount();
  document.body.innerHTML = '';
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  if (root) root.unmount();
  root = null;
  document.body.innerHTML = '';
});

describe('HomePage hero carousel', () => {
  it('displays the first eligible currently airing anime', async () => {
    await renderHome([
      media({ id: 1, title: { userPreferred: 'First' } }),
      media({ id: 2, title: { userPreferred: 'Second' } }),
    ]);
    expect(headingText()).toBe('First');
    expect(imageSrc()).toContain('banner.jpg');
  });

  it('excludes non-releasing and anime without artwork', async () => {
    await renderHome([
      media({ id: 1, title: { userPreferred: 'Airing' }, status: 'RELEASING' }),
      media({ id: 2, title: { userPreferred: 'Finished' }, status: 'FINISHED' }),
      media({ id: 3, title: { userPreferred: 'NoArt' }, bannerImage: null, coverImage: { large: '', medium: '', extraLarge: null } }),
    ]);
    expect(headingText()).toBe('Airing');
  });

  it('handles empty results gracefully', async () => {
    await renderHome([]);
    expect(headingText()).toBe('');
  });

  it('renders manual navigation controls when multiple anime exist', async () => {
    await renderHome([
      media({ id: 1, title: { userPreferred: 'First' } }),
      media({ id: 2, title: { userPreferred: 'Second' } }),
    ]);
    expect(navButtons().length).toBe(2);
    expect(navButtons()[0].getAttribute('aria-label')).toBe('Previous');
    expect(navButtons()[1].getAttribute('aria-label')).toBe('Next');
  });

  it('advances automatically and wraps back to the first', async () => {
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');
    const clearIntervalSpy = vi.spyOn(globalThis, 'clearInterval');

    await renderHome([
      media({ id: 1, title: { userPreferred: 'First' } }),
      media({ id: 2, title: { userPreferred: 'Second' } }),
      media({ id: 3, title: { userPreferred: 'Third' } }),
    ]);

    // One interval at exactly 5 seconds.
    expect(setIntervalSpy).toHaveBeenCalledTimes(1);
    expect(setIntervalSpy.mock.calls[0][1]).toBe(5000);
    const tick = setIntervalSpy.mock.calls[0][0] as () => void;

    act(() => tick());
    expect(headingText()).toBe('Second');

    act(() => tick());
    expect(headingText()).toBe('Third');

    act(() => tick());
    expect(headingText()).toBe('First');

    expect(clearIntervalSpy).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it('does not rotate when only one eligible anime exists', async () => {
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');

    await renderHome([media({ id: 1, title: { userPreferred: 'Only' } })]);

    expect(setIntervalSpy).not.toHaveBeenCalled();
    expect(headingText()).toBe('Only');
    vi.restoreAllMocks();
  });

  it('moves to previous/next on manual click and resets rotation', async () => {
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');
    const clearIntervalSpy = vi.spyOn(globalThis, 'clearInterval');

    await renderHome([
      media({ id: 1, title: { userPreferred: 'First' } }),
      media({ id: 2, title: { userPreferred: 'Second' } }),
      media({ id: 3, title: { userPreferred: 'Third' } }),
    ]);

    const [prevBtn, nextBtn] = navButtons();
    act(() => nextBtn.click());
    expect(headingText()).toBe('Second');

    // Manual change cleared the old interval and started a fresh one.
    expect(clearIntervalSpy).toHaveBeenCalledTimes(1);
    expect(setIntervalSpy).toHaveBeenCalledTimes(2);

    act(() => prevBtn.click());
    expect(headingText()).toBe('First');
    vi.restoreAllMocks();
  });

  it('pauses rotation when the page is hidden and resumes when visible', async () => {
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');
    const clearIntervalSpy = vi.spyOn(globalThis, 'clearInterval');

    await renderHome([
      media({ id: 1, title: { userPreferred: 'First' } }),
      media({ id: 2, title: { userPreferred: 'Second' } }),
    ]);

    const tick = setIntervalSpy.mock.calls[0][0] as () => void;

    // Page becomes hidden -> rotation stops.
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    expect(clearIntervalSpy).toHaveBeenCalledTimes(1);
    expect(headingText()).toBe('First');

    // Page becomes visible again -> rotation restarts.
    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    expect(setIntervalSpy).toHaveBeenCalledTimes(2);
    act(() => tick());
    expect(headingText()).toBe('Second');
    vi.restoreAllMocks();
  });
});

describe('eligibleMedia (hero carousel selection)', () => {
  it('returns multiple currently airing popular anime', () => {
    const items = [media({ id: 1 }), media({ id: 2 }), media({ id: 3 })];
    const result = eligibleMedia(items);
    expect(result).toHaveLength(3);
    expect(result.map((m) => m.id)).toEqual([1, 2, 3]);
  });

  it('preserves the API popularity order', () => {
    const items = [media({ id: 10 }), media({ id: 20 }), media({ id: 30 })];
    expect(eligibleMedia(items).map((m) => m.id)).toEqual([10, 20, 30]);
  });

  it('excludes anime that are not currently airing', () => {
    const items = [
      media({ id: 1, status: 'RELEASING' }),
      media({ id: 2, status: 'FINISHED' }),
      media({ id: 3, status: 'NOT_YET_RELEASED' }),
      media({ id: 4, status: 'CANCELLED' }),
      media({ id: 5, status: 'HIATUS' }),
    ];
    expect(eligibleMedia(items).map((m) => m.id)).toEqual([1]);
  });

  it('excludes anime without a valid title', () => {
    const items = [
      media({ id: 1, title: { userPreferred: 'Real' } }),
      media({ id: 2, title: { userPreferred: '' } }),
    ];
    expect(eligibleMedia(items).map((m) => m.id)).toEqual([1]);
  });

  it('excludes anime without usable artwork', () => {
    const items = [
      media({ id: 1 }),
      media({ id: 2, bannerImage: null, coverImage: { large: '', medium: '', extraLarge: null } }),
      media({ id: 3, coverImage: { large: 'https://example.com/cover.jpg', medium: '', extraLarge: null } }),
    ];
    expect(eligibleMedia(items).map((m) => m.id)).toEqual([1, 3]);
  });

  it('returns an empty array for empty input', () => {
    expect(eligibleMedia([])).toEqual([]);
  });

  it('returns a single eligible anime as a one-item array', () => {
    const items = [media({ id: 1 })];
    const result = eligibleMedia(items);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe(1);
  });
});
