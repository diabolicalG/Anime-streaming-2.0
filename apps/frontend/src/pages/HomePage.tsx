import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Play, Info, ChevronLeft, ChevronRight } from 'lucide-react';
import { api } from '../services/api';
import { anilistApi } from '../services/anilist';
import { AnimeCard } from '../components/ui/AnimeCard';
import { AnimeRail } from '../components/ui/AnimeRail';
import type { AniListMedia } from '../types/streaming';

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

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

  // Queries
  const seasonal = useQuery({
    queryKey: ['home', 'seasonal', season, year],
    queryFn: () => anilistApi.seasonal(season, year, 1, 20),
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

  const upcoming = useQuery({
    queryKey: ['home', 'upcoming', season, year],
    queryFn: () => anilistApi.browse({ status: 'NOT_YET_RELEASED', perPage: 10 }),
    staleTime: 30 * 60 * 1000,
  });

  const justCompleted = useQuery({
    queryKey: ['home', 'completed', season, year],
    queryFn: () => anilistApi.browse({ status: 'FINISHED', perPage: 10 }),
    staleTime: 30 * 60 * 1000,
  });

  // Derived data
  const allMedia = seasonal.data?.media ?? [];
  const eligible = useMemo(() => eligibleMedia(allMedia), [allMedia]);

  // Hero scroll-snap state
  const heroRef = useRef<HTMLDivElement>(null);
  const [heroIndex, setHeroIndex] = useState(0);
  const heroSlideCount = eligible.length;

  // Tab states
  const [latestTab, setLatestTab] = useState<'all' | 'trending' | 'sub' | 'dub'>('all');
  const [newTab, setNewTab] = useState<'new' | 'added' | 'completed'>('new');

  // Filter flags (backend data availability)
  const hasAudioData = false; // StreamSource.audio not populated by backend
  const hasTrendingData = true;
  const hasDayWeekMonth = false; // AniList doesn't provide time-windowed popularity

  // Scroll hero to index
  const scrollToHero = (index: number) => {
    setHeroIndex(index);
    if (heroRef.current && typeof heroRef.current.scrollTo === 'function') {
      const slideWidth = heroRef.current.clientWidth;
      heroRef.current.scrollTo({ left: slideWidth * index, behavior: 'smooth' });
    }
  };

  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const startRotation = () => {
    if (heroSlideCount <= 1) return;
    if (intervalRef.current) clearInterval(intervalRef.current);
    intervalRef.current = setInterval(() => {
      setHeroIndex((prev) => (prev + 1) % heroSlideCount);
    }, 5000);
  };

  const stopRotation = () => {
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
  };

  const nextHero = () => {
    if (heroSlideCount <= 1) return;
    stopRotation();
    scrollToHero((heroIndex + 1) % heroSlideCount);
    startRotation();
  };

  const prevHero = () => {
    if (heroSlideCount <= 1) return;
    stopRotation();
    scrollToHero((heroIndex - 1 + heroSlideCount) % heroSlideCount);
    startRotation();
  };

  // Auto-rotate hero
  useEffect(() => {
    startRotation();
    return () => stopRotation();
  }, [heroSlideCount]);

  // Pause on visibility change
  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden) {
        stopRotation();
      } else {
        startRotation();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [heroSlideCount]);

  // Detect scroll position for hero dots
  useEffect(() => {
    if (!heroRef.current) return;
    const onScroll = () => {
      const { scrollLeft, clientWidth } = heroRef.current!;
      if (clientWidth > 0) {
        setHeroIndex(Math.round(scrollLeft / clientWidth));
      }
    };
    heroRef.current.addEventListener('scroll', onScroll);
    return () => {
      if (heroRef.current) {
        heroRef.current.removeEventListener('scroll', onScroll);
      }
    };
  }, []);

  return (
    <div className="kuro-page">
      <div className="kuro-container">
        {/* Hero — scroll-snap swipeable carousel */}
        <section className="kuro-hero kuro-hero-snap" aria-label="Featured premieres">
          <div
            ref={heroRef}
            className="kuro-hero-slides"
          >
            {eligible.map((media, index) => {
              const art = media.bannerImage || media.coverImage?.extraLarge || media.coverImage?.large;
              return (
                <div
                  key={media.id}
                  className={`kuro-hero-slide ${index === heroIndex ? 'is-active' : ''}`}
                  style={{ flex: '0 0 100%', width: '100%' }}
                >
                  {index === heroIndex && (
                    <>
                      {art && (
                        <div className="kuro-hero-media">
                          <img
                            src={art}
                            alt={media.title.userPreferred}
                            loading={index === 0 ? 'eager' : 'lazy'}
                            fetchPriority={index === 0 ? 'high' : undefined}
                          />
                        </div>
                      )}
                      <div className="kuro-hero-overlay" />
                      <div className="kuro-hero-content">
                        <div className="kuro-eyebrow">FEATURED</div>
                        <h1>{media.title.userPreferred}</h1>
                        <p>
                          {media.description
                            ? media.description.replace(/<[^>]*>/g, '').slice(0, 300)
                            : 'A focused anime streaming experience built around discovery, momentum, and cinematic playback.'}
                        </p>
                        <div className="kuro-meta-row">
                          <strong>{media.status.replace(/_/g, ' ') ?? 'RELEASING'}</strong>
                          <span>•</span>
                          <span>{media.episodes ?? '—'} episodes</span>
                          <span>•</span>
                          <span>Sub / Dub</span>
                          {media.averageScore ? (
                            <>
                              <span>•</span>
                              <span>{(media.averageScore / 10).toFixed(1)} score</span>
                            </>
                          ) : null}
                        </div>
                        <div className="kuro-hero-actions">
                          <a href={'/watch/' + media.id + '/1'} className="kuro-button kuro-button-primary">
                            <Play size={16} fill="currentColor" /> Watch Now
                          </a>
                          <a href={'/anime/' + media.id} className="kuro-button">
                            <Info size={16} /> More info
                          </a>
                        </div>
                      </div>
                    </>
                  )}
                  <button
                    type="button"
                    className="kuro-hero-dot"
                    aria-current={index === heroIndex ? 'true' : undefined}
                    onClick={() => scrollToHero(index)}
                  />
                </div>
              );
            })}
          </div>
          {heroSlideCount > 1 && (
            <div className="kuro-hero-nav">
              <button type="button" onClick={prevHero} aria-label="Previous">
                <ChevronLeft size={20} />
              </button>
              <button type="button" onClick={nextHero} aria-label="Next">
                <ChevronRight size={20} />
              </button>
            </div>
          )}
        </section>

        {/* Continue Watching */}
        <section className="kuro-section">
          <div className="kuro-section-head">
            <div>
              <div className="kuro-eyebrow">CONTINUE WATCHING</div>
              <h2>Continue Watching</h2>
            </div>
            <a className="kuro-text-link" href="/history">Open history</a>
          </div>
          {(history.data ?? []).length === 0 ? (
            <div className="kuro-panel">
              <div className="kuro-eyebrow" style={{ marginBottom: 10 }}>CONTINUE WATCHING</div>
              <h3 style={{ margin: '0 0 8px 0', color: '#fff' }}>Pick up where you left off</h3>
              <p className="kuro-page-copy" style={{ margin: 0 }}>
                Returning users see Continue Watching first. Start a title to make this lane personal.
              </p>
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
                  <article key={item.animeId + '-' + item.episode} className="kuro-card">
                    <a href={href} className="block" style={{ padding: 18 }}>
                      <div className="kuro-eyebrow">EPISODE {item.episode}</div>
                      <h3 style={{ margin: 0, fontSize: 14 }}>Continue your story</h3>
                      <p className="kuro-history-meta">
                        {item.completed ? 'Completed' : Math.round(item.position / 60) + ' min watched'}
                      </p>
                      <div className="kuro-progress">
                        <span
                          style={{
                            width: item.completed ? '100%' : Math.min(92, Math.max(7, item.position / 15)) + '%',
                          }}
                        />
                      </div>
                      <div className="kuro-small-button kuro-small-button-primary" style={{ marginTop: 14 }}>
                        <Play size={13} fill="currentColor" /> Resume
                      </div>
                    </a>
                  </article>
                ))}
            </div>
          )}
        </section>

        {/* Latest Episode — tabs (All / Sub / Dub / Trending, only supported) */}
        <section className="kuro-section">
          <div className="kuro-section-head">
            <div>
              <div className="kuro-eyebrow">LATEST EPISODE</div>
              <h2>Latest Episode</h2>
            </div>
            <div className="kuro-tabs">
              <button type="button" className={latestTab === 'all' ? 'is-active' : ''} onClick={() => setLatestTab('all')}>
                All
              </button>
              {hasAudioData && (
                <>
                  <button type="button" className={latestTab === 'sub' ? 'is-active' : ''} onClick={() => setLatestTab('sub')}>
                    Sub
                  </button>
                  <button type="button" className={latestTab === 'dub' ? 'is-active' : ''} onClick={() => setLatestTab('dub')}>
                    Dub
                  </button>
                </>
              )}
              {hasTrendingData && (
                <button type="button" className={latestTab === 'trending' ? 'is-active' : ''} onClick={() => setLatestTab('trending')}>
                  Trending
                </button>
              )}
            </div>
          </div>
          <div className="kuro-card-grid">
            {eligible.slice(0, 8).map((media) => (
              <AnimeCard key={media.id} anime={media} compact />
            ))}
          </div>
        </section>

        {/* Trending — horizontal rail */}
        <AnimeRail title="Trending" eyebrow="TRENDING" items={eligible.slice(0, 10)} rail />

        {/* Upcoming Anime */}
        {upcoming.data?.media?.length && (
          <section className="kuro-section">
            <div className="kuro-section-head">
              <div>
                <div className="kuro-eyebrow">UPCOMING</div>
                <h2>Upcoming Anime</h2>
              </div>
              <a className="kuro-text-link" href="/seasonal">View All →</a>
            </div>
            <AnimeRail title="Upcoming" eyebrow="THIS SEASON" items={upcoming.data.media} rail />
          </section>
        )}

        {/* Tabbed section: New Release / Newly Added / Just Completed */}
        <section className="kuro-section">
          <div className="kuro-section-head">
            <div>
              <div className="kuro-eyebrow">NEW &amp; COMPLETED</div>
              <h2>New Releases</h2>
            </div>
            <div className="kuro-tabs">
              <button type="button" className={newTab === 'new' ? 'is-active' : ''} onClick={() => setNewTab('new')}>
                New Release
              </button>
              <button type="button" className={newTab === 'added' ? 'is-active' : ''} onClick={() => setNewTab('added')}>
                Newly Added
              </button>
              <button type="button" className={newTab === 'completed' ? 'is-active' : ''} onClick={() => setNewTab('completed')}>
                Just Completed
              </button>
            </div>
          </div>
          <div className="kuro-card-grid">
            {newTab === 'new' && allMedia.slice(0, 8).map((media) => (
              <AnimeCard key={media.id} anime={media} compact />
            ))}
            {newTab === 'added' && allMedia.slice(0, 8).map((media) => (
              <AnimeCard key={media.id} anime={media} compact />
            ))}
            {newTab === 'completed' && justCompleted.data?.media?.slice(0, 8).map((media) => (
              <AnimeCard key={media.id} anime={media} compact />
            ))}
          </div>
        </section>

        {/* Top Anime */}
        <section className="kuro-section">
          <div className="kuro-section-head">
            <div>
              <div className="kuro-eyebrow">TOP ANIME</div>
              <h2>Top Anime</h2>
            </div>
            {hasDayWeekMonth && (
              <div className="kuro-tabs">
                <button type="button">Day</button>
                <button type="button">Week</button>
                <button type="button">Month</button>
              </div>
            )}
          </div>
          <div className="kuro-card-grid">
            {allMedia
              .sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0))
              .slice(0, 10)
              .map((media, index) => (
                <article key={media.id} className="kuro-card kuro-card-ranked">
                  <a href={'/anime/' + media.id} className="block">
                    <div className="kuro-card-art">
                      <img src={media.coverImage?.large || media.coverImage?.medium} alt={media.title.userPreferred} loading="lazy" />
                      <div className="kuro-card-scrim" />
                      <span className="kuro-card-rank">#{index + 1}</span>
                      <span className="kuro-card-badge">{media.format}</span>
                      {media.averageScore ? <span className="kuro-card-score">★ {(media.averageScore / 10).toFixed(1)}</span> : null}
                    </div>
                    <div className="kuro-card-body">
                      <h3>{media.title.english || media.title.romaji || media.title.userPreferred}</h3>
                      <p>{media.episodes ?? '—'} episodes · {media.status.replace(/_/g, ' ')}</p>
                    </div>
                  </a>
                </article>
              ))}
          </div>
        </section>

        {/* A-Z List */}
        <section className="kuro-section">
          <div className="kuro-section-head">
            <div>
              <div className="kuro-eyebrow">BROWSE</div>
              <h2>A-Z List</h2>
            </div>
          </div>
          <div className="kuro-az-strip">
            {LETTERS.map((letter) => (
              <a key={letter} href={'/search?q=' + letter} className="kuro-az-letter">
                {letter}
              </a>
            ))}
          </div>
        </section>

        {/* Footer minimal */}
        <footer className="kuro-footer">
          <p>Kuro Anime Streaming &copy; {new Date().getFullYear()}</p>
        </footer>
      </div>
    </div>
  );
}