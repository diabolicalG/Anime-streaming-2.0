import { useCallback, useEffect, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { anilistApi } from '../../services/anilist';
import type { AniListMedia } from '../../types/streaming';

const DEBOUNCE_MS = 250;
const MAX_SUGGESTIONS = 8;

export function SearchAutocomplete({ onSelect }: { onSelect: (anime: AniListMedia) => void }) {
  const [query, setQuery] = useState('');
  const [suggestions, setSuggestions] = useState<AniListMedia[]>([]);
  const [loading, setLoading] = useState(false);
  const [highlighted, setHighlighted] = useState(-1);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const requestCounterRef = useRef(0);

  const clear = useCallback(() => {
    setSuggestions([]);
    setLoading(false);
    setHighlighted(-1);
    setOpen(false);
    setError(false);
  }, []);

  useEffect(() => {
    const handleClick = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, []);

  const handleChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const value = event.currentTarget.value;
      setQuery(value);
      const trimmed = value.trim();

      if (trimmed.length === 0) {
        clear();
        return;
      }

      setOpen(true);
      setHighlighted(-1);
      setError(false);

      const requestId = ++requestCounterRef.current;
      setLoading(true);

      setTimeout(async () => {
        if (requestId !== requestCounterRef.current) return;
        try {
          const result = await anilistApi.search({
            search: trimmed,
            page: 1,
            perPage: MAX_SUGGESTIONS,
          });
          if (requestId !== requestCounterRef.current) return;
          setSuggestions(result.media.slice(0, MAX_SUGGESTIONS));
          setLoading(false);
          setError(false);
          setOpen(true);
        } catch {
          if (requestId !== requestCounterRef.current) return;
          setSuggestions([]);
          setLoading(false);
          setError(true);
          setOpen(true);
        }
      }, DEBOUNCE_MS);
    },
    [clear],
  );

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLInputElement>) => {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setHighlighted((h) => (h + 1) % Math.max(suggestions.length, 1));
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        setHighlighted((h) => (h - 1 + suggestions.length) % Math.max(suggestions.length, 1));
      } else if (event.key === 'Enter') {
        if (suggestions[highlighted]) {
          event.preventDefault();
          onSelect(suggestions[highlighted]);
          clear();
        }
      } else if (event.key === 'Escape') {
        clear();
      }
    },
    [suggestions, highlighted, onSelect, clear],
  );

  const handleSelect = useCallback(
    (anime: AniListMedia) => {
      onSelect(anime);
      clear();
    },
    [onSelect, clear],
  );

  const title = (anime: AniListMedia) =>
    anime.title.english || anime.title.romaji || anime.title.userPreferred;
  const year = (anime: AniListMedia) => anime.seasonYear ?? anime.startDate?.year ?? null;

  return (
    <div className="kuro-search-wrapper" ref={containerRef}>
      <div className="kuro-search">
        <Search size={16} aria-hidden="true" />
        <input
          ref={inputRef}
          name="q"
          aria-label="Search anime"
          placeholder="Titles, people, genres"
          value={query}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          autoComplete="off"
          spellCheck={false}
        />
      </div>
      {open && (
        <div className="kuro-suggestions">
          {loading ? (
            <div className="kuro-suggestion kuro-suggestion-loading" role="option">
              Searching…
            </div>
          ) : error ? (
            <div className="kuro-suggestion kuro-suggestion-empty" role="option">
              Suggestions unavailable
            </div>
          ) : suggestions.length === 0 ? (
            <div className="kuro-suggestion kuro-suggestion-empty" role="option">
              No results
            </div>
          ) : (
            suggestions.map((anime, index) => (
              <button
                key={anime.id}
                type="button"
                className={`kuro-suggestion${index === highlighted ? ' is-highlighted' : ''}`}
                onClick={() => handleSelect(anime)}
                role="option"
                aria-label={`Select ${title(anime)}`}
                aria-selected={index === highlighted}
              >
                <img
                  src={
                    anime.coverImage?.medium || anime.coverImage?.large || ''
                  }
                  alt=""
                  className="kuro-suggestion-thumb"
                  loading="lazy"
                />
                <div className="kuro-suggestion-body">
                  <div className="kuro-suggestion-title">{title(anime)}</div>
                  <div className="kuro-suggestion-meta">
                    {anime.format}
                    {year(anime) ? ` · ${year(anime)}` : ''}
                  </div>
                </div>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
