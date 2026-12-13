import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { anilistApi } from '../services/anilist';
import type { AniListMedia } from '../types/streaming';
import { AnimeCard } from '../components/ui/AnimeCard';
import { CardGridSkeleton } from '../components/ui/Skeleton';
import { PageEmpty } from '../components/ui/PageEmpty';
import { PageError } from '../components/ui/PageError';

type Season = 'WINTER' | 'SPRING' | 'SUMMER' | 'FALL';

function currentSeason(): Season {
  const month = new Date().getMonth() + 1;
  if (month <= 2) return 'WINTER';
  if (month <= 5) return 'SPRING';
  if (month <= 8) return 'SUMMER';
  return 'FALL';
}

export default function SeasonalPage() {
  const [season, setSeason] = useState<Season>(currentSeason());
  const [year, setYear] = useState(new Date().getFullYear());

  const query = useInfiniteQuery({
    queryKey: ['seasonal', 'infinite', season, year],
    queryFn: async ({ pageParam = 1 }) =>
      anilistApi.seasonal(season, year, pageParam, 24),
    getNextPageParam: (last) =>
      last.pageInfo.hasNextPage ? last.pageInfo.currentPage + 1 : undefined,
    initialPageParam: 1,
    staleTime: 30 * 60 * 1000,
  });

  const items = query.data?.pages.flatMap((page) => page.media) ?? [];
  const currentYear = new Date().getFullYear();
  const years = Array.from({ length: 10 }, (_, i) => currentYear - i);
  const currentDecade = Math.floor(currentYear / 10) * 10;
  const decadeChips = Array.from({ length: 4 }, (_, i) => currentDecade - i * 10);

  return (
    <div className="kuro-container kuro-page">
      <div className="kuro-page-head">
        <div className="kuro-eyebrow">THIS SEASON</div>
        <h1 className="kuro-page-title">Seasonal</h1>
        <p className="kuro-page-copy">
          Every season, curated. Pick a quarter and a year to see what aired.
        </p>
      </div>

      <section className="kuro-section kuro-panel">
        <div className="kuro-toolbar">
          <div className="kuro-filter-row">
            {(['WINTER', 'SPRING', 'SUMMER', 'FALL'] as Season[]).map((s) => (
              <button
                key={s}
                type="button"
                className={season === s ? 'kuro-filter is-active' : 'kuro-filter'}
                onClick={() => setSeason(s)}
              >
                {s}
              </button>
            ))}
            {decadeChips.map((y) => (
              <button
                key={y}
                type="button"
                className={year >= y && year < y + 10 ? 'kuro-filter is-active' : 'kuro-filter'}
                onClick={() => setYear(y)}
              >
                {y}s
              </button>
            ))}
          </div>
          <select
            className="kuro-field-input"
            aria-label="Year"
            value={year}
            onChange={(e) => setYear(Number(e.target.value))}
            style={{ maxWidth: 120 }}
          >
            {years.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
        </div>
      </section>

        <section className="kuro-section">
        {query.isLoading ? (
          <CardGridSkeleton count={12} />
        ) : (
          <>
            {query.isError && (
              <PageError
                message="Unable to load this season."
                retry={() => query.refetch()}
              />
            )}
            {!query.isLoading && !query.isError && items.length === 0 && (
              <PageEmpty
                message={`No titles for ${season} ${year}.`}
                retry={() => query.refetch()}
              />
            )}
            <div className="kuro-card-grid" style={{ gap: 8 }}>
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