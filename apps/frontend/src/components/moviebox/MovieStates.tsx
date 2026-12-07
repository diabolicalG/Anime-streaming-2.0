import { AlertTriangle, RotateCcw, Film } from 'lucide-react';

interface MovieStateProps {
  onRetry?: () => void;
}

export function MovieErrorState({ onRetry }: MovieStateProps) {
  return (
    <div
      className="kuro-page-note"
      role="alert"
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 12,
        padding: 32,
        textAlign: 'center',
        color: '#ffadb0',
        background: 'rgba(255,173,176,.08)',
        borderColor: 'rgba(255,173,176,.25)',
      }}
    >
      <AlertTriangle size={28} />
      <div>
        <strong>Couldn’t load the movie catalogue.</strong>
        <div style={{ color: 'var(--kuro-muted)', fontSize: 13, marginTop: 4 }}>
          The MovieBox service may be temporarily unavailable.
        </div>
      </div>
      {onRetry ? (
        <button
          type="button"
          className="kuro-button kuro-button-primary"
          onClick={onRetry}
        >
          <RotateCcw size={15} /> Retry
        </button>
      ) : null}
    </div>
  );
}

export function MovieEmptyState({ message }: { message?: string }) {
  return (
    <div
      className="kuro-page-note"
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 10,
        padding: 40,
        textAlign: 'center',
        color: 'var(--kuro-muted)',
      }}
    >
      <Film size={30} />
      <div>{message ?? 'No titles to show yet.'}</div>
    </div>
  );
}