import { Play } from 'lucide-react';

interface ContinueWatchingCardProps {
  item: {
    animeId: number;
    episode: number;
    position: number;
    completed: boolean;
  };
  href: string;
}

export function ContinueWatchingCard({ item, href }: ContinueWatchingCardProps) {
  const progress = item.completed ? 100 : Math.min(92, Math.max(7, item.position / 15));
  const minutesWatched = Math.round(item.position / 60);

  return (
    <article className="kuro-card">
      <a href={href} className="block" style={{ padding: 18 }}>
        <div className="kuro-eyebrow">EPISODE {item.episode}</div>
        <h3 style={{ margin: 0, fontSize: 14 }}>Continue your story</h3>
        <p className="kuro-history-meta">
          {item.completed ? 'Completed' : minutesWatched + ' min watched'}
        </p>
        <div className="kuro-progress">
          <span style={{ width: item.completed ? '100%' : progress + '%' }} />
        </div>
        <div className="kuro-small-button kuro-small-button-primary" style={{ marginTop: 14 }}>
          <Play size={13} fill="currentColor" /> Resume
        </div>
      </a>
    </article>
  );
}
