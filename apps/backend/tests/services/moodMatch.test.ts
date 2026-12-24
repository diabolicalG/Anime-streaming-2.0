import { describe, expect, it } from 'vitest';
import { moodMatchService } from '../../src/services/moodMatch';

describe('moodMatchService', () => {
  describe('parseMoodQuery', () => {
    it('matches direct mood keywords', () => {
      const result = moodMatchService.parseMoodQuery('uplifting comedy');
      expect(result.genres).toContain('Comedy');
      expect(result.genres).toContain('Slice of Life');
    });

    it('matches genre keywords', () => {
      const result = moodMatchService.parseMoodQuery('action adventure');
      expect(result.genres).toContain('Action');
      expect(result.genres).toContain('Adventure');
    });

    it('defaults to action/adventure/fantasy when no match', () => {
      const result = moodMatchService.parseMoodQuery('something unknown');
      expect(result.genres).toEqual(['Action', 'Adventure', 'Fantasy']);
    });

    it('handles empty query', () => {
      const result = moodMatchService.parseMoodQuery('');
      expect(result.genres).toEqual(['Action', 'Adventure', 'Fantasy']);
    });

    it('combines mood and genre matches', () => {
      const result = moodMatchService.parseMoodQuery('dark horror');
      expect(result.genres).toContain('Horror');
      expect(result.genres).toContain('Psychological');
      expect(result.genres).toContain('Thriller');
    });
  });

  describe('scoreAnime', () => {
    it('scores genre matches', () => {
      const anime = {
        genres: ['Action', 'Adventure'],
        tags: ['battle'],
        averageScore: 80,
        popularity: 100000,
      };
      const mood = { genres: ['Action'], tags: ['battle'] };
      const { score, reason } = moodMatchService.scoreAnime(anime, mood);
      expect(score).toBeGreaterThan(0);
      expect(reason).toContain('Action');
    });

    it('handles missing genres gracefully', () => {
      const anime = {
        genres: [],
        tags: [],
        averageScore: 0,
        popularity: 0,
      };
      const mood = { genres: ['Action'], tags: ['battle'] };
      const { score, reason } = moodMatchService.scoreAnime(anime, mood);
      expect(score).toBe(0);
      expect(reason).toBe('Recommended for you');
    });
  });
});
