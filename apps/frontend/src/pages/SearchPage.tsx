import { useCallback, useEffect, useRef, useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Search as SearchIcon } from 'lucide-react';
import { anilistApi } from '../services/anilist';
import type { AniListMedia } from '../types/streaming';
import { AnimeCard } from '../components/ui/AnimeCard';

const SUGGESTION_DEBOUNCE = 250;
const MAX_SUGGESTIONS = 8;

export default function SearchPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const urlQuery = params.get('q') ?? '';
  const [input, setInput] = useState(urlQuery);

  const [suggestions, setSuggestions] = useState<AniListMedia[]>([]);
  const [suggestLoading, setSuggestLoading] = useState(false);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [highlighted, setHighlighted] = useState(-1);

  const containerRef = useRef<HTMLDivElement>(null);
  const requestCounterRef = useRef(0);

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

  // Autocomplete suggestions
  useEffect(() => {
    const trimmed = input.trim();
    if (trimmed.length === 0) {
      setSuggestions([]);
      setSuggestLoading(false);
      setSuggestOpen(false);
      setHighlighted(-1);
      return;
    }

    setSuggestOpen(true);
    setHighlighted(-1);
    const requestId = ++requestCounterRef.current;
    setSuggestLoading(true);

    const timer = window.setTimeout(async () => {
      if (requestId !== requestCounterRef.current) return;
      try {
        const result = await anilistApi.search({
          search: trimmed,
          page: 1,
          perPage: MAX_SUGGESTIONS,
        });
        if (requestId !== requestCounterRef.current) return;
        setSuggestions(result.media.slice(0, MAX_SUGGESTIONS));
        setSuggestLoading(false);
        setSuggestOpen(true);
      } catch {
        if (requestId !== requestCounterRef.current) return;
        setSuggestions([]);
        setSuggestLoading(false);
        setSuggestOpen(false);
      }
    }, SUGGESTION_DEBOUNCE);

    return () => window.clearTimeout(timer);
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
      setSuggestions([]);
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
            autoFocus
            autoComplete="off"
            spellCheck={false}
          />
          {suggestOpen && (
            <div className="netflix-search-suggestions">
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
                    type="button"
                    className={`netflix-search-suggestion${
                      index === highlighted ? ' is-highlighted' : ''
                    }`}
                    onClick={() => handleSelect(anime)}
                  >
                    <img
                      src={anime.coverImage?.medium || anime.coverImage?.large || ''}
                      alt=""
                      className="netflix-search-suggestion-thumb"
                      loading="lazy"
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
        </div>
      )}

      {query && !search.isLoading && items.length === 0 && (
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
