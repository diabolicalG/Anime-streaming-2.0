import { afterEach, describe, expect, it, vi, beforeEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import SeasonalPage from './SeasonalPage';

const hoisted = vi.hoisted(() => ({
  seasonal: vi.fn(),
}));

vi.mock('../services/anilist', () => ({
  anilistApi: { seasonal: hoisted.seasonal },
}));

function renderPage() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <SeasonalPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => cleanup());

describe('SeasonalPage', () => {
  beforeEach(() => {
    hoisted.seasonal.mockReset();
    hoisted.seasonal.mockResolvedValue({
      media: [],
      pageInfo: { total: 0, currentPage: 1, lastPage: 1, hasNextPage: false, perPage: 24 },
    });
  });

  it('shows real decade chips and interpolates the empty message', async () => {
    renderPage();
    const currentYear = new Date().getFullYear();
    const currentDecade = Math.floor(currentYear / 10) * 10;

    expect(await screen.findByRole('button', { name: `${currentDecade}s` })).toBeTruthy();
    expect(screen.queryByRole('button', { name: `${currentYear}s` })).toBeNull();
    expect(await screen.findByText(/No titles for (WINTER|SPRING|SUMMER|FALL) \d+\./)).toBeTruthy();
    expect(document.body.textContent).not.toContain('{season}');
  });

  it('loads the first year of a selected decade', async () => {
    renderPage();
    const currentYear = new Date().getFullYear();
    const currentDecade = Math.floor(currentYear / 10) * 10;
    const previousDecade = currentDecade - 10;

    fireEvent.click(await screen.findByRole('button', { name: `${previousDecade}s` }));

    await waitFor(() => {
      expect(hoisted.seasonal.mock.calls.some((call) => call[1] === previousDecade)).toBe(true);
    });
  });
});
