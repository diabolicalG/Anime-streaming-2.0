import { useState } from 'react';
import { movieboxArtwork, type MovieboxItem } from '../../types/moviebox';
import { fallbackArtwork } from './fallback';

interface MovieArtworkProps {
  item: Pick<MovieboxItem, 'poster' | 'cover' | 'title'>;
  className?: string;
  eager?: boolean;
}

/**
 * Renders poster -> cover -> deliberate local fallback. Handles load errors by
 * swapping to the fallback so a broken-image icon is never shown.
 */
export function MovieArtwork({ item, className, eager = false }: MovieArtworkProps) {
  const source = movieboxArtwork(item);
  const [failed, setFailed] = useState(false);
  const resolved = !failed && source ? source : fallbackArtwork(item.title);

  return (
    <img
      src={resolved}
      alt={item.title}
      className={className}
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      onError={() => setFailed(true)}
    />
  );
}