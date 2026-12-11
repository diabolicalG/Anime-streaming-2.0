import { cn } from '../../utils/cn';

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
  return (
    <div className={cn('kuro-card-art', className)}>
      {children ?? (
        <img
          src={src}
          alt={alt}
          loading={loading}
          onError={onError}
        />
      )}
      <div className="kuro-card-scrim" />
      {badge && <span className="kuro-card-badge">{badge}</span>}
      {score && <span className="kuro-card-score">{score}</span>}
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
