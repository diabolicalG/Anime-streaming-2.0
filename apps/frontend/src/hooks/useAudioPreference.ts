import { useCallback, useEffect, useRef } from 'react';
import { api } from '../services/api';
import { useAuthStore } from '../store/useAuthStore';
import { usePlayerStore } from '../store/usePlayerStore';
import type { UserPreferences } from '../types/api';

type AudioMode = 'sub' | 'dub';

/**
 * Shared sub/dub preference.
 *
 * The player store is the immediate, cross-page source of truth (persisted to
 * localStorage). When a server preference is first observed ('sub' | 'dub'),
 * it seeds the store once; 'auto'/absent keeps the store/default. Toggling
 * updates the store immediately and PATCHes the server when authenticated —
 * merging the returned row back into the auth store. On PATCH failure the
 * local store value is kept (it persists across pages/episodes anyway).
 */
export function useAudioPreference(): [AudioMode, (next: AudioMode) => void] {
  const audioMode = usePlayerStore((s) => s.audioMode);
  const setAudioMode = usePlayerStore((s) => s.setAudioMode);
  const serverPreference = useAuthStore(
    (s) => s.user?.preferences?.audioPreference,
  );
  const preferencesLoaded = useAuthStore((s) => !!s.user?.preferences);
  const seededRef = useRef(false);

  useEffect(() => {
    if (seededRef.current || !preferencesLoaded) return;
    seededRef.current = true;
    if (serverPreference === 'sub' || serverPreference === 'dub') {
      setAudioMode(serverPreference);
    }
  }, [preferencesLoaded, serverPreference, setAudioMode]);

  const setAudioModePersisted = useCallback((next: AudioMode) => {
    setAudioMode(next);
    const { user, isAuthenticated, setUser } = useAuthStore.getState();
    if (!isAuthenticated || !user) return;
    void api
      .patch<{ success: boolean; data: Partial<UserPreferences> }>(
        '/api/user/preferences',
        { audioPreference: next },
      )
      .then((res) => {
        const row = res.data?.data;
        if (!row) return;
        const latest = useAuthStore.getState().user;
        if (!latest) return;
        setUser({
          ...latest,
          preferences: { ...(latest.preferences ?? {}), ...row } as UserPreferences,
        });
      })
      .catch(() => {
        // Keep the local store value; no toast system exists.
      });
  }, [setAudioMode]);

  return [audioMode, setAudioModePersisted];
}
