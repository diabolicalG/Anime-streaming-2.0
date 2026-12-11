import { Link } from 'react-router-dom';
import { Star, Clock } from 'lucide-react';
import {
  isSeries,
  type MovieboxItem,
} from '../../types/moviebox';
import { MovieArtwork } from './MovieArtwork';
import {
  CardArt,
  CardBody,
  CardBadge,
  CardScore,
} from '../ui/CardParts';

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
        <CardArt
          alt={item.title}
          loading="lazy"
          badge={<CardBadge>{label}</CardBadge>}
          score={hasScore ? <CardScore><Star size={10} fill="currentColor" /> {item.score}</CardScore> : null}
        >
          <MovieArtwork item={item} />
        </CardArt>
        <CardBody
          title={item.title}
          subtitle={
            <>
              {item.releaseTime || '—'}
              {item.runtime ? (
                <>
                  {' · '}
                  <Clock size={10} /> {item.runtime}
                </>
              ) : null}
            </>
          }
        />
      </Link>
    </article>
  );
}
