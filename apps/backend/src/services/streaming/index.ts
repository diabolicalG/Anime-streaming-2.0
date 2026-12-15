import { ProviderName, ProviderDetail, ProviderSearchResult, StreamSource, PROVIDER_NAMES, filterSourcesForAudio, availableAudioOf, AudioKind } from './Provider';
import { ConsumetProvider } from './ConsumetProvider';
import { AnivexaProvider } from './AnivexaProvider';
import { KuhiProvider } from './KuhiProvider';
import { MiruroProvider } from './MiruroProvider';
import { ShivraProvider } from './ShivraProvider';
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
  | MiruroProvider
  | ShivraProvider;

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

    // Dub-only embed fallback (lowest priority): reached only after every
    // HLS provider fails. Internal service on 127.0.0.1:8005 locally.
    this.providers.set('shivra', new ShivraProvider(env.SHIVRA_API_URL));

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

  async getAnimeInfoWithFallback(
    providerId: string,
    providerHint?: string
  ): Promise<ProviderDetail> {
    // Provider-prefixed IDs ("consumet:<slug>") name their owner explicitly.
    const prefixed = providerId.match(/^([a-z]+):(.+)$/);
    if (prefixed && this.getProvider(prefixed[1] as ProviderName)) {
      providerHint = prefixed[1];
      providerId = prefixed[2];
    }

    const cacheKey = animeCacheKey(providerId);
    const cached = await animeCache.get<ProviderDetail>(cacheKey);
    if (cached) return cached;

    const isPotentialAniListId = /^\d+$/.test(providerId);

    if (isPotentialAniListId && !providerHint) {
      const anilistId = parseInt(providerId, 10);
      const resolved = await mappingService.resolveProviderId(anilistId);
      if (resolved && resolved.providerId !== providerId) {
        // Provider-specific ID: only its owner understands it. Recurse
        // targeted instead of racing every provider with a foreign ID.
        return this.getAnimeInfoWithFallback(resolved.providerId, resolved.providerName);
      }
      if (resolved) providerHint = resolved.providerName;
    }

    // Never race providers with IDs from a namespace they don't share:
    // a mapped/hinted provider is the only candidate; a bare AniList ID is
    // only sent to providers that natively accept AniList IDs (consumet
    // slugs are excluded). Unknown non-numeric IDs keep the legacy race.
    const ANILIST_NATIVE_PROVIDERS = new Set(['anivexa', 'miruro', 'kuhi']);
    const hinted = providerHint ? this.getProvider(providerHint as ProviderName) : undefined;
    const providers = hinted
      ? [hinted]
      : isPotentialAniListId
        ? this.getAllProviders().filter((p) => ANILIST_NATIVE_PROVIDERS.has(p.name))
        : this.getAllProviders();

    try {
      const detail = await Promise.any(
        providers.map(async (provider) => {
          const res = await providerCircuitBreakers.wrapAnimeInfo(
            provider.name,
            () => provider.getAnimeInfo(providerId)
          );
          if (res) {
            if (res.episodesList?.length > 0) {
              await animeCache.set(cacheKey, res, CACHE_TTL.ANIME);
            }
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
      if (isPotentialAniListId) {
        void mappingService.invalidateMapping(parseInt(providerId, 10));
      }
      throw lastError || new Error('All providers failed');
    }
  }

  async getEpisodeSourcesWithFallback(
    providerId: string,
    providerEpisodeId: string,
    audio?: AudioKind
  ): Promise<StreamSource[]> {
    const audioKey = audio ?? 'any';
    const isPotentialAniListId = /^\d+$/.test(providerId);

    let resolved: { providerId: string; providerName: string } | null = null;
    if (isPotentialAniListId) {
      const anilistId = parseInt(providerId, 10);
      try {
        resolved = await mappingService.resolveProviderId(anilistId);
      } catch {
        resolved = null;
      }
    }

    // Ordered candidates: mapped provider first (with its mapped id), then
    // every remaining registered provider in priority order with the
    // caller's id (numeric AniList ids work for anivexa/miruro/kuhi;
    // consumet with a numeric id will fail upstream honestly).
    const candidates: Array<{ provider: ProviderInstance; providerId: string }> = [];
    const seen = new Set<string>();
    const pushCandidate = (name: string, pid: string) => {
      if (seen.has(name)) return;
      const provider = this.getProvider(name as ProviderName);
      if (!provider) return;
      seen.add(name);
      candidates.push({ provider, providerId: pid });
    };
    if (resolved) pushCandidate(resolved.providerName, resolved.providerId);
    for (const provider of this.getAllProviders()) {
      const pid =
        resolved && provider.name === resolved.providerName
          ? resolved.providerId
          : providerId;
      pushCandidate(provider.name, pid);
    }

    const errors: Error[] = [];
    const seenRaw: StreamSource[] = [];

    for (const { provider, providerId: pid } of candidates) {
      const cacheKey = `ep:${provider.name}:${pid}:${providerEpisodeId}:${audioKey}`;
      const cached = await episodeCache.get<StreamSource[]>(cacheKey);
      if (cached) {
        const filteredCached = filterSourcesForAudio(cached, audio);
        if (filteredCached.length > 0) return filteredCached;
      }

      try {
        const episodeId = await this.resolveEpisodeId(
          provider.name,
          pid,
          providerEpisodeId
        );
        const raw = await providerCircuitBreakers.wrapEpisodeSources(
          provider.name,
          () => provider.getEpisodeSources(pid, episodeId, audio)
        );
        const filtered = filterSourcesForAudio(raw, audio);
        if (filtered.length > 0) {
          await episodeCache.set(cacheKey, filtered, CACHE_TTL.EPISODE_SOURCES);
          return filtered;
        }
        seenRaw.push(...raw);
        errors.push(
          new Error(
            raw.length > 0
              ? `[${provider.name}] No ${audio} sources (filtered out ${raw.length})`
              : `[${provider.name}] Empty episode sources`
          )
        );
      } catch (err) {
        errors.push(err as Error);
      }
    }

    if (isPotentialAniListId) {
      void mappingService.invalidateMapping(parseInt(providerId, 10));
    }

    if (audio === 'dub' && seenRaw.length > 0) {
      const err = new Error('No dub sources available from any provider') as Error & {
        code?: string;
        details?: unknown;
      };
      err.code = 'NO_SOURCES';
      err.details = {
        requestedAudio: 'dub',
        availableAudio: availableAudioOf(seenRaw),
      };
      throw err;
    }

    console.warn('All providers failed getEpisodeSources:', errors);
    throw errors[errors.length - 1] || new Error('No stream sources available from any provider');
  }

  async getEpisodeSourcesFromProvider(
    providerName: ProviderName,
    providerId: string,
    providerEpisodeId: string,
    audio?: AudioKind
  ): Promise<StreamSource[]> {
    const cacheKey = `ep:${providerName}:${providerId}:${providerEpisodeId}:${audio ?? 'any'}`;
    const cached = await episodeCache.get<StreamSource[]>(cacheKey);
    if (cached) {
      const filteredCached = filterSourcesForAudio(cached, audio);
      if (filteredCached.length > 0) return filteredCached;
    }

    const provider = this.getProvider(providerName);
    if (!provider) throw new Error(`Provider '${providerName}' not found`);

    const episodeId = await this.resolveEpisodeId(
      providerName,
      providerId,
      providerEpisodeId
    );

    try {
      const raw = await providerCircuitBreakers.wrapEpisodeSources(
        providerName,
        () => provider.getEpisodeSources(providerId, episodeId, audio)
      );
      const sources = filterSourcesForAudio(raw, audio);
      if (sources.length > 0) {
        await episodeCache.set(cacheKey, sources, CACHE_TTL.EPISODE_SOURCES);
        return sources;
      }
      if (audio === 'dub' && raw.length > 0) {
        const err = new Error(
          `No dub sources available from provider ${providerName}`
        ) as Error & { code?: string; details?: unknown };
        err.code = 'NO_SOURCES';
        err.details = {
          requestedAudio: 'dub',
          availableAudio: availableAudioOf(raw),
        };
        throw err;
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