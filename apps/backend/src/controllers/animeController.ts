import { Request, Response } from 'express';
import { z } from 'zod';
import { providerRegistry } from '../services/streaming';
import { streamResolver } from '../services/streaming/StreamResolver';
import { mappingService } from '../services/mapping';
import { anilistService } from '../services/anilist';
import { env } from '../config/env';
import { encodeToken, encodeProxyHeaders } from '../stream/proxy';
import { ProviderName, StreamSource, filterSourcesForAudio, availableAudioOf, AudioKind } from '../services/streaming/Provider';
import { aggregatorService } from '../routes/aggregator';

export { filterSourcesForAudio };
import { PrismaClient } from '@prisma/client';
import {
  anilistSearchCache,
  anilistDetailCache,
  anilistSeasonalCache,
  anilistBrowseCache,
  anilistRecommendationsCache,
} from '../services/cache';
import { AppError } from '../middleware/errorHandler';

const prisma = new PrismaClient();

const searchSchema = z.object({
  query: z.string().min(1).max(200).optional(),
  page: z.coerce.number().int().positive().default(1),
});

const animeIdSchema = z.object({
  params: z.object({
    id: z.string().min(1),
  }),
});

const episodeSchema = z.object({
  params: z.object({
    id: z.string().min(1),
    episode: z.coerce.number().int().positive(),
  }),
});

const seasonalSchema = z.object({
  query: z.object({
    season: z.enum(['WINTER', 'SPRING', 'SUMMER', 'FALL']).optional(),
    year: z.coerce.number().int().min(1970).max(2030).optional(),
    page: z.coerce.number().int().positive().default(1),
  }),
});

const browseSchema = z.object({
  query: z.object({
    genre: z.string().optional(),
    status: z
      .enum(['FINISHED', 'RELEASING', 'NOT_YET_RELEASED', 'CANCELLED', 'HIATUS'])
      .optional(),
    format: z
      .enum([
        'TV',
        'TV_SHORT',
        'MOVIE',
        'SPECIAL',
        'OVA',
        'ONA',
        'MUSIC',
        'MANGA',
        'NOVEL',
        'ONE_SHOT',
      ])
      .optional(),
    season: z.enum(['WINTER', 'SPRING', 'SUMMER', 'FALL']).optional(),
    year: z.coerce.number().int().min(1970).max(2030).optional(),
    country: z.string().optional(),
    source: z.string().optional(),
    tags: z.string().optional(),
    sort: z.string().optional(),
    page: z.coerce.number().int().positive().default(1),
    perPage: z.coerce.number().int().positive().max(50).default(20),
  }),
});

function parseAudioParam(req: Request): AudioKind | undefined {
  const raw = req.query.audio;
  if (raw === undefined) return undefined;
  if (raw === 'sub' || raw === 'dub') return raw;
  throw new AppError(400, 'VALIDATION_ERROR', 'Invalid audio parameter: must be "sub" or "dub"');
}

function audioFilteredEmptyError(
  seen: StreamSource[],
  audio: AudioKind,
  extraAvailable: AudioKind[] = []
): AppError {
  const available = [...new Set([...availableAudioOf(seen), ...extraAvailable])];
  return new AppError(404, 'NO_SOURCES', `No ${audio} sources available for this episode`, {
    requestedAudio: audio,
    availableAudio: available,
  });
}

async function liveConsumetEpisodeId(
  providerAnimeId: string,
  episode: number
): Promise<string | undefined> {
  const consumet = providerRegistry.getProvider('consumet');
  if (!consumet) return undefined;
  try {
    const info = await consumet.getAnimeInfo(providerAnimeId);
    return info.episodesList.find((e) => e.number === episode)?.id;
  } catch {
    return undefined;
  }
}

function withProxyUrls(sources: StreamSource[]): StreamSource[] {
  if (sources.length === 0) return sources;

  return sources.map((s) => {
    // Embed pages are played directly in a sandboxed iframe by the
    // frontend; never route them through the /api/stream media proxy.
    if (s.isEmbed) return s;
    // Build a header bundle from the source's referrer + headers.
    // The proxy needs Referer AND X-Embed (Settlar requires both).
    const bundle: {
      referer?: string;
      'x-embed'?: string;
      origin?: string;
    } = {};
    if (s.referrer) bundle.referer = s.referrer;
    if (s.headers?.['Referer']) bundle.referer = s.headers['Referer'];
    if (s.headers?.['X-Embed']) bundle['x-embed'] = s.headers['X-Embed'];
    if (s.headers?.['Origin']) bundle.origin = s.headers['Origin'];

    const refToken = encodeProxyHeaders(bundle);
    const refSuffix = refToken ? `&ref=${refToken}` : '';
    const url = `/api/stream?src=${encodeToken(s.url)}${refSuffix}`;

    const subtitles =
      s.subtitles && s.subtitles.length > 0
        ? s.subtitles.map((t) => ({
            ...t,
            url: `/api/stream?src=${encodeToken(t.url)}${refSuffix}`,
          }))
        : s.subtitles;

    // The proxy ref token now carries Referer/Origin/X-Embed; don't leak
    // them back to the client in the returned headers.
    const strippedHeaders = s.headers
      ? Object.fromEntries(
          Object.entries(s.headers).filter(
            ([k]) => !['referer', 'origin', 'x-embed'].includes(k.toLowerCase())
          )
        )
      : undefined;

    return {
      ...s,
      url,
      subtitles,
      referrer: undefined,
      headers:
        strippedHeaders && Object.keys(strippedHeaders).length > 0
          ? strippedHeaders
          : undefined,
    };
  });
}

