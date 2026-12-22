import { Routes, Route, Navigate, Outlet, useLocation } from 'react-router-dom';
import { Component, ReactNode } from 'react';
import { useAuthStore } from './store/useAuthStore';
import { KuroShell } from './components/layout/KuroShell';
import HomePage from './pages/HomePage';
import WelcomePage from './pages/WelcomePage';
import MoviesPage from './pages/MoviesPage';
import MovieDetailPage from './pages/MovieDetailPage';
import LoginPage from './pages/LoginPage';
import RegisterPage from './pages/RegisterPage';
import SearchPage from './pages/SearchPage';
import BrowsePage from './pages/BrowsePage';
import SchedulePage from './pages/SchedulePage';
import MoodMatchPage from './pages/MoodMatchPage';
import VisualSearchPage from './pages/VisualSearchPage';
import StatsPage from './pages/StatsPage';
import TriviaPage from './pages/TriviaPage';
import SeasonalPage from './pages/SeasonalPage';
import TrendingPage from './pages/TrendingPage';
import AnimeDetailPage from './pages/AnimeDetailPage';
import WatchPage from './pages/WatchPage';
import HistoryPage from './pages/HistoryPage';
import WatchlistPage from './pages/WatchlistPage';
import ProfilePage from './pages/ProfilePage';
import SettingsPage from './pages/SettingsPage';

function RequireAuth({ children }: { children: ReactNode }) {
  const { isAuthenticated, isLoading } = useAuthStore();
  const location = useLocation();
  if (isLoading) {
    return (
      <div className="kuro-page-note" style={{ margin: 24 }}>
        Loading…
      </div>
    );
  }
  if (!isAuthenticated) {
    const from = `${location.pathname}${location.search}`;
    return <Navigate to={`/login?from=${encodeURIComponent(from)}`} replace />;
  }
  return <>{children}</>;
}

function PublicOnly({ children }: { children: ReactNode }) {
  const { isAuthenticated, isLoading } = useAuthStore();
  const location = useLocation();
  if (isLoading) {
    return (
      <div className="kuro-page-note" style={{ margin: 24 }}>
        Loading…
      </div>
    );
  }
  if (isAuthenticated) {
    const params = new URLSearchParams(location.search);
    const from = params.get('from') ?? '/anime';
    return <Navigate to={from} replace />;
  }
  return <>{children}</>;
}

class RouteErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean; error: Error | null }
> {
  state = { hasError: false, error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('[RouteErrorBoundary]', error.message, '\n', info.componentStack ?? '');
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="kuro-container kuro-page">
          <div className="kuro-page-note">
            <h2 style={{ marginTop: 0 }}>Something went wrong</h2>
            <p style={{ color: 'var(--kuro-muted)' }}>
              {this.state.error?.message ?? 'An unexpected error occurred.'}
            </p>
            <button
              type="button"
              className="kuro-button kuro-button-primary"
              onClick={() => window.location.reload()}
            >
              Reload page
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function NotFound() {
  return (
    <div className="kuro-container kuro-page">
      <div className="kuro-page-note">
        <h2 style={{ marginTop: 0 }}>Page not found</h2>
        <p style={{ color: 'var(--kuro-muted)' }}>
          The page you're looking for doesn't exist.
        </p>
            <a href="/anime" className="kuro-button kuro-button-primary">
              Back to home
            </a>
      </div>
    </div>
  );
}

function Shell() {
  return (
    <KuroShell>
      <RouteErrorBoundary>
        <Outlet />
      </RouteErrorBoundary>
    </KuroShell>
  );
}

export default function App() {
  return (
    <Routes>
      <Route
        path="/login"
        element={
          <PublicOnly>
            <LoginPage />
          </PublicOnly>
        }
      />
      <Route
        path="/register"
        element={
          <PublicOnly>
            <RegisterPage />
          </PublicOnly>
        }
      />
      <Route element={<Shell />}>
        <Route path="/" element={<WelcomePage />} />
        <Route path="/anime" element={<HomePage />} />
        <Route path="/trending" element={<TrendingPage />} />
        <Route path="/movies" element={<MoviesPage />} />
        <Route path="/movies/:subjectId" element={<MovieDetailPage />} />
        <Route path="/search" element={<SearchPage />} />
        <Route path="/browse" element={<BrowsePage />} />
        <Route path="/seasonal" element={<SeasonalPage />} />
        <Route path="/schedule" element={<SchedulePage />} />
        <Route path="/mood-match" element={<MoodMatchPage />} />
        <Route path="/visual-search" element={<VisualSearchPage />} />
        <Route path="/stats" element={<StatsPage />} />
        <Route path="/trivia" element={<TriviaPage />} />
        <Route path="/anime/:anilistId" element={<AnimeDetailPage />} />
        <Route path="/watch/:anilistId/:episode" element={<WatchPage />} />

        <Route
          path="/history"
          element={
            <RequireAuth>
              <HistoryPage />
            </RequireAuth>
          }
        />
        <Route
          path="/watchlist"
          element={
            <RequireAuth>
              <WatchlistPage />
            </RequireAuth>
          }
        />
        <Route
          path="/profile"
          element={
            <RequireAuth>
              <ProfilePage />
            </RequireAuth>
          }
        />
        <Route
          path="/settings"
          element={
            <RequireAuth>
              <SettingsPage />
            </RequireAuth>
          }
        />

        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}