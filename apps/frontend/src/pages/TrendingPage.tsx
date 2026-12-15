import { useMemo, useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { anilistApi } from '../services/anilist';
import { fetchPopular, type PopularityWindow, type PopularAnimeItem } from '../services/api';
import type { AniListMedia } from '../types/streaming';
import { AnimeCard } from '../components/ui/AnimeCard';
import { CardGridSkeleton } from '../components/ui/Skeleton';
import { PageEmpty } from '../components/ui/PageEmpty';
import { PageError } from '../components/ui/PageError';

type View = 'trending' | 'seasonal';

const WINDOWS: PopularityWindow[] = ['day', 'week', 'month', 'all'];

const SEASONS: { key: 'WINTER' | 'SPRING' | 'SUMMER' | 'FALL'; label: string }[] = [
  { key: 'WINTER', label: 'Winter' },
  { key: 'SPRING', label: 'Spring' },
  { key: 'SUMMER', label: 'Summer' },
  { key: 'FALL', label: 'Fall' },
];

const FORMATS: readonly string[] = ['TV', 'TV_SHORT', 'MOVIE', 'SPECIAL', 'OVA', 'ONA', 'MUSIC'];
const STATUSES: readonly string[] = ['RELEASING', 'FINISHED', 'NOT_YET_RELEASED'];

function currentSeason(): 'WINTER' | 'SPRING' | 'SUMMER' | 'FALL' {
  const month = new Date().getMonth() + 1;
  if (month <= 2) return 'WINTER';
  if (month <= 5) return 'SPRING';
  if (month <= 8) return 'SUMMER';
  return 'FALL';
}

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

export default function TrendingPage() {
  const [view, setView] = useState<View>('trending');
  const [window, setWindow] = useState<PopularityWindow>('all');
  const [season, setSeason] = useState<'WINTER' | 'SPRING' | 'SUMMER' | 'FALL'>(currentSeason());
  const [year, setYear] = useState(new Date().getFullYear());
  const [format, setFormat] = useState<string>('');
  const [status, setStatus] = useState<string>('');

  const currentYear = new Date().getFullYear();
  const years = Array.from({ length: 10 }, (_, i) => currentYear - i);

  // Trending view: time-windowed popularity from backend
  const popularQuery = useInfiniteQuery({
    queryKey: ['trending', 'popular', window],
    queryFn: async ({ pageParam = 1 }) =>
      fetchPopular(window, pageParam, 24),
    getNextPageParam: (last) =>
      last.page < last.totalPages ? last.page + 1 : undefined,
    initialPageParam: 1,
    staleTime: 30 * 60 * 1000,
  });

  // Seasonal view: AniList seasonal with filters
  const seasonalQuery = useInfiniteQuery({
    queryKey: ['trending', 'seasonal', season, year, format, status],
    queryFn: async ({ pageParam = 1 }) =>
      anilistApi.seasonal(season, year, pageParam, 24),
    getNextPageParam: (last) =>
      last.pageInfo.hasNextPage ? last.pageInfo.currentPage + 1 : undefined,
    initialPageParam: 1,
    staleTime: 30 * 60 * 1000,
  });

  // Compute items based on active view
  const popularPages = popularQuery.data?.pages ?? [];
  const seasonalPages = seasonalQuery.data?.pages ?? [];

  const popularItems = useMemo(
    () => popularPages.flatMap((page) => page.items.map(popularItemToMedia)),
    [popularPages],
  );

  const seasonalItems = useMemo(
    () => seasonalPages.flatMap((page) => page.media),
    [seasonalPages],
  );

  const items = view === 'trending' ? popularItems : seasonalItems;

  const activeQuery = view === 'trending' ? popularQuery : seasonalQuery;

  const activeFilters = [
    format && { label: 'Format', value: format },
    status && { label: 'Status', value: status.replace(/_/g, ' ') },
    season && { label: 'Season', value: season },
    year !== currentYear && { label: 'Year', value: String(year) },
  ].filter(Boolean) as { label: string; value: string }[];

  const resetFilters = () => {
    setFormat('');
    setStatus('');
    setSeason(currentSeason());
    setYear(currentYear);
  };

  return (
    <div className="kuro-container kuro-page">
      <div className="kuro-page-head">
        <div className="kuro-eyebrow">TRENDING</div>
        <h1 className="kuro-page-title">Trending Anime</h1>
        <p className="kuro-page-copy">
          What the community is watching right now, across every season.
        </p>
      </div>

      {/* View toggle */}
      <section className="kuro-section kuro-panel" style={{ marginBottom: 20 }}>
        <div className="kuro-view-toggle">
          <button
            type="button"
            className={`kuro-view-btn ${view === 'trending' ? 'is-active' : ''}`}
            onClick={() => setView('trending')}
          >
            Trending
          </button>
          <button
            type="button"
            className={`kuro-view-btn ${view === 'seasonal' ? 'is-active' : ''}`}
            onClick={() => setView('seasonal')}
          >
            Seasonal
          </button>
        </div>

        {view === 'trending' && (
          <div className="kuro-filter-row">
            {WINDOWS.map((w) => (
              <button
                key={w}
                type="button"
                className={window === w ? 'kuro-filter is-active' : 'kuro-filter'}
                onClick={() => setWindow(w)}
              >
                {w.charAt(0).toUpperCase() + w.slice(1)}
              </button>
            ))}
          </div>
        )}

        {view === 'seasonal' && (
          <>
            <div className="kuro-filter-row">
              {SEASONS.map((s) => (
                <button
                  key={s.key}
                  type="button"
                  className={season === s.key ? 'kuro-filter is-active' : 'kuro-filter'}
                  onClick={() => setSeason(s.key)}
                >
                  {s.label}
                </button>
              ))}
              {FORMATS.map((f) => (
                <button
                  key={f}
                  type="button"
                  className={format === f ? 'kuro-filter is-active' : 'kuro-filter'}
                  onClick={() => setFormat(format === f ? '' : f)}
                >
                  {f}
                </button>
              ))}
              {STATUSES.map((s) => (
                <button
                  key={s}
                  type="button"
                  className={status === s ? 'kuro-filter is-active' : 'kuro-filter'}
                  onClick={() => setStatus(status === s ? '' : s)}
                >
                  {s.replace(/_/g, ' ')}
                </button>
              ))}
            </div>
            <div className="kuro-filter-row kuro-filter-row-year">
              {years.map((y) => (
                <button
                  key={y}
                  type="button"
                  className={year === y ? 'kuro-filter is-active' : 'kuro-filter'}
                  onClick={() => setYear(y)}
                >
                  {y}
                </button>
              ))}
            </div>
          </>
        )}

        {activeFilters.length > 0 && view === 'seasonal' && (
          <div className="kuro-chip-row">
            <span className="kuro-chip-row-label">Applied:</span>
            {activeFilters.map((f) => (
              <button
                key={f.label}
                type="button"
                className="kuro-chip is-active"
                onClick={() => {
                  if (f.label === 'Format') setFormat('');
                  if (f.label === 'Status') setStatus('');
                  if (f.label === 'Season') setSeason(currentSeason());
                  if (f.label === 'Year') setYear(currentYear);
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
      </section>

      {/* Results grid */}
      <section className="kuro-section">
        {activeQuery.isLoading ? (
          <CardGridSkeleton count={12} />
        ) : (
          <>
            {activeQuery.isError && (
              <PageError
                message="Unable to load trending titles. Try again."
                retry={() => activeQuery.refetch()}
              />
            )}
            {!activeQuery.isLoading && !activeQuery.isError && items.length === 0 && (
              <PageEmpty
                message="No trending titles found for these filters."
                retry={resetFilters}
              />
            )}
            <div className="kuro-card-grid kuro-rail" style={{ gap: 8 }}>
              {items.map((item: AniListMedia) => (
                <AnimeCard key={item.id} anime={item} compact />
              ))}
            </div>
            {activeQuery.hasNextPage && (
              <button
                type="button"
                className="kuro-button kuro-button-primary"
                style={{ margin: '24px auto 0', display: 'flex' }}
                onClick={() => activeQuery.fetchNextPage()}
              >
                {activeQuery.isFetchingNextPage ? 'Loading…' : 'Load more'}
              </button>
            )}
            {!activeQuery.hasNextPage && items.length > 0 ? (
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