export const animeController = {
  async search(req: Request, res: Response) {
    const { query, page } = searchSchema.parse({
      query: req.query.q,
      page: req.query.page,
    });
    if (!query) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Query parameter "q" is required');
    }
    const results = await providerRegistry.searchWithFallback(query, page);
    res.json({ success: true, data: results });
  },

  async searchAnilist(req: Request, res: Response) {
    const { query, page } = searchSchema.parse({
      query: req.query.q,
      page: req.query.page,
    });
    if (!query) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Query parameter "q" is required');
    }
    const cacheKey = `search:${query.toLowerCase().trim()}:p:${page}`;
    const cached = await anilistSearchCache.get(cacheKey);
    if (cached) return res.json({ success: true, data: cached });

    const result = await anilistService.search(query, page, 20);
    await anilistSearchCache.set(cacheKey, result, 6 * 60 * 60);
    res.json({ success: true, data: result });
  },

  async getAnimeInfo(req: Request, res: Response) {
    const { id } = animeIdSchema.parse(req).params;
    const detail = await providerRegistry.getAnimeInfoWithFallback(id);
    res.json({ success: true, data: detail });
  },

  async getAnilistDetail(req: Request, res: Response) {
    const { id } = req.params;
    const anilistId = parseInt(id, 10);
    if (isNaN(anilistId)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid AniList ID');
    }
    const cacheKey = `detail:${anilistId}`;
    const cached = await anilistDetailCache.get(cacheKey);
    if (cached) return res.json({ success: true, data: cached });

    const result = await anilistService.getDetail(anilistId);
    await anilistDetailCache.set(cacheKey, result, 60 * 60);
    res.json({ success: true, data: result });
  },

  async getEpisodeSources(req: Request, res: Response) {
    const audio = parseAudioParam(req);
    const { id, episode } = episodeSchema.parse(req).params;

    let providerName: string;
    let providerAnimeId: string;

    if (id.startsWith('gogoanime:')) {
      providerName = 'consumet';
      providerAnimeId = id.replace('gogoanime:', '');
    } else if (id.startsWith('anivexa:')) {
      providerName = 'anivexa';
      providerAnimeId = id.replace('anivexa:', '');
    } else {
      providerName = 'consumet';
      providerAnimeId = id;
    }

    // Anivexa accepts AniList IDs directly.
    if (providerName === 'anivexa') {
      const anivexa = providerRegistry.getProvider('anivexa');
      if (!anivexa) {
        throw new AppError(503, 'PROVIDER_UNAVAILABLE', 'Anivexa provider not registered');
      }
      // Via the registry so this direct path gets the same episode cache +
      // circuit breaker (with timeout) as every other provider.
      let sources: StreamSource[];
      try {
        sources = await providerRegistry.getEpisodeSourcesFromProvider(
          'anivexa',
          providerAnimeId,
          String(episode),
          audio
        );
      } catch (err) {
        const code = (err as { code?: string })?.code;
        if (audio && code === 'NO_SOURCES') {
          const details = (err as { details?: { availableAudio?: AudioKind[] } }).details;
          throw new AppError(404, 'NO_SOURCES', `No ${audio} sources available for this episode`, {
            requestedAudio: audio,
            availableAudio: details?.availableAudio ?? [],
          });
        }
        if (
          err instanceof Error &&
          /^No stream sources available from provider anivexa/.test(err.message)
        ) {
          throw new AppError(404, 'NO_SOURCES', 'No sources from Anivexa');
        }
        throw err;
      }
      return res.json({ success: true, data: withProxyUrls(sources) });
    }

    const anime = await prisma.anime.findFirst({
      where: {
        providerMappings: { path: [providerName], equals: providerAnimeId },
      },
      select: { id: true },
    });

    let providerEpisodeId: string | undefined;
    if (anime) {
      const dbEpisode = await prisma.episode.findFirst({
        where: { animeId: anime.id, number: episode },
        select: { providerEpisodeIds: true },
      });

      const providerEpisodeIds = dbEpisode?.providerEpisodeIds as Record<string, string> | null;
      providerEpisodeId = providerEpisodeIds?.[providerName];
    }

    if (!providerEpisodeId && providerName === 'consumet') {
      providerEpisodeId = await liveConsumetEpisodeId(providerAnimeId, episode);
    }

    if (!providerEpisodeId) {
      if (!anime) {
        throw new AppError(404, 'NOT_FOUND', 'Anime not found for provider ID');
      }
      throw new AppError(404, 'NO_SOURCES', 'No provider-native episode ID found for this episode');
    }

    const resolution = await streamResolver.resolveWithRetry(
      providerAnimeId,
      episode,
      undefined,
      providerEpisodeId,
      { providerName: providerName as ProviderName, audio }
    );

    if (resolution.error) {
      const status = resolution.error.code === 'NO_SOURCES' ? 404 : 503;
      throw new AppError(status, resolution.error.code, resolution.error.message, resolution.error.details);
    }

    const sources = filterSourcesForAudio(resolution.sources, audio);
    if (sources.length === 0 && resolution.sources.length > 0 && audio) {
      throw audioFilteredEmptyError(resolution.sources, audio);
    }

    res.json({ success: true, data: withProxyUrls(sources) });
  },

  async getAnilistEpisodeSources(req: Request, res: Response) {
    const audio = parseAudioParam(req);
    const { id, episode } = req.params;
    const anilistId = parseInt(id, 10);
    const epNum = parseInt(episode, 10);

    if (isNaN(anilistId) || isNaN(epNum)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid AniList ID or episode number');
    }

    // Track view for popularity ranking (fire-and-forget, non-blocking).
    void (async () => {
      try {
        const dbAnime = await prisma.anime.findUnique({
          where: { anilistId },
          select: { id: true },
        });
        if (dbAnime) {
          // Only track views for real users, not bots/crawlers
          const ua = req.headers['user-agent'] || '';
          const isBot = /bot|crawler|spider|crawl|slurp|bingbot|googlebot|facebookexternalhit/i.test(ua);
          if (!isBot) {
            await prisma.$transaction([
              prisma.anime.update({
                where: { id: dbAnime.id },
                data: { viewCount: { increment: 1 } },
              }),
              prisma.viewEvent.create({ data: { animeId: dbAnime.id } }),
            ]);
          }
        }
      } catch {
        // View tracking must never block playback.
      }
    })();

    const resolved = await mappingService.resolveProviderId(anilistId);
    if (!resolved) {
      throw new AppError(404, 'NOT_FOUND', 'Could not resolve provider for this AniList ID');
    }

    console.log(
      `[animeController] resolved ${anilistId}/${epNum} → ${resolved.providerName}:${resolved.providerId}`
    );

    // Aggregator-first execution: attempt cross-provider aggregation through
    // the internal API aggregator before falling back to direct provider
    // execution. Aggregator failure never blocks playback — the existing
    // provider chain remains the authoritative fallback.
    if (aggregatorService) {
      const streamingProviders: string[] = [];
      for (const name of ['anivexa', 'miruro', 'kuhi', 'consumet', 'shivra'] as const) {
        const p = providerRegistry.getProvider(name);
        if (p) streamingProviders.push(name);
      }
      if (streamingProviders.length > 0) {
        try {
          const aggResult = await aggregatorService.resolveEpisodeSources(
            anilistId,
            epNum,
            audio,
            streamingProviders,
          );
          if (aggResult.sources.length > 0) {
            const filtered = filterSourcesForAudio(aggResult.sources, audio);
            if (filtered.length > 0) {
              return res.json({ success: true, data: withProxyUrls(filtered) });
            }
          }
          // Aggregator returned no usable sources; fall through to direct providers.
          console.log(
            `[animeController] aggregator returned no usable sources for ${anilistId}/${epNum} (degraded=${aggResult.degraded}); falling back to direct providers`,
          );
        } catch (err) {
          console.warn(`[animeController] aggregator execution failed for ${anilistId}/${epNum}:`, err);
          // Fall through to direct provider chain.
        }
      }
    }

    const seenRaw: StreamSource[] = [];
    const extraAvailable: AudioKind[] = [];
    const collectedErrors: unknown[] = [];

    const normalizeCode = (candidate: unknown): void => {
      const c = candidate as { code?: unknown; response?: { status?: number } } | null;
      if (!c) return;
      if (typeof c.code !== 'string' && typeof c.response?.status === 'number') {
        const status = c.response.status;
        (c as { code?: string }).code =
          status >= 500 ? 'PROVIDER_UNAVAILABLE' : status === 404 ? 'NO_SOURCES' : undefined;
      }
    };

    const collectAvailable = (candidate: unknown) => {
      normalizeCode(candidate);
      collectedErrors.push(candidate);
      const details = (candidate as { details?: { availableAudio?: unknown } } | null)?.details;
      if (Array.isArray(details?.availableAudio)) {
        for (const a of details.availableAudio) {
          if (a === 'sub' || a === 'dub') extraAvailable.push(a);
        }
      }
    };

    const throwFinal = (message: string): never => {
      void mappingService.invalidateMapping(anilistId);
      const propagated = collectedErrors.find((c) => {
        const code = (c as { code?: unknown } | null)?.code;
        return typeof code === 'string' && code !== 'NO_SOURCES';
      }) as { code: string; message?: string; details?: unknown; statusCode?: number } | undefined;
      if (propagated) {
        const status = typeof propagated.statusCode === 'number' ? propagated.statusCode : 503;
        throw new AppError(status, propagated.code, propagated.message || message, propagated.details);
      }
      if (
        audio &&
        filterSourcesForAudio(seenRaw, audio).length === 0 &&
        (seenRaw.length > 0 || extraAvailable.length > 0)
      ) {
        throw audioFilteredEmptyError(seenRaw, audio, extraAvailable);
      }
      throw new AppError(404, 'NO_SOURCES', message);
    };

    // Helper: resolve a consumet anime id via live search using the AniList title.
    let consumetSearchId: string | undefined;
    let consumetSearchDone = false;
    const resolveConsumetId = async (): Promise<string | undefined> => {
      if (consumetSearchDone) return consumetSearchId;
      consumetSearchDone = true;
      try {
        const detail = await anilistService.getDetail(anilistId);
        const title =
          detail?.media?.title?.english || detail?.media?.title?.romaji;
        if (title) {
          const consumet = providerRegistry.getProvider('consumet');
          if (consumet) {
            const results = await consumet.search(title, 1);
            if (Array.isArray(results) && results.length > 0) {
              consumetSearchId = results[0].id;
            }
          }
        }
      } catch (err) {
        console.warn('[animeController] consumet live search failed:', err);
      }
      if (!consumetSearchId) {
        console.warn('[animeController] consumet: no search match, skipping');
      }
      return consumetSearchId;
    };

    // Anivexa special case: no DB sync needed. Try it first exactly as
    // before; on empty/throw/filtered-empty fall through to consumet/miruro/kuhi.
    if (resolved.providerName === 'anivexa') {
      const anivexa = providerRegistry.getProvider('anivexa');
      if (!anivexa) {
        throw new AppError(503, 'PROVIDER_UNAVAILABLE', 'Anivexa provider not registered');
      }

      if (audio === 'dub' && !anivexa.supportsDub) {
        console.warn('[animeController] anivexa does not support dub, skipping');
        if (anivexa.supportsSub) extraAvailable.push('sub');
      } else if (audio === 'sub' && !anivexa.supportsSub) {
        console.warn('[animeController] anivexa does not support sub, skipping');
        if (anivexa.supportsDub) extraAvailable.push('dub');
      } else {
        try {
          // Via the registry for episode cache + circuit breaker parity
          // (previously this called the provider directly, bypassing both).
          // The registry already audio-filters and throws a NO_SOURCES error
          // carrying availableAudio, which collectAvailable below consumes.
          const sources = await providerRegistry.getEpisodeSourcesFromProvider(
            'anivexa',
            resolved.providerId,
            String(epNum),
            audio
          );
          seenRaw.push(...sources);
          if (sources.length > 0) {
            return res.json({ success: true, data: withProxyUrls(sources) });
          }
        } catch (err) {
          console.error('[animeController] Anivexa getEpisodeSources failed:', err);
          collectAvailable(err);
        }
      }

      for (const name of ['consumet', 'miruro', 'kuhi', 'shivra'] as const) {
        const provider = providerRegistry.getProvider(name);
        if (!provider) continue;

        if (audio === 'dub' && !provider.supportsDub) {
          console.warn(`[animeController] ${name} does not support dub, skipping`);
          if (provider.supportsSub) extraAvailable.push('sub');
          continue;
        }
        if (audio === 'sub' && !provider.supportsSub) {
          console.warn(`[animeController] ${name} does not support sub, skipping`);
          if (provider.supportsDub) extraAvailable.push('dub');
          continue;
        }

        let providerId = String(anilistId);
        if (name === 'consumet') {
          const id = await resolveConsumetId();
          if (!id) continue;
          providerId = id;
        } else {
          console.warn(
            `[animeController] ${name} using AniList ID ${anilistId} as best-effort providerId (no mapping)`
          );
        }

        try {
          const sources = await providerRegistry.getEpisodeSourcesFromProvider(
            name,
            providerId,
            String(epNum),
            audio
          );
          const filtered = filterSourcesForAudio(sources, audio);
          if (filtered.length > 0) {
            return res.json({ success: true, data: withProxyUrls(filtered) });
          }
        } catch (err) {
          console.warn(`[animeController] ${name} fall-through failed:`, err);
          collectAvailable(err);
        }
      }
    }

    // Other providers (and anivexa fall-through): DB-synced episode ID with fallback.
    const dbEpisode = await prisma.episode.findFirst({
      where: { anime: { anilistId }, number: epNum },
      select: { providerEpisodeIds: true },
    });

    const providerEpisodeIds = dbEpisode?.providerEpisodeIds as Record<string, string> | null;

    let providerEpisodeId: string | undefined;
    if (resolved.providerName) {
      providerEpisodeId = providerEpisodeIds?.[resolved.providerName];
      if (!providerEpisodeId && resolved.providerName === 'consumet') {
        providerEpisodeId = await liveConsumetEpisodeId(resolved.providerId, epNum);
      }
      if (
        !providerEpisodeId &&
        (resolved.providerName === 'kuhi' || resolved.providerName === 'miruro')
      ) {
        providerEpisodeId = String(epNum);
      }
    }

    if (!providerEpisodeId) {
      // No DB episode id: try consumet via live search.
      try {
        const sources = await providerRegistry.getEpisodeSourcesFromProvider(
          'consumet',
          resolved.providerId,
          String(epNum),
          audio
        );
        const filtered = filterSourcesForAudio(sources, audio);
        if (filtered.length > 0) {
          return res.json({ success: true, data: withProxyUrls(filtered) });
        }
        if (sources.length > 0) seenRaw.push(...sources);
      } catch (err) {
        console.warn('[animeController] consumet live search failed:', err);
        collectAvailable(err);
      }
      throwFinal('No provider-native episode ID found for this episode');
    }

    // providerEpisodeId exists: try anivexa first (existing behavior).
    const anivexa = providerRegistry.getProvider('anivexa');
    if (anivexa) {
      if (audio === 'dub' && !anivexa.supportsDub) {
        console.warn('[animeController] anivexa does not support dub, skipping');
        if (anivexa.supportsSub) extraAvailable.push('sub');
      } else if (audio === 'sub' && !anivexa.supportsSub) {
        console.warn('[animeController] anivexa does not support sub, skipping');
        if (anivexa.supportsDub) extraAvailable.push('dub');
      } else {
        try {
          const anivexaId =
            resolved.providerName === 'anivexa'
              ? resolved.providerId
              : String(anilistId);
          const rawSources = await anivexa.getEpisodeSources(
            anivexaId,
            String(epNum),
            audio
          );
          seenRaw.push(...rawSources);
          const sources = filterSourcesForAudio(rawSources, audio);
          if (sources.length > 0) {
            return res.json({ success: true, data: withProxyUrls(sources) });
          }
        } catch (err) {
          console.error('[animeController] Anivexa getEpisodeSources failed:', err);
          collectAvailable(err);
        }
      }
    }

    for (const name of ['miruro', 'kuhi', 'consumet', 'shivra'] as const) {
      const provider = providerRegistry.getProvider(name);
      if (!provider) continue;

      if (audio === 'dub' && !provider.supportsDub) {
        console.warn(`[animeController] ${name} does not support dub, skipping`);
        if (provider.supportsSub) extraAvailable.push('sub');
        continue;
      }
      if (audio === 'sub' && !provider.supportsSub) {
        console.warn(`[animeController] ${name} does not support sub, skipping`);
        if (provider.supportsDub) extraAvailable.push('dub');
        continue;
      }

      let pid: string;
      if (name === resolved.providerName) {
        pid = resolved.providerId;
      } else if (name === 'consumet') {
        const id = await resolveConsumetId();
        if (!id) continue;
        pid = id;
      } else {
        pid = String(anilistId);
        console.warn(
          `[animeController] ${name} using AniList ID ${anilistId} as best-effort providerId (no mapping)`
        );
      }

      let epId: string | undefined;
      if (name === resolved.providerName) {
        epId = providerEpisodeId;
      } else {
        epId = providerEpisodeIds?.[name];
        if (!epId && name === 'consumet') {
          epId = await liveConsumetEpisodeId(pid, epNum);
        }
        if (!epId && (name === 'kuhi' || name === 'miruro' || name === 'shivra')) {
          epId = String(epNum);
        }
      }

      if (!epId) {
        console.warn(`[animeController] ${name}: no provider episode id, skipping`);
        continue;
      }

      try {
        const sources = await providerRegistry.getEpisodeSourcesFromProvider(
          name,
          pid,
          epId,
          audio
        );
        const filtered = filterSourcesForAudio(sources, audio);
        if (filtered.length > 0) {
          return res.json({ success: true, data: withProxyUrls(filtered) });
        }
        if (sources.length > 0) seenRaw.push(...sources);
      } catch (err) {
        console.warn(`[animeController] ${name} fall-through failed:`, err);
        collectAvailable(err);
      }
    }

    throwFinal('No provider-native episode ID found for this episode');
  },

  async getSeasonal(req: Request, res: Response) {
    const { season, year, page } = seasonalSchema.parse(req).query;
    const { season: currentSeason, year: currentYear } = anilistService.getCurrentSeason();
    const targetSeason = season || currentSeason;
    const targetYear = year || currentYear;

    const cacheKey = `seasonal:${targetSeason}:${targetYear}:p:${page}`;
    const cached = await anilistSeasonalCache.get(cacheKey);
    if (cached) return res.json({ success: true, data: cached });

    const result = await anilistService.getSeasonal(targetSeason, targetYear, page, 20);
    await anilistSeasonalCache.set(cacheKey, result, 60 * 60);
    res.json({ success: true, data: result });
  },

  async getBrowse(req: Request, res: Response) {
    const filters = browseSchema.parse(req).query;
    const page = filters.page || 1;

    const cacheKey = `browse:${JSON.stringify(filters)}:p:${page}`;
    const cached = await anilistBrowseCache.get(cacheKey);
    if (cached) return res.json({ success: true, data: cached });

    const result = await anilistService.browse({
      genre: filters.genre,
      status: filters.status,
      format: filters.format,
      season: filters.season,
      year: filters.year,
      country: filters.country,
      source: filters.source,
      tags: filters.tags ? filters.tags.split(',') : undefined,
      sort: filters.sort ? filters.sort.split(',') : undefined,
      page,
      perPage: filters.perPage || 20,
    });
    await anilistBrowseCache.set(cacheKey, result, 60 * 60);
    res.json({ success: true, data: result });
  },

  async getRecommendations(req: Request, res: Response) {
    const { id } = req.params;
    const anilistId = parseInt(id, 10);
    if (isNaN(anilistId)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid AniList ID');
    }
    const cacheKey = `rec:${anilistId}`;
    const cached = await anilistRecommendationsCache.get(cacheKey);
    if (cached) return res.json({ success: true, data: cached });

    const result = await anilistService.getRecommendations(anilistId);
    await anilistRecommendationsCache.set(cacheKey, result, 6 * 60 * 60);
    res.json({ success: true, data: result });
  },

  async getPopular(req: Request, res: Response) {
    try {
      const windowSchema = z.enum(['day', 'week', 'month', 'all']);
      const window = windowSchema.parse(req.query.window);
      const page = z.coerce.number().int().positive().default(1).parse(req.query.page);
      const perPage = z.coerce.number().int().min(1).max(100).default(20).parse(req.query.perPage);
      const skip = (page - 1) * perPage;

      let windowStart: Date | undefined;
      if (window === 'day') windowStart = new Date(Date.now() - 24 * 60 * 60 * 1000);
      else if (window === 'week') windowStart = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
      else if (window === 'month') windowStart = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

      const where = windowStart ? { viewedAt: { gte: windowStart } } : {};

      const viewCounts = await prisma.viewEvent.groupBy({
        by: ['animeId'],
        where,
        _count: { id: true },
        orderBy: { _count: { id: 'desc' } },
        skip,
        take: perPage,
      });

      if (viewCounts.length === 0) {
        return res.json({
          success: true,
          data: { items: [], total: 0, page, perPage, totalPages: 0, window },
        });
      }

      const animeIds = viewCounts.map(
        (vc: { animeId: number; _count: { id: number } }) => vc.animeId,
      );
      const animes = await prisma.anime.findMany({
        where: { id: { in: animeIds } },
        select: { id: true, anilistId: true, title: true, image: true, viewCount: true },
      });

      const viewCountMap = new Map(
        viewCounts.map((vc: { animeId: number; _count: { id: number } }) => [
          vc.animeId,
          vc._count.id,
        ]),
      );
      const items = animes
        .map(
          (a: { id: number; viewCount?: number }) => ({
            ...a,
            viewCountInWindow: viewCountMap.get(a.id) ?? 0,
          }),
        )
        .sort(
          (
            a: { viewCountInWindow?: number },
            b: { viewCountInWindow?: number },
          ) => (b.viewCountInWindow ?? 0) - (a.viewCountInWindow ?? 0),
        );

      const total = await prisma.viewEvent.count({ where });
      const totalPages = Math.ceil(total / perPage);

      return res.json({
        success: true,
        data: { items, total, page, perPage, totalPages, window },
      });
    } catch (error) {
      console.error('getPopular error:', error);
      return res.status(500).json({
        success: false,
        error: { code: 'INTERNAL_ERROR', message: 'Failed to fetch popular anime' },
      });
    }
  },

  async resolveProviderId(req: Request, res: Response) {
    const { id } = req.params;
    const anilistId = parseInt(id, 10);
    if (isNaN(anilistId)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid AniList ID');
    }
    const resolved = await mappingService.resolveProviderId(anilistId);
    if (!resolved) {
      return res.status(404).json({
        success: false,
        error: {
          code: 'NOT_FOUND',
          message: 'Could not resolve provider for this AniList ID',
        },
      });
    }
    res.json({ success: true, data: resolved });
  },

  async getAnilistAuthUrl(req: Request, res: Response) {
    const clientId = env.ANILIST_CLIENT_ID;
    const redirectUri = env.ANILIST_REDIRECT_URI;
    if (!clientId || !redirectUri) {
      throw new AppError(500, 'CONFIG_ERROR', 'AniList OAuth not configured');
    }
    const scope = 'user';
    const url = `https://anilist.co/api/v2/oauth/authorize?client_id=${clientId}&redirect_uri=${encodeURIComponent(redirectUri)}&response_type=code&scope=${scope}`;
    res.json({ success: true, data: { authUrl: url } });
  },

  async anilistAuthCallback(req: Request, res: Response) {
    const { code } = req.query;
    const clientId = env.ANILIST_CLIENT_ID;
    const clientSecret = env.ANILIST_CLIENT_SECRET;
    const redirectUri = env.ANILIST_REDIRECT_URI;
    if (!clientId || !clientSecret || !redirectUri || !code) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Missing OAuth parameters');
    }
    try {
      const tokenRes = await fetch('https://anilist.co/api/v2/oauth/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          grant_type: 'authorization_code',
          client_id: clientId,
          client_secret: clientSecret,
          redirect_uri: redirectUri,
          code,
        }),
      });
      const tokenData = await tokenRes.json();
      if (!tokenRes.ok || tokenData.error) {
        throw new AppError(400, 'OAUTH_ERROR', tokenData.error_description || 'OAuth token exchange failed');
      }
      const { access_token: accessToken, expires_in: expiresIn } = tokenData;

      // Get viewer info to link AniList account
      const viewer = await anilistService.getViewer(accessToken);

      const userId = req.user?.userId;
      if (!userId) {
        throw new AppError(401, 'UNAUTHORIZED', 'User not authenticated');
      }

      await prisma.userPreferences.upsert({
        where: { userId },
        update: { anilistToken: accessToken, anilistUserId: viewer.id },
        create: { userId, anilistToken: accessToken, anilistUserId: viewer.id },
      });

      res.json({
        success: true,
        data: {
          anilistUserId: viewer.id,
          anilistName: viewer.name,
          expiresIn,
        },
      });
    } catch (error: any) {
      if (error instanceof AppError) throw error;
      throw new AppError(500, 'OAUTH_ERROR', error.message || 'OAuth callback failed');
    }
  },

  async getSchedule(req: Request, res: Response) {
    const date = req.query.date as string | undefined;
    const page = parseInt(req.query.page as string) || 1;
    const perPage = parseInt(req.query.perPage as string) || 50;

    let start: Date;
    let end: Date;
    if (date) {
      start = new Date(date);
      start.setHours(0, 0, 0, 0);
      end = new Date(start);
      end.setDate(end.getDate() + 1);
    } else {
      start = new Date();
      start.setHours(0, 0, 0, 0);
      end = new Date(start);
      end.setDate(end.getDate() + 1);
    }

    const startTs = Math.floor(start.getTime() / 1000);
    const endTs = Math.floor(end.getTime() / 1000);

    try {
      const data = await anilistService.getSchedule(startTs, endTs, page, perPage);
      res.json({ success: true, data });
    } catch (error: any) {
      throw new AppError(500, 'SCHEDULE_ERROR', error.message || 'Failed to fetch schedule');
    }
  },

  async syncAnilistProgress(req: Request, res: Response) {
    const userId = req.user?.userId;
    if (!userId) {
      throw new AppError(401, 'UNAUTHORIZED', 'User not authenticated');
    }

    const schema = z.object({
      mediaId: z.number().int().positive(),
      progress: z.number().int().nonnegative(),
      status: z.enum(['CURRENT', 'COMPLETED', 'PLANNING', 'DROPPED', 'PAUSED']),
    });
    const parsed = schema.parse(req.body);

    const prefs = await prisma.userPreferences.findUnique({
      where: { userId },
      select: { anilistToken: true, anilistUserId: true },
    });
    if (!prefs?.anilistToken) {
      throw new AppError(400, 'NOT_CONNECTED', 'AniList account not connected');
    }

    try {
      const result = await anilistService.saveMediaListEntry(
        prefs.anilistToken,
        parsed.mediaId,
        parsed.progress,
        parsed.status
      );

      await prisma.watchlistItem.upsert({
        where: { userId_animeId: { userId, animeId: parsed.mediaId } },
        update: { progress: parsed.progress, status: parsed.status as any },
        create: { userId, animeId: parsed.mediaId, progress: parsed.progress, status: parsed.status as any },
      });

      res.json({ success: true, data: result });
    } catch (error: any) {
      if (error instanceof AppError) throw error;
      throw new AppError(500, 'SYNC_ERROR', error.message || 'Failed to sync progress to AniList');
    }
  },

  async getCharacters(req: Request, res: Response) {
    const { id } = req.params;
    const anilistId = parseInt(id, 10);
    if (isNaN(anilistId)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid AniList ID');
    }
    try {
      const data = await anilistService.getCharacters(anilistId);
      res.json({ success: true, data });
    } catch (error: any) {
      throw new AppError(500, 'CHARACTERS_ERROR', error.message || 'Failed to fetch characters');
    }
  },

  async getMoodRecommendations(req: Request, res: Response) {
    const schema = z.object({
      query: z.string().min(1).max(200),
      limit: z.coerce.number().int().positive().max(50).default(20),
    });
    const parsed = schema.parse(req.body);

    try {
      const { moodMatchService } = await import('../services/moodMatch');
      const results = await moodMatchService.getRecommendations(parsed.query, parsed.limit);
      res.json({ success: true, data: results });
    } catch (error: any) {
      throw new AppError(500, 'MOOD_MATCH_ERROR', error.message || 'Failed to generate recommendations');
    }
  },

  async visualSearch(req: Request, res: Response) {
    const schema = z.object({
      image: z.string().min(1),
    });
    const parsed = schema.parse(req.body);

    try {
      // Proxy to trace.moe API
      const traceRes = await fetch('https://api.trace.moe/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: parsed.image }),
      });
      const traceData = await traceRes.json();
      if (!traceRes.ok) {
        throw new AppError(502, 'VISUAL_SEARCH_ERROR', 'Visual search service unavailable');
      }

      const results = (traceData.result ?? []).slice(0, 10).map((r: any) => ({
        animeId: r.anilist?.id,
        title: r.anilist?.title?.romaji ?? r.anilist?.title?.english,
        episode: r.episode,
        timestamp: r.from,
        similarity: Math.round((r.similarity ?? 0) * 100),
        video: r.video,
        image: r.image,
      }));

      res.json({ success: true, data: results });
    } catch (error: any) {
      if (error instanceof AppError) throw error;
      throw new AppError(500, 'VISUAL_SEARCH_ERROR', error.message || 'Visual search failed');
    }
  },

  async getUserStats(req: Request, res: Response) {
    const userId = req.user?.userId;
    if (!userId) throw new AppError(401, 'UNAUTHORIZED', 'User not authenticated');
    try {
      const { statsService } = await import('../services/stats');
      const data = await statsService.getUserStats(userId);
      res.json({ success: true, data });
    } catch (error: any) {
      throw new AppError(500, 'STATS_ERROR', error.message || 'Failed to fetch stats');
    }
  },

  async getWatchHeatmap(req: Request, res: Response) {
    const userId = req.user?.userId;
    if (!userId) throw new AppError(401, 'UNAUTHORIZED', 'User not authenticated');
    try {
      const { statsService } = await import('../services/stats');
      const data = await statsService.getWatchHeatmap(userId);
      res.json({ success: true, data });
    } catch (error: any) {
      throw new AppError(500, 'HEATMAP_ERROR', error.message || 'Failed to fetch heatmap');
    }
  },

  async getTrivia(req: Request, res: Response) {
    const count = parseInt(req.query.count as string) || 10;
    const difficulty = (req.query.difficulty as string) || 'medium';
    try {
      const { triviaService } = await import('../services/trivia');
      const data = await triviaService.generateQuestions(count, difficulty as any);
      res.json({ success: true, data });
    } catch (error: any) {
      throw new AppError(500, 'TRIVIA_ERROR', error.message || 'Failed to generate trivia');
    }
  },

  async getUserNotifications(req: Request, res: Response) {
    const userId = req.user?.userId;
    if (!userId) throw new AppError(401, 'UNAUTHORIZED', 'User not authenticated');
    try {
      const notifications = await prisma.notification.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: 50,
      });
      res.json({ success: true, data: notifications });
    } catch (error: any) {
      throw new AppError(500, 'NOTIFICATIONS_ERROR', error.message || 'Failed to fetch notifications');
    }
  },

  async markNotificationRead(req: Request, res: Response) {
    const userId = req.user?.userId;
    if (!userId) throw new AppError(401, 'UNAUTHORIZED', 'User not authenticated');
    const { id } = req.params;
    try {
      await prisma.notification.update({
        where: { id },
        data: { read: true },
      });
      res.json({ success: true });
    } catch (error: any) {
      throw new AppError(500, 'NOTIFICATION_ERROR', error.message || 'Failed to mark notification read');
    }
  },
};