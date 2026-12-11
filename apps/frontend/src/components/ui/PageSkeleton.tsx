import { cn } from '../../utils/cn';

interface PageSkeletonProps {
  count?: number;
  className?: string;
}

export function PageSkeleton({ count = 6, className }: PageSkeletonProps) {
  return (
    <div
      className={cn('flex flex-col gap-4 pt-8', className)}
    >
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="animate-pulse space-y-3">
          <div className="h-48 bg-gray-800 rounded-xl w-full" />
          <div className="flex gap-3">
            <div className="h-4 bg-gray-700 rounded w-1/3" />
            <div className="h-4 bg-gray-700 rounded w-1/2" />
          </div>
          <div className="flex gap-2">
            <div className="h-3 bg-gray-700 rounded w-1/4" />
            <div className="h-3 bg-gray-700 rounded w-3/4" />
          </div>
        </div>
      ))}
    </div>
  );
}
