import { anilistService } from './anilist';

export interface TriviaQuestion {
  question: string;
  options: string[];
  correctIndex: number;
  animeId: number;
  animeImage: string;
  difficulty: string;
}

export interface TriviaService {
  generateQuestions: (
    count?: number,
    difficulty?: 'easy' | 'medium' | 'hard'
  ) => Promise<TriviaQuestion[]>;
}

const DIFFICULTY_CONFIG = {
  easy: { perPage: 10, minScore: 60 },
  medium: { perPage: 20, minScore: 70 },
  hard: { perPage: 30, minScore: 80 },
};

export const triviaService: TriviaService = {
  async generateQuestions(count = 10, difficulty = 'medium'): Promise<TriviaQuestion[]> {
    const config = DIFFICULTY_CONFIG[difficulty];
    const result = await anilistService.browse({
      sort: ['POPULARITY_DESC', 'SCORE_DESC'],
      perPage: config.perPage,
      page: 1,
    });

    const media = result.media.filter(
      (m: any) => m.averageScore >= config.minScore && m.studios?.nodes?.length > 0
    );
    const questions: TriviaQuestion[] = [];

    const questionTypes = [
      (anime: any) => ({
        question: `What studio produced "${anime.title.userPreferred ?? anime.title.romaji}"?`,
        options: [anime.studios.nodes[0]?.name ?? 'Unknown', ...generateDistractors(media, 'studio', anime.studios.nodes[0]?.name)],
        correctIndex: 0,
        animeId: anime.id,
        animeImage: anime.coverImage?.large ?? anime.coverImage?.medium,
        difficulty,
      }),
      (anime: any) => ({
        question: `In what year did "${anime.title.userPreferred ?? anime.title.romaji}" air?`,
        options: [String(anime.seasonYear ?? 'Unknown'), ...generateDistractors(media, 'year', String(anime.seasonYear))],
        correctIndex: 0,
        animeId: anime.id,
        animeImage: anime.coverImage?.large ?? anime.coverImage?.medium,
        difficulty,
      }),
      (anime: any) => ({
        question: `What genre is "${anime.title.userPreferred ?? anime.title.romaji}" primarily?`,
        options: [anime.genres?.[0] ?? 'Unknown', ...generateDistractors(media, 'genre', anime.genres?.[0])],
        correctIndex: 0,
        animeId: anime.id,
        animeImage: anime.coverImage?.large ?? anime.coverImage?.medium,
        difficulty,
      }),
    ];

    const shuffledMedia = [...media].sort(() => Math.random() - 0.5);

    for (let i = 0; i < Math.min(count, shuffledMedia.length); i++) {
      const anime = shuffledMedia[i];
      const typeIndex = i % questionTypes.length;
      const q = questionTypes[typeIndex](anime);
      const correct = q.options[q.correctIndex];
      const shuffled = [...q.options].sort(() => Math.random() - 0.5);
      q.correctIndex = shuffled.indexOf(correct);
      q.options = shuffled;
      questions.push(q);
    }

    return questions;
  },
};

function generateDistractors(media: any[], type: string, correct: string): string[] {
  const pool = new Set<string>();
  for (const m of media) {
    let val: string | undefined;
    if (type === 'studio') val = m.studios?.nodes?.[0]?.name;
    else if (type === 'year') val = String(m.seasonYear);
    else if (type === 'genre') val = m.genres?.[0];
    if (val && val !== correct && val !== 'Unknown') pool.add(val);
  }
  const arr = [...pool];
  const result: string[] = [];
  for (let i = 0; i < 3 && i < arr.length; i++) {
    result.push(arr[i]);
  }
  while (result.length < 3) {
    result.push('Unknown');
  }
  return result;
}

export default triviaService;
