import { ButtonHTMLAttributes, forwardRef } from 'react';
import { cn } from '../../utils/cn';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost';
  size?: 'sm' | 'md' | 'lg';
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = 'primary', size = 'md', children, ...props }, ref) => {
    const baseStyles = 'inline-flex items-center justify-center gap-2 font-medium rounded transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed';

    const variants = {
      primary: `bg-[var(--kuro-accent)] border border-[var(--kuro-accent)] text-white hover:bg-[var(--kuro-accent-2)] hover:border-[var(--kuro-accent-2)] focus-visible:ring-[var(--kuro-accent)]`,
      secondary: `bg-[var(--kuro-surface-2)] border border-[var(--kuro-border)] text-white hover:bg-[var(--kuro-border-strong)] focus-visible:ring-[var(--kuro-accent)]`,
      ghost: `bg-transparent border border-transparent text-[var(--kuro-muted)] hover:text-white hover:bg-[var(--kuro-surface-2)] focus-visible:ring-[var(--kuro-accent)]`,
    };

    const sizes = {
      sm: 'px-3 py-1.5 text-sm',
      md: 'px-4 py-2 text-base',
      lg: 'px-6 py-3 text-lg',
    };

    return (
      <button
        ref={ref}
        className={cn(baseStyles, variants[variant], sizes[size], className)}
        {...props}
      >
        {children}
      </button>
    );
  }
);

Button.displayName = 'Button';
