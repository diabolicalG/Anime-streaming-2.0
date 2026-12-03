import { useState } from 'react';
import { Play, Plus, Check } from 'lucide-react';
import type { AniListMedia } from '../../types/streaming';
import { api } from '../../services/api';

export function AnimeCard({ anime, compact = false, hero = false }: { anime: AniListMedia; compact?: boolean; hero?: boolean }) {
  const [saved, setSaved] = useState(false);

  const addToList = async () => {
    try {
      await api.post('/api/user/watchlist', { animeId: anime.id, status: 'PLANNING' });
      setSaved(true);
    } catch {
      setSaved(false);
    }
  };

  const title = anime.title.english || anime.title.romaji || anime.title.userPreferred;

  if (hero) {
    return (
      <article className="kuro-card kuro-card-hero">
        <a href={'/anime/' + anime.id} className="block">
          <div className="kuro-card-art">
            <img src={anime.coverImage?.extraLarge || anime.coverImage?.large || anime.coverImage?.medium} alt={title} loading="eager" />
            <div className="kuro-card-scrim" />
            <span className="kuro-card-badge">{anime.format}</span>
            {anime.averageScore ? <span className="kuro-card-score">★ {(anime.averageScore / 10).toFixed(1)}</span> : null}
          </div>
          <div className="kuro-card-body kuro-card-body-hero">
            <div className="kuro-hero-meta">
              <span>{anime.status.replace(/_/g, ' ')}</span>
              <span>•</span>
              <span>{anime.episodes ?? '—'} eps</span>
              {anime.season && anime.seasonYear && <span>•</span>}
              {anime.season && anime.seasonYear && <span>{anime.season} {anime.seasonYear}</span>}
            </div>
            <h2>{title}</h2>
            <p className="kuro-card-body-hero-desc">{anime.description ? anime.description.replace(/<[^>]*>/g, '').slice(0, 200) : 'No description available.'}</p>
          </div>
        </a>
        <div className="kuro-card-actions kuro-card-actions-hero">
          <a href={'/watch/' + anime.id + '/1'} className="kuro-small-button kuro-small-button-primary"><Play size={14} fill="currentColor" /> Watch Now</a>
          <button type="button" className="kuro-small-button" onClick={() => void addToList()} aria-pressed={saved}>
            {saved ? <Check size={14} /> : <Plus size={14} />} {saved ? 'Saved' : 'My List'}
          </button>
        </div>
      </article>
    );
  }

  return (
    <article className={compact ? 'kuro-card kuro-card-compact' : 'kuro-card'}>
      <a href={'/anime/' + anime.id} className="block">
        <div className="kuro-card-art">
          <img src={anime.coverImage?.large || anime.coverImage?.medium} alt={title} loading="lazy" />
          <div className="kuro-card-scrim" />
          <span className="kuro-card-badge">{anime.format}</span>
          {anime.averageScore ? <span className="kuro-card-score">★ {(anime.averageScore / 10).toFixed(1)}</span> : null}
        </div>
        <div className="kuro-card-body">
          <h3>{title}</h3>
          <p>{anime.episodes ?? '—'} episodes · {anime.status.replace(/_/g, ' ')}</p>
        </div>
      </a>
      {!compact && (
        <div className="kuro-card-actions">
          <a href={'/watch/' + anime.id + '/1'} className="kuro-small-button kuro-small-button-primary"><Play size={13} fill="currentColor" /> Play</a>
          <button type="button" className="kuro-small-button" onClick={() => void addToList()} aria-pressed={saved}>
            {saved ? <Check size={14} /> : <Plus size={14} />} {saved ? 'Saved' : 'My List'}
          </button>
        </div>
      )}
    </article>
  );
}
