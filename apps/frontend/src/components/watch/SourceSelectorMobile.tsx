import type { StreamSource } from '../../types/streaming';

export function SourceSelectorMobile({
  sources,
  currentSource,
  onSelect,
  onRetry,
  failedSourceUrls,
}: {
  sources: StreamSource[];
  currentSource: StreamSource | null;
  onSelect: (s: StreamSource) => void;
  onRetry: () => void;
  failedSourceUrls: Set<string>;
}) {
  function sourceLabel(source: StreamSource, index: number): string {
    if (source.sourceLabel) return source.sourceLabel;
    try {
      const hostname = new URL(source.url).hostname;
      const cleaned = hostname.replace(/^www\./, '');
      const firstSegment = cleaned.split('.')[0];
      return firstSegment.charAt(0).toUpperCase() + firstSegment.slice(1);
    } catch {
      return `Source ${index + 1}`;
    }
  }

  return (
    <div className="source-selector-mobile" role="radiogroup" aria-label="Source">
      {sources.length > 0 ? (
        sources.map((s, i) => {
          const isActive = currentSource?.url === s.url;
          const isFailed = failedSourceUrls.has(s.url);
          return (
            <button
              key={s.url}
              type="button"
              role="radio"
              aria-checked={isActive}
              className={`source-chip ${isActive ? 'is-active' : ''} ${isFailed ? 'is-failed' : ''}`}
              onClick={() => !isFailed && onSelect(s)}
              disabled={isFailed}
            >
              {sourceLabel(s, i)}
              <span className="source-chip-quality">{s.quality}</span>
              {isFailed && <span className="source-chip-failed">Failed</span>}
            </button>
          );
        })
      ) : (
        <span className="source-selector-empty">No sources available</span>
      )}
      <button type="button" className="source-retry-btn" onClick={onRetry}>
        Retry
      </button>
    </div>
  );
}
