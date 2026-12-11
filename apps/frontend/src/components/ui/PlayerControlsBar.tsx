import { ChevronLeft, ChevronRight } from 'lucide-react';

interface PlayerControlsBarProps {
  selectedEpisode: number;
  totalEpisodes: number;
  audioMode: 'sub' | 'dub';
  toggleAudioMode: () => void;
  handleEpisodeSelect: (episode: number) => void;
}

export function PlayerControlsBar({
  selectedEpisode,
  totalEpisodes,
  audioMode,
  toggleAudioMode,
  handleEpisodeSelect,
}: PlayerControlsBarProps) {
  return (
    <div className="kuro-player-controls-mobile">
      <button
        className="kuro-player-control-btn"
        onClick={() => handleEpisodeSelect(selectedEpisode - 1)}
        disabled={selectedEpisode <= 1}
      >
        <ChevronLeft size={20} />
      </button>
      <button
        className="kuro-player-control-btn"
        onClick={() => handleEpisodeSelect(selectedEpisode + 1)}
        disabled={selectedEpisode >= totalEpisodes}
      >
        <ChevronRight size={20} />
      </button>
      <button
        className={`kuro-player-control-btn ${audioMode === 'dub' ? 'is-active' : ''}`}
        onClick={toggleAudioMode}
      >
        {audioMode.toUpperCase()}
      </button>
    </div>
  );
}
