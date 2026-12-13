// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const g = globalThis as any;
g.IS_REACT_ACT_ENVIRONMENT = true;

import { act } from 'react';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const hoisted = vi.hoisted(() => ({
  discovery: vi.fn(),
  trending: vi.fn(),
  movies: vi.fn(),
  search: vi.fn(),
  detail: vi.fn(),
  episodes: vi.fn(),
}));

vi.mock('../services/moviebox', () => ({
  movieboxApi: hoisted,
}));

import MovieDetailPage from './MovieDetailPage';
import type { MovieboxDetail, MovieboxItem } from '../types/moviebox';

const baseItem: MovieboxItem = {
  subjectId: '1',
  id: '1',
  title: 'The Odyssey',
  cover: 'https://cdn/x.jpg',
  poster: 'https://cdn/x.jpg',
  score: '8.3',
  releaseTime: '2026',
  subjectType: 1,
  runtime: '2h 52m',
  season: null,
  episode: null,
  description: 'A voyage.',
  actionType: 'movie',
  categoryId: null,
  deepLink: '',
  isPost: false,
  streamUrl: 'https://cdn.example/movie.mp4',
  isCollection: false,
  items: [],
};

const detail = (overrides: Partial<MovieboxDetail> = {}): MovieboxDetail => ({
  ...baseItem,
  cast: [],
  languages: [],
  ...overrides,
});

let root: ReturnType<typeof createRoot> | null = null;

async function renderDetail(subjectId = '1') {
  if (root) root.unmount();
  document.body.innerHTML = '';
  root = createRoot(document.body);

  await act(async () => {
    root!.render(
      React.createElement(
        QueryClientProvider,
        { client: new QueryClient() },
        React.createElement(
          MemoryRouter,
          { initialEntries: [`/movies/${subjectId}`] },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, {
              path: '/movies/:subjectId',
              element: React.createElement(MovieDetailPage),
            })
          )
        )
      )
    );
  });

  // Wait for either the detail view, error state, or empty state to render
  // Also wait for loading skeletons to complete
  for (let i = 0; i < 200; i += 1) {
    const hasDetail = document.body.querySelector('.kuro-movie-detail-backdrop');
    const hasError = document.body.querySelector('.kuro-page-note');
    const hasEmpty = document.body.querySelector('[style*="No titles"]');
    const isLoading = document.body.querySelector('[aria-busy="true"]');
    if (hasDetail || hasError || hasEmpty) break;
    // If loading is done (no aria-busy), we can also break
    if (!isLoading) break;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

beforeEach(() => {
  hoisted.detail.mockReset();
  hoisted.episodes.mockReset();
  hoisted.episodes.mockResolvedValue({ seasons: [] });
  if (root) root.unmount();
  document.body.innerHTML = '';
});

afterEach(() => {
  vi.restoreAllMocks();
  if (root) root.unmount();
  root = null;
  document.body.innerHTML = '';
});

describe('MovieDetailPage', () => {
  it('renders cast and language data when present', async () => {
    hoisted.detail.mockResolvedValue(
      detail({
        cast: [{ name: 'Matt Damon', role: 'Odysseus', avatar: 'https://cdn/a.jpg' }],
        languages: [{ id: null, subjectId: '999', name: 'English dub', type: 'dub' }],
      })
    );
    await renderDetail();
    expect(document.body.textContent).toContain('Matt Damon');
    expect(document.body.textContent).toContain('Odysseus');
    expect(document.body.textContent).toContain('English dub');
  });

  it('shows a Play button for a playable movie', async () => {
    hoisted.detail.mockResolvedValue(detail());
    await renderDetail();
    const playBtn = Array.from(document.body.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Play')
    );
    expect(playBtn).toBeTruthy();
  });

  it('does not show a Play button for a category/collection item', async () => {
    hoisted.detail.mockResolvedValue(
      detail({
        subjectId: 'cat',
        title: 'Collection',
        actionType: 'category',
        isCollection: true,
        collectionItems: [baseItem],
      })
    );
    await renderDetail('cat');
    const playBtn = Array.from(document.body.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Play'
    );
    expect(playBtn).toBeUndefined();
    expect(document.body.textContent).toContain('Included Titles');
  });

  it('calls the detail query on mount', async () => {
    hoisted.detail.mockResolvedValue(detail());
    await renderDetail();
    expect(hoisted.detail).toHaveBeenCalledWith('1');
  });

  it('exposes season/episode selection for a series', async () => {
    hoisted.detail.mockResolvedValue(
      detail({ subjectType: 2, actionType: 'series' })
    );
    hoisted.episodes.mockResolvedValue({
      seasons: [
        {
          seasonNumber: 1,
          episodes: [
            { episodeNumber: '1', title: 'Episode 1', id: 's_1_1' },
            { episodeNumber: '2', title: 'Episode 2', id: 's_1_2' },
          ],
        },
      ],
    });
    await renderDetail('series1');
    for (let i = 0; i < 100 && !document.body.textContent?.includes('Episode 1'); i += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
    expect(document.body.textContent).toContain('Episode 1');
    expect(document.body.textContent).toContain('Episode 2');
  });
});