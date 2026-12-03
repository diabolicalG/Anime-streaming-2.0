import { AnimeCard } from './AnimeCard';
import type { AniListMedia } from '../../types/streaming';

export function AnimeRail({ title, items, eyebrow, rail }: { title: string; items: AniListMedia[]; eyebrow?: string; rail?: boolean }) {
  return (
    <section className="kuro-section">
      <div className="kuro-section-head">
        <div>
          {eyebrow ? <div className="kuro-eyebrow">{eyebrow}</div> : null}
          <h2>{title}</h2>
        </div>
        <a className="kuro-text-link" href="/browse">View all</a>
      </div>
      <div className={`kuro-card-grid${rail ? ' kuro-rail' : ''}`}>
        {items.map((anime) => <AnimeCard key={anime.id} anime={anime} compact />)}
      </div>
    </section>
  );
}