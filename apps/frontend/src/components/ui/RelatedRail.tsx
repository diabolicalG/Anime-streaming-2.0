import { AnimeRail } from './AnimeRail';
import type { AniListMedia } from '../../types/streaming';

interface RelatedRailProps {
  items: AniListMedia[];
  eyebrow: string;
}

export function RelatedRail({ items, eyebrow }: RelatedRailProps) {
  return (
    <div className="kuro-related-tab">
      {items.length > 0 && (
        <AnimeRail title={eyebrow.charAt(0).toUpperCase() + eyebrow.slice(1)} items={items} eyebrow={eyebrow} />
      )}
    </div>
  );
}
