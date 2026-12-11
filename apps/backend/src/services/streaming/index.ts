import { ProviderName, ProviderDetail, ProviderSearchResult, StreamSource, PROVIDER_NAMES } from './Provider';
import { ConsumetProvider } from './ConsumetProvider';
import { AnivexaProvider } from './AnivexaProvider';
import { KuhiProvider } from './KuhiProvider';
import { MiruroProvider } from './MiruroProvider';
import { env } from '../../config/env';
import {
  searchCache,
  animeCache,
  episodeCache,
  CACHE_TTL,
  searchCacheKey,
  animeCacheKey,
} from '../cache';
import { providerCircuitBreakers } from './CircuitBreaker';
import { mappingService } from '../mapping';

export { PROVIDER_NAMES };

type ProviderInstance =
  | ConsumetProvider
  | AnivexaProvider
  | KuhiProvider
  | MiruroProvider;

class ProviderRegistry {
  private providers: Map<ProviderName, ProviderInstance> = new Map();
  private initialized = false;

  initialize(): void {
    if (this.initialized) return;

    // Consumet is re-enabled so registry tests and fallback logic can exercise it.
    // (api.consumet.org may be blocked in some regions; health checks guard usage.)
    this.providers.set('consumet', new ConsumetProvider(env.CONSUMET_BASE_URL));

    // Anivexa runs locally (see apps/anivexa-api). Requires ANIVEXA_API_URL in .env.
    this.providers.set('anivexa', new AnivexaProvider(env.ANIVEXA_API_URL));

    this.providers.set('kuhi', new KuhiProvider(env.KUHI_API_URL));

    if (env.MIRURO_ENABLED) {
      this.providers.set('miruro', new MiruroProvider(env.MIRURO_API_URL));
    }

    this.initialized = true;
  }

  getProvider(name: ProviderName): ProviderInstance | undefined {
    this.initialize();
    return this.providers.get(name);
  }

  getAllProviders(): ProviderInstance[] {
    this.initialize();
    return Array.from(this.providers.values()).sort(
      (a, b) => a.priority - b.priority
    );
  }

  async getBestProvider(): Promise<ProviderInstance | null> {
    const providers = this.getAllProviders();
    for (const provider of providers) {
      if (await provider.healthCheck()) return provider;
    }
    return null;
  }

  /**
   * Translate an episode number to the provider-specific episode id.
   * Most providers use the episode number directly; Anivexa uses a full
   * "watch/{provider}/{anilistId}/{audio}/{suffix}" path resolved via /episodes.
   */
  private async resolveEpisodeId(
    providerName: ProviderName,
    providerId: string,
    episodeNumber: string
  ): Promise<string> {
    if (providerName !== 'anivexa') return episodeNumber;

    const provider = this.getProvider(providerName) as AnivexaProvider | undefined;
    if (!provider) return episodeNumber;

    try {
      const info = await provider.getAnimeInfo(providerId);
      const target = info.episodesList.find(
        (e) => e.number === Number(episodeNumber)
      );
      if (target) return target.id;
    } catch (err) {
      console.warn(
        `[${providerName}] Failed to resolve episode ${episodeNumber}:`,
        err
      );
    }

    return episodeNumber;
  }

  async searchWithFallback(
    query: string,
    page = 1
  ): Promise<ProviderSearchResult[]> {
    const cacheKey = searchCacheKey(query, page);
    const cached = await searchCache.get<ProviderSearchResult[]>(cacheKey);
    if (cached) return cached;

    const providers = this.getAllProviders();

    try {
      const results = await Promise.any(
        providers.map(async (provider) => {
          const res = await providerCircuitBreakers.wrapSearch(
            provider.name,
            () => provider.search(query, page)
          );
          if (res.length > 0) {
            await searchCache.set(cacheKey, res, CACHE_TTL.SEARCH);
            return res;
          }
          throw new Error(`[${provider.name}] Empty search results`);
        })
      );
      return results;
    } catch (error) {
      const agg = error as AggregateError;
      const lastError = agg?.errors?.[0] as Error | undefined;
      console.warn('All providers failed search:', agg?.errors ?? error);
      throw lastError || new Error('All providers failed');
    }
  }

