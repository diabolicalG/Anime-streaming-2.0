import { useMemo, useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Search as SearchIcon, X } from 'lucide-react';
import { movieboxApi } from '../services/moviebox';
import type { MovieboxItem, MovieboxSection } from '../types/moviebox';
import { MovieHero } from '../components/moviebox/MovieHero';
import { MovieRail } from '../components/moviebox/MovieRail';
import { MovieCard } from '../components/moviebox/MovieCard';
import { MovieGridSkeleton, MovieDiscoverySkeleton } from '../components/moviebox/MovieSkeleton';
import { MovieEmptyState, MovieErrorState } from '../components/moviebox/MovieStates';

const BANNER_TYPES = new Set(['BANNER', 'banner']);

function findBanner(sections: MovieboxSection[]): MovieboxItem | null {
  for (const section of sections) {
    if (section.type && BANNER_TYPES.has(section.type) && section.items.length > 0) {
      return section.items[0];
    }
  }
  return null;
}

export default function MoviesPage() {
  const [input, setInput] = useState('');
  const [searchTerm, setSearchTerm] = useState<string | null>(null);

  const discovery = useQuery({
    queryKey: ['moviebox', 'discovery'],
    queryFn: () => movieboxApi.discovery(),
  });
  const trending = useQuery({
    queryKey: ['moviebox', 'trending'],
    queryFn: () => movieboxApi.trending(),
  });
  const catalogue = useInfiniteQuery({
    queryKey: ['moviebox', 'movies'],
    queryFn: ({ pageParam }) => movieboxApi.movies(pageParam),
    initialPageParam: 1,
    getNextPageParam: (lastPage, allPages) =>
      lastPage.length > 0 ? allPages.length + 1 : undefined,
  });

  const search = useQuery({
    queryKey: ['moviebox', 'search', searchTerm],
    queryFn: () => movieboxApi.search(searchTerm as string),
    enabled: !!searchTerm,
  });

  const cataloguePages = catalogue.data?.pages ?? [];

  const banner = useMemo(
    () => findBanner(cataloguePages.flat()),
    [cataloguePages]
  );

  const catalogueSections = useMemo(
    () =>
      cataloguePages.flatMap((page, pageIndex) =>
        page
          .filter((section) => !(section.type && BANNER_TYPES.has(section.type)))
          .map((section) => ({ section, pageIndex }))
      ),
    [cataloguePages]
  );

  const isSearching = searchTerm !== null;

  const submitSearch = (value: string) => {
    const trimmed = value.trim();
    setSearchTerm(trimmed ? trimmed : null);
  };

  const clearSearch = () => {
    setInput('');
    setSearchTerm(null);
  };

  return (
    <div className="kuro-page">
      <div className="kuro-container kuro-page">
        <div className="kuro-page-head">
          <div>
            <div className="kuro-eyebrow">MOVIEBOX</div>
            <h1 className="kuro-page-title">{isSearching ? 'Search' : 'Movies'}</h1>
          </div>
        </div>

        <div className="kuro-movie-searchbar">
          <SearchIcon size={16} className="kuro-search-icon" />
          <input
            type="text"
            placeholder="Search movies and series…"
            value={input}
            onChange={(e) => setInput((e.target as HTMLInputElement).value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submitSearch(input);
            }}
            className="kuro-field-input"
            aria-label="Search MovieBox"
          />
          <button
            type="button"
            className="kuro-button kuro-button-primary"
            style={{ padding: '0 20px', minHeight: 42 }}
            disabled={!input.trim()}
            onClick={() => submitSearch(input)}
          >
            Search
          </button>
          {isSearching ? (
            <button
              type="button"
              className="kuro-button"
              style={{ padding: '0 14px', minHeight: 42 }}
              onClick={clearSearch}
              aria-label="Clear search"
            >
              <X size={16} />
            </button>
          ) : null}
        </div>

        {isSearching ? (
          <SearchResults
            term={searchTerm as string}
            isLoading={search.isLoading}
            isError={search.isError}
            items={search.data ?? []}
            onRetry={() => search.refetch()}
          />
        ) : (
          <DiscoveryView
            banner={banner}
            trending={trending.data ?? []}
            trendingLoading={trending.isLoading}
            trendingError={trending.isError}
            onTrendingRetry={() => void trending.refetch()}
            discovery={discovery.data ?? []}
            discoveryLoading={discovery.isLoading}
            discoveryError={discovery.isError}
            onDiscoveryRetry={() => void discovery.refetch()}
            sections={catalogueSections}
            catalogueLoading={catalogue.isLoading}
            catalogueError={catalogue.isError}
            onCatalogueRetry={() => void catalogue.refetch()}
            hasNextPage={catalogue.hasNextPage ?? false}
            isFetchingNextPage={catalogue.isFetchingNextPage}
            isFetchNextPageError={catalogue.isFetchNextPageError}
            onLoadMore={() => void catalogue.fetchNextPage()}
          />
        )}
      </div>
    </div>
  );
}

