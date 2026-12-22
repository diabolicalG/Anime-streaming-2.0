import { GraphQLClient, gql } from 'graphql-request';
import { env } from '../config/env';
import type {
  AniListMedia,
  AniListSearchResponse,
  AniListDetailResponse,
  AniListSeasonalResponse,
  AniListBrowseResponse,
  AniListRecommendationsResponse,
  MediaSeason,
  MediaStatus,
  MediaFormat,
} from '../types/anilist';

const client = new GraphQLClient(env.ANILIST_API_URL, {
  fetch: globalThis.fetch,
});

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
    startDate {
      year
      month
      day
    }
    endDate {
      year
      month
      day
    }
    studios {
      nodes {
        name
      }
    }
    nextAiringEpisode {
      airingAt
      timeUntilAiring
      episode
    }
    trailer {
      id
      site
      thumbnail
    }
  }
`;

const SEARCH_QUERY = gql`
  query SearchAnime($search: String, $page: Int, $perPage: Int) {
    Page(page: $page, perPage: $perPage) {
      pageInfo {
        total
        currentPage
        lastPage
        hasNextPage
        perPage
      }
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
          mediaRecommendation {
            ...MediaFields
          }
          rating
        }
      }
      relations {
        edges {
          relationType
          node {
            ...MediaFields
          }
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
      pageInfo {
        total
        currentPage
        lastPage
        hasNextPage
        perPage
      }
      media(season: $season, seasonYear: $seasonYear, type: ANIME, sort: [POPULARITY_DESC, SCORE_DESC]) {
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
      pageInfo {
        total
        currentPage
        lastPage
        hasNextPage
        perPage
      }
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

const SCHEDULE_QUERY = gql`
  query AiringSchedule($airingAt_greater: Int, $airingAt_lesser: Int, $page: Int, $perPage: Int) {
    Page(page: $page, perPage: $perPage) {
      pageInfo {
        total
        currentPage
        lastPage
        hasNextPage
        perPage
      }
      airingSchedules(airingAt_greater: $airingAt_greater, airingAt_lesser: $airingAt_lesser, sort: TIME) {
        id
        airingAt
        timeUntilAiring
        episode
        media {
          ...MediaFields
        }
      }
    }
  }
  ${MEDIA_FRAGMENT}
`;

const CHARACTERS_QUERY = gql`
  query AnimeCharacters($id: Int!) {
    Media(id: $id, type: ANIME) {
      characters(sort: [ROLE, RELEVANCE], perPage: 25) {
        edges {
          role
          node {
            id
            name {
              full
              native
            }
            image {
              large
              medium
            }
            description
          }
          voiceActors(language: JAPANESE, sort: [RELEVANCE, ID]) {
            id
            name {
              full
              native
            }
            image {
              large
              medium
            }
            language
          }
        }
      }
    }
  }
`;

const RECOMMENDATIONS_QUERY = gql`
  query AnimeRecommendations($id: Int!) {
    Media(id: $id, type: ANIME) {
      id
      recommendations(perPage: 10) {
        nodes {
          mediaRecommendation {
            ...MediaFields
          }
          rating
        }
      }
    }
  }
  ${MEDIA_FRAGMENT}
`;

export interface AniListSearchResult {
  media: AniListMedia[];
  pageInfo: {
    total: number;
    currentPage: number;
    lastPage: number;
    hasNextPage: boolean;
    perPage: number;
  };
}

export interface AniListDetailResult {
  media: AniListMedia;
}

export interface AniListSeasonalResult {
  media: AniListMedia[];
  pageInfo: {
    total: number;
    currentPage: number;
    lastPage: number;
    hasNextPage: boolean;
    perPage: number;
  };
}

export interface AniListBrowseResult {
  media: AniListMedia[];
  pageInfo: {
    total: number;
    currentPage: number;
    lastPage: number;
    hasNextPage: boolean;
    perPage: number;
  };
}

export interface AniListRecommendationsResult {
  recommendations: Array<{
    media: AniListMedia;
    rating?: number;
  }>;
}

export const anilistService = {
  async search(query: string, page = 1, perPage = 20): Promise<AniListSearchResult> {
    const data = await client.request<AniListSearchResponse>(SEARCH_QUERY, {
      search: query,
      page,
      perPage,
    });
    return {
      media: data.Page.media,
      pageInfo: data.Page.pageInfo,
    };
  },

  async getDetail(anilistId: number): Promise<AniListDetailResult> {
    const data = await client.request<AniListDetailResponse>(DETAIL_QUERY, {
      id: anilistId,
    });
    return { media: data.Media };
  },

  async getSeasonal(
    season: MediaSeason,
    seasonYear: number,
    page = 1,
    perPage = 20
  ): Promise<AniListSeasonalResult> {
    const data = await client.request<AniListSeasonalResponse>(SEASONAL_QUERY, {
      season,
      seasonYear,
      page,
      perPage,
    });
    return {
      media: data.Page.media,
      pageInfo: data.Page.pageInfo,
    };
  },

  async browse(filters: {
    genre?: string;
    status?: MediaStatus;
    format?: MediaFormat;
    season?: MediaSeason;
    seasonYear?: number;
    year?: number;
    country?: string;
    source?: string;
    tags?: string[];
    sort?: string[];
    page?: number;
    perPage?: number;
  }): Promise<AniListBrowseResult> {
    const data = await client.request<AniListBrowseResponse>(BROWSE_QUERY, {
      genre: filters.genre,
      status: filters.status,
      format: filters.format,
      season: filters.season,
      seasonYear: filters.seasonYear ?? filters.year,
      country: filters.country,
      source: filters.source,
      tag_in: filters.tags,
      sort: filters.sort ?? ['POPULARITY_DESC', 'SCORE_DESC'],
      page: filters.page ?? 1,
      perPage: filters.perPage ?? 20,
    });
    return {
      media: data.Page.media,
      pageInfo: data.Page.pageInfo,
    };
  },

  async getSchedule(airingAtGreater: number, airingAtLesser: number, page = 1, perPage = 50): Promise<any> {
    const data = await client.request(SCHEDULE_QUERY, {
      airingAt_greater: airingAtGreater,
      airingAt_lesser: airingAtLesser,
      page,
      perPage,
    }) as any;
    return {
      schedules: data.Page.airingSchedules,
      pageInfo: data.Page.pageInfo,
    };
  },

  async getCharacters(anilistId: number): Promise<any> {
    const data = await client.request(CHARACTERS_QUERY, { id: anilistId }) as any;
    return data.Media.characters.edges.map((edge: any) => ({
      role: edge.role,
      character: {
        id: edge.node.id,
        name: edge.node.name.full,
        nativeName: edge.node.name.native,
        image: edge.node.image.large ?? edge.node.image.medium,
        description: edge.node.description,
      },
      voiceActors: edge.voiceActors.map((va: any) => ({
        id: va.id,
        name: va.name.full,
        nativeName: va.name.native,
        image: va.image.large ?? va.image.medium,
        language: va.language,
      })),
    }));
  },

  async getRecommendations(anilistId: number): Promise<AniListRecommendationsResult> {
    const data = await client.request<AniListRecommendationsResponse>(RECOMMENDATIONS_QUERY, {
      id: anilistId,
    });
    return {
      recommendations: data.Media.recommendations.nodes.map((node) => ({
        media: node.mediaRecommendation,
        rating: node.rating,
      })),
    };
  },

  getCurrentSeason(): { season: MediaSeason; year: number } {
    const now = new Date();
    const month = now.getMonth();
    let season: MediaSeason;
    if (month >= 0 && month <= 2) season = 'WINTER';
    else if (month >= 3 && month <= 5) season = 'SPRING';
    else if (month >= 6 && month <= 8) season = 'SUMMER';
    else season = 'FALL';
    return { season, year: now.getFullYear() };
  },

  async saveMediaListEntry(
    accessToken: string,
    mediaId: number,
    progress: number,
    status: 'CURRENT' | 'COMPLETED' | 'PLANNING' | 'DROPPED' | 'PAUSED'
  ): Promise<{ mediaId: number; progress: number; status: string }> {
    const data = await client.request(
      gql`
        mutation SaveMediaListEntry($mediaId: Int!, $progress: Int!, $status: MediaListStatus!) {
          saveMediaListEntry(mediaId: $mediaId, progress: $progress, status: $status) {
            id
            mediaId
            progress
            status
          }
        }
      `,
      { mediaId, progress, status },
      { Authorization: `Bearer ${accessToken}` }
    );
    const result = data as any;
    return {
      mediaId: result.saveMediaListEntry.mediaId,
      progress: result.saveMediaListEntry.progress,
      status: result.saveMediaListEntry.status,
    };
  },

  async getViewer(accessToken: string): Promise<{ id: number; name: string }> {
    const data = await client.request(
      gql`
        query Viewer {
          Viewer {
            id
            name
          }
        }
      `,
      {},
      { Authorization: `Bearer ${accessToken}` }
    );
    return { id: (data as any).Viewer.id, name: (data as any).Viewer.name };
  },
};
