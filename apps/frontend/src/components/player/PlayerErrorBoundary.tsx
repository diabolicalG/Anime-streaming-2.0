import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertCircle } from 'lucide-react';

interface Props {
  children: ReactNode;
  onReset?: () => void;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export class PlayerErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, error: null };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[PlayerErrorBoundary]', error, info);
  }

  reset = (): void => {
    this.setState({ hasError: false, error: null });
    this.props.onReset?.();
  };

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div
          style={{
            width: '100%',
            height: '100%',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 12,
            color: 'var(--kuro-muted)',
            padding: 24,
            textAlign: 'center',
          }}
        >
          <AlertCircle size={36} />
          <div style={{ fontSize: 14, fontWeight: 600 }}>
            The player hit an unexpected error.
          </div>
          <div style={{ fontSize: 12, maxWidth: 400 }}>
            {this.state.error?.message ?? 'Unknown playback error.'}
          </div>
          <button
            type="button"
            className="kuro-button kuro-button-primary"
            onClick={this.reset}
          >
            Try again
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}