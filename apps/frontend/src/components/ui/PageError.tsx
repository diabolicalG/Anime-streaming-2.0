import { RefreshCw } from 'lucide-react';

interface PageErrorProps {
  message: string;
  retry: () => void;
}

export function PageError({ message, retry }: PageErrorProps) {
  return (
    <div className="kuro-panel flex flex-col items-center justify-center py-20 text-center">
      <RefreshCw size={48} fill="currentColor" opacity={0.3} />
      <p className="mt-6 text-lg">{message}</p>
      <button
        key="retry"
        type="button"
        className="kuro-button kuro-button-primary mt-6"
        onClick={retry}
      >
        Try again
      </button>
    </div>
  );
}
