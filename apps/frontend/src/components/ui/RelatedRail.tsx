import { AnimeRail } from './AnimeRail';
import type { AniListMedia } from '../../types/streaming';

interface RelatedRailProps {
  items: AniListMedia[];
  title: string;
  eyebrow: string;
}

export function RelatedRail({ items, title, eyebrow }: RelatedRailProps) {
  if (items.length === 0) return null;

  return (
    <div className="kuro-related-tab">
      <AnimeRail title={title} items={items} eyebrow={eyebrow} />
    </div>
  );
}
