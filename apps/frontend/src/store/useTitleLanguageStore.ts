import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type TitleLanguage = 'en' | 'jp' | 'romaji';

interface TitleLanguageState {
  titleLanguage: TitleLanguage;
  setTitleLanguage: (lang: TitleLanguage) => void;
}

export const useTitleLanguageStore = create<TitleLanguageState>()(
  persist(
    (set) => ({
      titleLanguage: 'en',
      setTitleLanguage: (lang) => set({ titleLanguage: lang }),
    }),
    {
      name: 'title-language-storage',
    }
  )
);
