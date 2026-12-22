import { anilistService } from './anilist';

// Mood keyword → AniList genre/tag mappings
const MOOD_MAPPINGS: Record<string, { genres: string[]; tags: string[]; sort: string[] }> = {
  uplifting: { genres: ['Comedy', 'Slice of Life'], tags: ['wholesome', 'feel-good'], sort: ['SCORE_DESC', 'POPULARITY_DESC'] },
  dark: { genres: ['Horror', 'Psychological', 'Thriller'], tags: ['dark', 'gore', 'tragedy'], sort: ['SCORE_DESC'] },
  'short & sweet': { genres: ['Comedy', 'Romance'], tags: ['short episodes'], sort: ['POPULARITY_DESC'] },
  'binge-worthy': { genres: ['Action', 'Adventure', 'Fantasy'], tags: ['shounen', 'battle'], sort: ['POPULARITY_DESC'] },
  'comfort watch': { genres: ['Slice of Life', 'Comedy', 'Romance'], tags: ['iyashikei', 'wholesome'], sort: ['SCORE_DESC'] },
  'mind-bending': { genres: ['Psychological', 'Mystery', 'Sci-Fi'], tags: ['mind screw', 'time travel'], sort: ['SCORE_DESC'] },
  emotional: { genres: ['Drama', 'Romance'], tags: ['tragedy', 'tearjerker'], sort: ['SCORE_DESC'] },
  'action-packed': { genres: ['Action', 'Adventure', 'Sports'], tags: ['battle', 'fighting'], sort: ['POPULARITY_DESC'] },
  relaxing: { genres: ['Slice of Life', 'Iyashikei'], tags: ['calm', 'peaceful'], sort: ['SCORE_DESC'] },
  intense: { genres: ['Action', 'Thriller', 'Horror'], tags: ['intense', 'suspense'], sort: ['POPULARITY_DESC'] },
};

const GENRE_KEYWORDS: Record<string, string[]> = {
  Action: ['action', 'fight', 'battle', 'combat'],
  Adventure: ['adventure', 'journey', 'explore', 'quest'],
  Comedy: ['comedy', 'funny', 'humor', 'laugh', 'hilarious'],
  Drama: ['drama', 'emotional', 'serious', 'deep'],
  Fantasy: ['fantasy', 'magic', 'sword', 'wizard', 'dragon'],
  Horror: ['horror', 'scary', 'creepy', 'terrifying'],
  Mystery: ['mystery', 'detective', 'investigation', 'crime'],
  Romance: ['romance', 'love', 'relationship', 'dating'],
  'Sci-Fi': ['sci-fi', 'science fiction', 'space', 'robot', 'cyberpunk'],
  'Slice of Life': ['slice of life', 'daily life', 'school', 'everyday'],
  Sports: ['sports', 'competition', 'tournament', 'athletic'],
  Supernatural: ['supernatural', 'ghost', 'spirit', 'demon', 'paranormal'],
  Thriller: ['thriller', 'suspense', 'tension', 'edge'],
  Mecha: ['mecha', 'robot', 'gundam', 'pilot'],
  Music: ['music', 'idol', 'band', 'singing'],
  Isekai: ['isekai', 'another world', 'reincarnation', 'transported'],
  Psychological: ['psychological', 'mind', 'mental', 'insane'],
  Historical: ['historical', 'period', 'ancient', 'samurai', 'medieval'],
  Military: ['military', 'war', 'army', 'soldier'],
};

function parseMoodQuery(query: string): { genres: string[]; tags: string[]; sort: string[] } {
  const lower = query.toLowerCase();
  const result = { genres: [] as string[], tags: [] as string[], sort: ['POPULARITY_DESC', 'SCORE_DESC'] };

  // Check for direct mood matches
  for (const [mood, mapping] of Object.entries(MOOD_MAPPINGS)) {
    if (lower.includes(mood)) {
      result.genres.push(...mapping.genres);
      result.tags.push(...mapping.tags);
      result.sort = mapping.sort;
    }
  }

  // Check for genre keywords
  for (const [genre, keywords] of Object.entries(GENRE_KEYWORDS)) {
    if (keywords.some((kw) => lower.includes(kw))) {
      if (!result.genres.includes(genre)) {
        result.genres.push(genre);
      }
    }
  }

  // Default if no matches
  if (result.genres.length === 0) {
    result.genres = ['Action', 'Adventure', 'Fantasy'];
  }

  return result;
}

function scoreAnime(anime: any, mood: { genres: string[]; tags: string[] }): { score: number; reason: string } {
  let score = 0;
  const reasons: string[] = [];

  const animeGenres = (anime.genres ?? []).map((g: string) => g.toLowerCase());
  const animeTags = (anime.tags ?? []).map((t: any) => (t.name ?? '').toLowerCase());

  // Genre match: +2 per matching genre
  for (const genre of mood.genres) {
    if (animeGenres.includes(genre.toLowerCase())) {
      score += 2;
      reasons.push(genre);
    }
  }

  // Tag match: +1 per matching tag
  for (const tag of mood.tags) {
    if (animeTags.some((t: string) => t.includes(tag.toLowerCase()))) {
      score += 1;
    }
  }

  // Rating boost: +0.1 per 0.1 rating (max +1)
  if (anime.averageScore) {
    score += Math.min(1, anime.averageScore / 100);
  }

  // Popularity boost: +0.05 per 10k popularity (max +1)
  if (anime.popularity) {
    score += Math.min(1, anime.popularity / 200000);
  }

  const reason = reasons.length > 0
    ? `Matches: ${reasons.join(', ')}`
    : 'Recommended for you';

  return { score: Math.round(score * 10) / 10, reason };
}

export const moodMatchService = {
  parseMoodQuery,
  scoreAnime,

  async getRecommendations(query: string, limit = 20): Promise<any[]> {
    const mood = parseMoodQuery(query);

    try {
      const result = await anilistService.browse({
        genre: mood.genres[0],
        sort: mood.sort,
        perPage: Math.min(limit * 2, 50),
        page: 1,
      });

      const scored = result.media
        .map((anime: any) => {
          const { score, reason } = scoreAnime(anime, mood);
          return { ...anime, _score: score, _reason: reason };
        })
        .sort((a: any, b: any) => b._score - a._score)
        .slice(0, limit);

      return scored;
    } catch (error) {
      console.error('Mood match failed:', error);
      return [];
    }
  },
};
export default moodMatchService;
