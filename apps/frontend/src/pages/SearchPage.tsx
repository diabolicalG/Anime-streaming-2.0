import { useInfiniteQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { anilistApi } from '../services/anilist';
import type { AniListMedia } from '../types/streaming';
import { AnimeCard } from '../components/ui/AnimeCard';

export default function SearchPage() {
  const [params] = useSearchParams();
  const query = params.get('q') ?? '';

  const search = useInfiniteQuery({
    queryKey: ['search', 'infinite', query],
    queryFn: async ({ pageParam = 1 }) =>
      anilistApi.search({ search: query, page: pageParam, perPage: 24 }),
    getNextPageParam: (last) =>
      last.pageInfo.hasNextPage ? last.pageInfo.currentPage + 1 : undefined,
    initialPageParam: 1,
    enabled: query.length >= 2,
    staleTime: 5 * 60 * 1000,
  });

  const items = search.data?.pages.flatMap((page) => page.media) ?? [];

  return (
    <div className="kuro-container kuro-page">
      <div className="kuro-page-head">
        <div className="kuro-eyebrow">SEARCH</div>
        <h1 className="kuro-page-title">Search</h1>
        <p className="kuro-page-copy">
          {query ? `Results for "${query}"` : 'Enter a query in the top bar.'}
        </p>
      </div>

      {!query && (
        <div className="kuro-panel" style={{ marginTop: 24 }}>
          <p className="kuro-page-copy" style={{ margin: 0 }}>
            Start typing in the search bar above.
          </p>
        </div>
      )}

      {query && search.isLoading && (
        <div className="kuro-panel" style={{ marginTop: 24 }}>
          <p className="kuro-page-copy" style={{ margin: 0 }}>Searching…</p>
        </div>
      )}

      {query && search.isError && (
        <div className="kuro-panel" style={{ marginTop: 24 }}>
          <p className="kuro-page-copy" style={{ margin: 0 }}>
            Search failed. Try again.
          </p>
        </div>
      )}

      {query && !search.isLoading && items.length === 0 && (
        <div className="kuro-panel" style={{ marginTop: 24 }}>
          <p className="kuro-page-copy" style={{ margin: 0 }}>
            No results. Try a different search.
          </p>
        </div>
      )}

      <div className="kuro-card-grid" style={{ marginTop: 24, gap: 8 }}>
        {items.map((anime: AniListMedia) => (
          <AnimeCard key={anime.id} anime={anime} />
        ))}
      </div>

      {search.hasNextPage && (
        <button
          type="button"
          className="kuro-button kuro-button-primary"
          style={{ margin: '24px auto 0', display: 'flex' }}
          onClick={() => search.fetchNextPage()}
        >
          {search.isFetchingNextPage ? 'Loading…' : 'Load more'}
        </button>
      )}
    </div>
  );
}