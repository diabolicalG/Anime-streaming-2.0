import { describe, expect, it, vi, beforeEach } from 'vitest';

const { mockBrowse } = vi.hoisted(() => ({
  mockBrowse: vi.fn(),
}));

vi.mock('./anilist', () => ({
  anilistService: {
    browse: mockBrowse,
  },
}));

import { triviaService, type TriviaQuestion } from './trivia';

describe('triviaService.generateQuestions', () => {
  beforeEach(() => {
    mockBrowse.mockReset();
  });

  it('generates the requested number of questions', async () => {
    mockBrowse.mockResolvedValue({
      media: Array.from({ length: 15 }, (_, i) => ({
        id: i + 1,
        title: { romaji: `Anime ${i + 1}`, english: null, userPreferred: `Anime ${i + 1}` },
        studios: { nodes: [{ name: 'Studio ' + ((i % 5) + 1) }] },
        seasons: ['WINTER'],
        seasonYear: 2020 + i,
        genres: ['Action'],
        averageScore: 80,
      })),
      pageInfo: { total: 15 },
    });

    const questions = await triviaService.generateQuestions(5, 'easy');
    expect(questions.length).toBe(5);
  });

  it('questions have required fields', async () => {
    mockBrowse.mockResolvedValue({
      media: Array.from({ length: 5 }, (_, i) => ({
        id: i + 1,
        title: { romaji: `Anime ${i + 1}`, english: null, userPreferred: `Anime ${i + 1}` },
        studios: { nodes: [{ name: 'Test Studio' }] },
        seasons: ['WINTER'],
        seasonYear: 2020,
        genres: ['Action'],
        averageScore: 80,
      })),
      pageInfo: { total: 5 },
    });

    const questions: TriviaQuestion[] = await triviaService.generateQuestions(3, 'medium');
    expect(questions.length).toBe(3);
    questions.forEach((q) => {
      expect(q.question).toBeDefined();
      expect(q.options).toHaveLength(4);
      expect(typeof q.correctIndex).toBe('number');
      expect(q.correctIndex).toBeGreaterThanOrEqual(0);
      expect(q.correctIndex).toBeLessThan(4);
      expect(q.animeId).toBeDefined();
      expect(q.difficulty).toBe('medium');
    });
  });

  it('includes correct answer in options', async () => {
    mockBrowse.mockResolvedValue({
      media: [{
        id: 42,
        title: { romaji: 'Test Anime', english: null, userPreferred: 'Test Anime' },
        studios: { nodes: [{ name: 'Test Studio' }] },
        seasons: ['WINTER'],
        seasonYear: 2020,
        genres: ['Action'],
        averageScore: 80,
      }],
      pageInfo: { total: 1 },
    });

    const questions = await triviaService.generateQuestions(1, 'easy');
    expect(questions.length).toBe(1);
    const q = questions[0];
    expect(q.options[q.correctIndex]).toBeTruthy();
  });
});
