import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Search as SearchIcon, SlidersHorizontal } from 'lucide-react';
import { anilistApi } from '../services/anilist';
import type { AniListMedia, MediaStatus, MediaFormat } from '../types/streaming';
import { AnimeCard } from '../components/ui/AnimeCard';
import { CARD_IMAGE_PLACEHOLDER } from '../components/ui/CardParts';
import { SectionHead } from '../components/ui/SectionHead';

const MAX_SUGGESTIONS = 8;

const GENRES = [
  'Action', 'Adventure', 'Comedy', 'Drama', 'Fantasy', 'Horror', 'Mystery',
  'Romance', 'Sci-Fi', 'Slice of Life', 'Sports', 'Supernatural', 'Thriller',
  'Mecha', 'Music', 'Ecchi', 'Harem', 'Isekai', 'Psychological', 'Historical',
  'Military', 'Police', 'School',
];
const STATUS_OPTIONS: MediaStatus[] = [
  'FINISHED', 'RELEASING', 'NOT_YET_RELEASED', 'CANCELLED', 'HIATUS',
];
const FORMAT_OPTIONS: MediaFormat[] = [
  'TV', 'TV_SHORT', 'MOVIE', 'SPECIAL', 'OVA', 'ONA', 'MUSIC',
];

const SORTS = [
  { key: 'popularity', label: 'Popularity' },
  { key: 'score', label: 'Score' },
  { key: 'year', label: 'Year' },
] as const;

