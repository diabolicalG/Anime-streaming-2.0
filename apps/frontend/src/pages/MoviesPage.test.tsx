// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const g = globalThis as any;
g.IS_REACT_ACT_ENVIRONMENT = true;

import { act } from 'react';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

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

import MoviesPage from './MoviesPage';
import type { MovieboxItem, MovieboxSection } from '../types/moviebox';

const item = (overrides: Partial<MovieboxItem> = {}): MovieboxItem => ({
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
  streamUrl: '',
  isCollection: false,
  items: [],
  ...overrides,
});

const section = (
  title: string,
  type: string,
  items: MovieboxItem[]
): MovieboxSection => ({ title, type, items });

let root: ReturnType<typeof createRoot> | null = null;

async function renderPage(moviesOverride?: MovieboxSection[]) {
  hoisted.discovery.mockResolvedValue([item({ subjectId: 'd1' })]);
  hoisted.trending.mockResolvedValue([item({ subjectId: 't1' })]);
  hoisted.movies.mockResolvedValue(
    moviesOverride ?? [
      section('Banner_movie', 'BANNER', [item({ subjectId: 'b1' })]),
      section('Action', 'SUBJECTS_MOVIE', [item({ subjectId: 'a1' })]),
      section('Horror', 'SUBJECTS_MOVIE', [item({ subjectId: 'h1' })]),
    ]
  );
  hoisted.search.mockResolvedValue([]);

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
          null,
          React.createElement(MoviesPage)
        )
      )
    );
  });

  // Wait for all sections to render (trending, discovery, and catalogue)
  for (let i = 0; i < 200; i += 1) {
    const sections = document.body.querySelectorAll('.kuro-section');
    // We expect at least 3: Trending, Discover, and one catalogue section
    if (sections.length >= 3) break;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

beforeEach(() => {
  hoisted.discovery.mockReset();
  hoisted.trending.mockReset();
  hoisted.movies.mockReset();
  hoisted.search.mockReset();
  if (root) root.unmount();
  document.body.innerHTML = '';
});

afterEach(() => {
  vi.restoreAllMocks();
  if (root) root.unmount();
  root = null;
  document.body.innerHTML = '';
});

describe('MoviesPage discovery', () => {
  it('loads discovery content on mount rather than searching for "2024"', async () => {
    await renderPage();
    expect(hoisted.discovery).toHaveBeenCalled();
    expect(hoisted.trending).toHaveBeenCalled();
    expect(hoisted.movies).toHaveBeenCalled();
    expect(hoisted.search).not.toHaveBeenCalled();
  });

  it('preserves catalogue section titles', async () => {
    await renderPage();
    const headings = Array.from(document.body.querySelectorAll('h2')).map(
      (h) => h.textContent
    );
    expect(headings).toContain('Action');
    expect(headings).toContain('Horror');
  });

  it('renders a featured hero from the BANNER section', async () => {
    await renderPage();
    expect(document.body.querySelector('.kuro-hero')).toBeTruthy();
  });

  it('uses fallback artwork when a poster is missing', async () => {
    await renderPage([
      section('NoArt', 'SUBJECTS_MOVIE', [item({ subjectId: 'n1', poster: '', cover: '' })]),
    ]);
    // Find the image in the NoArt section specifically
    const noArtSection = Array.from(document.body.querySelectorAll('.kuro-section')).find(
      (s) => s.querySelector('h2')?.textContent?.includes('NoArt')
    );
    const img = noArtSection?.querySelector('.kuro-card-art img') as HTMLImageElement;
    expect(img).toBeTruthy();
    expect(img.getAttribute('src')?.startsWith('data:image/svg+xml')).toBe(true);
  });

  it('movie cards link to the correct detail route', async () => {
    await renderPage();
    const links = Array.from(
      document.body.querySelectorAll('.kuro-card a')
    ) as HTMLAnchorElement[];
    const hrefs = links.map((a) => a.getAttribute('href'));
    expect(hrefs).toContain('/movies/a1');
  });
});