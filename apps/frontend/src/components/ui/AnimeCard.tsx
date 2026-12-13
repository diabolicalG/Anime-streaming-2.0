import { Play, Plus, BookmarkCheck } from 'lucide-react';
import type { AniListMedia } from '../../types/streaming';
import { useWatchlistToggle } from '../../hooks/useWatchlist';
import {
  CardArt,
  CardBadge,
  CardScore,
} from './CardParts';
import { CountdownTimer } from './CountdownTimer';

export function AnimeCard({ anime, compact = false, hero = false }: { anime: AniListMedia; compact?: boolean; hero?: boolean }) {
  const { saved, isLoading, failed, toggle, isAuthenticated } = useWatchlistToggle(anime.id);

  const addToList = async () => {
    if (!isAuthenticated) {
      window.location.assign(`/login?from=${encodeURIComponent(`/anime/${anime.id}`)}`);
      return;
    }
    await toggle();
  };

  const title = anime.title.english || anime.title.romaji || anime.title.userPreferred;

  const scoreBadge = anime.averageScore
    ? `★ ${(anime.averageScore / 10).toFixed(1)}`
    : null;

  if (hero) {
    return (
      <article className="kuro-card kuro-card-hero">
        <a href={'/anime/' + anime.id} className="block">
          <CardArt
            src={anime.coverImage?.extraLarge || anime.coverImage?.large || anime.coverImage?.medium}
            alt={title}
            loading="eager"
            badge={<CardBadge>{anime.format}</CardBadge>}
            score={scoreBadge ? <CardScore>{scoreBadge}</CardScore> : null}
          />
          <div className="kuro-card-body kuro-card-body-hero">
            <div className="kuro-hero-meta">
              <span>{anime.status.replace(/_/g, ' ')}</span>
              <span>•</span>
              <span>{anime.episodes ?? '—'} eps</span>
              {anime.season && anime.seasonYear && <span>•</span>}
              {anime.season && anime.seasonYear && <span>{anime.season} {anime.seasonYear}</span>}
              {anime.nextAiringEpisode && (
                <CountdownTimer
                  airingAt={anime.nextAiringEpisode.airingAt}
                  timeUntilAiring={anime.nextAiringEpisode.timeUntilAiring}
                  label={`EP ${anime.nextAiringEpisode.episode}`}
                />
              )}
            </div>
            <h2>{title}</h2>
            <p className="kuro-card-body-hero-desc">{anime.description ? anime.description.replace(/<[^>]*>/g, '').slice(0, 200) : 'No description available.'}</p>
          </div>
        </a>
        <div className="kuro-card-actions kuro-card-actions-hero">
          <a href={'/watch/' + anime.id + '/1'} className="kuro-small-button kuro-small-button-primary"><Play size={14} fill="currentColor" /> Watch Now</a>
          <button
            type="button"
            className="kuro-small-button"
            onClick={() => void addToList()}
            disabled={isAuthenticated && isLoading}
            aria-pressed={saved}
          >
            {saved ? <BookmarkCheck size={14} /> : <Plus size={14} />}
            {failed ? 'Retry' : saved ? 'In My List' : 'My List'}
          </button>
        </div>
      </article>
    );
  }

  return (
    <article className={compact ? 'kuro-card kuro-card-compact' : 'kuro-card'}>
      <a href={'/anime/' + anime.id} className="block">
        <CardArt
          src={anime.coverImage?.large || anime.coverImage?.medium}
          alt={title}
          loading="lazy"
          badge={<CardBadge>{anime.format}</CardBadge>}
          score={scoreBadge ? <CardScore>{scoreBadge}</CardScore> : null}
        />
        <div className="kuro-card-body">
          <h3>{title}</h3>
          <p>{anime.episodes ?? '—'} episodes · {anime.status.replace(/_/g, ' ')}</p>
          {anime.nextAiringEpisode && (
            <CountdownTimer
              airingAt={anime.nextAiringEpisode.airingAt}
              timeUntilAiring={anime.nextAiringEpisode.timeUntilAiring}
              label={`EP ${anime.nextAiringEpisode.episode}`}
            />
          )}
        </div>
      </a>
      {!compact && (
        <div className="kuro-card-actions">
          <a href={'/watch/' + anime.id + '/1'} className="kuro-small-button kuro-small-button-primary"><Play size={13} fill="currentColor" /> Play</a>
          <button
            type="button"
            className="kuro-small-button"
            onClick={() => void addToList()}
            disabled={isAuthenticated && isLoading}
            aria-pressed={saved}
          >
            {saved ? <BookmarkCheck size={14} /> : <Plus size={14} />}
            {failed ? 'Retry' : saved ? 'In My List' : 'My List'}
          </button>
        </div>
      )}
    </article>
  );
}