export default function SearchPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const urlQuery = params.get('q') ?? '';
  const urlGenre = params.get('genre') ?? '';
  const urlStatus = params.get('status') ?? '';
  const urlFormat = params.get('format') ?? '';
  const urlYear = params.get('year') ?? '';
  const urlSort = params.get('sort') ?? 'popularity';

  const [input, setInput] = useState(urlQuery);
  const [genre, setGenre] = useState(urlGenre);
  const [status, setStatus] = useState(urlStatus);
  const [format, setFormat] = useState(urlFormat);
  const [year, setYear] = useState(urlYear);
  const [sort, setSort] = useState(urlSort);

  const [suggestOpen, setSuggestOpen] = useState(false);
  const [highlighted, setHighlighted] = useState(-1);
  const [filtersOpen, setFiltersOpen] = useState(false);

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
    const next = new URLSearchParams(params);
    if (genre) next.set('genre', genre); else next.delete('genre');
    if (status) next.set('status', status); else next.delete('status');
    if (format) next.set('format', format); else next.delete('format');
    if (year) next.set('year', year); else next.delete('year');
    if (sort && sort !== 'popularity') next.set('sort', sort); else next.delete('sort');
    setParams(next, { replace: true });
  }, [genre, status, format, year, sort, params, setParams]);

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
  const yearOf = (anime: AniListMedia) => anime.seasonYear ?? anime.startDate?.year ?? null;

  const query = urlQuery.trim();

  const search = useInfiniteQuery({
    queryKey: ['search', 'infinite', query, genre, status, format, year, sort],
    queryFn: async ({ pageParam = 1 }) =>
      anilistApi.search({ search: query, page: pageParam, perPage: 24 }),
    getNextPageParam: (last) =>
      last.pageInfo.hasNextPage ? last.pageInfo.currentPage + 1 : undefined,
    initialPageParam: 1,
    enabled: query.length >= 2,
    staleTime: 5 * 60 * 1000,
  });

  // Client-side filtering on real API results (search API doesn't support
  // genre/format/status/server-side filters).
  const allItems = search.data?.pages.flatMap((page) => page.media) ?? [];
  const items = useMemo(() => {
    return allItems.filter((anime) => {
      if (genre && !(anime.genres ?? []).includes(genre)) return false;
      if (status && anime.status !== status) return false;
      if (format && anime.format !== format) return false;
      if (year && String(anime.seasonYear) !== year && String(anime.startDate?.year) !== year) return false;
      return true;
    });
  }, [allItems, genre, status, format, year]);

  // Sort client-side results
  const sortedItems = useMemo(() => {
    const sorted = [...items];
    if (sort === 'score') {
      sorted.sort((a, b) => (b.averageScore ?? 0) - (a.averageScore ?? 0));
    } else if (sort === 'year') {
      sorted.sort((a, b) => (b.seasonYear ?? b.startDate?.year ?? 0) - (a.seasonYear ?? a.startDate?.year ?? 0));
    }
    return sorted;
  }, [items, sort]);

  // Reuse the main search result instead of issuing a second autocomplete request.
  const suggestions = useMemo(
    () => (query === input.trim() ? sortedItems.slice(0, MAX_SUGGESTIONS) : []),
    [sortedItems, query, input],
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

  const activeFilters = [
    genre && { label: 'Genre', value: genre, key: 'genre' },
    status && { label: 'Status', value: status.replace(/_/g, ' '), key: 'status' },
    format && { label: 'Format', value: format, key: 'format' },
    year && { label: 'Year', value: year, key: 'year' },
  ].filter(Boolean) as { label: string; value: string; key: string }[];

  const resetFilters = () => {
    setGenre('');
    setStatus('');
    setFormat('');
    setYear('');
    setSort('popularity');
  };

  return (
    <div className="kuro-container kuro-page">
      <div className="kuro-page-head">
        <div className="kuro-eyebrow">SEARCH</div>
        <h1 className="kuro-page-title">Search</h1>
        <p className="kuro-page-copy">
          Find anime by title, genre, format, or year.
        </p>
      </div>

      {/* Search input */}
      <section className="kuro-section kuro-panel" style={{ marginBottom: 20 }}>
        <div className="kuro-search-bar">
          <div className="kuro-search-input-wrap" ref={containerRef}>
            <SearchIcon size={20} aria-hidden="true" />
            <input
              className="kuro-search-input"
              type="search"
              name="q"
              aria-label="Search anime"
              placeholder="Titles, genres, studios"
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
              autoComplete="off"
              spellCheck={false}
            />
            <button
              type="button"
              className="kuro-icon-button kuro-search-toggle"
              aria-label="Filters"
              onClick={() => setFiltersOpen((v) => !v)}
            >
              <SlidersHorizontal size={16} />
            </button>
            {suggestOpen && (
              <div id="search-suggestions" className="kuro-search-suggestions" role="listbox" aria-label="Search suggestions">
                {suggestLoading ? (
                  <div className="kuro-search-suggestion kuro-search-suggestion-loading">
                    Searching…
                  </div>
                ) : suggestions.length === 0 ? (
                  <div className="kuro-search-suggestion kuro-search-suggestion-empty">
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
                      className={`kuro-search-suggestion${
                        index === highlighted ? ' is-highlighted' : ''
                      }`}
                      onMouseEnter={() => setHighlighted(index)}
                      onClick={() => handleSelect(anime)}
                    >
                      <img
                        src={anime.coverImage?.medium || anime.coverImage?.large || CARD_IMAGE_PLACEHOLDER}
                        alt=""
                        className="kuro-search-suggestion-thumb"
                        loading="lazy"
                        onError={(event) => {
                          event.currentTarget.src = CARD_IMAGE_PLACEHOLDER;
                          event.currentTarget.onerror = null;
                        }}
                      />
                      <div className="kuro-search-suggestion-body">
                        <div className="kuro-search-suggestion-title">{title(anime)}</div>
                        <div className="kuro-search-suggestion-meta">
                          {anime.format}
                          {yearOf(anime) ? ` · ${yearOf(anime)}` : ''}
                        </div>
                      </div>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>
          {query && (
            <p className="kuro-search-caption">
              Results for <span>&ldquo;{query}&rdquo;</span>
            </p>
          )}
        </div>

        {/* Filter panel */}
        {filtersOpen && (
          <div className="kuro-filter-panel">
            <div className="kuro-filter-section">
              <div className="kuro-filter-section-head">
                <h4>Genres</h4>
                <button type="button" className="kuro-filter-reset" onClick={() => setGenre('')}>
                  Clear
                </button>
              </div>
              <div className="kuro-genre-chips">
                {GENRES.map((g) => (
                  <button
                    key={g}
                    type="button"
                    className={genre === g ? 'kuro-chip is-active' : 'kuro-chip'}
                    onClick={() => setGenre(genre === g ? '' : g)}
                  >
                    {g}
                  </button>
                ))}
              </div>
            </div>

            <div className="kuro-filter-section">
              <div className="kuro-filter-section-head">
                <h4>Format</h4>
                <button type="button" className="kuro-filter-reset" onClick={() => setFormat('')}>
                  Clear
                </button>
              </div>
              <div className="kuro-genre-chips">
                {FORMAT_OPTIONS.map((f) => (
                  <button
                    key={f}
                    type="button"
                    className={format === f ? 'kuro-chip is-active' : 'kuro-chip'}
                    onClick={() => setFormat(format === f ? '' : f)}
                  >
                    {f}
                  </button>
                ))}
              </div>
            </div>

            <div className="kuro-filter-section">
              <div className="kuro-filter-section-head">
                <h4>Status</h4>
                <button type="button" className="kuro-filter-reset" onClick={() => setStatus('')}>
                  Clear
                </button>
              </div>
              <div className="kuro-genre-chips">
                {STATUS_OPTIONS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    className={status === s ? 'kuro-chip is-active' : 'kuro-chip'}
                    onClick={() => setStatus(status === s ? '' : s)}
                  >
                    {s.replace(/_/g, ' ')}
                  </button>
                ))}
              </div>
            </div>

            <div className="kuro-filter-section">
              <div className="kuro-filter-section-head">
                <h4>Year</h4>
                <button type="button" className="kuro-filter-reset" onClick={() => setYear('')}>
                  Clear
                </button>
              </div>
              <div className="kuro-year-chips">
                {Array.from({ length: 10 }, (_, i) => new Date().getFullYear() - i).map((y) => (
                  <button
                    key={y}
                    type="button"
                    className={year === String(y) ? 'kuro-chip is-active' : 'kuro-chip'}
                    onClick={() => setYear(year === String(y) ? '' : String(y))}
                  >
                    {y}
                  </button>
                ))}
              </div>
            </div>

            <div className="kuro-filter-section">
              <div className="kuro-filter-section-head">
                <h4>Sort by</h4>
              </div>
              <div className="kuro-sort-chips">
                {SORTS.map((s) => (
                  <button
                    key={s.key}
                    type="button"
                    className={sort === s.key ? 'kuro-chip is-active' : 'kuro-chip'}
                    onClick={() => setSort(s.key)}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="kuro-filter-actions">
              <button type="button" className="kuro-button" onClick={resetFilters}>
                Clear all
              </button>
              <button type="button" className="kuro-button kuro-button-primary" onClick={() => setFiltersOpen(false)}>
                Done
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Applied filter indicators */}
      {activeFilters.length > 0 && (
        <div className="kuro-chip-row">
          <span className="kuro-chip-row-label">Applied:</span>
          {activeFilters.map((f) => (
            <button
              key={f.key}
              type="button"
              className="kuro-chip is-active"
              onClick={() => {
                if (f.key === 'genre') setGenre('');
                if (f.key === 'status') setStatus('');
                if (f.key === 'format') setFormat('');
                if (f.key === 'year') setYear('');
              }}
            >
              {f.label}: {f.value}
            </button>
          ))}
          <button type="button" className="kuro-chip" onClick={resetFilters}>
            Clear all
          </button>
        </div>
      )}

      {/* Results */}
      {!query && (
        <div className="kuro-panel flex flex-col items-center justify-center py-20 text-center">
          <p className="mt-6 text-lg">Search for your next watch.</p>
        </div>
      )}

      {query && search.isLoading && (
        <div className="kuro-panel flex flex-col items-center justify-center py-20 text-center">
          <p className="mt-6 text-lg">Searching…</p>
        </div>
      )}

      {query && search.isError && (
        <div className="kuro-panel flex flex-col items-center justify-center py-20 text-center">
          <p className="mt-6 text-lg">Search failed. Try again.</p>
          <button
            type="button"
            className="kuro-button kuro-button-primary mt-6"
            onClick={() => void search.refetch()}
          >
            Retry
          </button>
        </div>
      )}

      {query && !search.isLoading && !search.isError && sortedItems.length === 0 && (
        <div className="kuro-panel flex flex-col items-center justify-center py-20 text-center">
          <p className="mt-6 text-lg">No results. Try a different search or clear filters.</p>
          {activeFilters.length > 0 && (
            <button
              type="button"
              className="kuro-button kuro-button-primary mt-6"
              onClick={resetFilters}
            >
              Clear all filters
            </button>
          )}
        </div>
      )}

      {query && !search.isLoading && !search.isError && sortedItems.length > 0 && (
        <>
          <SectionHead
            eyebrow="RESULTS"
            title={sortedItems.length > 24 ? `${sortedItems.length} results` : `${sortedItems.length} result${sortedItems.length === 1 ? '' : 's'}`}
          />
          <div className="kuro-card-grid" style={{ gap: 8 }}>
            {sortedItems.map((anime: AniListMedia) => (
              <AnimeCard key={anime.id} anime={anime} />
            ))}
          </div>
          {search.hasNextPage && (
            <button
              type="button"
              className="kuro-button kuro-button-primary"
              style={{ margin: '24px auto 0', display: 'flex' }}
              onClick={() => search.fetchNextPage()}
            >
              {search.isFetchingNextPage ? 'Loading…' : 'Load more'}
            </button>
          )}
        </>
      )}
    </div>
  );
}
