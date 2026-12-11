import { Star, Tv, BadgeCheck, Film, Clock, Calendar } from 'lucide-react';
import type { AniListMedia } from '../../types/streaming';

interface MetaBadgesProps {
  anime: AniListMedia;
}

export function MetaBadges({ anime }: MetaBadgesProps) {
  return (
    <div className="kuro-meta-badges">
      {anime.averageScore && (
        <span className="kuro-badge"><Star size={12} /> {(anime.averageScore / 10).toFixed(1)}</span>
      )}
      <span className="kuro-badge"><Tv size={12} /> {anime.format}</span>
      <span className="kuro-badge"><BadgeCheck size={12} /> {anime.status.replace(/_/g, ' ')}</span>
      {anime.episodes && <span className="kuro-badge"><Film size={12} /> {anime.episodes} eps</span>}
      {anime.duration && <span className="kuro-badge"><Clock size={12} /> {anime.duration} min</span>}
      {anime.season && anime.seasonYear && (
        <span className="kuro-badge"><Calendar size={12} /> {anime.season} {anime.seasonYear}</span>
      )}
    </div>
  );
}
