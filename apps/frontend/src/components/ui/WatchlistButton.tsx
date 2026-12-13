import { useNavigate } from 'react-router-dom';
import { Bookmark, BookmarkCheck } from 'lucide-react';
import { useWatchlistToggle } from '../../hooks/useWatchlist';

interface WatchlistButtonProps {
  animeId: number;
  className?: string;
}

export function WatchlistButton({ animeId, className }: WatchlistButtonProps) {
  const navigate = useNavigate();
  const { saved, isLoading, failed, toggle, isAuthenticated } = useWatchlistToggle(animeId);

  const handleClick = async () => {
    if (!isAuthenticated) {
      navigate(`/login?from=${encodeURIComponent(`/anime/${animeId}`)}`);
      return;
    }
    await toggle();
  };

  return (
    <button
      type="button"
      className={className ?? 'kuro-button kuro-button-primary'}
      onClick={() => void handleClick()}
      disabled={isAuthenticated && isLoading}
      aria-pressed={saved}
    >
      {saved ? <BookmarkCheck size={18} /> : <Bookmark size={18} />}
      {failed ? 'Retry — Add to List' : saved ? 'In My List' : 'Add to List'}
    </button>
  );
}
