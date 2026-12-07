export {
  searchMovies,
  searchSeries,
  getDiscovery,
  getTrending,
  getMoviesCatalogue,
  searchMoviebox,
  getMovieboxDetail,
  getMovieboxEpisodes,
} from './moviebox.service';
export {
  normalizeItem,
  normalizeItemList,
  normalizeDiscovery,
  normalizeSections,
  normalizeSearch,
  normalizeDetail,
  normalizeEpisodes,
  normalizeImageUrl,
} from './moviebox.adapter';
export type {
  MovieboxProviderResult,
  MovieboxSearchItem,
  MovieboxActionType,
  MovieboxItem,
  MovieboxSection,
  MovieboxDetail,
  MovieboxCastMember,
  MovieboxLanguage,
  MovieboxSeason,
  MovieboxEpisode,
  MovieboxEpisodesResult,
} from './moviebox.types';