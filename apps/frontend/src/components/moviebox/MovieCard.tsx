import { Link } from 'react-router-dom';
import { Star, Clock } from 'lucide-react';
import {
  isSeries,
  type MovieboxItem,
} from '../../types/moviebox';
import { MovieArtwork } from './MovieArtwork';

interface MovieCardProps {
  item: MovieboxItem;
  compact?: boolean;
}

function typeLabel(item: MovieboxItem): string {
  if (item.actionType === 'category' || item.actionType === 'playlist') return 'Collection';
  if (item.isCollection) return 'Collection';
  if (item.actionType === 'post') return 'Post';
  return isSeries(item) ? 'Series' : 'Movie';
}

export function MovieCard({ item, compact = false }: MovieCardProps) {
  const label = typeLabel(item);
  const hasScore = item.score && item.score !== 'N/A';

  return (
    <article className={compact ? 'kuro-card kuro-card-compact' : 'kuro-card'}>
      <Link to={`/movies/${encodeURIComponent(item.subjectId)}`} className="block">
        <div className="kuro-card-art">
          <MovieArtwork item={item} />
          <div className="kuro-card-scrim" />
          <span className="kuro-card-badge">{label}</span>
          {hasScore ? (
            <span className="kuro-card-score">
              <Star size={10} fill="currentColor" /> {item.score}
            </span>
          ) : null}
        </div>
        <div className="kuro-card-body">
          <h3>{item.title}</h3>
          <p>
            {item.releaseTime || '—'}
            {item.runtime ? (
              <>
                {' · '}
                <Clock size={10} /> {item.runtime}
              </>
            ) : null}
          </p>
        </div>
      </Link>
    </article>
  );
}