import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Play, Plus, Info, ChevronLeft, ChevronRight } from 'lucide-react';
import { api } from '../services/api';
import { anilistApi } from '../services/anilist';
import { AnimeRail } from '../components/ui/AnimeCard';
import { HeroSkeleton, RowSkeleton } from '../components/ui/Skeleton';
import type { AniListMedia } from '../types/anilist';

const ROTATION_INTERVAL_MS = 5000;

// Pure selection: currently airing, popular (API already sorts by
// POPULARITY_DESC, SCORE_DESC), with a valid title and artwork for the hero.
export function eligibleMedia(media: AniListMedia[]) {
  return media.filter(
    (m) =>
      m.status === 'RELEASING' &&
      !!m.title?.userPreferred &&
      !!(m.bannerImage || m.coverImage?.extraLarge || m.coverImage?.large)
  );
}

function currentSeason(): 'WINTER' | 'SPRING' | 'SUMMER' | 'FALL' {
  const month = new Date().getMonth() + 1;
  if (month <= 2) return 'WINTER';
  if (month <= 5) return 'SPRING';
  if (month <= 8) return 'SUMMER';
  return 'FALL';
}

type HistoryItem = {
  animeId: number;
  episode: number;
  position: number;
  completed: boolean;
};

export default function HomePage() {
  const season = currentSeason();
  const year = new Date().getFullYear();

  const seasonal = useQuery({
    queryKey: ['home', 'seasonal', season, year],
    queryFn: () => anilistApi.seasonal(season, year, 1, 18),
    staleTime: 30 * 60 * 1000,
  });

  const history = useQuery({
    queryKey: ['history', 'home'],
    queryFn: async () =>
      (
        await api.get<{ success: boolean; data: HistoryItem[] }>(
          '/api/user/history'
        )
      ).data.data,
    staleTime: 60 * 1000,
  });

  // Eligible hero anime: currently airing, popular (already sorted by the API),
  // with a valid title and artwork for the existing hero design.
  const allMedia = seasonal.data?.media ?? [];
  const eligible = useMemo(() => eligibleMedia(allMedia), [allMedia]);

  const [currentIndex, setCurrentIndex] = useState(0);
  const featured = eligible[currentIndex];
  const seasonalLoading = seasonal.isLoading;

  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopRotation = useCallback(() => {
    if (intervalRef.current !== null) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
  }, []);

  const startRotation = useCallback(() => {
    if (intervalRef.current !== null || eligible.length <= 1) return;
    intervalRef.current = setInterval(() => {
      setCurrentIndex((i) => (i + 1) % eligible.length);
    }, ROTATION_INTERVAL_MS);
  }, [eligible.length]);

  const goTo = useCallback(
    (index: number) => {
      setCurrentIndex(index);
      stopRotation();
      startRotation();
    },
    [stopRotation, startRotation]
  );

  const next = useCallback(() => {
    if (eligible.length <= 1) return;
    goTo((currentIndex + 1) % eligible.length);
  }, [currentIndex, eligible.length, goTo]);

  const prev = useCallback(() => {
    if (eligible.length <= 1) return;
    goTo((currentIndex - 1 + eligible.length) % eligible.length);
  }, [currentIndex, eligible.length, goTo]);

  // Start automatic rotation when eligible data exists; clean up on unmount.
  useEffect(() => {
    startRotation();

    const handleVisibility = () => {
      if (document.hidden) stopRotation();
      else startRotation();
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      stopRotation();
    };
  }, [startRotation, stopRotation]);

  const heroArt = featured
    ? featured.bannerImage ||
        featured.coverImage.extraLarge ||
        featured.coverImage.large
    : null;

  return (
    <div className="kuro-page">
      <div className="kuro-container">
        <section
          className="kuro-hero"
          aria-label="Featured premiere"
          onMouseEnter={stopRotation}
          onMouseLeave={startRotation}
        >
          {seasonalLoading ? (
            <HeroSkeleton />
          ) : (
            <>
              {featured && heroArt && (
                <>
                  <div className="kuro-hero-media">
                    <img src={heroArt} alt="" />
                  </div>
                  {eligible.length > 1 && (
                    <>
                      <button
                        type="button"
                        aria-label="Previous"
                        onClick={prev}
                        style={heroNavStyle('left')}
                      >
                        <ChevronLeft size={22} strokeWidth={2} />
                      </button>
                      <button
                        type="button"
                        aria-label="Next"
                        onClick={next}
                        style={heroNavStyle('right')}
                      >
                        <ChevronRight size={22} strokeWidth={2} />
                      </button>
                    </>
                  )}
                  <div className="kuro-hero-overlay" />
                  <div className="kuro-hero-content">
                    <div className="kuro-eyebrow">FEATURED PREMIERE</div>
                    <h1>{featured.title.userPreferred}</h1>
                    <p>
                      {featured.description
                        ? featured.description
                          .replace(/<[^>]*>/g, '')
                          .slice(0, 300)
                        : 'A focused anime streaming experience built around discovery, momentum, and cinematic playback.'}
                    </p>
                    <div className="kuro-meta-row">
                      <strong>
                        {featured.status.replace(/_/g, ' ') ?? 'RELEASING'}
                      </strong>
                      <span>•</span>
                      <span>{featured.episodes ?? '—'} episodes</span>
                      <span>•</span>
                      <span>Sub / Dub</span>
                      {featured.averageScore ? (
                        <>
                          <span>•</span>
                          <span>
                            {(featured.averageScore / 10).toFixed(1)} score
                          </span>
                        </>
                      ) : null}
                    </div>
                    <div className="kuro-hero-actions">
                      <a
                        className="kuro-button kuro-button-primary"
                        href={'/watch/' + featured.id + '/1'}
                      >
                        <Play size={16} fill="currentColor" /> Play
                      </a>
                      <a className="kuro-button" href={'/anime/' + featured.id}>
                        <Info size={16} /> More info
                      </a>
                    </div>
                  </div>
                </>
              )}
            </>
          )}
        </section>

        <section className="kuro-section">
          <div className="kuro-section-head">
            <div>
              <div className="kuro-eyebrow">MOMENTUM</div>
              <h2>Continue Watching</h2>
            </div>
            <a className="kuro-text-link" href="/history">
              Open history
            </a>
          </div>
          {(history.data ?? []).length === 0 ? (
            <div className="kuro-page-note">
              Returning users see Continue Watching first. Start a title to make
              this lane personal.
            </div>
          ) : (
            <div className="kuro-card-grid">
              {(history.data ?? [])
                .slice(0, 6)
                .map((item) => ({
                  item,
                  href: '/watch/' + item.animeId + '/' + item.episode,
                }))
                .map(({ item, href }) => (
                  <article
                    key={item.animeId + '-' + item.episode}
                    className="kuro-card"
                  >
                    <a href={href} className="block" style={{ padding: 18 }}>
                      <div className="kuro-eyebrow">EPISODE {item.episode}</div>
                      <h3 style={{ margin: 0, fontSize: 14 }}>
                        Continue your story
                      </h3>
                      <p className="kuro-history-meta">
                        {item.completed
                          ? 'Completed'
                          : Math.round(item.position / 60) + ' min watched'}
                      </p>
                      <div className="kuro-progress">
                        <span
                          style={{
                            width: item.completed
                              ? '100%'
                              : Math.min(92, Math.max(7, item.position / 15)) +
                                  '%',
                          }}
                        />
                      </div>
                      <div
                        className="kuro-small-button kuro-small-button-primary"
                        style={{ marginTop: 14 }}
                      >
                        <Play size={13} fill="currentColor" /> Resume
                      </div>
                    </a>
                  </article>
                ))}
            </div>
          )}
        </section>

        {seasonal.isLoading ? (
          <>
            <RowSkeleton title="New releases" eyebrow="OBSIDIAN / 02" />
            <RowSkeleton title="Trending" />
          </>
        ) : (
          <>
            <AnimeRail
              title="New releases"
              eyebrow={'OBSIDIAN / 02'}
              items={allMedia.slice(1, 7)}
            />
            <AnimeRail title="Trending" items={allMedia.slice(7, 13)} />
          </>
        )}
        <section className="kuro-section">
          <div className="kuro-section-head">
            <div>
              <div className="kuro-eyebrow">MY LIST</div>
              <h2>Save titles for later</h2>
            </div>
            <a className="kuro-text-link" href="/watchlist">
              Open My List
            </a>
          </div>
          <div className="kuro-page-note">
            <Plus
              size={14}
              style={{
                display: 'inline',
                verticalAlign: 'middle',
                marginRight: 6,
              }}
            />{' '}
            Saved titles become a calm, sortable library with no visual noise.
          </div>
        </section>
      </div>
    </div>
  );
}

function heroNavStyle(side: 'left' | 'right') {
  return {
    position: 'absolute',
    top: '50%',
    [side]: 16,
    transform: 'translateY(-50%)',
    zIndex: 2,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 36,
    height: 36,
    borderRadius: 9999,
    border: 'none',
    background: 'rgba(0, 0, 0, 0.55)',
    color: '#fff',
    cursor: 'pointer',
    opacity: 0.65,
    transition: 'opacity 0.2s ease, background 0.2s ease',
    ':hover': { opacity: 1, background: 'rgba(0, 0, 0, 0.75)' },
    ':focus-visible': { opacity: 1, outline: '2px solid #fff' },
  } as React.CSSProperties;
}