  async getAnimeInfoWithFallback(providerId: string): Promise<ProviderDetail> {
    const cacheKey = animeCacheKey(providerId);
    const cached = await animeCache.get<ProviderDetail>(cacheKey);
    if (cached) return cached;

    const isPotentialAniListId = /^\d+$/.test(providerId);

    if (isPotentialAniListId) {
      const anilistId = parseInt(providerId, 10);
      const resolved = await mappingService.resolveProviderId(anilistId);
      if (resolved && resolved.providerId !== providerId) {
        return this.getAnimeInfoWithFallback(resolved.providerId);
      }
    }

    const providers = this.getAllProviders();

    try {
      const detail = await Promise.any(
        providers.map(async (provider) => {
          const res = await providerCircuitBreakers.wrapAnimeInfo(
            provider.name,
            () => provider.getAnimeInfo(providerId)
          );
          if (res) {
            await animeCache.set(cacheKey, res, CACHE_TTL.ANIME);
            return res;
          }
          throw new Error(`[${provider.name}] Empty anime info`);
        })
      );
      return detail;
    } catch (error) {
      const agg = error as AggregateError;
      const lastError = agg?.errors?.[0] as Error | undefined;
      console.warn('All providers failed getAnimeInfo:', agg?.errors ?? error);
      throw lastError || new Error('All providers failed');
    }
  }

  async getEpisodeSourcesWithFallback(
    providerId: string,
    providerEpisodeId: string
  ): Promise<StreamSource[]> {
    const cacheKey = `ep:${providerId}:${providerEpisodeId}`;
    const cached = await episodeCache.get<StreamSource[]>(cacheKey);
    if (cached) return cached;

    const isPotentialAniListId = /^\d+$/.test(providerId);

    if (isPotentialAniListId) {
      const anilistId = parseInt(providerId, 10);
      const resolved = await mappingService.resolveProviderId(anilistId);
      if (resolved) {
        const resolvedProvider = this.getProvider(
          resolved.providerName as ProviderName
        );
        if (!resolvedProvider) {
          throw new Error(
            `Resolved provider '${resolved.providerName}' not found`
          );
        }

        // Translate episode number to provider-specific episode id.
        const episodeId = await this.resolveEpisodeId(
          resolvedProvider.name,
          resolved.providerId,
          providerEpisodeId
        );

        const sources = await providerCircuitBreakers.wrapEpisodeSources(
          resolvedProvider.name,
          () => resolvedProvider.getEpisodeSources(resolved.providerId, episodeId)
        );

        if (sources.length > 0) {
          await episodeCache.set(cacheKey, sources, CACHE_TTL.EPISODE_SOURCES);
          return sources;
        }
        throw new Error('No stream sources available from resolved provider');
      }
    }

    const providers = this.getAllProviders();

    try {
      const sources = await Promise.any(
        providers.map(async (provider) => {
          const episodeId = await this.resolveEpisodeId(
            provider.name,
            providerId,
            providerEpisodeId
          );
          const res = await providerCircuitBreakers.wrapEpisodeSources(
            provider.name,
            () => provider.getEpisodeSources(providerId, episodeId)
          );
          if (res.length > 0) {
            await episodeCache.set(cacheKey, res, CACHE_TTL.EPISODE_SOURCES);
            return res;
          }
          throw new Error(`[${provider.name}] Empty episode sources`);
        })
      );
      return sources;
    } catch (error) {
      const agg = error as AggregateError;
      const lastError = agg?.errors?.[0] as Error | undefined;
      console.warn('All providers failed getEpisodeSources:', agg?.errors ?? error);
      throw lastError || new Error('No stream sources available from any provider');
    }
  }

  async getEpisodeSourcesFromProvider(
    providerName: ProviderName,
    providerId: string,
    providerEpisodeId: string
  ): Promise<StreamSource[]> {
    const cacheKey = `ep:${providerId}:${providerEpisodeId}`;
    const cached = await episodeCache.get<StreamSource[]>(cacheKey);
    if (cached) return cached;

    const provider = this.getProvider(providerName);
    if (!provider) throw new Error(`Provider '${providerName}' not found`);

    const episodeId = await this.resolveEpisodeId(
      providerName,
      providerId,
      providerEpisodeId
    );

    try {
      const sources = await providerCircuitBreakers.wrapEpisodeSources(
        providerName,
        () => provider.getEpisodeSources(providerId, episodeId)
      );
      if (sources.length > 0) {
        await episodeCache.set(cacheKey, sources, CACHE_TTL.EPISODE_SOURCES);
        return sources;
      }
      throw new Error(
        `No stream sources available from provider ${providerName}`
      );
    } catch (error) {
      console.warn(`[${providerName}] getEpisodeSources failed:`, error);
      throw error;
    }
  }
}

export const providerRegistry = new ProviderRegistry();