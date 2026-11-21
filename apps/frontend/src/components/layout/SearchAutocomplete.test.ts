import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent } from '@testing-library/react';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { SearchAutocomplete } from './SearchAutocomplete';

const g = globalThis as any;
g.IS_REACT_ACT_ENVIRONMENT = true;

const anime = (overrides: Record<string, unknown> = {}) => ({
  id: 1,
  title: { romaji: 'Test', english: 'Test Anime', native: 'テスト', userPreferred: 'Test Anime' },
  status: 'RELEASING',
  coverImage: { large: 'https://example.com/large.jpg', medium: 'https://example.com/medium.jpg', extraLarge: 'https://example.com/xl.jpg' },
  bannerImage: 'https://example.com/banner.jpg',
  description: '<p>A test anime.</p>',
  episodes: 12,
  averageScore: 85,
  format: 'TV',
  seasonYear: 2024,
  ...overrides,
}) as any;

const hoisted = vi.hoisted(() => ({
  search: vi.fn(),
}));

vi.mock('../../services/anilist', () => ({
  anilistApi: { search: hoisted.search },
}));

let root: ReturnType<typeof createRoot> | null = null;
let container: HTMLElement | null = null;

function render(queryValue = '') {
  if (root) root.unmount();
  if (container) document.body.removeChild(container);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const selected: any[] = [];
  act(() => {
    root!.render(
      React.createElement(SearchAutocomplete, {
        onSelect: (a: any) => selected.push(a),
      }),
    );
  });
  const input = container.querySelector('input') as HTMLInputElement;
  if (queryValue) {
    fireEvent.change(input, { target: { value: queryValue } });
  }
  return { input, selected, container };
}

function suggestions() {
  return container!.querySelectorAll('.kuro-suggestion');
}

function highlightIndex() {
  const s = Array.from(suggestions());
  return s.findIndex((el) => el.classList.contains('is-highlighted'));
}

beforeEach(() => {
  hoisted.search.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
  if (root) root.unmount();
  root = null;
  if (container) document.body.removeChild(container);
  container = null;
  document.body.innerHTML = '';
});

async function flushMs(ms: number) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

