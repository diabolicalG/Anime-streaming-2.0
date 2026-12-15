import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { anilistApi } from '../services/anilist';
import type { AniListMedia } from '../types/streaming';
import { AnimeCard } from '../components/ui/AnimeCard';
import { CardGridSkeleton } from '../components/ui/Skeleton';
import { PageEmpty } from '../components/ui/PageEmpty';
import { PageError } from '../components/ui/PageError';

type Season = 'WINTER' | 'SPRING' | 'SUMMER' | 'FALL';

type View = 'season' | 'schedule';

const DAYS = [
  { key: 'mon', label: 'Mon' },
  { key: 'tue', label: 'Tue' },
  { key: 'wed', label: 'Wed' },
  { key: 'thu', label: 'Thu' },
  { key: 'fri', label: 'Fri' },
  { key: 'sat', label: 'Sat' },
  { key: 'sun', label: 'Sun' },
];

function weekdayKey(airingAt: number): string {
  const day = new Date(airingAt * 1000).getDay(); // 0=Sun .. 6=Sat
  return ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][day];
}

function currentSeason(): Season {
  const month = new Date().getMonth() + 1;
  if (month <= 2) return 'WINTER';
  if (month <= 5) return 'SPRING';
  if (month <= 8) return 'SUMMER';
  return 'FALL';
}

function formatTime(airingAt: number): string {
  return new Date(airingAt * 1000).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export default function SeasonalPage() {
  const [season, setSeason] = useState<Season>(currentSeason());
  const [year, setYear] = useState(new Date().getFullYear());
  const [view, setView] = useState<View>('season');
  const [scheduleDay, setScheduleDay] = useState<string | null>(null);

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

  // Schedule: group airing anime by weekday, sorted by airing time.
  const groupedDays = (() => {
    const map = new Map<string, AniListMedia[]>();
    for (const anime of items) {
      if (anime.nextAiringEpisode?.airingAt) {
        const key = weekdayKey(anime.nextAiringEpisode.airingAt);
        const arr = map.get(key) ?? [];
        arr.push(anime);
        map.set(key, arr);
      }
    }
    for (const [, arr] of map) {
      arr.sort(
        (a, b) =>
          (a.nextAiringEpisode?.airingAt ?? 0) -
          (b.nextAiringEpisode?.airingAt ?? 0)
      );
    }
    return map;
  })();

  const activeDayItems =
    scheduleDay && groupedDays.has(scheduleDay)
      ? groupedDays.get(scheduleDay)!
      : [];

  return (
    <div className="kuro-container kuro-page">
      <div className="kuro-page-head">
        <div className="kuro-eyebrow">THIS SEASON</div>
        <h1 className="kuro-page-title">Seasonal</h1>
        <p className="kuro-page-copy">
          Every season, curated. Pick a quarter and a year to see what aired.
        </p>
      </div>

      {/* View toggle: Season grid vs Schedule day tabs */}
      <section className="kuro-section kuro-panel" style={{ marginBottom: 20 }}>
        <div className="kuro-view-toggle">
          <button
            type="button"
            className={`kuro-view-btn ${view === 'season' ? 'is-active' : ''}`}
            onClick={() => setView('season')}
          >
            Season
          </button>
          <button
            type="button"
            className={`kuro-view-btn ${view === 'schedule' ? 'is-active' : ''}`}
            onClick={() => setView('schedule')}
          >
            Schedule
          </button>
        </div>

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
            <option key={y} value={y}>{y}</option>
          ))}
        </select>
      </section>

      {/* ===== SCHEDULE VIEW (day tabs) ===== */}
      {view === 'schedule' && (
        <section className="kuro-section">
          <div className="kuro-section-head">
            <div>
              <div className="kuro-eyebrow">AIRING SCHEDULE</div>
              <h2>
                {season} {year} • {scheduleDay ?? 'All days'}
              </h2>
            </div>
          </div>
          <div className="kuro-day-tabs">
            <button
              type="button"
              className={`kuro-day-tab ${!scheduleDay ? 'is-active' : ''}`}
              onClick={() => setScheduleDay(null)}
            >
              All <span className="kuro-day-count">{items.filter((a) => a.nextAiringEpisode?.airingAt).length}</span>
            </button>
            {DAYS.map((d) => {
              const arr = groupedDays.get(d.key) ?? [];
              return (
                <button
                  key={d.key}
                  type="button"
                  className={`kuro-day-tab ${scheduleDay === d.key ? 'is-active' : ''}`}
                  onClick={() => setScheduleDay(d.key)}
                >
                  {d.label}
                  <span className="kuro-day-count">{arr.length}</span>
                </button>
              );
            })}
          </div>
          {scheduleDay === null && items.length === 0 ? (
            <PageEmpty message={`No titles with schedule data for ${season} ${year}.`} retry={() => query.refetch()} />
          ) : (
            <div className="kuro-card-grid" style={{ gap: 8 }}>
              {activeDayItems.map((anime) => (
                <article key={anime.id} className="kuro-schedule-item">
                  <AnimeCard key={anime.id} anime={anime} />
                  <div className="kuro-schedule-time">
                    {anime.nextAiringEpisode?.airingAt && formatTime(anime.nextAiringEpisode.airingAt)}
                    {anime.nextAiringEpisode?.episode != null && (
                      <span> · EP {anime.nextAiringEpisode.episode}</span>
                    )}
                  </div>
                </article>
              ))}
              {activeDayItems.length === 0 && (
                <p className="kuro-page-copy" style={{ textAlign: 'center', color: 'var(--kuro-muted)' }}>
                  No titles airing on this day.
                </p>
              )}
            </div>
          )}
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
        </section>
      )}

      {/* ===== SEASON GRID VIEW ===== */}
      {view === 'season' && (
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
      )}
    </div>
  );
}
