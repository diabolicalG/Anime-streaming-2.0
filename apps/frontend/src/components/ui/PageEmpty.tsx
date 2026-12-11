import { Film } from 'lucide-react';

interface PageEmptyProps {
  message: string;
  retry?: () => void;
  icon?: React.ReactNode;
}

export function PageEmpty({ message, retry, icon }: PageEmptyProps) {
  return (
    <div className="kuro-panel flex flex-col items-center justify-center py-20 text-center">
      {icon ?? <Film size={48} fill="currentColor" opacity={0.3} />}
      <p className="mt-6 text-lg">{message}</p>
      {retry && (
        <button
          key="retry"
          type="button"
          className="kuro-button kuro-button-primary mt-6"
          onClick={retry}
        >
          Try again
        </button>
      )}
    </div>
  );
}
