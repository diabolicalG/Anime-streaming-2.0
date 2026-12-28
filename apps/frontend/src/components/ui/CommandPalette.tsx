import { useCallback, useEffect, useRef, useState } from 'react';
import { AniListMedia } from '../../types/streaming';

const COMMAND_ACTIONS = [
  { key: 'anime', label: 'Anime', description: 'Browse and watch anime' },
  { key: 'watch', label: 'Watch', description: 'Resume watching' },
  { key: 'schedule', label: 'Schedule', description: 'Airing schedule' },
  { key: 'stats', label: 'Stats', description: 'Your viewing stats' },
  { key: 'trivia', label: 'Trivia', description: 'Anime quiz challenge' },
  { key: 'settings', label: 'Settings', description: 'Account & preferences' },
  { key: 'mood-match', label: 'Mood Match', description: 'AI-powered recommendations' },
  { key: 'visual-search', label: 'Visual Search', description: 'Find anime by screenshot' },
  { key: 'watchlist', label: 'Watchlist', description: 'Your saved anime' },
  { key: 'history', label: 'History', description: 'Recently watched' },
] as const;

const COMMAND_ROUTES: Record<string, string> = {
  anime: '/anime',
  watch: '/watchlist',
  schedule: '/schedule',
  stats: '/stats',
  trivia: '/trivia',
  settings: '/settings',
  'mood-match': '/mood-match',
  'visual-search': '/visual-search',
  watchlist: '/watchlist',
  history: '/history',
};

export function CommandPalette({ onClose }: { onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<AniListMedia[]>([]);
  const [highlighted, setHighlighted] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setHighlighted((prev) => (prev + 1) % (results.length + COMMAND_ACTIONS.length));
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setHighlighted((prev) => (prev - 1 + results.length + COMMAND_ACTIONS.length) % (results.length + COMMAND_ACTIONS.length));
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        const total = results.length + COMMAND_ACTIONS.length;
        if (highlighted >= 0 && highlighted < total) {
          const target = highlighted < COMMAND_ACTIONS.length ? COMMAND_ACTIONS[highlighted].key : results[highlighted - COMMAND_ACTIONS.length];
          if (typeof target === 'string') {
            window.location.href = COMMAND_ROUTES[target] ?? `/anime/${target}`;
          } else if (target && target.id) {
            window.location.href = `/anime/${target.id}`;
          }
          onClose();
        }
        return;
      }
    },
    [results, highlighted, onClose]
  );

  useEffect(() => {
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handleKeyDown]);

  useEffect(() => {
    if (inputRef.current) {
      inputRef.current.focus();
    }
  }, []);

  const handleSearch = async (q: string) => {
    if (!q || q.trim().length < 2) {
      setResults([]);
      return;
    }
    try {
      const res = await fetch(`/api/anime/search/anilist?q=${encodeURIComponent(q.trim())}&perPage=6`);
      const data = await res.json();
      setResults(data.data?.media ?? []);
    } catch {
      setResults([]);
    }
  };

  useEffect(() => {
    const t = setTimeout(() => handleSearch(query), 250);
    return () => clearTimeout(t);
  }, [query]);

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" />
      <div className="relative z-[101] w-full max-w-2xl mt-20 bg-[var(--kuro-surface)] border border-[var(--kuro-border)] rounded-[var(--kuro-radius-panel)] shadow-[var(--kuro-shadow-3)] overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b-[var(--kuro-border)] bg-[var(--kuro-surface)]">
          <h2 className="text-lg font-semibold text-[var(--kuro-text)]">Command Palette</h2>
          <button
            type="button"
            className="hover:text-[var(--kuro-accent-2)]"
            onClick={onClose}
            aria-label="Close"
          >
            ✕
          </button>
        </div>
        <div className="p-4">
          <input
            ref={inputRef}
            className="w-full bg-[var(--kuro-surface-2)] border border-[var(--kuro-border)] rounded-lg px-4 py-2 text-white placeholder:text-[var(--kuro-muted-2)] focus:outline-none focus:border-[var(--kuro-accent)]"
            placeholder="Search anime, episodes, or commands…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoFocus
          />
        </div>
        <div className="max-h-[60vh] overflow-y-auto">
          {query.trim().length === 0 ? (
            <>
              <div className="px-4 py-3">
                <span className="text-xs font-medium text-[var(--kuro-muted-2)] uppercase tracking-wider">Quick actions</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 p-2">
                {COMMAND_ACTIONS.map((action, i) => (
                  <button
                    key={action.key}
                    type="button"
                    className="flex items-center gap-3 px-3 py-2 text-sm rounded-lg border border-transparent hover:bg-[var(--kuro-surface-2)] hover:text-[var(--kuro-accent-2)] transition-colors"
                    onClick={() => {
                      window.location.href = COMMAND_ROUTES[action.key] ?? '/anime';
                      onClose();
                    }}
                  >
                    <span className="w-6 h-6 rounded-full bg-[var(--kuro-surface-2)] flex items-center justify-center text-[var(--kuro-muted)] text-xs">
                      {String.fromCharCode(65 + i)}
                    </span>
                    <div>
                      <div className="text-sm font-medium text-[var(--kuro-text)]">{action.label}</div>
                      <div className="text-xs text-[var(--kuro-muted-2)]">{action.description}</div>
                    </div>
                  </button>
                ))}
              </div>
            </>
          ) : results.length > 0 ? (
            <>
              <div className="px-4 py-3">
                <span className="text-xs font-medium text-[var(--kuro-muted-2)] uppercase tracking-wider">Results</span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 p-2">
                {results.map((anime) => (
                  <button
                    key={anime.id}
                    type="button"
                    className="flex items-center gap-3 px-3 py-2 rounded-lg border border-transparent hover:bg-[var(--kuro-surface-2)] hover:text-[var(--kuro-accent-2)] transition-colors"
                    onClick={() => {
                      window.location.href = `/anime/${anime.id}`;
                      onClose();
                    }}
                  >
                    <img
                      src={anime.coverImage?.medium ?? '/anime-bg.jpg'}
                      alt={anime.title?.romaji ?? 'Anime'}
                      className="w-10 h-14 rounded object-cover"
                      loading="lazy"
                    />
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium text-[var(--kuro-text)] truncate">{anime.title?.romaji ?? anime.title?.english ?? 'Unknown'}</div>
                      <div className="text-xs text-[var(--kuro-muted-2)]">{anime.genres?.slice(0, 2).join(', ') ?? ''}</div>
                    </div>
                  </button>
                ))}
              </div>
            </>
          ) : (
            <div className="px-4 py-12 text-center">
              <p className="text-[var(--kuro-muted-2)]">No results found</p>
            </div>
          )}
        </div>
        <div className="px-4 py-2 border-t-[var(--kuro-border)] bg-[var(--kuro-surface)]">
          <span className="text-xs text-[var(--kuro-muted-2)]">↑/↓ to navigate • Enter to select • Esc to close</span>
        </div>
      </div>
    </div>
  );
}

export default CommandPalette;