function DiscoveryView({
  banner,
  trending,
  trendingLoading,
  trendingError,
  onTrendingRetry,
  discovery,
  discoveryLoading,
  discoveryError,
  onDiscoveryRetry,
  sections,
  catalogueLoading,
  catalogueError,
  onCatalogueRetry,
  hasNextPage,
  isFetchingNextPage,
  isFetchNextPageError,
  onLoadMore,
}: {
  banner: MovieboxItem | null;
  trending: MovieboxItem[];
  trendingLoading: boolean;
  trendingError: boolean;
  onTrendingRetry: () => void;
  discovery: MovieboxItem[];
  discoveryLoading: boolean;
  discoveryError: boolean;
  onDiscoveryRetry: () => void;
  sections: { section: MovieboxSection; pageIndex: number }[];
  catalogueLoading: boolean;
  catalogueError: boolean;
  onCatalogueRetry: () => void;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  isFetchNextPageError: boolean;
  onLoadMore: () => void;
}) {
  const anyLoading = trendingLoading || discoveryLoading || catalogueLoading;
  const hasContent =
    !!banner ||
    trending.length > 0 ||
    discovery.length > 0 ||
    sections.length > 0;

  // Initial skeleton only while every query is still pending; after that
  // each section below reports its own loading/error independently.
  if (
    anyLoading &&
    !hasContent &&
    trendingLoading &&
    discoveryLoading &&
    catalogueLoading
  ) {
    return (
      <div className="kuro-discovery-skeleton">
        <MovieDiscoverySkeleton />
      </div>
    );
  }

  if (
    !anyLoading &&
    !hasContent &&
    !trendingError &&
    !discoveryError &&
    !catalogueError
  ) {
    return <MovieEmptyState message="The movie catalogue is empty right now." />;
  }

  return (
    <>
      {banner ? <MovieHero item={banner} /> : null}

      {trendingLoading ? (
        <div className="kuro-discovery-skeleton">
          <MovieGridSkeleton count={8} />
        </div>
      ) : trendingError ? (
        <MovieErrorState onRetry={onTrendingRetry} />
      ) : trending.length > 0 ? (
        <MovieRail title="Trending Movies" eyebrow="TRENDING" items={trending} />
      ) : null}

      {discoveryLoading ? (
        <div className="kuro-discovery-skeleton">
          <MovieGridSkeleton count={8} />
        </div>
      ) : discoveryError ? (
        <MovieErrorState onRetry={onDiscoveryRetry} />
      ) : discovery.length > 0 ? (
        <MovieRail title="Discover" eyebrow="RECOMMENDED" items={discovery} />
      ) : null}

      {catalogueLoading ? (
        <div className="kuro-discovery-skeleton">
          <MovieGridSkeleton count={8} />
        </div>
      ) : catalogueError ? (
        <MovieErrorState onRetry={onCatalogueRetry} />
      ) : (
        <>
          {sections.map(({ section, pageIndex }) => (
            <MovieRail
              key={`${pageIndex}-${section.title}-${section.type ?? ''}`}
              title={section.title}
              items={section.items}
            />
          ))}
          {isFetchNextPageError ? (
            <MovieErrorState onRetry={onLoadMore} />
          ) : null}
          {hasNextPage ? (
            <button
              type="button"
              className="kuro-button kuro-button-primary"
              style={{ margin: '24px auto 0', display: 'flex' }}
              disabled={isFetchingNextPage}
              onClick={onLoadMore}
            >
              {isFetchingNextPage ? 'Loading…' : 'Load More'}
            </button>
          ) : null}
        </>
      )}
    </>
  );
}

function SearchResults({
  term,
  isLoading,
  isError,
  items,
  onRetry,
}: {
  term: string;
  isLoading: boolean;
  isError: boolean;
  items: MovieboxItem[];
  onRetry: () => void;
}) {
  if (isLoading) return <MovieGridSkeleton count={12} />;
  if (isError) return <MovieErrorState onRetry={onRetry} />;
  if (items.length === 0) {
    return <MovieEmptyState message={`No results for “${term}”.`} />;
  }
  return (
    <div className="kuro-card-grid">
      {items.map((item) => (
        <MovieCard key={item.subjectId || item.id} item={item} compact />
      ))}
    </div>
  );
}