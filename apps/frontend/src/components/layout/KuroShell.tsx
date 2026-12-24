import { ReactNode, FormEvent, useState, useEffect, useRef } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import {
  Home,
  Compass,
  Sliders,
  Search as SearchIcon,
  X,
  UserCircle,
  Settings,
  LogOut,
  AlertTriangle,
  CheckCircle2,
} from 'lucide-react';
import { useAuthStore } from '../../store/useAuthStore';
import { useTitleLanguage } from '../../hooks/useTitleLanguage';
import { SearchAutocomplete } from './SearchAutocomplete';
import { useIsCompact } from '../../hooks/useIsCompact';
import { BottomNav } from '../ui/BottomNav';
import type { TitleLanguage } from '../../store/useTitleLanguageStore';
import { NotificationBell } from '../ui/NotificationBell';
import { PageContainer } from '../ui/PageContainer';
import { fetchAggregatorStatus, type AggregatorStatus } from '../../services/api';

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

// Desktop primary navigation.
const desktopNavItems = [
  { to: '/anime', label: 'Home', icon: Home, end: true },
  { to: '/browse', label: 'Browse', icon: Compass },
  { to: '/watchlist', label: 'My List', icon: Sliders },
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
  const [menuOpen, setMenuOpen] = useState(false);
  const [aggStatus, setAggStatus] = useState<AggregatorStatus | null>(null);
  const aggPollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const fetchAggStatus = async () => {
    try {
      const status = await fetchAggregatorStatus();
      setAggStatus(status);
    } catch {
      setAggStatus({ enabled: false, reachable: false, status: null, latencyMs: null, service: null, error: 'fetch failed' });
    }
  };

  useEffect(() => {
    fetchAggStatus();
    aggPollRef.current = setInterval(fetchAggStatus, 30000);
    return () => {
      if (aggPollRef.current) clearInterval(aggPollRef.current);
    };
  }, []);

  const submitSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const q = String(form.get('q') ?? '').trim();
    if (q.length >= 2) navigate('/search?q=' + encodeURIComponent(q));
  };

  const closeMenu = () => setMenuOpen(false);
  const toggleLanguage = () => {
    setTitleLanguage(titleLanguage === 'en' ? 'jp' : titleLanguage === 'jp' ? 'romaji' : 'en');
  };

  const closeOnEscape = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      setMenuOpen(false);
    }
  };

  const aggTitle = aggStatus
    ? aggStatus.enabled
      ? `Aggregator ${aggStatus.reachable ? 'healthy' : 'unreachable'} (${aggStatus.latencyMs ?? 0}ms)`
      : 'Aggregator disabled'
    : null;

  useEffect(() => {
    if (menuOpen) {
      document.addEventListener('keydown', closeOnEscape);
      return () => document.removeEventListener('keydown', closeOnEscape);
    }
    return undefined;
  }, [menuOpen]);

  return (
    <div className="kuro-app">
      {/* Skip to main content link */}
      <a href="#main-content" className="skip-to-main">
        Skip to main content
      </a>
      <header className="kuro-topbar">
        <Link to="/anime" className="kuro-brand" aria-label="Anime Streaming Home" />
        {!isCompact ? (
          <>
            <nav className="kuro-nav kuro-nav-desktop" aria-label="Primary navigation">
              {desktopNavItems.map(({ to, label, icon: Icon, end }) => (
                <NavLink
                  key={to}
                  to={to}
                  end={end}
                  className={({ isActive }) => (isActive ? 'kuro-nav-link is-active' : 'kuro-nav-link')}
                  aria-label={label}
                >
                  <Icon size={16} strokeWidth={1.8} />
                  <span>{label}</span>
                </NavLink>
              ))}
            </nav>
            <form className="kuro-search" onSubmit={submitSearch} aria-label="Search anime">
              <SearchAutocomplete
                onSelect={(anime) => navigate('/anime/' + anime.id)}
              />
            </form>
            <div className="kuro-user-actions">
              {aggStatus && (
                <button
                  type="button"
                  className="kuro-icon-button kuro-agg-status"
                  aria-label={`Aggregator: ${aggStatus.reachable ? 'healthy' : 'degraded'}`}
                  title={aggTitle ?? undefined}
                >
                  {aggStatus.reachable ? (
                    <CheckCircle2 size="16" strokeWidth={2} />
                  ) : aggStatus.enabled ? (
                    <AlertTriangle size="16" strokeWidth={2} />
                  ) : (
                    <AlertTriangle size="16" strokeWidth={2} />
                  )}
                </button>
              )}
              <NavLink to="/profile" className="kuro-icon-button" aria-label="Profile">
                <UserCircle size={19} />
              </NavLink>
              <NavLink to="/settings" className="kuro-icon-button" aria-label="Settings">
                <Settings size={18} />
              <NotificationBell />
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
                aria-label="Search"
                onClick={() => navigate('/search')}
              >
                <SearchIcon size={16} />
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
              {aggStatus && (
                <button
                  type="button"
                  className="kuro-icon-button kuro-agg-status"
                  aria-label={`Aggregator: ${aggStatus.reachable ? 'healthy' : 'degraded'}`}
                  title={aggTitle ?? undefined}
                >
                  {aggStatus.reachable ? (
                    <CheckCircle2 size="16" strokeWidth={2} />
                  ) : (
                    <AlertTriangle size="16" strokeWidth={2} />
                  )}
                </button>
              )}
            </div>
            <div className="kuro-user-actions">
              <NavLink to="/profile" className="kuro-icon-button" aria-label="Profile">
                <UserCircle size={19} />
              </NavLink>
              <NavLink to="/settings" className="kuro-icon-button" aria-label="Settings">
                <Settings size={18} />
              <NotificationBell />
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
      <main className="kuro-main" id="main-content" tabIndex={-1}>
        <PageContainer>{children}</PageContainer>
      </main>
      {isCompact && <BottomNav />}
      {menuOpen && (
        <div className="kuro-menu-sheet" onClick={closeMenu}>
          <div className="kuro-menu-sheet__backdrop" onClick={(e) => e.stopPropagation()} />
          <div className="kuro-menu-sheet__panel" onClick={(e) => e.stopPropagation()}>
            <button type="button" className="kuro-menu-sheet__close" onClick={closeMenu} aria-label="Close menu">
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
