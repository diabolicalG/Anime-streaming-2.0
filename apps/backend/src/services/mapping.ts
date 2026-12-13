import { providerRegistry } from './streaming';
import { mappingCache } from './cache';
import { env } from '../config/env';
import { anilistService } from './anilist';
import type { ProviderSearchResult, StreamingProvider } from './streaming/Provider';

const CONFIDENCE_THRESHOLD = parseFloat(
  String(env.PROVIDER_MAPPING_CONFIDENCE_THRESHOLD || '0.85')
);

const OVERRIDE_MAP: Record<
  number,
  { providerId: string; providerName: string }
> = {};

// Providers that accept AniList IDs directly (no title-search scoring required).
const DIRECT_RESOLVE_PROVIDERS = new Set(['anivexa', 'miruro']);

interface AniListMediaForMapping {
  title: { romaji: string; english?: string; native: string };
  synonyms: string[];
  format: string;
  seasonYear?: number;
  episodes?: number;
  season?: string;
}

function calculateScore(
  anilist: AniListMediaForMapping,
  provider: {
    title: string;
    year?: number;
    type?: string;
    episodes?: number;
    season?: string;
  }
): number {
  let score = 0;

  const anilistTitles = [
    anilist.title.romaji,
    anilist.title.english,
    anilist.title.native,
    ...anilist.synonyms,
  ]
    .filter((t): t is string => Boolean(t))
    .map((t) => t.toLowerCase().trim());

  const providerTitle = provider.title.toLowerCase().trim();

  if (anilistTitles.length === 0) return 0.1;

  const firstTitle = anilistTitles[0];
  score =
    firstTitle === providerTitle
      ? 0.4
      : stringSimilarity(providerTitle, firstTitle) * 0.3;

  score += anilist.synonyms.some((s) => s.toLowerCase() === providerTitle)
    ? 0.3
    : 0;

  if (anilist.seasonYear && provider.year) {
    const yearDiff = Math.abs(anilist.seasonYear - provider.year);
    score += yearDiff === 0 ? 0.15 : yearDiff === 1 ? 0.1 : 0;
  }

  if (anilist.format && provider.type && anilist.format === provider.type) {
    score += 0.1;
  }

  if (anilist.episodes && provider.episodes) {
    const epDiff = Math.abs(anilist.episodes - provider.episodes);
    score += epDiff === 0 ? 0.05 : epDiff <= 2 ? 0.03 : 0;
  }

  if (anilist.season && provider.season) {
    const seasonMap: Record<string, string> = {
      winter: 'WINTER',
      spring: 'SPRING',
      summer: 'SUMMER',
      fall: 'FALL',
      autumn: 'FALL',
    };
    if (seasonMap[provider.season.toLowerCase()] === anilist.season) {
      score += 0.05;
    }
  }

  return Math.min(score, 1.0);
}

function stringSimilarity(a: string, b: string): number {
  const longer = a.length > b.length ? a : b;
  const shorter = a.length > b.length ? b : a;
  if (longer.length === 0) return 1.0;

  const editDistance = levenshteinDistance(longer, shorter);
  return (longer.length - editDistance) / longer.length;
}

function levenshteinDistance(a: string, b: string): number {
  const matrix: number[][] = [];

  for (let i = 0; i <= b.length; i++) matrix[i] = [i];
  for (let j = 0; j <= a.length; j++) matrix[0][j] = j;

  for (let i = 1; i <= b.length; i++) {
    for (let j = 1; j <= a.length; j++) {
      if (b.charAt(i - 1) === a.charAt(j - 1)) {
        matrix[i][j] = matrix[i - 1][j - 1];
      } else {
        matrix[i][j] = Math.min(
          matrix[i - 1][j - 1] + 1,
          matrix[i][j - 1] + 1,
          matrix[i - 1][j] + 1
        );
      }
    }
  }

  return matrix[b.length][a.length];
}

