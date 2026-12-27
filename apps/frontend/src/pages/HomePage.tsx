import { Fragment, useMemo, useRef, useState, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Play, Info, ChevronLeft, ChevronRight } from 'lucide-react';
import { api, fetchPopular, type PopularityWindow } from '../services/api';
import { anilistApi } from '../services/anilist';
import { AnimeCard } from '../components/ui/AnimeCard';
import { AnimeRail } from '../components/ui/AnimeRail';
import { ContinueWatchingCard } from '../components/ui/ContinueWatchingCard';
import { SectionHead } from '../components/ui/SectionHead';
import { PageContainer } from '../components/ui/PageContainer';
import { HeroSkeleton, RowSkeleton } from '../components/ui/Skeleton';
import { PageEmpty } from '../components/ui/PageEmpty';
import { PageError } from '../components/ui/PageError';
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
  id: string;
  animeId: number;
  episode: number;
  position: number;
  completed: boolean;
  watchedAt?: string;
};

function stripHtml(s?: string | null): string {
  return (s ?? '').replace(/<[^>]*>/g, '').trim();
}

function metaText(media: AniListMedia): string[] {
  const parts: string[] = [];
  if (media.seasonYear) parts.push(String(media.seasonYear));
  if (media.format) parts.push(media.format);
  const genres = (media.genres ?? []).slice(0, 2);
  if (genres.length) parts.push(genres.join(' · '));
  if (media.episodes) parts.push(`${media.episodes} eps`);
  if (media.averageScore) parts.push(`★ ${(media.averageScore / 10).toFixed(1)}`);
  return parts;
}

