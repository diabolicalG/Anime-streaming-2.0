import { ChevronLeft, ChevronRight } from 'lucide-react';
import { AudioModeToggle } from '../watch/AudioModeToggle';

interface PlayerControlsBarProps {
  selectedEpisode: number;
  totalEpisodes: number;
  audioMode: 'sub' | 'dub';
  onAudioModeChange: (m: 'sub' | 'dub') => void;
  handleEpisodeSelect: (episode: number) => void;
}

export function PlayerControlsBar({
  selectedEpisode,
  totalEpisodes,
  audioMode,
  onAudioModeChange,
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
      <AudioModeToggle audioMode={audioMode} onSelect={onAudioModeChange} />
    </div>
  );
}
