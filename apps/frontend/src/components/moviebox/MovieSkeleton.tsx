import { CardGridSkeleton, HeroSkeleton, RowSkeleton } from '../ui/Skeleton';

/** Loading skeletons for the Movies discovery page. */
export function MovieDiscoverySkeleton() {
  return (
    <div aria-busy="true" aria-live="polite">
      <HeroSkeleton />
      <RowSkeleton title="Trending" count={8} />
      <RowSkeleton title="Discover" count={8} />
    </div>
  );
}

export function MovieGridSkeleton({ count = 12 }: { count?: number }) {
  return <CardGridSkeleton count={count} compact />;
}