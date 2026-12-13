import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockNavigate, mockUseProviderMapping, mockUseAnimeInfo } = vi.hoisted(() => ({
  mockNavigate: vi.fn(),
  mockUseProviderMapping: vi.fn(),
  mockUseAnimeInfo: vi.fn(),
}));

vi.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
}));

vi.mock('./useProviderMapping', () => ({
  useProviderMapping: (...args: unknown[]) => mockUseProviderMapping(...args),
}));

vi.mock('./useStream', () => ({
  useAnimeInfo: (...args: unknown[]) => mockUseAnimeInfo(...args),
}));

import { useEpisodeNavigation } from './useEpisodeNavigation';

describe('useEpisodeNavigation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseProviderMapping.mockReturnValue({
      data: { providerId: 'provider-21', providerName: 'anivexa' },
    });
    // Empty provider episode list: navigation must fall back to the
    // AniList total supplied by the caller.
    mockUseAnimeInfo.mockReturnValue({
      data: { id: 'provider-21', episodes: 0, episodesList: [] },
    });
  });

  it('uses a synthetic fallback list from totalEpisodes when episodesList is empty', () => {
    const { result } = renderHook(() =>
      useEpisodeNavigation({ anilistId: '21', currentEpisode: 5, totalEpisodes: 24 }),
    );

    expect(result.current.nextEpisode).toBe(6);
    expect(result.current.prevEpisode).toBe(4);

    act(() => result.current.goToNext());
    expect(mockNavigate).toHaveBeenCalledWith('/watch/21/6');

    act(() => result.current.goToPrev());
    expect(mockNavigate).toHaveBeenCalledWith('/watch/21/4');
  });

  it('has no next episode at the last synthetic episode', () => {
    const { result } = renderHook(() =>
      useEpisodeNavigation({ anilistId: '21', currentEpisode: 24, totalEpisodes: 24 }),
    );

    expect(result.current.nextEpisode).toBeNull();
    expect(result.current.prevEpisode).toBe(23);
  });

  it('has no navigation when the list is empty and no total is known', () => {
    const { result } = renderHook(() =>
      useEpisodeNavigation({ anilistId: '21', currentEpisode: 1, totalEpisodes: null }),
    );

    expect(result.current.nextEpisode).toBeNull();
    expect(result.current.prevEpisode).toBeNull();
  });
});
