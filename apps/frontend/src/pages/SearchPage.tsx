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
      <div className="kuro-eyebrow">OBSIDIAN / 04</div>
      <h1 className="kuro-page-title">Search</h1>
      <p className="kuro-page-copy">
        {query ? `Results for "${query}"` : 'Enter a query in the top bar.'}
      </p>

      {!query && (
        <div className="kuro-page-note" style={{ marginTop: 24 }}>
          Start typing in the search bar above.
        </div>
      )}

      {query && search.isLoading && (
        <div className="kuro-page-note" style={{ marginTop: 24 }}>
          Searching…
        </div>
      )}

      {query && search.isError && (
        <div className="kuro-page-note" style={{ marginTop: 24 }}>
          Search failed. Try again.
        </div>
      )}

      {query && !search.isLoading && items.length === 0 && (
        <div className="kuro-page-note" style={{ marginTop: 24 }}>
          No results. Try a different search.
        </div>
      )}

      <div className="kuro-card-grid" style={{ marginTop: 24 }}>
        {items.map((anime: AniListMedia) => (
          <AnimeCard key={anime.id} anime={anime} />
        ))}
      </div>

      {search.hasNextPage && (
        <button
          type="button"
          className="kuro-button"
          style={{ margin: '24px auto', display: 'flex' }}
          onClick={() => search.fetchNextPage()}
        >
          {search.isFetchingNextPage ? 'Loading…' : 'Load more'}
        </button>
      )}
    </div>
  );
}