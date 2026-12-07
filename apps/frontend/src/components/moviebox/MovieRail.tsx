import type { MovieboxItem } from '../../types/moviebox';
import { MovieCard } from './MovieCard';

interface MovieRailProps {
  title: string;
  items: MovieboxItem[];
  eyebrow?: string;
  rail?: boolean;
}

export function MovieRail({ title, items, eyebrow, rail = true }: MovieRailProps) {
  if (items.length === 0) return null;
  return (
    <section className="kuro-section">
      <div className="kuro-section-head">
        <div>
          {eyebrow ? <div className="kuro-eyebrow">{eyebrow}</div> : null}
          <h2>{title}</h2>
        </div>
      </div>
      <div className={`kuro-card-grid${rail ? ' kuro-rail' : ''}`}>
        {items.map((item) => (
          <MovieCard key={item.subjectId || item.id} item={item} compact />
        ))}
      </div>
    </section>
  );
}