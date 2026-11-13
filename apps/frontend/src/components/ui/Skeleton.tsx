interface SkeletonProps {
  className?: string;
  style?: React.CSSProperties;
}

export function Skeleton({ className = '', style }: SkeletonProps) {
  return (
    <div
      className={`skeleton ${className}`}
      style={style}
      aria-hidden="true"
    />
  );
}

export function CardSkeleton({ compact = false }: { compact?: boolean }) {
  return (
    <div className="kuro-card" aria-hidden="true">
      <div className="kuro-card-art">
        <Skeleton style={{ width: '100%', height: '100%' }} />
      </div>
      <div className="kuro-card-body">
        <Skeleton
          style={{ height: compact ? 10 : 13, width: '85%', borderRadius: 4 }}
        />
        <Skeleton
          style={{ height: 9, width: '55%', marginTop: 6, borderRadius: 4 }}
        />
      </div>
    </div>
  );
}

export function CardGridSkeleton({
  count = 12,
  compact = false,
}: {
  count?: number;
  compact?: boolean;
}) {
  return (
    <div className="kuro-card-grid" aria-busy="true" aria-live="polite">
      {Array.from({ length: count }, (_, i) => (
        <CardSkeleton key={i} compact={compact} />
      ))}
    </div>
  );
}

export function HeroSkeleton() {
  return (
    <section
      className="kuro-hero"
      aria-busy="true"
      aria-live="polite"
      style={{ position: 'relative', overflow: 'hidden' }}
    >
      <Skeleton style={{ position: 'absolute', inset: 0, borderRadius: 0 }} />
      <div className="kuro-hero-content">
        <Skeleton style={{ height: 12, width: 120, borderRadius: 4 }} />
        <Skeleton
          style={{ height: 48, width: '70%', marginTop: 12, borderRadius: 6 }}
        />
        <Skeleton
          style={{ height: 14, width: '90%', marginTop: 16, borderRadius: 4 }}
        />
        <Skeleton
          style={{ height: 14, width: '60%', marginTop: 8, borderRadius: 4 }}
        />
        <div style={{ display: 'flex', gap: 10, marginTop: 20 }}>
          <Skeleton style={{ height: 44, width: 120, borderRadius: 11 }} />
          <Skeleton style={{ height: 44, width: 140, borderRadius: 11 }} />
        </div>
      </div>
    </section>
  );
}

export function RowSkeleton({
  count = 6,
  title,
  eyebrow,
}: {
  count?: number;
  title?: string;
  eyebrow?: string;
}) {
  return (
    <section className="kuro-section" aria-busy="true">
      {(title || eyebrow) && (
        <div className="kuro-section-head">
          <div>
            {eyebrow ? <div className="kuro-eyebrow">{eyebrow}</div> : null}
            {title ? <h2>{title}</h2> : null}
          </div>
        </div>
      )}
      <div className="kuro-card-grid">
        {Array.from({ length: count }, (_, i) => (
          <CardSkeleton key={i} />
        ))}
      </div>
    </section>
  );
}