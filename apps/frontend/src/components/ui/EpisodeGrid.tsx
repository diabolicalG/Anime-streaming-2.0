import { useMemo } from 'react';
import { Search } from 'lucide-react';
import type { AniListMedia } from '../../types/streaming';

interface EpisodeGridProps {
  items: AniListMedia[];
  selectedEpisode: number;
  handleEpisodeSelect: (episode: number) => void;
  chunks: { start: number; end: number }[];
  chunkIndex: number;
  setChunkIndex: (index: number) => void;
  epSearch: string;
  setEpSearch: (value: string) => void;
}

export function EpisodeGrid({
  items,
  selectedEpisode,
  handleEpisodeSelect,
  chunks,
  chunkIndex,
  setChunkIndex,
  epSearch,
  setEpSearch,
}: EpisodeGridProps) {
  const totalEpisodes = items.length;
  const filteredEpisodes = Array.from({ length: totalEpisodes }, (_, i) => i + 1)
    .filter((ep) => epSearch === '' || ep.toString().includes(epSearch));

  const visibleEpisodes = useMemo(() => {
    const c = chunks[chunkIndex] ?? chunks[0];
    return filteredEpisodes.filter((n) => n >= c.start && n <= c.end);
  }, [filteredEpisodes, chunks, chunkIndex]);

  return (
    <div className="kuro-episodes-tab">
      {/* Subtitle/Audio Selectors */}
      <div className="kuro-episode-selectors">
        <button
          type="button"
          className="kuro-episode-selector"
          onClick={() => {}}
          aria-expanded={false}
        >
          <span>Subs</span>
          <span>Off</span>
          <Search size={14} />
        </button>
        <button
          type="button"
          className="kuro-episode-selector"
          onClick={() => {}}
          aria-expanded={false}
        >
          <span>Audio</span>
          <span>{'SUB'}</span>
          <Search size={14} />
        </button>
      </div>

      {/* Chunk Selector + Find */}
      <div className="kuro-episode-controls">
        {chunks.length > 1 && (
          <select
            value={chunkIndex}
            onChange={(e) => setChunkIndex(Number(e.target.value))}
            className="kuro-chunk-select"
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
          onChange={(e) => setEpSearch((e.target as HTMLInputElement).value)}
          onKeyDown={(e) =>
            e.key === 'Enter' && handleEpisodeSelect(Number((e.target as HTMLInputElement).value))
          }
          className="kuro-ep-find"
        />
      </div>

      {/* Episode Grid */}
      <div className="kuro-episode-grid-mobile">
        {visibleEpisodes.map((ep) => (
          <button
            key={ep}
            type="button"
            className={`kuro-episode-card ${selectedEpisode === ep ? 'is-current' : ''}`}
            onClick={() => handleEpisodeSelect(ep)}
          >
            <span className="kuro-episode-number">EP {ep}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
