import { describe, expect, it } from 'vitest';
import {
  isCollectionLike,
  isPlayable,
  isSeries,
  movieboxArtwork,
} from '../../types/moviebox';
import { fallbackArtwork } from './fallback';

describe('movieboxArtwork', () => {
  it('prefers poster over cover', () => {
    expect(movieboxArtwork({ poster: 'https://p', cover: 'https://c' })).toBe('https://p');
  });
  it('falls back to cover when poster is blank', () => {
    expect(movieboxArtwork({ poster: '  ', cover: 'https://c' })).toBe('https://c');
  });
  it('returns null when neither is present', () => {
    expect(movieboxArtwork({ poster: '', cover: null })).toBeNull();
  });
});

describe('type predicates', () => {
  it('detects series by subjectType', () => {
    expect(isSeries({ subjectType: 2 })).toBe(true);
    expect(isSeries({ subjectType: 1 })).toBe(false);
  });
  it('treats only movie/series actions as playable', () => {
    expect(isPlayable({ actionType: 'movie' })).toBe(true);
    expect(isPlayable({ actionType: 'series' })).toBe(true);
    expect(isPlayable({ actionType: 'category' })).toBe(false);
    expect(isPlayable({ actionType: 'playlist' })).toBe(false);
    expect(isPlayable({ actionType: 'post' })).toBe(false);
  });
  it('detects collection-like items', () => {
    expect(isCollectionLike({ actionType: 'category' })).toBe(true);
    expect(isCollectionLike({ actionType: 'playlist' })).toBe(true);
    expect(isCollectionLike({ isCollection: true })).toBe(true);
    expect(isCollectionLike({ actionType: 'movie' })).toBe(false);
  });
});

describe('fallbackArtwork', () => {
  it('produces an inline SVG data URI', () => {
    const uri = fallbackArtwork('The Odyssey');
    expect(uri.startsWith('data:image/svg+xml,')).toBe(true);
    expect(decodeURIComponent(uri)).toContain('The Odyssey');
  });
  it('escapes XML special characters in the label', () => {
    const uri = fallbackArtwork('A & B <c>');
    const decoded = decodeURIComponent(uri);
    expect(decoded).toContain('A &amp; B &lt;c&gt;');
    expect(decoded).not.toContain('<c>');
  });
});