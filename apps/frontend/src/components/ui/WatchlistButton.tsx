import { Bookmark, BookmarkCheck } from 'lucide-react';
import { api } from '../../services/api';

interface WatchlistButtonProps {
  animeId: number;
  saveState: 'idle' | 'saving' | 'saved' | 'error';
  setSaveState: (state: 'idle' | 'saving' | 'saved' | 'error') => void;
  isAuthenticated: boolean;
}

export function WatchlistButton({
  animeId,
  saveState,
  setSaveState,
  isAuthenticated,
}: WatchlistButtonProps) {
  const saveToList = async () => {
    if (!animeId || !Number.isFinite(animeId)) return;
    if (!isAuthenticated) return;
    setSaveState('saving');
    try {
      await api.post('/api/user/watchlist', { animeId, status: 'PLANNING' });
      setSaveState('saved');
    } catch {
      setSaveState('error');
    }
  };

  return (
    <button
      className="kuro-button kuro-button-primary"
      onClick={() => void saveToList()}
      disabled={saveState === 'saving' || saveState === 'saved'}
      style={{ width: '100%', minHeight: 52 }}
    >
      {saveState === 'saved' ? <BookmarkCheck size={18} /> : <Bookmark size={18} />}
      {saveState === 'saved' ? 'In My List' : 'Add to List'}
    </button>
  );
}
