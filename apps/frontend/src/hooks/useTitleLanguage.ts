import { useTitleLanguageStore } from '../store/useTitleLanguageStore';

/**
 * Reads/writes the user's preferred anime title language ('en' | 'jp' | 'romaji').
 * Persisted to localStorage via zustand, independent of the auth store.
 */
export function useTitleLanguage() {
  const titleLanguage = useTitleLanguageStore((s) => s.titleLanguage);
  const setTitleLanguage = useTitleLanguageStore((s) => s.setTitleLanguage);
  return { titleLanguage, setTitleLanguage };
}
