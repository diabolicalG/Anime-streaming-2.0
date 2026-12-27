import { useEffect, useMemo, useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { SlidersHorizontal, X } from 'lucide-react';
import { anilistApi } from '../services/anilist';
import { fetchPopular, type PopularAnimeItem } from '../services/api';
import type { AniListMedia, MediaStatus, MediaFormat } from '../types/streaming';
import { AnimeCard } from '../components/ui/AnimeCard';
import { CardGridSkeleton } from '../components/ui/Skeleton';
import { PageEmpty } from '../components/ui/PageEmpty';
import { PageError } from '../components/ui/PageError';
import { SectionHead } from '../components/ui/SectionHead';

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

const EMPTY_FILTERS = { genre: '', status: '', format: '', season: '', year: '', country: '', source: '', tags: '', sort: '' };

const SORT_OPTIONS = [
  { value: 'POPULARITY_DESC', label: 'Most Popular' },
  { value: 'SCORE_DESC', label: 'Highest Rated' },
  { value: 'TRENDING_DESC', label: 'Trending' },
  { value: 'START_DATE_DESC', label: 'Newest' },
  { value: 'START_DATE', label: 'Oldest' },
];

const COUNTRIES = ['JP', 'US', 'KR', 'CN', 'GB', 'FR', 'DE', 'IN', 'BR', 'MX'];
const SOURCES = ['MANGA', 'LIGHT_NOVEL', 'VISUAL_NOVEL', 'VIDEO_GAME', 'OTHER', 'COMIC', 'WEB_COMIC'];

function popularItemToMedia(item: PopularAnimeItem): AniListMedia {
  return {
    id: item.anilistId,
    idMal: 0,
    title: { romaji: item.title, english: null, native: null, userPreferred: item.title },
    synonyms: [],
    coverImage: { large: item.image ?? undefined, medium: item.image ?? undefined, extraLarge: item.image ?? undefined, color: undefined },
    bannerImage: undefined,
    description: undefined,
    status: 'RELEASING',
    format: 'TV',
    episodes: undefined,
    duration: undefined,
    season: undefined,
    seasonYear: undefined,
    genres: [],
    averageScore: undefined,
    meanScore: undefined,
    popularity: item.viewCountInWindow,
    startDate: { year: undefined, month: undefined, day: undefined },
    endDate: undefined,
    studios: { nodes: [] },
    nextAiringEpisode: undefined,
    trailer: undefined,
    tags: [],
  } as unknown as AniListMedia;
}

function parseFilters(params: URLSearchParams) {
  return {
    genre: params.get('genre') ?? '',
    status: params.get('status') ?? '',
    format: params.get('format') ?? '',
    season: params.get('season') ?? '',
    year: params.get('year') ?? '',
    country: params.get('country') ?? '',
    source: params.get('source') ?? '',
    tags: params.get('tags') ?? '',
    sort: params.get('sort') ?? '',
  };
}

export default function BrowsePage() {
  const [params, setParams] = useSearchParams();
  const [collapsed, setCollapsed] = useState(false);

  // The URL is the source of truth for filters. Deriving directly from params
  // makes shared links, refresh, Browser Back/Forward, and reset agree.
  const filters = parseFilters(params);
  const urlYear = filters.year;
  const [yearInput, setYearInput] = useState(urlYear);

  useEffect(() => {
    setYearInput(urlYear);
  }, [urlYear]);

  const updateFilter = (key: keyof typeof EMPTY_FILTERS, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };

  useEffect(() => {
    const trimmed = yearInput.trim();
    if (trimmed === urlYear) return;
    if (trimmed !== '' && !/^\d{4}$/.test(trimmed)) return;

    const timer = window.setTimeout(() => updateFilter('year', trimmed), 350);
    return () => window.clearTimeout(timer);
  }, [yearInput, urlYear]);

  const query = useInfiniteQuery({
    queryKey: ['kuro-browse', filters],
    queryFn: ({ pageParam = 1 }) =>
      anilistApi.browse({
        genre: filters.genre || undefined,
        status: filters.status || undefined,
        format: filters.format || undefined,
        season: filters.season || undefined,
        seasonYear: /^\d{4}$/.test(filters.year) ? Number(filters.year) : undefined,
        country: filters.country || undefined,
        source: filters.source || undefined,
        tags: filters.tags ? filters.tags.split(',') : undefined,
        sort: filters.sort ? [filters.sort] : undefined,
        page: pageParam,
        perPage: 24,
      }),
    getNextPageParam: (last) =>
      last.pageInfo.hasNextPage ? last.pageInfo.currentPage + 1 : undefined,
    initialPageParam: 1,
    staleTime: 30 * 60 * 1000,
  });

  // Popular collection (time-windowed, all-time)
  const popularQuery = useInfiniteQuery({
    queryKey: ['browse', 'popular', 'all'],
    queryFn: async ({ pageParam = 1 }) =>
      fetchPopular('all', pageParam, 20),
    getNextPageParam: (last) =>
      last.page < last.totalPages ? last.page + 1 : undefined,
    initialPageParam: 1,
    staleTime: 30 * 60 * 1000,
  });

  const items = query.data?.pages.flatMap((page) => page.media) ?? [];
  const popularItems = useMemo(
    () => popularQuery.data?.pages.flatMap((page) => page.items.map(popularItemToMedia)) ?? [],
    [popularQuery.data],
  );

  const reset = () => {
    const next = new URLSearchParams(params);
    Object.keys(EMPTY_FILTERS).forEach((key) => next.delete(key));
    setYearInput('');
    setParams(next, { replace: true });
  };

  const activeFilters = [
    filters.genre && { label: 'Genre', value: filters.genre, key: 'genre' },
    filters.status && { label: 'Status', value: filters.status.replace(/_/g, ' '), key: 'status' },
    filters.format && { label: 'Format', value: filters.format, key: 'format' },
    filters.season && { label: 'Season', value: filters.season, key: 'season' },
    filters.year && { label: 'Year', value: filters.year, key: 'year' },
    filters.country && { label: 'Country', value: filters.country, key: 'country' },
    filters.source && { label: 'Source', value: filters.source.replace(/_/g, ' '), key: 'source' },
    filters.tags && { label: 'Tags', value: filters.tags, key: 'tags' },
    filters.sort && { label: 'Sort', value: SORT_OPTIONS.find(s => s.value === filters.sort)?.label ?? filters.sort, key: 'sort' },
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
        <a href="/genres" className="kuro-button kuro-button-primary" style={{ display: 'inline-block', marginTop: 12 }}>
          Browse by Genre
        </a>
      </div>

      {/* Popular collection */}
      <section className="kuro-section" style={{ marginBottom: 20 }}>
        {popularQuery.isLoading ? (
          <CardGridSkeleton count={8} compact />
        ) : popularQuery.isError ? (
          <PageError
            message="Unable to load popular titles."
            retry={() => popularQuery.refetch()}
          />
        ) : (
          <>
            <SectionHead eyebrow="POPULAR" title="Popular Now" />
            <div className="kuro-card-grid kuro-rail" style={{ gap: 8 }}>
              {popularItems.map((anime: AniListMedia) => (
                <AnimeCard key={anime.id} anime={anime} compact />
              ))}
            </div>
            {popularQuery.hasNextPage && (
              <button
                type="button"
                className="kuro-button kuro-button-primary"
                style={{ margin: '24px auto 0', display: 'flex' }}
                onClick={() => popularQuery.fetchNextPage()}
              >
                {popularQuery.isFetchingNextPage ? 'Loading…' : 'Load more'}
              </button>
            )}
          </>
        )}
      </section>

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
                onChange={(e) => updateFilter('genre', e.target.value)}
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
                onChange={(e) => updateFilter('status', e.target.value)}
              >
                <option value="">Status</option>
                {STATUS_OPTIONS.map((status) => (
                  <option key={status} value={status}>{status.replace(/_/g, ' ')}</option>
                ))}
              </select>
              <select
                className="kuro-field-input"
                aria-label="Format"
                value={filters.format}
                onChange={(e) => updateFilter('format', e.target.value)}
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
                onChange={(e) => updateFilter('season', e.target.value)}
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
                value={yearInput}
                maxLength={4}
                onChange={(e) => setYearInput(e.target.value.replace(/[^\d]/g, '').slice(0, 4))}
              />
              <select
                className="kuro-field-input"
                aria-label="Country"
                value={filters.country}
                onChange={(e) => updateFilter('country', e.target.value)}
              >
                <option value="">Country</option>
                {COUNTRIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
              <select
                className="kuro-field-input"
                aria-label="Source"
                value={filters.source}
                onChange={(e) => updateFilter('source', e.target.value)}
              >
                <option value="">Source</option>
                {SOURCES.map((s) => (
                  <option key={s}>{s.replace(/_/g, ' ')}</option>
                ))}
              </select>
              <select
                className="kuro-field-input"
                aria-label="Tags"
                value={filters.tags}
                onChange={(e) => updateFilter('tags', e.target.value)}
              >
                <option value="">Tags</option>
                <option value="action">Action</option>
                <option value="comedy">Comedy</option>
                <option value="drama">Drama</option>
                <option value="fantasy">Fantasy</option>
                <option value="romance">Romance</option>
                <option value="scifi">Sci-Fi</option>
                <option value="thriller">Thriller</option>
              </select>
              <select
                className="kuro-field-input"
                aria-label="Sort"
                value={filters.sort}
                onChange={(e) => updateFilter('sort', e.target.value)}
              >
                <option value="">Sort</option>
                {SORT_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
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
                onClick={() => updateFilter(f.key as keyof typeof EMPTY_FILTERS, '')}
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
          <CardGridSkeleton count={12} />
        ) : (
          <>
            {query.isError && (
              <PageError
                message="Unable to load results. Retry without losing your filters."
                retry={() => query.refetch()}
              />
            )}
            {!query.isLoading && !query.isError && items.length === 0 && (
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
