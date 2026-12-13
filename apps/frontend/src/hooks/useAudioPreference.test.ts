import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockPatch } = vi.hoisted(() => ({
  mockPatch: vi.fn(),
}));

vi.mock('../services/api', () => ({
  api: {
    patch: (...args: unknown[]) => mockPatch(...args),
    get: vi.fn(),
    post: vi.fn(),
  },
}));

import { useAudioPreference } from './useAudioPreference';
import { useAuthStore } from '../store/useAuthStore';
import { usePlayerStore } from '../store/usePlayerStore';

function seedAuthUser(audioPreference: 'sub' | 'dub' | 'auto') {
  useAuthStore.getState().setUser({
    id: 'user-1',
    email: 'test@example.com',
    username: 'tester',
    role: 'USER',
    preferences: {
      theme: 'dark',
      autoPlayNext: false,
      skipIntro: false,
      subtitleLang: 'en',
      videoQuality: 'auto',
      audioPreference,
    },
  } as never);
}

describe('useAudioPreference', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    usePlayerStore.getState().reset();
    usePlayerStore.getState().setAudioMode('sub');
    mockPatch.mockResolvedValue({
      data: {
        success: true,
        data: { userId: 'user-1', audioPreference: 'sub' },
      },
    });
  });

  it("seeds the player store from the server preference ('dub') once", () => {
    seedAuthUser('dub');

    const { result } = renderHook(() => useAudioPreference());

    expect(result.current[0]).toBe('dub');
    expect(usePlayerStore.getState().audioMode).toBe('dub');
  });

  it('setter updates the store immediately and PATCHes the server preference', async () => {
    seedAuthUser('dub');
    const { result } = renderHook(() => useAudioPreference());
    expect(usePlayerStore.getState().audioMode).toBe('dub');

    await act(async () => {
      result.current[1]('sub');
    });

    expect(mockPatch).toHaveBeenCalledWith('/api/user/preferences', {
      audioPreference: 'sub',
    });
    expect(usePlayerStore.getState().audioMode).toBe('sub');
    expect(useAuthStore.getState().user?.preferences?.audioPreference).toBe('sub');
  });
});
