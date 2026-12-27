import { useMemo } from 'react';
import { ChevronDown } from 'lucide-react';

interface EpisodeGridProps {
  totalEpisodes: number;
  selectedEpisode: number;
  handleEpisodeSelect: (episode: number) => void;
  chunks: { start: number; end: number }[];
  chunkIndex: number;
  setChunkIndex: (index: number) => void;
  epSearch: string;
  setEpSearch: (value: string) => void;
  currentSubtitleLabel?: string | null;
  audioMode?: 'sub' | 'dub';
  onOpenSubtitles?: () => void;
  onOpenAudio?: () => void;
  subtitlesOpen?: boolean;
  audioOpen?: boolean;
}

export function EpisodeGrid({
  totalEpisodes,
  selectedEpisode,
  handleEpisodeSelect,
  chunks,
  chunkIndex,
  setChunkIndex,
  epSearch,
  setEpSearch,
  currentSubtitleLabel,
  audioMode = 'sub',
  onOpenSubtitles,
  onOpenAudio,
  subtitlesOpen = false,
  audioOpen = false,
}: EpisodeGridProps) {
  const filteredEpisodes = useMemo(
    () =>
      Array.from({ length: Math.max(0, totalEpisodes) }, (_, i) => i + 1).filter(
        (ep) => epSearch === '' || ep.toString().includes(epSearch),
      ),
    [totalEpisodes, epSearch],
  );

  const visibleEpisodes = useMemo(() => {
    const c = chunks[chunkIndex] ?? chunks[0];
    if (!c) return filteredEpisodes;
    return filteredEpisodes.filter((n) => n >= c.start && n <= c.end);
  }, [filteredEpisodes, chunks, chunkIndex]);

  return (
    <div className="kuro-episodes-tab">
      <div className="kuro-episode-selectors">
        <button
          type="button"
          className="kuro-episode-selector"
          onClick={onOpenSubtitles}
          aria-expanded={subtitlesOpen}
        >
          <span>Subs</span>
          <span>{currentSubtitleLabel || 'Off'}</span>
          <ChevronDown size={14} />
        </button>
        <button
          type="button"
          className="kuro-episode-selector"
          onClick={onOpenAudio}
          aria-expanded={audioOpen}
        >
          <span>Audio</span>
          <span>{audioMode.toUpperCase()}</span>
          <ChevronDown size={14} />
        </button>
      </div>

      <div className="kuro-episode-controls">
        {chunks.length > 1 && (
          <select
            value={chunkIndex}
            onChange={(e) => setChunkIndex(Number(e.target.value))}
            className="kuro-chunk-select"
            aria-label="Episode range"
          >
            {chunks.map((c, i) => (
              <option key={i} value={i}>
                {String(c.start).padStart(3, '0')}-{String(c.end).padStart(3, '0')}
              </option>
            ))}
          </select>
        )}
        <input
          type="number"
          placeholder="Find"
          value={epSearch}
          onChange={(e) => setEpSearch(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            const episode = Number((e.target as HTMLInputElement).value);
            if (Number.isInteger(episode) && episode >= 1 && episode <= totalEpisodes) {
              handleEpisodeSelect(episode);
            }
          }}
          className="kuro-ep-find"
          aria-label="Find episode"
        />
      </div>

      <div className="kuro-episode-grid-mobile">
        {visibleEpisodes.length > 0 ? (
          visibleEpisodes.map((ep) => (
            <button
              key={ep}
              type="button"
              aria-pressed={selectedEpisode === ep}
              className={`kuro-episode-card ${selectedEpisode === ep ? 'is-current' : ''}`}
              onClick={() => handleEpisodeSelect(ep)}
            >
              <span className="kuro-episode-number">EP {ep}</span>
              {ep === totalEpisodes && (
                <span className="kuro-badge-season-final" aria-hidden="true">Season Final</span>
              )}
              <span className="kuro-badge-hd" aria-hidden="true">HD</span>
            </button>
          ))
        ) : totalEpisodes > 0 ? (
          <div className="kuro-page-note kuro-page-copy" style={{ textAlign: 'center', marginTop: 20 }}>
            No episodes match your filters.
          </div>
        ) : null}
      </div>
    </div>
  );
}
