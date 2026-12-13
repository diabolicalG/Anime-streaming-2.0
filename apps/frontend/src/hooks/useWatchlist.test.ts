import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';

const { mockGet, mockPost, mockDelete } = vi.hoisted(() => ({
  mockGet: vi.fn(),
  mockPost: vi.fn(),
  mockDelete: vi.fn(),
}));

vi.mock('../services/api', () => ({
  api: {
    get: (...args: unknown[]) => mockGet(...args),
    post: (...args: unknown[]) => mockPost(...args),
    delete: (...args: unknown[]) => mockDelete(...args),
  },
}));

import { useWatchlistToggle, useWatchlistIds, type WatchlistItem } from './useWatchlist';
import { useAuthStore } from '../store/useAuthStore';

const g = globalThis as any;
g.IS_REACT_ACT_ENVIRONMENT = true;

const user = { id: 'user-1', email: 'alice@example.com', username: 'alice', role: 'USER' };

let queryClient: QueryClient;
let wrapper: React.ComponentType<{ children: React.ReactNode }>;

beforeEach(() => {
  vi.resetAllMocks();
  useAuthStore.getState().clear();
  localStorage.removeItem('auth-storage');
  useAuthStore.getState().setUser(user);
  mockGet.mockResolvedValue({ data: { data: [] } });
  mockPost.mockResolvedValue({});
  mockDelete.mockResolvedValue({});
  queryClient = new QueryClient();
  wrapper = function Wrapper({ children }: { children: React.ReactNode }) {
    return React.createElement(QueryClientProvider, { client: queryClient }, children);
  };
});

describe('useWatchlist', () => {
  it('useWatchlistToggle add posts and optimistically updates the cache', async () => {
    const setQueryDataSpy = vi.spyOn(queryClient, 'setQueryData');
    queryClient.setQueryData<WatchlistItem[]>(['watchlist'], []);
    const { result } = renderHook(() => useWatchlistToggle(42), { wrapper });
    expect(result.current.saved).toBe(false);
    let ok = false;
    await act(async () => {
      ok = await result.current.toggle();
    });
    expect(ok).toBe(true);
    expect(mockPost).toHaveBeenCalledWith('/api/user/watchlist', { animeId: 42, status: 'PLANNING' });
    expect(setQueryDataSpy).toHaveBeenCalledWith(
      ['watchlist'],
      expect.arrayContaining([expect.objectContaining({ animeId: 42, status: 'PLANNING' })])
    );
  });

  it('useWatchlistToggle remove deletes by path param', async () => {
    const item: WatchlistItem = { animeId: 42, status: 'PLANNING', progress: 0, updatedAt: new Date() };
    queryClient.setQueryData<WatchlistItem[]>(['watchlist'], [item]);
    const { result } = renderHook(() => useWatchlistToggle(42), { wrapper });
    expect(result.current.saved).toBe(true);
    let ok = false;
    await act(async () => {
      ok = await result.current.toggle();
    });
    expect(ok).toBe(true);
    expect(mockDelete).toHaveBeenCalledWith('/api/user/watchlist/42');
  });

  it('fetchWatchlist GETs /api/user/watchlist and maps to ids set', async () => {
    mockGet.mockResolvedValue({
      data: {
        data: [
          { animeId: 10, status: 'PLANNING', progress: 30, updatedAt: '2026-01-01' },
          { animeId: 20, status: 'COMPLETED', progress: 100, updatedAt: '2026-02-01' },
        ],
      },
    });
    const { result } = renderHook(() => useWatchlistIds(), { wrapper });
    await waitFor(() => expect(result.current.ids.size).toBe(2));
    expect(mockGet).toHaveBeenCalledWith('/api/user/watchlist');
    expect(result.current.ids.has(10)).toBe(true);
    expect(result.current.ids.has(20)).toBe(true);
  });
});
