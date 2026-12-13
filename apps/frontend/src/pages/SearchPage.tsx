import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Search as SearchIcon } from 'lucide-react';
import { anilistApi } from '../services/anilist';
import type { AniListMedia } from '../types/streaming';
import { AnimeCard } from '../components/ui/AnimeCard';
import { CARD_IMAGE_PLACEHOLDER } from '../components/ui/CardParts';

const MAX_SUGGESTIONS = 8;

export default function SearchPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const urlQuery = params.get('q') ?? '';
  const [input, setInput] = useState(urlQuery);

  const [suggestOpen, setSuggestOpen] = useState(false);
  const [highlighted, setHighlighted] = useState(-1);

  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setInput(urlQuery);
  }, [urlQuery]);

  useEffect(() => {
    const trimmed = input.trim();
    if (trimmed === urlQuery.trim()) return;
    const timer = window.setTimeout(() => {
      const next = new URLSearchParams(params);
      if (trimmed.length >= 2) next.set('q', trimmed);
      else next.delete('q');
      setParams(next, { replace: true });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [input, params, setParams, urlQuery]);

  useEffect(() => {
    setHighlighted(-1);
    setSuggestOpen(input.trim().length > 0);
  }, [input]);

  // Close suggestions on outside click
  useEffect(() => {
    const handleClick = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setSuggestOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, []);

  const handleSelect = useCallback(
    (anime: AniListMedia) => {
      setSuggestOpen(false);
      navigate('/anime/' + anime.id);
    },
    [navigate],
  );

  const title = (anime: AniListMedia) =>
    anime.title.english || anime.title.romaji || anime.title.userPreferred;
  const year = (anime: AniListMedia) => anime.seasonYear ?? anime.startDate?.year ?? null;

  const query = urlQuery.trim();

  const search = useInfiniteQuery({
    queryKey: ['search', 'infinite', query],
    queryFn: async ({ pageParam = 1 }) =>
      anilistApi.search({ search: query, page: pageParam, perPage: 24 }),
    getNextPageParam: (last) =>
      last.pageInfo.hasNextPage ? last.pageInfo.currentPage + 1 : undefined,
    initialPageParam: 1,
    enabled: query.length >= 2,
    staleTime: 5 * 60 * 1000,
  });

  const items = search.data?.pages.flatMap((page) => page.media) ?? [];

  // Reuse the main search result instead of issuing a second autocomplete request.
  const suggestions = useMemo(
    () => (query === input.trim() ? items.slice(0, MAX_SUGGESTIONS) : []),
    [items, query, input],
  );
  const suggestLoading =
    input.trim().length >= 2 && (query !== input.trim() || search.isFetching);

  const handleInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (!suggestOpen) return;

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setHighlighted((current) => Math.min(current + 1, suggestions.length - 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setHighlighted((current) => Math.max(current - 1, -1));
    } else if (event.key === 'Enter' && highlighted >= 0 && suggestions[highlighted]) {
      event.preventDefault();
      handleSelect(suggestions[highlighted]);
    } else if (event.key === 'Escape') {
      setSuggestOpen(false);
      setHighlighted(-1);
    }
  };

  return (
    <div className="netflix-search-page">
      <div className="netflix-search-hero">
        <div className="netflix-search-input-wrap" ref={containerRef}>
          <SearchIcon size={22} aria-hidden="true" />
          <input
            className="netflix-search-input"
            type="search"
            name="q"
            aria-label="Search anime"
            placeholder="Titles, people, genres"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onFocus={() => setSuggestOpen(input.trim().length > 0)}
            onKeyDown={handleInputKeyDown}
            role="combobox"
            aria-expanded={suggestOpen}
            aria-controls="search-suggestions"
            aria-activedescendant={
              suggestOpen && highlighted >= 0 ? `search-suggestion-${suggestions[highlighted]?.id}` : undefined
            }
            autoFocus
            autoComplete="off"
            spellCheck={false}
          />
          {suggestOpen && (
            <div id="search-suggestions" className="netflix-search-suggestions" role="listbox" aria-label="Search suggestions">
              {suggestLoading ? (
                <div className="netflix-search-suggestion netflix-search-suggestion-loading">
                  Searching…
                </div>
              ) : suggestions.length === 0 ? (
                <div className="netflix-search-suggestion netflix-search-suggestion-empty">
                  No results
                </div>
              ) : (
                suggestions.map((anime, index) => (
                  <button
                    key={anime.id}
                    id={`search-suggestion-${anime.id}`}
                    type="button"
                    role="option"
                    aria-selected={index === highlighted}
                    className={`netflix-search-suggestion${
                      index === highlighted ? ' is-highlighted' : ''
                    }`}
                    onMouseEnter={() => setHighlighted(index)}
                    onClick={() => handleSelect(anime)}
                  >
                    <img
                      src={anime.coverImage?.medium || anime.coverImage?.large || CARD_IMAGE_PLACEHOLDER}
                      alt=""
                      className="netflix-search-suggestion-thumb"
                      loading="lazy"
                      onError={(event) => {
                        event.currentTarget.src = CARD_IMAGE_PLACEHOLDER;
                        event.currentTarget.onerror = null;
                      }}
                    />
                    <div className="netflix-search-suggestion-body">
                      <div className="netflix-search-suggestion-title">{title(anime)}</div>
                      <div className="netflix-search-suggestion-meta">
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
        {query && (
          <p className="netflix-search-caption">
            Results for <span>&ldquo;{query}&rdquo;</span>
          </p>
        )}
      </div>

      {!query && (
        <div className="netflix-search-empty">
          <p>Search for your next watch.</p>
        </div>
      )}

      {query && search.isLoading && (
        <div className="netflix-search-empty">
          <p>Searching…</p>
        </div>
      )}

      {query && search.isError && (
        <div className="netflix-search-empty">
          <p>Search failed. Try again.</p>
          <button
            type="button"
            className="kuro-button"
            onClick={() => void search.refetch()}
          >
            Retry
          </button>
        </div>
      )}

      {query && !search.isLoading && !search.isError && items.length === 0 && (
        <div className="netflix-search-empty">
          <p>No results. Try a different search.</p>
        </div>
      )}

      <div className="netflix-search-grid">
        {items.map((anime: AniListMedia) => (
          <AnimeCard key={anime.id} anime={anime} />
        ))}
      </div>

      {search.hasNextPage && (
        <button
          type="button"
          className="netflix-search-loadmore"
          onClick={() => search.fetchNextPage()}
        >
          {search.isFetchingNextPage ? 'Loading…' : 'Load more'}
        </button>
      )}
    </div>
  );
}
