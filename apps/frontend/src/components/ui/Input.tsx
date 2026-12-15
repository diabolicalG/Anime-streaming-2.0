import { InputHTMLAttributes, forwardRef } from 'react';
import { cn } from '../../utils/cn';

interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(
  ({ className, label, error, id, ...props }, ref) => {
    return (
      <div className="w-full">
        {label && (
          <label htmlFor={id} className="block text-sm font-medium mb-1 text-[var(--kuro-muted-2)]">
            {label}
          </label>
        )}
        <input
          ref={ref}
          id={id}
          className={cn(
            'w-full min-h-[42px] px-3 py-2 rounded border text-white placeholder:text-[var(--kuro-muted-2)]',
            'bg-[var(--kuro-surface-2)] border-[var(--kuro-border)]',
            'focus:outline-none focus-visible:border-[var(--kuro-accent)] focus-visible:ring-1 focus-visible:ring-[var(--kuro-accent)]',
            error ? 'border-red-500 focus-visible:ring-red-500' : '',
            className
          )}
          {...props}
        />
        {error && <p className="mt-1 text-xs text-red-400">{error}</p>}
      </div>
    );
  }
);

Input.displayName = 'Input';
