import { useRef, useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Volume2, VolumeX, Heart } from 'lucide-react';
import { api } from '../services/api';
import type { AniListMedia } from '../types/streaming';

const CARD_HEIGHT = window.innerHeight;

export default function DiscoveryFeedPage() {
  const navigate = useNavigate();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [isMuted, setIsMuted] = useState(true);
  const [currentIndex, setCurrentIndex] = useState(0);

  const { data, isLoading, isFetching, refetch } = useInfiniteQuery({
    queryKey: ['discovery-feed'],
    queryFn: async ({ pageParam = 1 }) => {
      const { data } = await api.get('/api/anime/browse', {
        params: { page: pageParam, perPage: 20, sort: 'TRENDING_DESC' },
      });
      return data.data?.media ?? [];
    },
    getNextPageParam: (lastPage) => (lastPage.length > 0 ? (lastPage[0] as any).id + 1 : undefined),
    initialPageParam: 1,
  });

  const items: AniListMedia[] = data?.pages.flat() ?? [];

  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const { scrollTop, clientHeight, scrollHeight } = e.currentTarget;
    const nearBottom = scrollTop + clientHeight >= scrollHeight - window.innerHeight / 2;
    if (nearBottom && !isFetching) {
      refetch();
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const container = e.currentTarget;
    const delta = e.deltaY;
    const newScrollTop = container.scrollTop + delta;
    const maxScroll = container.scrollHeight - container.clientHeight;
    const clampedScrollTop = Math.max(0, Math.min(newScrollTop, maxScroll));
    container.scrollTop = clampedScrollTop;

    const itemHeight = container.clientHeight;
    const newIndex = Math.round(clampedScrollTop / itemHeight);
    if (newIndex !== currentIndex && newIndex >= 0 && newIndex < items.length) {
      setCurrentIndex(newIndex);
    }
  };

  const goToAnime = (id: number, e: React.MouseEvent) => {
    e.stopPropagation();
    navigate(`/anime/${id}`);
  };

  return (
    <div className="kuro-container kuro-page discovery-feed">
      <div className="kuro-page-head">
        <div className="kuro-eyebrow">DISCOVERY FEED</div>
        <h1 className="kuro-page-title">Discovery Feed</h1>
        <p className="kuro-page-copy">Swipe through anime. Tap to watch.</p>
      </div>

      <div
        ref={scrollRef}
        className="discovery-feed-container"
        onWheel={handleWheel}
        onScroll={handleScroll}
        style={{ height: CARD_HEIGHT, overflowY: 'scroll', scrollSnapType: 'y mandatory' }}
      >
        {isLoading && (
          <div className="discovery-skeleton" style={{ height: CARD_HEIGHT }}>
            <div className="skeleton" style={{ height: '60%', width: '80%', margin: 'auto' }} />
            <div className="skeleton" style={{ height: '20%', width: '40%', margin: 'auto' }} />
          </div>
        )}
        {items.map((anime) => (
          <div
            key={anime.id}
            className="discovery-card"
            style={{
              height: CARD_HEIGHT,
              backgroundImage: `linear-gradient(to bottom, rgba(0,0,0,.6), transparent), url(${anime.coverImage?.large ?? anime.coverImage?.medium ?? '/anime-bg.jpg'})`,
              backgroundSize: 'cover',
              backgroundPosition: 'center',
              borderRadius: '16px',
              marginBottom: '1rem',
              cursor: 'pointer',
            }}
            onClick={(e) => goToAnime(anime.id, e)}
          >
            <div className="discovery-card-overlay">
              <div className="discovery-card-header">
                <span className="kuro-episode-badge">{anime.format?.replace(/_/g, ' ') ?? 'TV'}</span>
                <button type="button" className="kuro-icon-button" onClick={(e) => { e.stopPropagation(); navigate(`/watchlist`) }}>
                  <Heart size={20} />
                </button>
              </div>
              <div className="discovery-card-body">
                <h2 className="discovery-card-title">{anime.title?.userPreferred ?? anime.title?.romaji ?? 'Unknown'}</h2>
                <p className="discovery-card-desc">{anime.description?.replace(/<[^>]*>/g, '').slice(0, 120) ?? ''}...</p>
                <div className="discovery-card-meta">
                  <span>{anime.seasonYear ?? '?'}</span>
                  <span>•</span>
                  <span>{anime.genres?.slice(0, 3).join(' • ') ?? ''}</span>
                </div>
              </div>
              <div className="discovery-card-actions">
                <button type="button" className="kuro-button kuro-button-primary" onClick={(e) => goToAnime(anime.id, e)}>
                  Watch Now
                </button>
                <button type="button" className="kuro-button kuro-button-outline" onClick={(e) => { e.stopPropagation(); navigate(`/anime/${anime.id}`) }}>
                  Details
                </button>
              </div>
            </div>
          </div>
        ))}
        {items.length === 0 && !isLoading && (
          <div className="discovery-empty" style={{ height: CARD_HEIGHT, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', color: 'var(--kuro-muted)' }}>
            <p>No more anime to discover.</p>
          </div>
        )}
      </div>

      {/* Global mute toggle */}
      <div className="discovery-feed-controls">
        <button
          type="button"
          className="kuro-icon-button"
          aria-label={isMuted ? 'Unmute' : 'Mute'}
          onClick={() => setIsMuted(!isMuted)}
        >
          {isMuted ? <VolumeX size={18} /> : <Volume2 size={18} />}
        </button>
      </div>
    </div>
  );
}
