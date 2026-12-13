import { useEffect, useState } from 'react';
import { cn } from '../../utils/cn';

export const CARD_IMAGE_PLACEHOLDER =
  'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22200%22 height=%22300%22 viewBox=%220 0 200 300%22%3E%3Crect width=%22200%22 height=%22300%22 fill=%22%23171a22%22/%3E%3C/svg%3E';

interface CardArtProps {
  src?: string;
  alt?: string;
  children?: React.ReactNode;
  loading?: 'eager' | 'lazy';
  onError?: () => void;
  badge?: React.ReactNode;
  score?: React.ReactNode;
  className?: string;
}

export function CardArt({
  src,
  alt,
  children,
  loading = 'lazy',
  onError,
  badge,
  score,
  className,
}: CardArtProps) {
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    setImageFailed(false);
  }, [src]);

  return (
    <div className={cn('kuro-card-art', className)}>
      {children ?? (
        <img
          src={!src || imageFailed ? CARD_IMAGE_PLACEHOLDER : src}
          alt={alt}
          loading={loading}
          onError={(event) => {
            setImageFailed(true);
            onError?.();
            event.currentTarget.onerror = null;
          }}
        />
      )}
      <div className="kuro-card-scrim" />
      {badge}
      {score}
    </div>
  );
}

interface CardBodyProps {
  title: string;
  subtitle?: React.ReactNode;
  className?: string;
}

export function CardBody({ title, subtitle, className }: CardBodyProps) {
  return (
    <div className={cn('kuro-card-body', className)}>
      <h3>{title}</h3>
      {subtitle && <p>{subtitle}</p>}
    </div>
  );
}

interface CardActionsProps {
  children?: React.ReactNode;
  className?: string;
}

export function CardActions({ children, className }: CardActionsProps) {
  return (
    <div className={cn('kuro-card-actions', className)}>
      {children}
    </div>
  );
}

interface CardBadgeProps {
  children: React.ReactNode;
  className?: string;
}

export function CardBadge({ children, className }: CardBadgeProps) {
  return (
    <span className={cn('kuro-card-badge', className)}>
      {children}
    </span>
  );
}

interface CardScoreProps {
  children: React.ReactNode;
  className?: string;
}

export function CardScore({ children, className }: CardScoreProps) {
  return (
    <span className={cn('kuro-card-score', className)}>
      {children}
    </span>
  );
}
