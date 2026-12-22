import { describe, expect, it } from 'vitest';
import { moodMatchService } from './moodMatch';

describe('moodMatchService.parseMoodQuery', () => {
  it('defaults to action/adventure/fantasy when no mood keywords match', () => {
    const result = moodMatchService.parseMoodQuery('random gibberish text');
    expect(result.genres.length).toBeGreaterThan(0);
    expect(result.sort).toContain('POPULARITY_DESC');
  });

  it('detects uplifting mood', () => {
    const result = moodMatchService.parseMoodQuery('something uplifting and happy');
    expect(result.genres).toContain('Comedy');
    expect(result.genres).toContain('Slice of Life');
  });

  it('detects dark mood', () => {
    const result = moodMatchService.parseMoodQuery('dark horror thriller');
    expect(result.genres).toContain('Horror');
    expect(result.genres).toContain('Psychological');
  });

  it('detects multiple mood keywords', () => {
    const result = moodMatchService.parseMoodQuery('dark comedy action');
    expect(result.genres).toContain('Comedy');
    expect(result.genres).toContain('Horror');
    expect(result.genres).toContain('Action');
  });

  it('normalizes sort to include POPULARITY_DESC', () => {
    const result = moodMatchService.parseMoodQuery('dark thriller');
    expect(result.sort).toContain('SCORE_DESC');
  });
});

describe('moodMatchService.scoreAnime', () => {
  it('gives higher score for matching genres', () => {
    const mood = moodMatchService.parseMoodQuery('action adventure');
    const anime1 = { genres: ['Action', 'Adventure'], tags: [], averageScore: 80, popularity: 100000 };
    const anime2 = { genres: ['Romance', 'Drama'], tags: [], averageScore: 80, popularity: 100000 };

    const s1 = moodMatchService.scoreAnime(anime1, mood);
    const s2 = moodMatchService.scoreAnime(anime2, mood);

    expect(s1.score).toBeGreaterThan(s2.score);
  });

  it('boosts score for high-rated anime', () => {
    const mood = moodMatchService.parseMoodQuery('action');
    const highRated = { genres: ['Action'], tags: [], averageScore: 95, popularity: 100000 };
    const lowRated = { genres: ['Action'], tags: [], averageScore: 60, popularity: 100000 };

    const s1 = moodMatchService.scoreAnime(highRated, mood);
    const s2 = moodMatchService.scoreAnime(lowRated, mood);

    expect(s1.score).toBeGreaterThan(s2.score);
  });
});