function normalizeTitle(title: string): string {
  return String(title || '')
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

async function verifyDirectResolve(
  provider: StreamingProvider,
  anilistId: number
): Promise<boolean> {
  let info: { title?: string } | null = null;
  try {
    info = (await provider.getAnimeInfo(String(anilistId))) as { title?: string };
  } catch {
    // Provider cannot provide anime info (e.g. Anivexa) or is unavailable;
    // direct-resolve providers accept AniList IDs natively, so assume supported.
    return true;
  }

  // No title on the returned info: getAnimeInfo succeeded without throwing,
  // so assume supported (conservative).
  if (!info || !info.title) {
    return true;
  }

  const providerTitle = normalizeTitle(info.title);

  // Fetch AniList detail for title comparison.
  let anilistTitles: string[] = [];
  try {
    const detail = await anilistService.getDetail(anilistId);
    const media = detail.media as {
      title?: { romaji?: string; english?: string; native?: string };
      synonyms?: string[];
    };
    anilistTitles = [
      media?.title?.romaji,
      media?.title?.english,
      media?.title?.native,
      ...(media?.synonyms || []),
    ].filter((t): t is string => Boolean(t));
  } catch {
    // No title comparison possible; getAnimeInfo succeeded, so assume supported.
    return true;
  }

  if (anilistTitles.length === 0) {
    return true;
  }

  return anilistTitles.some((t) => normalizeTitle(t) === providerTitle);
}

async function resolveProviderId(
  anilistId: number
): Promise<{ providerId: string; providerName: string } | null> {
  console.log(`[mapping] resolveProviderId(${anilistId}) — start`);
  const cacheKey = 'mapping:anilist:' + anilistId;

  const cached = await mappingCache.get<{
    providerId: string;
    providerName: string;
  }>(cacheKey);
  console.log(`[mapping] cache lookup:`, cached);
  if (cached && cached.providerId) {
    return { providerId: cached.providerId, providerName: cached.providerName };
  }

  const override = OVERRIDE_MAP[anilistId];
  if (override) {
    await mappingCache.set(cacheKey, override, 7 * 24 * 60 * 60);
    return override;
  }

  const providers = providerRegistry.getAllProviders();
  console.log(
    `[mapping] Registered providers:`,
    providers.map((p) => p.name)
  );

  // Direct-resolve providers accept AniList IDs natively — no probing needed.
  // A probe would call getAnimeInfo(), which is slow (scrapes upstreams) and
  // unnecessary since these providers can serve any episode by number.
  // This is an unverified candidate (no health/support probe), so it is
  // intentionally NOT written to the 7-day mapping cache.
  for (const provider of providers) {
    if (!DIRECT_RESOLVE_PROVIDERS.has(provider.name)) continue;

    console.log(
      `[mapping] Verifying ${anilistId} directly via ${provider.name}`
    );
    const verified = await verifyDirectResolve(provider, anilistId);
    if (!verified) {
      console.log(
        `[mapping] Direct resolve via ${provider.name} failed verification; skipping`
      );
      continue;
    }

    console.log(
      `[mapping] Resolving ${anilistId} directly via ${provider.name}`
    );
    return {
      providerId: String(anilistId),
      providerName: provider.name,
    };
  }


  // Fallback: AniList-detail + search-and-score pipeline
  let anilist;
  try {
    const detail = await anilistService.getDetail(anilistId);
    anilist = detail.media;
  } catch (error) {
    console.warn(
      'Failed to fetch AniList detail for ' + anilistId + ':',
      error
    );
    return null;
  }

  let bestMatch: {
    result: ProviderSearchResult;
    score: number;
    providerName: string;
  } | null = null;

  for (const provider of providers) {
    if (DIRECT_RESOLVE_PROVIDERS.has(provider.name)) continue;

    try {
      const results = await provider.search(anilist.title.romaji, 1);

      for (const result of results) {
        const score = calculateScore(anilist, result as ProviderSearchResult);
        if (!bestMatch || score > bestMatch.score) {
          bestMatch = { result, score, providerName: provider.name };
        }
      }
    } catch (error) {
      console.warn('Provider search failed for mapping:', error);
    }
  }

  if (bestMatch && bestMatch.score >= CONFIDENCE_THRESHOLD) {
    const providerName = bestMatch.providerName;

    await mappingCache.set(
      cacheKey,
      {
        providerId: bestMatch.result.id,
        providerName,
        score: bestMatch.score,
        resolvedAt: new Date().toISOString(),
      },
      7 * 24 * 60 * 60
    );

    return { providerId: bestMatch.result.id, providerName };
  }

  // Do NOT cache a negative result — we want to retry on next request.
  console.warn(
    `[mapping] No provider resolved for AniList ${anilistId} (best score: ${
      bestMatch?.score ?? 0
    })`
  );
  return null;
}

async function invalidateMapping(anilistId: number): Promise<void> {
  const cacheKey = 'mapping:anilist:' + anilistId;
  await mappingCache.del(cacheKey);
}

async function getMappingStatus(anilistId: number) {
  const cacheKey = 'mapping:anilist:' + anilistId;
  return mappingCache.get(cacheKey);
}

export const mappingService = {
  resolveProviderId,
  invalidateMapping,
  getMappingStatus,
};