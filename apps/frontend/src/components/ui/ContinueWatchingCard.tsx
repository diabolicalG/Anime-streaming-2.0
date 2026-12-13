import { Play } from 'lucide-react';
import { CardArt } from './CardParts';

interface ContinueWatchingCardProps {
  item: {
    animeId: number;
    episode: number;
    position: number;
    completed: boolean;
  };
  href: string;
  title?: string;
  cover?: string | null;
  duration?: number | null;
}

export function ContinueWatchingCard({
  item,
  href,
  title,
  cover,
  duration,
}: ContinueWatchingCardProps) {
  const progress = item.completed
    ? 100
    : duration && duration > 0
      ? Math.min(100, Math.max(0, (item.position / (duration * 60)) * 100))
      : null;
  const minutesWatched = Math.round(item.position / 60);

  return (
    <article className="kuro-card">
      <a href={href} className="block">
        {cover && <CardArt src={cover} alt={title ?? ''} loading="lazy" />}
        <div style={{ padding: 18 }}>
          <div className="kuro-eyebrow">EPISODE {item.episode}</div>
          <h3 style={{ margin: 0, fontSize: 14 }}>{title || 'Continue your story'}</h3>
          <p className="kuro-history-meta">
            {item.completed ? 'Completed' : minutesWatched + ' min watched'}
          </p>
          {progress != null && (
            <div className="kuro-progress" aria-label={`${Math.round(progress)}% watched`}>
              <span style={{ width: `${progress}%` }} />
            </div>
          )}
          <div className="kuro-small-button kuro-small-button-primary" style={{ marginTop: 14 }}>
            <Play size={13} fill="currentColor" /> Resume
          </div>
        </div>
      </a>
    </article>
  );
}
