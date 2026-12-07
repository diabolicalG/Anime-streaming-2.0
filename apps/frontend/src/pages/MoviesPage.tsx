import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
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
  const catalogue = useQuery({
    queryKey: ['moviebox', 'movies'],
    queryFn: () => movieboxApi.movies(),
  });

  const search = useQuery({
    queryKey: ['moviebox', 'search', searchTerm],
    queryFn: () => movieboxApi.search(searchTerm as string),
    enabled: !!searchTerm,
  });

  const banner = useMemo(
    () => findBanner(catalogue.data ?? []),
    [catalogue.data]
  );

  const catalogueSections = useMemo(
    () =>
      (catalogue.data ?? []).filter(
        (section) => !(section.type && BANNER_TYPES.has(section.type))
      ),
    [catalogue.data]
  );

  const isSearching = searchTerm !== null;
  const discoveryLoading =
    discovery.isLoading || trending.isLoading || catalogue.isLoading;
  const discoveryError =
    discovery.isError || trending.isError || catalogue.isError;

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
        ) : discoveryLoading ? (
          <MovieDiscoverySkeleton />
        ) : discoveryError ? (
          <MovieErrorState
            onRetry={() => {
              void discovery.refetch();
              void trending.refetch();
              void catalogue.refetch();
            }}
          />
        ) : (
          <DiscoveryView
            banner={banner}
            trending={trending.data ?? []}
            discovery={discovery.data ?? []}
            sections={catalogueSections}
          />
        )}
      </div>
    </div>
  );
}

function DiscoveryView({
  banner,
  trending,
  discovery,
  sections,
}: {
  banner: MovieboxItem | null;
  trending: MovieboxItem[];
  discovery: MovieboxItem[];
  sections: MovieboxSection[];
}) {
  const hasContent =
    !!banner ||
    trending.length > 0 ||
    discovery.length > 0 ||
    sections.length > 0;

  if (!hasContent) {
    return <MovieEmptyState message="The movie catalogue is empty right now." />;
  }

  return (
    <>
      {banner ? <MovieHero item={banner} /> : null}
      {trending.length > 0 ? (
        <MovieRail title="Trending Movies" eyebrow="TRENDING" items={trending} />
      ) : null}
      {discovery.length > 0 ? (
        <MovieRail title="Discover" eyebrow="RECOMMENDED" items={discovery} />
      ) : null}
      {sections.map((section) => (
        <MovieRail
          key={`${section.title}-${section.type ?? ''}`}
          title={section.title}
          items={section.items}
        />
      ))}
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