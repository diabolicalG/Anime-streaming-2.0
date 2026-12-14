import { describe, it, expect } from 'vitest';
import { CACHE_TTL } from './cache';
import { CACHE_TTL as CONFIG_CACHE_TTL } from '../config/cache';

describe('CACHE_TTL', () => {
  it('episode sources are not cached for hours (signed URLs expire)', () => {
    // Provider-signed stream URLs (e.g. Settlar) expire well before 6h;
    // caching them that long replays dead URLs to the player.
    expect(CACHE_TTL.EPISODE_SOURCES).toBeGreaterThan(0);
    expect(CACHE_TTL.EPISODE_SOURCES).toBeLessThanOrEqual(5 * 60);
  });

  it('duplicate config cache module keeps the same episode TTL', () => {
    expect(CONFIG_CACHE_TTL.EPISODE_SOURCES).toBe(CACHE_TTL.EPISODE_SOURCES);
  });
});
