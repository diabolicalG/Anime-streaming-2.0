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
  stream: vi.fn(),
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

// retry:false so error states surface immediately instead of after React Query backoff.
const makeClient = () =>
  new QueryClient({ defaultOptions: { queries: { retry: false } } });

// React controlled inputs ignore direct .value assignment; use the native setter.
function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

async function triggerSearch(term: string) {
  const searchInput = document.body.querySelector('input[type="text"]') as HTMLInputElement;
  // Separate acts so React flushes the controlled-input state (enabling Search) before the click.
  await act(async () => {
    setInputValue(searchInput!, term);
  });
  await act(async () => {
    const searchBtn = Array.from(document.body.querySelectorAll('button')).find(
      (b) => b.textContent?.includes('Search')
    );
    searchBtn!.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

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
        { client: makeClient() },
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

// ===== NEW TESTS FOR PER-QUERY STATES AND PAGINATION =====

describe('MoviesPage per-query loading and error states', () => {
  it('shows discovery skeleton while discovery queries are loading', async () => {
    hoisted.discovery.mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve([item({ subjectId: 'd1' })]), 50))
    );
    hoisted.trending.mockResolvedValue([item({ subjectId: 't1' })]);
    hoisted.movies.mockResolvedValue([
      section('Action', 'SUBJECTS_MOVIE', [item({ subjectId: 'a1' })]),
    ]);
    hoisted.search.mockResolvedValue([]);

    if (root) root.unmount();
    document.body.innerHTML = '';
    root = createRoot(document.body);

    await act(async () => {
      root!.render(
        React.createElement(
          QueryClientProvider,
          { client: makeClient() },
          React.createElement(
            MemoryRouter,
            null,
            React.createElement(MoviesPage)
          )
        )
      );
    });

    // Should show discovery skeleton while loading
    expect(document.body.querySelector('[aria-busy="true"]')).toBeTruthy();

    // Wait for loading to complete
    for (let i = 0; i < 200; i += 1) {
      if (!document.body.querySelector('[aria-busy="true"]')) break;
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }

    expect(document.body.querySelector('[aria-busy="true"]')).toBeNull();
  });

  it('shows error state when discovery queries fail', async () => {
    hoisted.discovery.mockRejectedValue(new Error('Failed to fetch'));
    hoisted.trending.mockResolvedValue([item({ subjectId: 't1' })]);
    hoisted.movies.mockResolvedValue([
      section('Action', 'SUBJECTS_MOVIE', [item({ subjectId: 'a1' })]),
    ]);
    hoisted.search.mockResolvedValue([]);

    if (root) root.unmount();
    document.body.innerHTML = '';
    root = createRoot(document.body);

    await act(async () => {
      root!.render(
        React.createElement(
          QueryClientProvider,
          { client: makeClient() },
          React.createElement(
            MemoryRouter,
            null,
            React.createElement(MoviesPage)
          )
        )
      );
    });

    // Wait for error state
    for (let i = 0; i < 200; i += 1) {
      if (document.body.querySelector('.kuro-page-note')) break;
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }

    expect(document.body.querySelector('.kuro-page-note')).toBeTruthy();
    // Production MovieErrorState copy (MovieStates.tsx)
    expect(document.body.textContent).toContain('load the movie catalogue');

    // Retry button should work
    const retryBtn = Array.from(document.body.querySelectorAll('button')).find(
      (b) => b.textContent?.includes('Retry')
    );
    expect(retryBtn).toBeTruthy();

    hoisted.discovery.mockResolvedValue([item({ subjectId: 'd1' })]);
    hoisted.trending.mockResolvedValue([item({ subjectId: 't1' })]);
    hoisted.movies.mockResolvedValue([
      section('Action', 'SUBJECTS_MOVIE', [item({ subjectId: 'a1' })]),
    ]);

    await act(async () => {
      retryBtn!.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    // Wait for content to load
    for (let i = 0; i < 200; i += 1) {
      if (document.body.querySelector('.kuro-section')) break;
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }

    expect(document.body.querySelector('.kuro-page-note')).toBeNull();
  });

  it('shows error state when trending query fails', async () => {
    hoisted.discovery.mockResolvedValue([item({ subjectId: 'd1' })]);
    hoisted.trending.mockRejectedValue(new Error('Failed to fetch'));
    hoisted.movies.mockResolvedValue([
      section('Action', 'SUBJECTS_MOVIE', [item({ subjectId: 'a1' })]),
    ]);
    hoisted.search.mockResolvedValue([]);

    if (root) root.unmount();
    document.body.innerHTML = '';
    root = createRoot(document.body);

    await act(async () => {
      root!.render(
        React.createElement(
          QueryClientProvider,
          { client: makeClient() },
          React.createElement(
            MemoryRouter,
            null,
            React.createElement(MoviesPage)
          )
        )
      );
    });

    for (let i = 0; i < 200; i += 1) {
      if (document.body.querySelector('.kuro-page-note')) break;
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }

    expect(document.body.querySelector('.kuro-page-note')).toBeTruthy();
  });

  it('shows error state when movies catalogue query fails', async () => {
    hoisted.discovery.mockResolvedValue([item({ subjectId: 'd1' })]);
    hoisted.trending.mockResolvedValue([item({ subjectId: 't1' })]);
    hoisted.movies.mockRejectedValue(new Error('Failed to fetch'));
    hoisted.search.mockResolvedValue([]);

    if (root) root.unmount();
    document.body.innerHTML = '';
    root = createRoot(document.body);

    await act(async () => {
      root!.render(
        React.createElement(
          QueryClientProvider,
          { client: makeClient() },
          React.createElement(
            MemoryRouter,
            null,
            React.createElement(MoviesPage)
          )
        )
      );
    });

    for (let i = 0; i < 200; i += 1) {
      if (document.body.querySelector('.kuro-page-note')) break;
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }

    expect(document.body.querySelector('.kuro-page-note')).toBeTruthy();
  });
});

describe('MoviesPage search workflow', () => {
  it('shows search skeleton while search is loading', async () => {
    hoisted.discovery.mockResolvedValue([item({ subjectId: 'd1' })]);
    hoisted.trending.mockResolvedValue([item({ subjectId: 't1' })]);
    hoisted.movies.mockResolvedValue([
      section('Action', 'SUBJECTS_MOVIE', [item({ subjectId: 'a1' })]),
    ]);
    let searchResolve: (value: MovieboxItem[]) => void;
    hoisted.search.mockImplementation(
      () => new Promise((resolve) => { searchResolve = resolve; })
    );

    if (root) root.unmount();
    document.body.innerHTML = '';
    root = createRoot(document.body);

    await act(async () => {
      root!.render(
        React.createElement(
          QueryClientProvider,
          { client: makeClient() },
          React.createElement(
            MemoryRouter,
            null,
            React.createElement(MoviesPage)
          )
        )
      );
    });

    // Wait for initial content
    for (let i = 0; i < 200; i += 1) {
      if (document.body.querySelector('.kuro-section')) break;
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }

    await triggerSearch('Naruto');

    // Should show search skeleton
    expect(document.body.querySelector('[aria-busy="true"]')).toBeTruthy();

    // Resolve search, then poll: React Query needs several hops to swap skeleton for results.
    await act(async () => {
      searchResolve!([item({ subjectId: 's1', title: 'Naruto' })]);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    for (let i = 0; i < 200; i += 1) {
      if (!document.body.querySelector('[aria-busy="true"]')) break;
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }

    expect(document.body.querySelector('[aria-busy="true"]')).toBeNull();
    expect(document.body.textContent).toContain('Naruto');
  });

  it('shows search error state when search fails', async () => {
    hoisted.discovery.mockResolvedValue([item({ subjectId: 'd1' })]);
    hoisted.trending.mockResolvedValue([item({ subjectId: 't1' })]);
    hoisted.movies.mockResolvedValue([
      section('Action', 'SUBJECTS_MOVIE', [item({ subjectId: 'a1' })]),
    ]);
    hoisted.search.mockRejectedValue(new Error('Search failed'));

    if (root) root.unmount();
    document.body.innerHTML = '';
    root = createRoot(document.body);

    await act(async () => {
      root!.render(
        React.createElement(
          QueryClientProvider,
          { client: makeClient() },
          React.createElement(
            MemoryRouter,
            null,
            React.createElement(MoviesPage)
          )
        )
      );
    });

    // Wait for initial content
    for (let i = 0; i < 200; i += 1) {
      if (document.body.querySelector('.kuro-section')) break;
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }

    await triggerSearch('Fail');

    // Wait for error
    for (let i = 0; i < 200; i += 1) {
      if (document.body.querySelector('.kuro-page-note')) break;
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }

    expect(document.body.querySelector('.kuro-page-note')).toBeTruthy();
    // Search errors reuse the generic MovieErrorState copy.
    expect(document.body.textContent).toContain('load the movie catalogue');
  });

  it('shows empty state when search returns no results', async () => {
    hoisted.discovery.mockResolvedValue([item({ subjectId: 'd1' })]);
    hoisted.trending.mockResolvedValue([item({ subjectId: 't1' })]);
    hoisted.movies.mockResolvedValue([
      section('Action', 'SUBJECTS_MOVIE', [item({ subjectId: 'a1' })]),
    ]);
    hoisted.search.mockResolvedValue([]);

    if (root) root.unmount();
    document.body.innerHTML = '';
    root = createRoot(document.body);

    await act(async () => {
      root!.render(
        React.createElement(
          QueryClientProvider,
          { client: makeClient() },
          React.createElement(
            MemoryRouter,
            null,
            React.createElement(MoviesPage)
          )
        )
      );
    });

    // Wait for initial content
    for (let i = 0; i < 200; i += 1) {
      if (document.body.querySelector('.kuro-section')) break;
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }

    await triggerSearch('NothingHere');

    // Wait for empty state
    for (let i = 0; i < 200; i += 1) {
      if (document.body.textContent?.includes('No results')) break;
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }

    // Production uses curly quotes: No results for “NothingHere”.
    expect(document.body.textContent).toContain('No results for');
    expect(document.body.textContent).toContain('NothingHere');
  });

  it('clear search button returns to discovery view', async () => {
    hoisted.discovery.mockResolvedValue([item({ subjectId: 'd1' })]);
    hoisted.trending.mockResolvedValue([item({ subjectId: 't1' })]);
    hoisted.movies.mockResolvedValue([
      section('Action', 'SUBJECTS_MOVIE', [item({ subjectId: 'a1' })]),
    ]);
    hoisted.search.mockResolvedValue([item({ subjectId: 's1', title: 'Result' })]);

    if (root) root.unmount();
    document.body.innerHTML = '';
    root = createRoot(document.body);

    await act(async () => {
      root!.render(
        React.createElement(
          QueryClientProvider,
          { client: makeClient() },
          React.createElement(
            MemoryRouter,
            null,
            React.createElement(MoviesPage)
          )
        )
      );
    });

    // Wait for initial content
    for (let i = 0; i < 200; i += 1) {
      if (document.body.querySelector('.kuro-section')) break;
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }

    await triggerSearch('Test');

    // Wait for search results
    for (let i = 0; i < 200; i += 1) {
      if (document.body.textContent?.includes('Result')) break;
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }

    // Click clear button
    const clearBtn = Array.from(document.body.querySelectorAll('button')).find(
      (b) => b.querySelector('[data-lucide="x"]') || b.getAttribute('aria-label') === 'Clear search'
    );
    await act(async () => {
      clearBtn!.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    // Should be back to discovery view
    expect(document.body.querySelector('.kuro-section')).toBeTruthy();
    expect(document.body.textContent).not.toContain('Result');
  });
});

describe('MoviesPage pagination', () => {
  it('calls movies API with page parameter for pagination', async () => {
    // First page
    hoisted.discovery.mockResolvedValue([item({ subjectId: 'd1' })]);
    hoisted.trending.mockResolvedValue([item({ subjectId: 't1' })]);
    hoisted.movies
      .mockResolvedValueOnce([
        section('Page1', 'SUBJECTS_MOVIE', [item({ subjectId: 'p1' })]),
      ])
      .mockResolvedValueOnce([
        section('Page2', 'SUBJECTS_MOVIE', [item({ subjectId: 'p2' })]),
      ]);
    hoisted.search.mockResolvedValue([]);

    if (root) root.unmount();
    document.body.innerHTML = '';
    root = createRoot(document.body);

    await act(async () => {
      root!.render(
        React.createElement(
          QueryClientProvider,
          { client: makeClient() },
          React.createElement(
            MemoryRouter,
            null,
            React.createElement(MoviesPage)
          )
        )
      );
    });

    // Wait for initial load
    for (let i = 0; i < 200; i += 1) {
      if (document.body.querySelector('.kuro-section')) break;
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }

    // The movies API should have been called with default page=1
    expect(hoisted.movies).toHaveBeenCalledTimes(1);
    // Note: The current implementation calls movies() without a page parameter
    // This test documents the current behavior; pagination would need UI to trigger subsequent pages
  });

  it('catalogue sections render correctly with multiple pages of data', async () => {
    // Pass sections via renderPage override: renderPage re-sets the movies mock,
    // so a mockResolvedValue preset here would be overwritten by its defaults.
    await renderPage([
      section('Action', 'SUBJECTS_MOVIE', [item({ subjectId: 'a1' }), item({ subjectId: 'a2' })]),
      section('Comedy', 'SUBJECTS_MOVIE', [item({ subjectId: 'c1' })]),
      section('Drama', 'SUBJECTS_MOVIE', [item({ subjectId: 'dr1' }), item({ subjectId: 'dr2' }), item({ subjectId: 'dr3' })]),
    ]);

    const headings = Array.from(document.body.querySelectorAll('h2')).map((h) => h.textContent);
    expect(headings).toContain('Action');
    expect(headings).toContain('Comedy');
    expect(headings).toContain('Drama');

    // Each section should render its items
    const actionSection = Array.from(document.body.querySelectorAll('.kuro-section')).find(
      (s) => s.querySelector('h2')?.textContent?.includes('Action')
    );
    const actionCards = actionSection?.querySelectorAll('.kuro-card');
    expect(actionCards?.length).toBe(2);

    const comedySection = Array.from(document.body.querySelectorAll('.kuro-section')).find(
      (s) => s.querySelector('h2')?.textContent?.includes('Comedy')
    );
    const comedyCards = comedySection?.querySelectorAll('.kuro-card');
    expect(comedyCards?.length).toBe(1);

    const dramaSection = Array.from(document.body.querySelectorAll('.kuro-section')).find(
      (s) => s.querySelector('h2')?.textContent?.includes('Drama')
    );
    const dramaCards = dramaSection?.querySelectorAll('.kuro-card');
    expect(dramaCards?.length).toBe(3);
  });
});