describe('SearchAutocomplete', () => {
  it('shows suggestions after the first character', async () => {
    hoisted.search.mockResolvedValue({
      media: [anime({ id: 1, title: { userPreferred: 'One' } })],
      pageInfo: { total: 1, currentPage: 1, lastPage: 1, hasNextPage: false, perPage: 8 },
    });
    render('n');
    await flushMs(300);
    expect(hoisted.search).toHaveBeenCalledTimes(1);
    expect(hoisted.search.mock.calls[0][0].search).toBe('n');
    expect(suggestions().length).toBe(1);
    expect(container!.textContent).toContain('One');
  });

  it('updates results as more characters are typed', async () => {
    hoisted.search
      .mockResolvedValueOnce({
        media: [anime({ id: 1, title: { userPreferred: 'Naruto' } })],
        pageInfo: { total: 1, currentPage: 1, lastPage: 1, hasNextPage: false, perPage: 8 },
      })
      .mockResolvedValueOnce({
        media: [anime({ id: 2, title: { userPreferred: 'Naruto Shippuden' } })],
        pageInfo: { total: 1, currentPage: 1, lastPage: 1, hasNextPage: false, perPage: 8 },
      });
    const { input } = render('na');
    await flushMs(300);
    expect(container!.textContent).toContain('Naruto');

    fireEvent.change(input, { target: { value: 'naruto s' } });
    await flushMs(300);
    expect(hoisted.search).toHaveBeenCalledTimes(2);
    expect(hoisted.search.mock.calls[1][0].search).toBe('naruto s');
    expect(container!.textContent).toContain('Naruto Shippuden');
  });

  it('displays cover thumbnail and title with metadata', async () => {
    hoisted.search.mockResolvedValue({
      media: [anime({ id: 1, title: { userPreferred: 'Cowboy Bebop' }, format: 'TV', seasonYear: 1998 })],
      pageInfo: { total: 1, currentPage: 1, lastPage: 1, hasNextPage: false, perPage: 8 },
    });
    render('cow');
    await flushMs(300);
    const thumb = container!.querySelector('.kuro-suggestion-thumb') as HTMLImageElement;
    expect(thumb.getAttribute('src')).toContain('medium.jpg');
    expect(container!.textContent).toContain('Cowboy Bebop');
    expect(container!.textContent).toContain('TV');
    expect(container!.textContent).toContain('1998');
  });

  it('shows loading state while fetching', async () => {
    let resolveSearch: any;
    hoisted.search.mockImplementation(() => new Promise((r) => { resolveSearch = r; }));
    render('a');
    await flushMs(300);
    expect(container!.querySelector('.kuro-suggestion-loading')).not.toBeNull();
    resolveSearch({ media: [], pageInfo: { total: 0, currentPage: 1, lastPage: 1, hasNextPage: false, perPage: 8 } });
    await act(async () => {});
    expect(container!.querySelector('.kuro-suggestion-loading')).toBeNull();
  });

  it('shows empty state when there are no matches', async () => {
    hoisted.search.mockResolvedValue({
      media: [],
      pageInfo: { total: 0, currentPage: 1, lastPage: 1, hasNextPage: false, perPage: 8 },
    });
    render('zzz');
    await flushMs(300);
    expect(container!.querySelector('.kuro-suggestion-empty')).not.toBeNull();
    expect(container!.textContent).toContain('No results');
  });

  it('clears the dropdown when the query is cleared', async () => {
    hoisted.search.mockResolvedValue({
      media: [anime({ id: 1 })],
      pageInfo: { total: 1, currentPage: 1, lastPage: 1, hasNextPage: false, perPage: 8 },
    });
    const { input } = render('a');
    await flushMs(300);
    expect(suggestions().length).toBeGreaterThan(0);

    fireEvent.change(input, { target: { value: '' } });
    expect(suggestions().length).toBe(0);
    expect(container!.querySelector('.kuro-suggestions')).toBeNull();
  });

  it('ignores outdated requests during rapid typing', async () => {
    let resolveFirst: any;
    let resolveSecond: any;
    hoisted.search
      .mockImplementationOnce(() => new Promise((r) => { resolveFirst = r; }))
      .mockImplementationOnce(() => new Promise((r) => { resolveSecond = r; }));
    const { input } = render('a');
    await flushMs(300);
    // first request in flight
    fireEvent.change(input, { target: { value: 'ab' } });
    await flushMs(300);
    // resolve the outdated (first) request last
    resolveSecond({ media: [anime({ id: 2, title: { userPreferred: 'Second' } })], pageInfo: { total: 1, currentPage: 1, lastPage: 1, hasNextPage: false, perPage: 8 } });
    await act(async () => {});
    expect(container!.textContent).toContain('Second');
    expect(container!.textContent).not.toContain('First');
    resolveFirst({ media: [anime({ id: 1, title: { userPreferred: 'First' } })], pageInfo: { total: 1, currentPage: 1, lastPage: 1, hasNextPage: false, perPage: 8 } });
    await act(async () => {});
    // outdated result must not replace current suggestions
    expect(container!.textContent).not.toContain('First');
  });

  it('selects an anime on mouse click and calls onSelect', async () => {
    hoisted.search.mockResolvedValue({
      media: [anime({ id: 42, title: { userPreferred: 'Selected' } })],
      pageInfo: { total: 1, currentPage: 1, lastPage: 1, hasNextPage: false, perPage: 8 },
    });
    const { selected } = render('sel');
    await flushMs(300);
    const btn = container!.querySelector('.kuro-suggestion') as HTMLButtonElement;
    act(() => btn.click());
    expect(selected).toHaveLength(1);
    expect(selected[0].id).toBe(42);
    expect(suggestions().length).toBe(0);
  });

  it('navigates with Arrow Down/Up and selects with Enter', async () => {
    hoisted.search.mockResolvedValue({
      media: [
        anime({ id: 1, title: { userPreferred: 'A' } }),
        anime({ id: 2, title: { userPreferred: 'B' } }),
        anime({ id: 3, title: { userPreferred: 'C' } }),
      ],
      pageInfo: { total: 3, currentPage: 1, lastPage: 1, hasNextPage: false, perPage: 8 },
    });
    const { input, selected } = render('a');
    await flushMs(300);
    expect(suggestions().length).toBe(3);
    expect(highlightIndex()).toBe(-1);

    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(highlightIndex()).toBe(0);

    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(highlightIndex()).toBe(1);

    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(highlightIndex()).toBe(0);

    fireEvent.keyDown(input, { key: 'Enter' });
    expect(selected).toHaveLength(1);
    expect(selected[0].id).toBe(1);
    expect(suggestions().length).toBe(0);
  });

  it('closes the dropdown on Escape', async () => {
    hoisted.search.mockResolvedValue({
      media: [anime({ id: 1 })],
      pageInfo: { total: 1, currentPage: 1, lastPage: 1, hasNextPage: false, perPage: 8 },
    });
    const { input } = render('a');
    await flushMs(300);
    expect(suggestions().length).toBe(1);

    fireEvent.keyDown(input, { key: 'Escape' });
    expect(suggestions().length).toBe(0);
  });

  it('debounces by approximately 250 ms and does not fetch on every keystroke', async () => {
    hoisted.search.mockResolvedValue({
      media: [],
      pageInfo: { total: 0, currentPage: 1, lastPage: 1, hasNextPage: false, perPage: 8 },
    });
    const { input } = render('a');
    // userEvent.type would trigger onChange, but we test debounce directly
    fireEvent.change(input, { target: { value: 'a' } });
    // Only 100ms elapsed -> debounce not yet fired
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 100)); });
    expect(hoisted.search).not.toHaveBeenCalled();
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 150)); });
    expect(hoisted.search).toHaveBeenCalledTimes(1);
  });
});
