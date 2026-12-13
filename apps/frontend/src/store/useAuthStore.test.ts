import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockPost, mockGet } = vi.hoisted(() => ({
  mockPost: vi.fn(),
  mockGet: vi.fn(),
}));

vi.mock('../services/api', () => ({
  api: {
    post: (...args: unknown[]) => mockPost(...args),
    get: (...args: unknown[]) => mockGet(...args),
  },
}));

import { useAuthStore } from './useAuthStore';
import type { UserPreferences } from '../types/api';

const user = {
  id: 'user-1',
  email: 'alice@example.com',
  username: 'alice',
  role: 'USER',
  preferences: {
    theme: 'dark',
    autoPlayNext: true,
    skipIntro: false,
    subtitleLang: 'en',
    audioPreference: 'sub',
    videoQuality: 'auto',
  } as UserPreferences,
};

function reset() {
  useAuthStore.getState().clear();
  localStorage.removeItem('auth-storage');
}

beforeEach(() => {
  reset();
  vi.resetAllMocks();
});

describe('useAuthStore', () => {
  it('login success sets user from response, authenticates, and stops loading', async () => {
    mockPost.mockResolvedValue({ data: { data: { user } } });
    await useAuthStore.getState().login('alice@example.com', 'password');
    const state = useAuthStore.getState();
    expect(state.user).toEqual(user);
    expect(state.isAuthenticated).toBe(true);
    expect(state.isLoading).toBe(false);
    expect(mockPost).toHaveBeenCalledWith('/api/auth/login', {
      email: 'alice@example.com',
      password: 'password',
    });
  });

  it('login failure leaves state unauthenticated without throwing', async () => {
    mockPost.mockRejectedValue(new Error('invalid credentials'));
    await useAuthStore.getState().login('alice@example.com', 'password').catch(() => {});
    const state = useAuthStore.getState();
    expect(state.isAuthenticated).toBe(false);
    expect(state.user).toBeNull();
  });

  it('register success sets user from response, authenticates, and stops loading', async () => {
    mockPost.mockResolvedValue({ data: { data: { user } } });
    await useAuthStore.getState().register('alice@example.com', 'alice', 'password');
    const state = useAuthStore.getState();
    expect(state.user).toEqual(user);
    expect(state.isAuthenticated).toBe(true);
    expect(state.isLoading).toBe(false);
    expect(mockPost).toHaveBeenCalledWith('/api/auth/register', {
      email: 'alice@example.com',
      username: 'alice',
      password: 'password',
    });
  });

  it('fetchMe success sets user and authenticates from /api/auth/me', async () => {
    mockGet.mockResolvedValue({ data: { data: { user } } });
    await useAuthStore.getState().fetchMe();
    const state = useAuthStore.getState();
    expect(state.user).toEqual(user);
    expect(state.isAuthenticated).toBe(true);
    expect(state.isLoading).toBe(false);
    expect(mockGet).toHaveBeenCalledWith('/api/auth/me');
  });

  it('fetchMe failure clears the store', async () => {
    mockGet.mockRejectedValue(new Error('no session'));
    useAuthStore.getState().setUser(user);
    expect(useAuthStore.getState().isAuthenticated).toBe(true);
    await useAuthStore.getState().fetchMe();
    const state = useAuthStore.getState();
    expect(state.isAuthenticated).toBe(false);
    expect(state.user).toBeNull();
  });

  it('logout calls api.post /api/auth/logout and clears', async () => {
    mockPost.mockResolvedValue({});
    useAuthStore.getState().setUser(user);
    await useAuthStore.getState().logout();
    expect(mockPost).toHaveBeenCalledWith('/api/auth/logout');
    expect(useAuthStore.getState().user).toBeNull();
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
  });

  it('logout clears even when the logout request fails', async () => {
    mockPost.mockRejectedValue(new Error('logout failed'));
    useAuthStore.getState().setUser(user);
    await useAuthStore.getState().logout();
    expect(mockPost).toHaveBeenCalledWith('/api/auth/logout');
    expect(useAuthStore.getState().user).toBeNull();
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
  });
});
