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

export type DirectResolveVerdict = 'verified' | 'rejected' | 'unknown';

const TITLE_SIMILARITY_THRESHOLD = 0.8;

/**
 * Tokens a provider may add/omit around an otherwise identical title
 * without changing which entry it is ("Season" in "Title Season 3" for the
 * AniList entry "Title 3", "TV" format labels). Anything else extra —
 * sequel names ("Shippuden"), "Movie"/"Film", extra season numbers —
 * distinguishes a different entry and must reject.
 */
const SAFE_EXTRA_TOKENS = new Set(['season', 'tv']);

const ROMAN_NUMERALS: Record<string, string> = {
  i: '1',
  ii: '2',
  iii: '3',
  iv: '4',
  v: '5',
  vi: '6',
  vii: '7',
  viii: '8',
  ix: '9',
  x: '10',
  xi: '11',
  xii: '12',
};

/** Season/part numbers (digits or roman numerals) as a sorted list. */
function seasonNumbers(tokens: string[]): string[] {
  const nums: string[] = [];
  for (const t of tokens) {
    if (/^\d+$/.test(t)) nums.push(String(parseInt(t, 10)));
    else if (ROMAN_NUMERALS[t]) nums.push(ROMAN_NUMERALS[t]);
  }
  return nums.sort();
}

function sameNumberList(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/**
 * Title comparison that runs on real provider titles without accepting
 * sequels, movies, or other seasons:
 * - exact normalized equality matches;
 * - season/part numbers must agree exactly (so "Title 2" never matches
 *   the "Title 3" entry, however similar the strings are);
 * - tokens present on only one side must be safe suffix words
 *   ("Season"/"TV") — "Naruto" vs "Naruto Shippuden" differs by
 *   "Shippuden", so it rejects in both directions;
 * - high string similarity (typo tolerance) is allowed only when the
 *   season numbers agree.
 */
function titlesMatch(providerTitle: string, anilistTitles: string[]): boolean {
  const pt = normalizeTitle(providerTitle);
  if (!pt) return false;
  const ptTokens = pt.split(' ').filter(Boolean);
  const ptTokenSet = new Set(ptTokens);
  const ptNumbers = seasonNumbers(ptTokens);

  for (const raw of anilistTitles) {
    const at = normalizeTitle(raw);
    if (!at) continue;
    if (at === pt) return true;

    const atTokens = at.split(' ').filter(Boolean);
    if (!sameNumberList(ptNumbers, seasonNumbers(atTokens))) continue;

    const atTokenSet = new Set(atTokens);
    const extraPT = [...ptTokenSet].filter((t) => !atTokenSet.has(t));
    const extraAT = [...atTokenSet].filter((t) => !ptTokenSet.has(t));
    const onlySafeExtras =
      extraPT.every((t) => SAFE_EXTRA_TOKENS.has(t)) &&
      extraAT.every((t) => SAFE_EXTRA_TOKENS.has(t));
    if (onlySafeExtras) return true;

    if (stringSimilarity(pt, at) >= TITLE_SIMILARITY_THRESHOLD) return true;
  }
  return false;
}

/**
 * Verify a direct-resolve candidate against AniList titles.
 * - 'verified': provider returned a title that matches this AniList entry.
 * - 'rejected': provider returned a title for a different anime.
 * - 'unknown':  no comparable title could be obtained (provider cannot
 *               provide info, upstream down, AniList fetch failed). The
 *               caller may still use such a candidate as a last resort,
 *               but it must not short-circuit verified providers.
 */
export async function verifyDirectResolve(
  provider: StreamingProvider,
  anilistId: number
): Promise<DirectResolveVerdict> {
  let info: { title?: string } | null = null;
  try {
    info = (await provider.getAnimeInfo(String(anilistId))) as { title?: string };
  } catch {
    return 'unknown';
  }

  if (!info || !info.title) {
    return 'unknown';
  }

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
    return 'unknown';
  }

  if (anilistTitles.length === 0) {
    return 'unknown';
  }

  return titlesMatch(info.title, anilistTitles) ? 'verified' : 'rejected';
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

  // Direct-resolve providers accept AniList IDs natively. Verify by title
  // when the provider can supply one: a title-verified candidate wins
  // immediately; a rejected candidate is skipped; an unverifiable one
  // (e.g. Anivexa, which has no info endpoint) is kept only as a fallback
  // so behaviour is unchanged when nothing can be verified.
  // Direct candidates are intentionally NOT written to the 7-day cache.
  let firstUnknown: { providerId: string; providerName: string } | null = null;
  for (const provider of providers) {
    if (!DIRECT_RESOLVE_PROVIDERS.has(provider.name)) continue;

    console.log(
      `[mapping] Verifying ${anilistId} directly via ${provider.name}`
    );
    const verdict = await verifyDirectResolve(provider, anilistId);
    if (verdict === 'rejected') {
      console.log(
        `[mapping] Direct resolve via ${provider.name} rejected by title match; skipping`
      );
      continue;
    }
    if (verdict === 'unknown') {
      console.log(
        `[mapping] Direct resolve via ${provider.name} unverifiable; keeping as fallback`
      );
      firstUnknown ??= {
        providerId: String(anilistId),
        providerName: provider.name,
      };
      continue;
    }

    console.log(
      `[mapping] Resolving ${anilistId} directly via ${provider.name} (title-verified)`
    );
    return {
      providerId: String(anilistId),
      providerName: provider.name,
    };
  }

  if (firstUnknown) {
    console.log(
      `[mapping] Resolving ${anilistId} directly via ${firstUnknown.providerName} (unverified fallback)`
    );
    return firstUnknown;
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