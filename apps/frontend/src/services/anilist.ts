import { GraphQLClient, gql } from 'graphql-request';
import type {
  AniListMedia,
  AniListPageInfo,
  AniListSearchResult,
  AniListDetailResult,
  AniListSeasonalResult,
  AniListBrowseResult,
} from '../types/streaming';

// One client, module-level. Reused across all requests.
const client = new GraphQLClient(
  import.meta.env.VITE_ANILIST_API_URL || 'https://graphql.anilist.co',
  {
    // Retry once on rate limit / transient errors.
    fetch: async (url, options) => {
      let lastError: unknown;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const response = await fetch(url, options);
          if (response.status === 429 || response.status >= 500) {
            lastError = new Error(`AniList request failed (${response.status})`);
            await new Promise((resolve) => setTimeout(resolve, 800 * (attempt + 1)));
            continue;
          }
          return response;
        } catch (err) {
          lastError = err;
          await new Promise((resolve) => setTimeout(resolve, 800 * (attempt + 1)));
        }
      }
      throw lastError;
    },
  }
);

const MEDIA_FRAGMENT = gql`
  fragment MediaFields on Media {
    id
    idMal
    title {
      romaji
      english
      native
      userPreferred
    }
    synonyms
    coverImage {
      large
      medium
      extraLarge
      color
    }
    bannerImage
    description
    status
    format
    episodes
    duration
    season
    seasonYear
    genres
    averageScore
    meanScore
    popularity
    startDate { year month day }
    endDate { year month day }
    studios { nodes { name } }
    nextAiringEpisode { airingAt timeUntilAiring episode }
    trailer { id site thumbnail }
  }
`;

const SEARCH_QUERY = gql`
  query SearchAnime($search: String, $page: Int, $perPage: Int) {
    Page(page: $page, perPage: $perPage) {
      pageInfo { total currentPage lastPage hasNextPage perPage }
      media(search: $search, type: ANIME, sort: [POPULARITY_DESC, SCORE_DESC]) {
        ...MediaFields
      }
    }
  }
  ${MEDIA_FRAGMENT}
`;

const DETAIL_QUERY = gql`
  query AnimeDetail($id: Int!) {
    Media(id: $id, type: ANIME) {
      ...MediaFields
      recommendations(perPage: 10) {
        nodes {
          mediaRecommendation { ...MediaFields }
          rating
        }
      }
      relations {
        edges {
          relationType
          node { ...MediaFields }
        }
      }
      source
      tags {
        id
        name
        category
        rank
        isGeneralSpoiler
        isMediaSpoiler
        isAdult
      }
    }
  }
  ${MEDIA_FRAGMENT}
`;

const SEASONAL_QUERY = gql`
  query SeasonalAnime($season: MediaSeason!, $seasonYear: Int!, $page: Int, $perPage: Int) {
    Page(page: $page, perPage: $perPage) {
      pageInfo { total currentPage lastPage hasNextPage perPage }
      media(
        season: $season
        seasonYear: $seasonYear
        type: ANIME
        sort: [POPULARITY_DESC, SCORE_DESC]
      ) {
        ...MediaFields
      }
    }
  }
  ${MEDIA_FRAGMENT}
`;

const BROWSE_QUERY = gql`
  query BrowseAnime(
    $genre: String
    $status: MediaStatus
    $format: MediaFormat
    $season: MediaSeason
    $seasonYear: Int
    $country: String
    $source: MediaSource
    $tag_in: [String]
    $sort: [MediaSort]
    $page: Int
    $perPage: Int
  ) {
    Page(page: $page, perPage: $perPage) {
      pageInfo { total currentPage lastPage hasNextPage perPage }
      media(
        genre: $genre
        status: $status
        format: $format
        season: $season
        seasonYear: $seasonYear
        countryOfOrigin: $country
        source: $source
        tag_in: $tag_in
        type: ANIME
        sort: $sort
      ) {
        ...MediaFields
      }
    }
  }
  ${MEDIA_FRAGMENT}
`;

// Raw GraphQL response shapes (kept local, not exported — the public types live in types/streaming.ts).
interface RawPageResponse {
  Page: { media: AniListMedia[]; pageInfo: AniListPageInfo };
}

interface RawDetailResponse {
  Media: AniListMedia & {
    recommendations?: {
      nodes: Array<{
        mediaRecommendation: AniListMedia | null;
        rating?: number | null;
      }>;
    } | null;
    relations?: {
      edges: Array<{
        relationType: string;
        node: AniListMedia | null;
      }>;
    } | null;
  };
}

export const anilistApi = {
  search: async (variables: {
    search: string;
    page?: number;
    perPage?: number;
  }): Promise<AniListSearchResult> => {
    const data = await client.request<RawPageResponse>(SEARCH_QUERY, {
      search: variables.search,
      page: variables.page ?? 1,
      perPage: variables.perPage ?? 20,
    });
    return { media: data.Page.media, pageInfo: data.Page.pageInfo };
  },

  detail: async (id: number): Promise<AniListDetailResult> => {
    const data = await client.request<RawDetailResponse>(DETAIL_QUERY, { id });
    return { media: data.Media };
  },

  seasonal: async (
    season: string,
    year: number,
    page = 1,
    perPage = 20
  ): Promise<AniListSeasonalResult> => {
    const data = await client.request<RawPageResponse>(SEASONAL_QUERY, {
      season,
      seasonYear: year,
      page,
      perPage,
    });
    return { media: data.Page.media, pageInfo: data.Page.pageInfo };
  },

  browse: async (filters: {
    genre?: string;
    status?: string;
    format?: string;
    season?: string;
    seasonYear?: number;
    country?: string;
    source?: string;
    tags?: string[];
    sort?: string[];
    page?: number;
    perPage?: number;
  }): Promise<AniListBrowseResult> => {
    const data = await client.request<RawPageResponse>(BROWSE_QUERY, {
      genre: filters.genre,
      status: filters.status,
      format: filters.format,
      season: filters.season,
      seasonYear: filters.seasonYear,
      country: filters.country,
      source: filters.source,
      tag_in: filters.tags,
      sort: filters.sort ?? ['POPULARITY_DESC', 'SCORE_DESC'],
      page: filters.page ?? 1,
      perPage: filters.perPage ?? 20,
    });
    return { media: data.Page.media, pageInfo: data.Page.pageInfo };
  },

  // recommendations() removed — DETAIL_QUERY already returns them.
};