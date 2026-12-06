import { ReactNode, FormEvent, useRef, useState, useEffect } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import {
  Home,
  Compass,
  Sliders,
  Menu as MenuIcon,
  Search as SearchIcon,
  X,
  UserCircle,
  Settings,
  LogOut,
} from 'lucide-react';
import { useAuthStore } from '../../store/useAuthStore';
import { useTitleLanguage } from '../../hooks/useTitleLanguage';
import { SearchAutocomplete } from './SearchAutocomplete';
import { useIsCompact } from '../../hooks/useIsCompact';
import type { TitleLanguage } from '../../store/useTitleLanguageStore';

const LANGUAGE_LABEL: Record<TitleLanguage, string> = {
  en: 'EN',
  jp: 'JP',
  romaji: 'Romaji',
};

const LANGUAGE_NAME: Record<TitleLanguage, string> = {
  en: 'English',
  jp: 'Japanese',
  romaji: 'Romaji',
};

// Desktop primary navigation — preserved exactly as committed on feat/watch-overhaul.
const desktopNavItems = [
  { to: '/anime', label: 'Home', icon: Home, end: true },
  { to: '/browse', label: 'Browse', icon: Compass },
  { to: '/watchlist', label: 'My List', icon: Sliders },
];

// Mobile bottom navigation. Schedule is hidden: no genuine schedule route
// exists in the codebase (AniList provides per-title nextAiringEpisode, not a
// daily schedule). Linking it to /seasonal would mislead users.
const mobileNavItems = [
  { to: '/anime', label: 'Home', icon: Home },
  { to: '/seasonal', label: 'Seasonal', icon: Compass },
  { to: '/browse', label: 'Filter', icon: Sliders },
];

const menuQuickLinks = [
  { label: 'Seasonal', to: '/seasonal' },
  { label: 'New Release', to: '/browse' },
  { label: 'Popular', to: '/browse' },
  { label: 'Upcoming', to: '/seasonal' },
  { label: 'Ongoing', to: '/seasonal' },
  { label: 'Completed', to: '/seasonal' },
  { label: 'Random', to: '/anime' },
  { label: 'A-Z', to: '/browse' },
];

const menuGenres = [
  'Action',
  'Adventure',
  'Comedy',
  'Drama',
  'Fantasy',
  'Romance',
  'Sci-Fi',
  'Slice of Life',
  'Thriller',
  'Mystery',
];

const menuTypes = ['TV', 'TV Short', 'Movie', 'OVA', 'ONA', 'Music', 'Special'];

const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

