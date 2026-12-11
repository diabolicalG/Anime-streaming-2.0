import { cn } from '../../utils/cn';

interface CardSkeletonProps {
  className?: string;
  hero?: boolean;
}

export function CardSkeleton({ className, hero = false }: CardSkeletonProps) {
  return (
    <article
      className={cn(
        'kuro-card overflow-hidden relative',
        hero ? 'kuro-card-hero' : '',
        className
      )}
    >
      <div className="kuro-card-art">
        <div className="animate-pulse bg-gray-800 h-full w-full" />
        <div className="kuro-card-scrim" />
        <span className="kuro-card-badge animate-pulse bg-gray-700" />
        <span className="kuro-card-score animate-pulse bg-gray-700" />
      </div>
      <div className="kuro-card-body">
        <h3 className="animate-pulse bg-gray-700 h-4 w-3/4 rounded" />
        <p className="animate-pulse bg-gray-700 h-3 w-1/2 rounded mt-2" />
      </div>
      <div className="kuro-card-actions">
        <button className="animate-pulse bg-gray-700 h-8 w-16 rounded" disabled />
        <button className="animate-pulse bg-gray-700 h-8 w-20 rounded" disabled />
      </div>
    </article>
  );
}
