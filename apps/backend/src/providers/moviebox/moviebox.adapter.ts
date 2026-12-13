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
  MovieboxStream,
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

type MovieboxSubtitle = NonNullable<MovieboxStream['subtitles']>[number];

function normalizeSubtitles(raw: unknown): MovieboxSubtitle[] {
  if (!Array.isArray(raw)) return [];
  const out: MovieboxSubtitle[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const sub = entry as Record<string, unknown>;
    const url = asString(sub.url);
    if (!url) continue;
    const lang =
      asString(sub.lang) ||
      asString(sub.language) ||
      asString(sub.lan) ||
      asString(sub.lanName) ||
      asString(sub.label) ||
      'unknown';
    const label = asString(sub.label) || asString(sub.lanName) || asString(sub.name) || lang;
    const track: MovieboxSubtitle = { url, lang, label };
    if (sub.default === true) track.default = true;
    out.push(track);
  }
  return out;
}

function normalizeStringRecord(raw: unknown): Record<string, string> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === 'string') out[key] = value;
    else if (typeof value === 'number') out[key] = String(value);
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function normalizeQualityList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const entry of raw) {
    if (typeof entry === 'string' && entry) out.push(entry);
    else if (typeof entry === 'number') out.push(String(entry));
    else if (entry && typeof entry === 'object') {
      const q = asString((entry as Record<string, unknown>).quality) ||
        asString((entry as Record<string, unknown>).resolution);
      if (q) out.push(q);
    }
  }
  return out;
}

/**
 * Stream: Python `/stream/{id}` returns a flat object
 * `{url,cookie,duration,subtitles,subtitle_url,isHls,streamId,qualityList,
 * episode,season,referer,headers}` (no envelope). Also accepts a legacy
 * `{code,data}` wrapper. Returns null when there is no playable URL.
 */
export function normalizeStream(
  raw: unknown,
  subjectId = '',
  options: { season?: number; episode?: number; quality?: string } = {},
): MovieboxStream | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const envelope = raw as Record<string, unknown>;
  let src = envelope;
  if (envelope.data && typeof envelope.data === 'object' && !Array.isArray(envelope.data)) {
    src = envelope.data as Record<string, unknown>;
  }

  const url = asString(src.url);
  if (!url) return null;

  const headers = normalizeStringRecord(src.headers);
  const qualityList = normalizeQualityList(src.qualityList);
  const isHls =
    typeof src.isHls === 'boolean'
      ? src.isHls
      : typeof src.isM3U8 === 'boolean'
        ? src.isM3U8
        : url.toLowerCase().includes('.m3u8');
  const referer =
    asString(src.referer) ||
    asString(src.referrer) ||
    headers?.Referer ||
    headers?.referer ||
    headers?.referrer ||
    '';
  const subtitleUrlRaw = asString(src.subtitle_url) || asString(src.subtitleUrl);
  const duration = normalizeNullableNumber(src.duration);
  const season = normalizeNullableNumber(src.season) ?? options.season;
  const episode = normalizeNullableNumber(src.episode) ?? options.episode;
  const streamId = asString(src.streamId) || asString(src.id) || null;

  const stream: MovieboxStream = {
    url,
    quality: asString(src.quality) || options.quality || 'auto',
    isM3U8: isHls,
    isHls,
    headers,
    subtitles: normalizeSubtitles(src.subtitles),
    referrer: referer,
    referer,
    sourceLabel: asString(src.sourceLabel) || 'MovieBox',
    audio: src.audio === 'dub' ? 'dub' : 'sub',
    cookie: asString(src.cookie) || headers?.Cookie || headers?.cookie || '',
    qualityList,
    source: 'moviebox',
    detailPath: subjectId || asString(src.detailPath) || asString(src.subjectId) || '',
    subtitleUrl: subtitleUrlRaw || null,
    subtitle_url: subtitleUrlRaw || null,
    streamId,
  };
  if (duration != null) stream.duration = duration;
  if (season != null) stream.season = season;
  if (episode != null) stream.episode = episode;
  return stream;
}