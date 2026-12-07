import { describe, expect, it } from 'vitest';
import {
  normalizeDetail,
  normalizeDiscovery,
  normalizeEpisodes,
  normalizeImageUrl,
  normalizeItem,
  normalizeSearch,
  normalizeSections,
} from './moviebox.adapter';

const rawItem = (overrides: Record<string, unknown> = {}) => ({
  subjectId: '2413592258760133680',
  id: '2413592258760133680',
  title: 'The Odyssey',
  cover: '//pbcdn.aoneroom.com/image/x.jpg',
  poster: '//pbcdn.aoneroom.com/image/x.jpg',
  score: '8.3',
  releaseTime: '2026',
  subjectType: 1,
  runtime: '2h 52m',
  season: 0,
  episode: null,
  description: 'A voyage.',
  actionType: 'movie',
  categoryId: null,
  deepLink: '',
  isPost: false,
  streamUrl: '',
  isCollection: false,
  items: [],
  ...overrides,
});

describe('normalizeImageUrl', () => {
  it('upgrades protocol-relative URLs to HTTPS', () => {
    expect(normalizeImageUrl('//cdn.example/a.jpg')).toBe('https://cdn.example/a.jpg');
  });
  it('keeps absolute URLs and empties blank values', () => {
    expect(normalizeImageUrl('http://cdn.example/a.jpg')).toBe('http://cdn.example/a.jpg');
    expect(normalizeImageUrl('')).toBe('');
    expect(normalizeImageUrl(null)).toBe('');
  });
});

describe('normalizeItem', () => {
  it('normalizes a mapped item and upgrades image URLs', () => {
    const item = normalizeItem(rawItem())!;
    expect(item.subjectId).toBe('2413592258760133680');
    expect(item.poster).toBe('https://pbcdn.aoneroom.com/image/x.jpg');
    expect(item.subjectType).toBe(1);
    expect(item.actionType).toBe('movie');
  });

  it('preserves unknown upstream fields', () => {
    const item = normalizeItem(rawItem({ regionCode: 'WW' }))!;
    expect(item.regionCode).toBe('WW');
  });

  it('rejects records without id or title', () => {
    expect(normalizeItem({ poster: 'x' })).toBeNull();
    expect(normalizeItem(null)).toBeNull();
  });

  it('treats unknown actionType values as "unknown"', () => {
    const item = normalizeItem(rawItem({ actionType: 'weird' }))!;
    expect(item.actionType).toBe('unknown');
  });
});

describe('normalizeDiscovery', () => {
  it('reads the data array', () => {
    const items = normalizeDiscovery({ code: 0, data: [rawItem(), rawItem({ subjectId: '2' })] });
    expect(items).toHaveLength(2);
    expect(items[1].subjectId).toBe('2');
  });
  it('returns empty for a missing data array', () => {
    expect(normalizeDiscovery({ code: 1, data: [] })).toEqual([]);
    expect(normalizeDiscovery({})).toEqual([]);
  });
});

describe('normalizeSections', () => {
  it('preserves section titles and item groupings', () => {
    const sections = normalizeSections({
      code: 0,
      data: {
        list: [
          { title: 'Banner_movie', type: 'BANNER', items: [rawItem()] },
          { title: 'Action', type: 'SUBJECTS_MOVIE', items: [rawItem({ subjectId: '3' })] },
        ],
      },
    });
    expect(sections.map((s) => s.title)).toEqual(['Banner_movie', 'Action']);
    expect(sections[0].type).toBe('BANNER');
    expect(sections[1].items[0].subjectId).toBe('3');
  });

  it('drops empty sections rather than inventing content', () => {
    const sections = normalizeSections({
      data: { list: [{ title: 'Empty', items: [] }, { title: 'Full', items: [rawItem()] }] },
    });
    expect(sections.map((s) => s.title)).toEqual(['Full']);
  });
});

describe('normalizeSearch', () => {
  it('reads data.items', () => {
    const items = normalizeSearch({ code: 0, data: { items: [rawItem()] } });
    expect(items).toHaveLength(1);
    expect(items[0].title).toBe('The Odyssey');
  });
  it('returns empty when items are missing', () => {
    expect(normalizeSearch({ code: 0, data: { items: [] } })).toEqual([]);
    expect(normalizeSearch({ code: 0, data: {} })).toEqual([]);
  });
});

describe('normalizeDetail', () => {
  it('maps cast and languages from the detail envelope', () => {
    const detail = normalizeDetail({
      code: 0,
      data: {
        ...rawItem(),
        postCount: '0',
        cast: [{ name: 'Matt Damon', role: 'Odysseus', avatar: '//cdn/a.jpg' }],
        languages: [{ id: null, subjectId: '999', name: 'English dub', type: 'dub' }],
      },
    })!;
    expect(detail.cast[0].name).toBe('Matt Damon');
    expect(detail.cast[0].avatar).toBe('https://cdn/a.jpg');
    expect(detail.languages[0].name).toBe('English dub');
    expect(detail.postCount).toBe('0');
  });

  it('carries collectionItems for collection detail records', () => {
    const detail = normalizeDetail({
      data: {
        ...rawItem({ subjectId: 'cat', title: 'Collection', isCollection: true }),
        collectionItems: [rawItem({ subjectId: 'child' })],
      },
    })!;
    expect(detail.isCollection).toBe(true);
    expect(detail.collectionItems?.[0].subjectId).toBe('child');
  });

  it('returns null for an empty detail', () => {
    expect(normalizeDetail({ code: 1, msg: 'Not found' })).toBeNull();
  });
});

describe('normalizeEpisodes', () => {
  it('maps seasons and episodes preserving numbers', () => {
    const result = normalizeEpisodes({
      code: 0,
      data: {
        seasons: [
          {
            seasonNumber: 1,
            episodes: [
              { episodeNumber: '1', title: 'Episode 1', id: 's_1_1' },
              { episodeNumber: '2', title: 'Episode 2', id: 's_1_2' },
            ],
          },
        ],
      },
    });
    expect(result.seasons).toHaveLength(1);
    expect(result.seasons[0].seasonNumber).toBe(1);
    expect(result.seasons[0].episodes[1].episodeNumber).toBe('2');
  });

  it('handles empty season lists', () => {
    expect(normalizeEpisodes({ code: 0, data: { seasons: [] } })).toEqual({ seasons: [] });
    expect(normalizeEpisodes({ code: 0, data: {} })).toEqual({ seasons: [] });
  });
});