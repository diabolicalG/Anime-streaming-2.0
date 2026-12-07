import type {
  MovieboxActionType,
  MovieboxCastMember,
  MovieboxDetail,
  MovieboxEpisode,
  MovieboxEpisodesResult,
  MovieboxItem,
  MovieboxLanguage,
  MovieboxSeason,
  MovieboxSection,
} from './moviebox.types';

/**
 * Single normalization boundary for MovieBox upstream responses.
 *
 * The Python API normalizes most fields via `map_item()`, but image URLs may
 * still be protocol-relative and some envelopes differ per endpoint. This
 * module converts each documented response shape into explicit typed values
 * without fabricating records or flattening sectioned catalogues.
 */

const UNKNOWN_ACTION: MovieboxActionType = 'unknown';

function asString(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  return '';
}

/** Normalize protocol-relative image URLs to HTTPS; empty/null stays empty. */
export function normalizeImageUrl(value: unknown): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  return trimmed;
}

function normalizeActionType(value: unknown): MovieboxActionType {
  const raw = asString(value).toLowerCase();
  switch (raw) {
    case 'movie':
    case 'series':
    case 'category':
    case 'playlist':
    case 'actor':
    case 'post':
      return raw;
    default:
      return UNKNOWN_ACTION;
  }
}

function normalizeSubjectType(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function normalizeNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/**
 * Normalize a single upstream item. Unknown fields are preserved so callers can
 * still read region-specific metadata that has not been mapped explicitly.
 */
export function normalizeItem(raw: unknown): MovieboxItem | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const src = raw as Record<string, unknown>;

  const subjectId = asString(src.subjectId ?? src.id);
  const title = asString(src.title);
  // A record with neither an identifier nor a title cannot be navigated to.
  if (!subjectId && !title) return null;

  const poster = normalizeImageUrl(src.poster ?? src.cover);
  const cover = normalizeImageUrl(src.cover) || poster;

  const item: MovieboxItem = {
    subjectId,
    id: asString(src.id) || subjectId,
    title: title || 'Unknown',
    cover,
    poster,
    score: asString(src.score) || 'N/A',
    releaseTime: asString(src.releaseTime),
    subjectType: normalizeSubjectType(src.subjectType),
    runtime: src.runtime == null ? null : asString(src.runtime) || null,
    season: normalizeNullableNumber(src.season),
    episode: normalizeNullableNumber(src.episode),
    description: asString(src.description),
    actionType: normalizeActionType(src.actionType),
    categoryId: src.categoryId == null ? null : asString(src.categoryId) || null,
    deepLink: asString(src.deepLink),
    isPost: src.isPost === true,
    streamUrl: asString(src.streamUrl),
    isCollection: src.isCollection === true,
    items: Array.isArray(src.items) ? src.items : [],
    ...src,
  };

  // Re-assert normalized fields that the spread may have overwritten.
  item.subjectId = subjectId;
  item.id = asString(src.id) || subjectId;
  item.title = title || 'Unknown';
  item.poster = poster;
  item.cover = cover;
  item.actionType = normalizeActionType(src.actionType);
  return item;
}

export function normalizeItemList(raw: unknown): MovieboxItem[] {
  if (!Array.isArray(raw)) return [];
  const out: MovieboxItem[] = [];
  for (const entry of raw) {
    const item = normalizeItem(entry);
    if (item) out.push(item);
  }
  return out;
}

/** Discovery / trending: `{ data: Item[] }`. */
export function normalizeDiscovery(raw: unknown): MovieboxItem[] {
  const data = (raw as { data?: unknown })?.data;
  return normalizeItemList(data);
}

/** Movies catalogue: `{ data: { list: Section[] } }` — titles preserved. */
export function normalizeSections(raw: unknown): MovieboxSection[] {
  const list = (raw as { data?: { list?: unknown } })?.data?.list;
  if (!Array.isArray(list)) return [];
  const sections: MovieboxSection[] = [];
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    const row = entry as Record<string, unknown>;
    const items = normalizeItemList(row.items);
    if (items.length === 0) continue;
    sections.push({
      title: asString(row.title) || 'Section',
      type: row.type == null ? undefined : asString(row.type) || undefined,
      items,
    });
  }
  return sections;
}

/** Search: `{ data: { items: Item[] } }`. */
export function normalizeSearch(raw: unknown): MovieboxItem[] {
  const items = (raw as { data?: { items?: unknown } })?.data?.items;
  return normalizeItemList(items);
}

function normalizeCast(raw: unknown): MovieboxCastMember[] {
  if (!Array.isArray(raw)) return [];
  const out: MovieboxCastMember[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const c = entry as Record<string, unknown>;
    out.push({
      name: asString(c.name) || 'Unknown',
      role: asString(c.role) || 'Cast',
      avatar: normalizeImageUrl(c.avatar),
    });
  }
  return out;
}

function normalizeLanguages(raw: unknown): MovieboxLanguage[] {
  if (!Array.isArray(raw)) return [];
  const out: MovieboxLanguage[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const l = entry as Record<string, unknown>;
    out.push({
      id: (l.id as string | number | null) ?? null,
      subjectId: l.subjectId == null ? null : asString(l.subjectId) || null,
      name: asString(l.name) || 'Audio',
      type: asString(l.type) || 'dub',
    });
  }
  return out;
}

/** Detail: `{ data: Detail }`. Returns null when the payload has no record. */
export function normalizeDetail(raw: unknown): MovieboxDetail | null {
  const data = (raw as { data?: unknown })?.data;
  const base = normalizeItem(data);
  if (!base) return null;
  const src = (data ?? {}) as Record<string, unknown>;
  return {
    ...base,
    postCount: src.postCount == null ? undefined : asString(src.postCount),
    cast: normalizeCast(src.cast),
    languages: normalizeLanguages(src.languages),
    collectionItems: Array.isArray(src.collectionItems)
      ? normalizeItemList(src.collectionItems)
      : undefined,
  };
}

/** Episodes: `{ data: { seasons: Season[] } }`. */
export function normalizeEpisodes(raw: unknown): MovieboxEpisodesResult {
  const seasonsRaw = (raw as { data?: { seasons?: unknown } })?.data?.seasons;
  if (!Array.isArray(seasonsRaw)) return { seasons: [] };
  const seasons: MovieboxSeason[] = [];
  for (const entry of seasonsRaw) {
    if (!entry || typeof entry !== 'object') continue;
    const s = entry as Record<string, unknown>;
    const episodes: MovieboxEpisode[] = [];
    if (Array.isArray(s.episodes)) {
      for (const e of s.episodes) {
        if (!e || typeof e !== 'object') continue;
        const ep = e as Record<string, unknown>;
        const episodeNumber = asString(ep.episodeNumber);
        if (!episodeNumber) continue;
        episodes.push({
          episodeNumber,
          title: asString(ep.title) || `Episode ${episodeNumber}`,
          id: asString(ep.id),
        });
      }
    }
    const seasonNumber = normalizeNullableNumber(s.seasonNumber) ?? 1;
    seasons.push({ seasonNumber, episodes });
  }
  return { seasons };
}