export function KuroShell({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const { user, logout } = useAuthStore();
  const { titleLanguage, setTitleLanguage } = useTitleLanguage();
  const isCompact = useIsCompact();
  const [searchOpen, setSearchOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const navRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const submitSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const q = String(form.get('q') ?? '').trim();
    if (q.length >= 2) navigate('/search?q=' + encodeURIComponent(q));
  };

  const closeSearch = () => setSearchOpen(false);
  const closeMenu = () => setMenuOpen(false);
  const toggleLanguage = () => {
    setTitleLanguage(titleLanguage === 'en' ? 'jp' : titleLanguage === 'jp' ? 'romaji' : 'en');
  };

  const closeOnEscape = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      setSearchOpen(false);
      setMenuOpen(false);
    }
  };

  useEffect(() => {
    if (searchOpen || menuOpen) {
      document.addEventListener('keydown', closeOnEscape);
      return () => document.removeEventListener('keydown', closeOnEscape);
    }
    return undefined;
  }, [searchOpen, menuOpen]);

  return (
    <div className="kuro-app">
      <header className="kuro-topbar">
        <Link to="/anime" className="kuro-brand" aria-label="Home" />
        {!isCompact ? (
          <>
            <nav className="kuro-nav kuro-nav-desktop" aria-label="Primary">
              {desktopNavItems.map(({ to, label, icon: Icon, end }) => (
                <NavLink
                  key={to}
                  to={to}
                  end={end}
                  className={({ isActive }) => (isActive ? 'kuro-nav-link is-active' : 'kuro-nav-link')}
                >
                  <Icon size={16} strokeWidth={1.8} />
                  <span>{label}</span>
                </NavLink>
              ))}
            </nav>
            <form className="kuro-search" onSubmit={submitSearch}>
              <SearchAutocomplete
                onSelect={(anime) => navigate('/anime/' + anime.id)}
              />
            </form>
            <div className="kuro-user-actions">
              <NavLink to="/profile" className="kuro-icon-button" aria-label="Profile">
                <UserCircle size={19} />
              </NavLink>
              <NavLink to="/settings" className="kuro-icon-button" aria-label="Settings">
                <Settings size={18} />
              </NavLink>
              {user && (
                <button
                  type="button"
                  className="kuro-avatar"
                  onClick={() => void logout()}
                  title="Sign out"
                  aria-label="Sign out"
                >
                  <span>{user.username.slice(0, 1).toUpperCase()}</span>
                  <LogOut size={12} />
                </button>
              )}
            </div>
          </>
        ) : (
          <>
            <div className="kuro-compact-controls">
              <button
                type="button"
                className="kuro-icon-button"
                aria-label={searchOpen ? 'Close search' : 'Search'}
                onClick={() => setSearchOpen((s) => !s)}
              >
                {searchOpen ? <X size={16} /> : <SearchIcon size={16} />}
              </button>
              <button
                type="button"
                className="kuro-icon-button kuro-lang-toggle"
                aria-label={`Title language: ${LANGUAGE_NAME[titleLanguage]}`}
                title={LANGUAGE_LABEL[titleLanguage]}
                onClick={toggleLanguage}
              >
                {LANGUAGE_LABEL[titleLanguage]}
              </button>
            </div>
            <div className="kuro-user-actions">
              <NavLink to="/profile" className="kuro-icon-button" aria-label="Profile">
                <UserCircle size={19} />
              </NavLink>
              <NavLink to="/settings" className="kuro-icon-button" aria-label="Settings">
                <Settings size={18} />
              </NavLink>
              {user && (
                <button
                  type="button"
                  className="kuro-avatar"
                  onClick={() => void logout()}
                  title="Sign out"
                  aria-label="Sign out"
                >
                  <span>{user.username.slice(0, 1).toUpperCase()}</span>
                  <LogOut size={12} />
                </button>
              )}
            </div>
          </>
        )}
      </header>
      <main className="kuro-main">{children}</main>
      <nav className={`kuro-mobile-nav ${menuOpen ? 'is-hidden' : ''}`} ref={navRef} aria-label="Mobile">
        {mobileNavItems.map(({ to, label, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            onClick={closeMenu}
            className={({ isActive }) => (isActive ? 'kuro-mobile-link is-active' : 'kuro-mobile-link')}
          >
            <Icon size={19} />
            <span>{label}</span>
          </NavLink>
        ))}
        <button
          type="button"
          className="kuro-mobile-link kuro-mobile-menu"
          onClick={() => setMenuOpen(true)}
          aria-label="Open menu"
        >
          <MenuIcon size={19} />
          <span>Menu</span>
        </button>
      </nav>
      {searchOpen && (
        <div className="kuro-search-overlay" onClick={closeSearch}>
          <div className="kuro-search-overlay__panel" onClick={(e) => e.stopPropagation()}>
            <button type="button" className="kuro-search-overlay__close" onClick={closeSearch}>
              <X size={20} />
            </button>
            <form className="kuro-search" onSubmit={submitSearch}>
              <SearchIcon size={18} strokeWidth={1.5} />
              <input
                ref={searchInputRef}
                autoFocus
                name="q"
                aria-label="Search anime"
                placeholder="Search anime"
                autoComplete="off"
                spellCheck={false}
              />
            </form>
          </div>
        </div>
      )}
      {menuOpen && (
        <div className="kuro-menu-sheet" onClick={closeMenu}>
          <div className="kuro-menu-sheet__backdrop" onClick={(e) => e.stopPropagation()} />
          <div className="kuro-menu-sheet__panel" onClick={(e) => e.stopPropagation()}>
            <button type="button" className="kuro-menu-sheet__close" onClick={closeMenu}>
              <X size={20} />
            </button>
            <div className="kuro-menu-sheet__sections">
              <div className="kuro-menu-sheet__section">
                <h3 className="kuro-menu-sheet__title">Genres</h3>
                <div className="kuro-menu-sheet__chips">
                  {menuGenres.map((g) => (
                    <button key={g} type="button" className="kuro-menu-sheet__chip" onClick={closeMenu}>
                      {g}
                    </button>
                  ))}
                </div>
              </div>
              <div className="kuro-menu-sheet__section">
                <h3 className="kuro-menu-sheet__title">Types</h3>
                <div className="kuro-menu-sheet__chips">
                  {menuTypes.map((t) => (
                    <button key={t} type="button" className="kuro-menu-sheet__chip" onClick={closeMenu}>
                      {t}
                    </button>
                  ))}
                </div>
              </div>
              <div className="kuro-menu-sheet__section">
                <h3 className="kuro-menu-sheet__title">Quick links</h3>
                <div className="kuro-menu-sheet__links">
                  {menuQuickLinks.map(({ label, to }) => (
                    <NavLink
                      key={to}
                      to={to}
                      onClick={closeMenu}
                      className="kuro-menu-sheet__link"
                    >
                      {label}
                    </NavLink>
                  ))}
                </div>
              </div>
              <div className="kuro-menu-sheet__section">
                <h3 className="kuro-menu-sheet__title">A-Z</h3>
                <div className="kuro-menu-sheet__letters">
                  {letters.map((letter) => (
                    <NavLink key={letter} to={`/search?q=${letter}`} className="kuro-menu-sheet__letter" onClick={closeMenu}>
                      {letter}
                    </NavLink>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