export default function HomePage() {
  const season = currentSeason();
  const year = new Date().getFullYear();

  // Queries — preserved data contracts and TanStack Query caching.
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
  const catalogById = useMemo(() => {
    const byId = new Map<number, AniListMedia>();
    for (const media of [
      ...(seasonal.data?.media ?? []),
      ...(upcoming.data?.media ?? []),
      ...(justCompleted.data?.media ?? []),
    ]) {
      if (!byId.has(media.id)) byId.set(media.id, media);
    }
    return byId;
  }, [seasonal.data, upcoming.data, justCompleted.data]);
  const eligible = useMemo(() => eligibleMedia(allMedia), [allMedia]);

  // Dedup tracking so anime don't repeat across sections.
  const shownIds = useMemo(() => {
    const ids = new Set<number>();
    if (eligible[0]) ids.add(eligible[0].id);
    return ids;
  }, [eligible]);

  // Hero scroll-snap state
  const heroRef = useRef<HTMLDivElement>(null);
  const [heroIndex, setHeroIndex] = useState(0);
  const heroSlideCount = eligible.length;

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

  useEffect(() => {
    startRotation();
    return () => stopRotation();
  }, [heroSlideCount]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden) stopRotation();
      else startRotation();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [heroSlideCount]);

  useEffect(() => {
    if (!heroRef.current) return;
    const onScroll = () => {
      const { scrollLeft, clientWidth } = heroRef.current!;
      if (clientWidth > 0) setHeroIndex(Math.round(scrollLeft / clientWidth));
    };
    heroRef.current.addEventListener('scroll', onScroll);
    return () => {
      if (heroRef.current) heroRef.current.removeEventListener('scroll', onScroll);
    };
  }, []);

  // ---- CONTINUE WATCHING (Issue 6) ----
  const historyItems = (history.data ?? []).slice(0, 6);
  const continueWatchingEntries = historyItems.map((item) => {
    const media = catalogById.get(item.animeId);
    return {
      item,
      title: media?.title.english || media?.title.romaji || media?.title.userPreferred,
      cover: media?.coverImage?.large || media?.coverImage?.medium || null,
      duration: media?.duration ?? null,
    };
  });

  // ---- LATEST EPISODES (Issue 4) ----
  const latestMedia = eligible.slice(1, 9);

  // ---- TRENDING / POPULAR (Issue 5) ----
  const trendingMedia = useMemo(() => {
    const seen = new Set<number>(shownIds);
    return [...allMedia]
      .sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0))
      .filter((m) => !seen.has(m.id))
      .slice(0, 10);
  }, [allMedia, shownIds]);

  // ---- NEW & COMPLETED (Issue 3/5) ----
  const [newTab, setNewTab] = useState<'new' | 'completed'>('new');
  const [audioTab, setAudioTab] = useState<'all' | 'sub' | 'dub'>('all');

  // ---- A-Z BROWSE ENHANCEMENT (Issue 6) ----
  const [azLetter, setAzLetter] = useState<string | null>(null);
  const [azMedia, setAzMedia] = useState<AniListMedia[]>([]);
  const [azLoading, setAzLoading] = useState(false);

  const fetchAzMedia = async (letter: string) => {
    setAzLoading(true);
    try {
      const res = await anilistApi.search({ search: letter, page: 1, perPage: 12 });
      setAzMedia(res.media ?? []);
    } catch {
      setAzMedia([]);
    } finally {
      setAzLoading(false);
    }
  };

  const handleAzLetter = (letter: string) => {
    if (azLetter === letter) {
      setAzLetter(null);
      setAzMedia([]);
    } else {
      setAzLetter(letter);
      fetchAzMedia(letter);
    }
  };
  const newMedia = allMedia.slice(0, 8);
  const completedMedia = justCompleted.data?.media?.slice(0, 8) ?? [];

  // ---- TOP ANIME with Day/Week/Month tabs (backend time-windowed popularity) ----
  const [popularityWindow, setPopularityWindow] = useState<PopularityWindow>('all');
  const popularQuery = useQuery({
    queryKey: ['popular', popularityWindow, 1, 20],
    queryFn: () => fetchPopular(popularityWindow, 1, 20),
    staleTime: 30 * 60 * 1000,
  });

  return (
    <div className="kuro-page">
      <PageContainer>
        {/* ===== HERO ===== */}
        <section className="kuro-section" style={{ marginBottom: 28 }}>
          {seasonal.isLoading ? (
            <HeroSkeleton />
          ) : seasonal.isError ? (
            <PageError
              message="Unable to load the featured lineup. Try again."
              retry={() => void seasonal.refetch()}
            />
          ) : eligible.length > 0 ? (
            <>
              <div
                className="kuro-hero"
                style={{
                  minHeight: 320,
                  borderRadius: 'var(--kuro-radius-panel)',
                  overflow: 'hidden',
                  border: '1px solid var(--kuro-border)',
                }}
              >
                {eligible.map((media, index) => {
                  const art =
                    media.bannerImage ||
                    media.coverImage?.extraLarge ||
                    media.coverImage?.large;
                  const title = media.title.userPreferred;
                  const synopsis = stripHtml(media.description).slice(0, 220);
                  const meta = metaText(media);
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
                                alt={title}
                                loading={index === 0 ? 'eager' : 'lazy'}
                                fetchPriority={index === 0 ? 'high' : undefined}
                                decoding="async"
                              />
                            </div>
                          )}
                          <div className="kuro-hero-overlay" />
                          <div className="kuro-hero-content">
                            <div className="kuro-eyebrow">FEATURED</div>
                            <h1
                              style={{
                                margin: '0 0 10px 0',
                                fontSize: 'clamp(24px, 5vw, 36px)',
                                lineHeight: 1.1,
                                letterSpacing: '-.02em',
                              }}
                            >
                              {title}
                            </h1>
                            <p
                              className="kuro-page-copy"
                              style={{
                                margin: '0 0 14px 0',
                                fontSize: 13,
                                lineHeight: 1.55,
                                maxWidth: '90%',
                              }}
                            >
                              {synopsis ||
                                'A focused anime streaming experience built around discovery, momentum, and cinematic playback.'}
                            </p>
                            <div
                              className="kuro-meta-row"
                              style={{
                                marginBottom: 14,
                                flexWrap: 'wrap',
                                gap: '8px 12px',
                              }}
                            >
                              {meta.map((part, i) => (
                                <Fragment key={i}>
                                  <span>{part}</span>
                                  {i < meta.length - 1 && (
                                    <span style={{ color: 'var(--kuro-muted-2)' }}>
                                      •
                                    </span>
                                  )}
                                </Fragment>
                              ))}
                            </div>
                            <div
                              className="kuro-hero-actions"
                              style={{ gap: 10, flexWrap: 'wrap' }}
                            >
                              <a
                                href={`/watch/${media.id}/1`}
                                className="kuro-button kuro-button-primary"
                                style={{ minHeight: 44, padding: '0 18px', fontSize: 14 }}
                              >
                                <Play size={16} fill="currentColor" />
                                Watch Now
                              </a>
                              <a
                                href={`/anime/${media.id}`}
                                className="kuro-button"
                                style={{ minHeight: 44, padding: '0 18px', fontSize: 14 }}
                              >
                                <Info size={16} /> Details
                              </a>
                            </div>
                          </div>
                        </>
                      )}
                    </div>
                  );
                })}
                {heroSlideCount > 1 && (
                  <div className="kuro-hero-dots" style={{ position: 'absolute', bottom: 14, left: '50%', transform: 'translateX(-50%)', display: 'flex', gap: 8, zIndex: 5 }}>
                    {eligible.map((_, i) => (
                      <button
                        key={i}
                        type="button"
                        className={`kuro-hero-dot${i === heroIndex ? ' is-active' : ''}`}
                        onClick={() => scrollToHero(i)}
                      />
                    ))}
                  </div>
                )}
              </div>
              {heroSlideCount > 1 && (
                <div className="kuro-hero-nav" style={{ marginTop: 10, justifyContent: 'center', gap: 8 }}>
                  <button type="button" onClick={prevHero} aria-label="Previous">
                    <ChevronLeft size={20} />
                  </button>
                  <button type="button" onClick={nextHero} aria-label="Next">
                    <ChevronRight size={20} />
                  </button>
                </div>
              )}
            </>
          ) : (
            <PageEmpty message="No featured titles available right now." />
          )}
        </section>

        {/* ===== CONTINUE WATCHING ===== */}
        {history.isLoading ? (
          <RowSkeleton title="Continue Watching" eyebrow="RESUME" count={6} />
        ) : history.isError ? (
          <PageError
            message="Unable to load your history. Try again."
            retry={() => void history.refetch()}
          />
        ) : continueWatchingEntries.length > 0 ? (
          <section className="kuro-section" style={{ marginBottom: 28 }}>
            <SectionHead eyebrow="RESUME" title="Continue Watching">
              <a href="/history" className="kuro-text-link" style={{ fontSize: 12 }}>
                View all →
              </a>
            </SectionHead>
            <div className="kuro-card-grid kuro-rail">
              {continueWatchingEntries.map(({ item, title, cover, duration }) => (
                <ContinueWatchingCard
                  key={item.animeId + '-' + item.episode}
                  item={item}
                  href={`/watch/${item.animeId}/${item.episode}`}
                  title={title}
                  cover={cover}
                  duration={duration}
                />
              ))}
            </div>
          </section>
        ) : null}

        {/* ===== LATEST EPISODES ===== */}
        {seasonal.isLoading ? (
          <RowSkeleton title="Latest Episodes" eyebrow="NEW" count={8} />
        ) : seasonal.isError ? (
          <PageError
            message="Unable to load latest episodes. Try again."
            retry={() => void seasonal.refetch()}
          />
        ) : latestMedia.length > 0 ? (
          <section className="kuro-section" style={{ marginBottom: 28 }}>
            <SectionHead eyebrow="NEW" title="Latest Episodes">
              <div className="kuro-tabs" style={{ marginBottom: 0 }}>
                {(['all', 'sub', 'dub'] as const).map((audio) => (
                  <button
                    key={audio}
                    type="button"
                    className={audioTab === audio ? 'is-active' : ''}
                    onClick={() => setAudioTab(audio)}
                  >
                    {audio.charAt(0).toUpperCase() + audio.slice(1)}
                  </button>
                ))}
              </div>
              <a href="/seasonal" className="kuro-text-link" style={{ fontSize: 12 }}>
                View all →
              </a>
            </SectionHead>
            <AnimeRail
              title="Latest Episodes"
              eyebrow="NEW"
              items={latestMedia}
              rail
            />
          </section>
        ) : null}

        {/* ===== TRENDING ===== */}
        {trendingMedia.length > 0 ? (
          <section className="kuro-section" style={{ marginBottom: 28 }}>
            <SectionHead eyebrow="TRENDING" title="Trending Now">
              <a href="/browse" className="kuro-text-link" style={{ fontSize: 12 }}>
                View all →
              </a>
            </SectionHead>
            <AnimeRail title="Trending" eyebrow="TRENDING" items={trendingMedia} rail />
          </section>
        ) : null}

        {/* ===== NEW & COMPLETED ===== */}
        <section className="kuro-section" style={{ marginBottom: 28 }}>
          <SectionHead eyebrow="NEW &amp; COMPLETED" title="New Releases">
            <div className="kuro-tabs" style={{ marginBottom: 0 }}>
              <button
                type="button"
                className={newTab === 'new' ? 'is-active' : ''}
                onClick={() => setNewTab('new')}
              >
                New Release
              </button>
              <button
                type="button"
                className={newTab === 'completed' ? 'is-active' : ''}
                onClick={() => setNewTab('completed')}
              >
                Just Completed
              </button>
            </div>
          </SectionHead>
          <div className="kuro-card-grid">
            {(newTab === 'new' ? newMedia : completedMedia).map((media) => (
              <AnimeCard key={media.id} anime={media} compact />
            ))}
          </div>
        </section>

        {/* ===== TOP ANIME with Day/Week/Month tabs ===== */}
        {popularQuery.isLoading ? (
          <RowSkeleton title="Top Anime" eyebrow="TOP" count={10} />
        ) : popularQuery.isError ? (
          <PageError
            message="Unable to load top anime. Try again."
            retry={() => void popularQuery.refetch()}
          />
        ) : (
          <section className="kuro-section" style={{ marginBottom: 28 }}>
            <SectionHead eyebrow="TOP ANIME" title="Top Anime">
              <div className="kuro-tabs">
                {(['all', 'day', 'week', 'month'] as const).map((w) => (
                  <button
                    key={w}
                    type="button"
                    className={popularityWindow === w ? 'is-active' : ''}
                    onClick={() => setPopularityWindow(w)}
                  >
                    {w.charAt(0).toUpperCase() + w.slice(1)}
                  </button>
                ))}
              </div>
            </SectionHead>
            <div className="kuro-card-grid kuro-rail">
              {popularQuery.data?.items.map((item, index) => (
                <article
                  key={item.anilistId}
                  className="kuro-card kuro-card-ranked kuro-card-compact"
                >
                  <a href={`/anime/${item.anilistId}`} className="block">
                    <div className="kuro-card-art">
                      {item.image && (
                        <img
                          src={item.image}
                          alt={item.title}
                          loading="lazy"
                        />
                      )}
                      <div className="kuro-card-scrim" />
                      <span className="kuro-card-rank">#{index + 1}</span>
                      <span className="kuro-card-badge">TV</span>
                      {item.viewCountInWindow > 0 && (
                        <span className="kuro-card-score">
                          ★ {item.viewCountInWindow} views
                        </span>
                      )}
                    </div>
                    <div className="kuro-card-body">
                      <h3>{item.title}</h3>
                      <p>{item.viewCount} total views</p>
                    </div>
                  </a>
                </article>
              ))}
              {popularQuery.data?.items.length === 0 && (
                <p className="kuro-page-copy" style={{ textAlign: 'center', color: 'var(--kuro-muted)' }}>
                  No popular titles for this period yet. Start watching to build the rankings.
                </p>
              )}
            </div>
          </section>
        )}

        {/* ===== A-Z LIST ===== */}
        <section className="kuro-section" style={{ marginBottom: 28 }}>
          <SectionHead eyebrow="BROWSE" title="A-Z List" />
          <div className="kuro-az-strip">
            {LETTERS.map((letter) => (
              <button
                key={letter}
                type="button"
                className={`kuro-az-letter${azLetter === letter ? ' is-active' : ''}`}
                onClick={() => handleAzLetter(letter)}
              >
                {letter}
              </button>
            ))}
          </div>
          {azLetter && azMedia.length > 0 && (
            <div className="kuro-page-container" style={{ marginTop: 20 }}>
              <SectionHead eyebrow={`RESULTS FOR "${azLetter}"`} title={`Results (${azMedia.length})`} />
              <div className="kuro-card-grid" style={{ gap: 8 }}>
                {azMedia.map((media) => (
                  <AnimeCard key={media.id} anime={media} compact />
                ))}
              </div>
            </div>
          )}
          {azLoading && azMedia.length === 0 && azLetter && (
            <div className="kuro-page-note kuro-page-copy" style={{ textAlign: 'center', marginTop: 20 }}>
              Loading…
            </div>
          )}
        </section>

        {/* ===== ONGOING & POPULAR SERIES ===== */}
        {eligible.length > 0 && (
          <section className="kuro-section" style={{ marginBottom: 28 }}>
            <SectionHead eyebrow="ONGOING" title="Ongoing Series" />
            <div className="kuro-card-grid kuro-rail" style={{ gap: 8 }}>
              {eligible.slice(0, 20).map((media) => (
                <AnimeCard key={media.id} anime={media} compact />
              ))}
            </div>
          </section>
        )}

        {/* Footer minimal */}
        <footer className="kuro-footer" style={{ marginTop: 20 }}>
          <p>Kuro Anime Streaming &copy; {new Date().getFullYear()}</p>
        </footer>
      </PageContainer>
    </div>
  );
}
