import { Link } from 'react-router-dom';
import { Play, Info, Star } from 'lucide-react';
import { isSeries, type MovieboxItem } from '../../types/moviebox';
import { MovieArtwork } from './MovieArtwork';

interface MovieHeroProps {
  item: MovieboxItem;
}

/** Featured banner for a single MovieBox item, styled with the Kuro hero. */
export function MovieHero({ item }: MovieHeroProps) {
  const title = item.title;
  const description = item.description
    ? item.description.replace(/<[^>]*>/g, '').slice(0, 300)
    : 'Discover movies and series from the MovieBox catalogue.';
  const hasScore = item.score && item.score !== 'N/A';
  const typeLabel = isSeries(item) ? 'Series' : 'Movie';

  return (
    <section className="kuro-hero" aria-label="Featured movie">
      <div className="kuro-hero-media">
        <MovieArtwork item={item} eager />
      </div>
      <div className="kuro-hero-overlay" />
      <div className="kuro-hero-content">
        <div className="kuro-eyebrow">FEATURED</div>
        <h1>{title}</h1>
        <p>{description}</p>
        <div className="kuro-meta-row">
          <strong>{typeLabel}</strong>
          {item.releaseTime ? (
            <>
              <span>•</span>
              <span>{item.releaseTime}</span>
            </>
          ) : null}
          {item.runtime ? (
            <>
              <span>•</span>
              <span>{item.runtime}</span>
            </>
          ) : null}
          {hasScore ? (
            <>
              <span>•</span>
              <span className="kuro-inline-score">
                <Star size={12} fill="currentColor" /> {item.score}
              </span>
            </>
          ) : null}
        </div>
        <div className="kuro-hero-actions">
          <Link
            to={`/movies/${encodeURIComponent(item.subjectId)}`}
            className="kuro-button kuro-button-primary"
          >
            <Play size={16} fill="currentColor" /> View details
          </Link>
          <Link
            to={`/movies/${encodeURIComponent(item.subjectId)}`}
            className="kuro-button"
          >
            <Info size={16} /> More info
          </Link>
        </div>
      </div>
    </section>
  );
}