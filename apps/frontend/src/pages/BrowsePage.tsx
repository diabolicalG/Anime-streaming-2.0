import { useEffect, useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { SlidersHorizontal, X } from 'lucide-react';
import { anilistApi } from '../services/anilist';
import type { AniListMedia, MediaStatus, MediaFormat } from '../types/streaming';
import { AnimeCard } from '../components/ui/AnimeCard';
import { PageSkeleton } from '../components/ui/PageSkeleton';
import { PageEmpty } from '../components/ui/PageEmpty';
import { PageError } from '../components/ui/PageError';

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

const EMPTY_FILTERS = { genre: '', status: '', format: '', season: '', year: '' };

function parseFilters(params: URLSearchParams) {
  return {
    genre: params.get('genre') ?? '',
    status: params.get('status') ?? '',
    format: params.get('format') ?? '',
    season: params.get('season') ?? '',
    year: params.get('year') ?? '',
  };
}

export default function BrowsePage() {
  const [params, setParams] = useSearchParams();
  const [collapsed, setCollapsed] = useState(false);
  const initialFilters = parseFilters(params);

  const [filters, setFilters] = useState<{
    genre: string;
    status: string;
    format: string;
    season: string;
    year: string;
  }>(initialFilters);

  // Sync filters to URL whenever they change
  useEffect(() => {
    const next = new URLSearchParams(params);
    if (filters.genre) next.set('genre', filters.genre); else next.delete('genre');
    if (filters.status) next.set('status', filters.status); else next.delete('status');
    if (filters.format) next.set('format', filters.format); else next.delete('format');
    if (filters.season) next.set('season', filters.season); else next.delete('season');
    if (filters.year) next.set('year', filters.year); else next.delete('year');
    setParams(next, { replace: true });
  }, [filters, params, setParams]);

  const query = useInfiniteQuery({
    queryKey: ['kuro-browse', filters],
    queryFn: ({ pageParam = 1 }) =>
      anilistApi.browse({
        genre: filters.genre || undefined,
        status: filters.status || undefined,
        format: filters.format || undefined,
        season: filters.season || undefined,
        seasonYear: filters.year ? Number(filters.year) : undefined,
        page: pageParam,
        perPage: 24,
      }),
    getNextPageParam: (last) =>
      last.pageInfo.hasNextPage ? last.pageInfo.currentPage + 1 : undefined,
    initialPageParam: 1,
    staleTime: 30 * 60 * 1000,
  });

  const items = query.data?.pages.flatMap((page) => page.media) ?? [];

  const removeFilter = (key: string) => {
    setFilters((prev) => ({ ...prev, [key]: '' }));
  };

  const reset = () => {
    setFilters(EMPTY_FILTERS);
    setParams(new URLSearchParams(), { replace: true });
  };

  const activeFilters = [
    filters.genre && { label: 'Genre', value: filters.genre, key: 'genre' },
    filters.status && { label: 'Status', value: filters.status.replace(/_/g, ' '), key: 'status' },
    filters.format && { label: 'Format', value: filters.format, key: 'format' },
    filters.season && { label: 'Season', value: filters.season, key: 'season' },
    filters.year && { label: 'Year', value: filters.year, key: 'year' },
  ].filter(Boolean) as { label: string; value: string; key: string }[];

  return (
    <div className="kuro-container kuro-page">
      <div className="kuro-page-head">
        <div className="kuro-eyebrow">DISCOVER</div>
        <h1 className="kuro-page-title">Browse &amp; Discovery</h1>
        <p className="kuro-page-copy">
          Editorial lanes meet powerful filters. Active filters, loading grids,
          no-match recovery, and end-of-results share one visual grammar.
        </p>
      </div>

      <section className="kuro-section kuro-panel">
        <div className="kuro-toolbar">
          <div className="kuro-filter-row">
            {['All', 'Trending', 'New releases', 'Genres', 'Simulcast'].map(
              (label, i) => (
                <button
                  type="button"
                  key={label}
                  className={i === 0 ? 'kuro-filter is-active' : 'kuro-filter'}
                  onClick={() => i === 0 && reset()}
                >
                  {label}
                </button>
              )
            )}
            <button
              className="kuro-small-button"
              type="button"
              onClick={() => setCollapsed((c) => !c)}
            >
              <SlidersHorizontal size={13} /> Filters
              {collapsed ? '' : ' ▲'}
            </button>
          </div>

          {!collapsed && (
            <div className="kuro-filter-grid">
              <select
                className="kuro-field-input"
                aria-label="Genre"
                value={filters.genre}
                onChange={(e) => setFilters({ ...filters, genre: e.target.value })}
              >
                <option value="">All genres</option>
                {GENRES.map((genre) => (
                  <option key={genre}>{genre}</option>
                ))}
              </select>
              <select
                className="kuro-field-input"
                aria-label="Status"
                value={filters.status}
                onChange={(e) => setFilters({ ...filters, status: e.target.value })}
              >
                <option value="">Status</option>
                {STATUS_OPTIONS.map((status) => (
                  <option key={status}>{status.replace(/_/g, ' ')}</option>
                ))}
              </select>
              <select
                className="kuro-field-input"
                aria-label="Format"
                value={filters.format}
                onChange={(e) => setFilters({ ...filters, format: e.target.value })}
              >
                <option value="">Format</option>
                {FORMAT_OPTIONS.map((format) => (
                  <option key={format}>{format}</option>
                ))}
              </select>
              <select
                className="kuro-field-input"
                aria-label="Season"
                value={filters.season}
                onChange={(e) => setFilters({ ...filters, season: e.target.value })}
              >
                <option value="">Season</option>
                {['WINTER', 'SPRING', 'SUMMER', 'FALL'].map((season) => (
                  <option key={season}>{season}</option>
                ))}
              </select>
              <input
                className="kuro-field-input"
                aria-label="Year"
                inputMode="numeric"
                placeholder="Year"
                value={filters.year}
                onChange={(e) => setFilters({ ...filters, year: e.target.value })}
              />
            </div>
          )}
        </div>

        {activeFilters.length > 0 && (
          <div className="kuro-chip-row">
            <span className="kuro-chip-row-label">Applied:</span>
            {activeFilters.map((f) => (
              <button
                key={f.key}
                type="button"
                className="kuro-chip is-active"
                onClick={() => removeFilter(f.key)}
              >
                {f.label}: {f.value}
                <X size={10} className="ml-1" />
              </button>
            ))}
            <button type="button" className="kuro-chip" onClick={reset}>
              Clear all
            </button>
          </div>
        )}
      </section>

      <section className="kuro-section">
        {query.isLoading ? (
          <PageSkeleton count={12} />
        ) : (
          <>
            {query.isError && (
              <PageError
                message="Unable to load results. Retry without losing your filters."
                retry={() => query.refetch()}
              />
            )}
            {!query.isLoading && items.length === 0 && (
              <PageEmpty
                message="No matches. Clear a filter or try a broader genre."
                retry={reset}
              />
            )}
            <div className="kuro-card-grid">
              {items.map((anime: AniListMedia) => (
                <AnimeCard key={anime.id} anime={anime} />
              ))}
            </div>
            {query.hasNextPage && (
              <button
                type="button"
                className="kuro-button kuro-button-primary"
                style={{ margin: '24px auto 0', display: 'flex' }}
                onClick={() => query.fetchNextPage()}
              >
                {query.isFetchingNextPage ? 'Loading…' : 'Load more'}
              </button>
            )}
            {!query.hasNextPage && items.length > 0 ? (
              <p className="kuro-history-meta" style={{ textAlign: 'center', marginTop: 24 }}>
                End of results
              </p>
            ) : null}
          </>
        )}
      </section>
    </div>
  );
}
