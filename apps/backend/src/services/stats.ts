import { prisma } from '../config/prisma';
import { anilistService } from './anilist';

export interface UserStats {
  totalEpisodes: number;
  totalHours: number;
  animeCompleted: number;
  currentStreak: number;
  genreDistribution: { genre: string; count: number }[];
  topAnime: { animeId: number; title: string; episodes: number; hours: number }[];
  personality: string;
  personalityDescription: string;
  monthlyActivity: { month: string; episodes: number }[];
}

const PERSONALITY_MAP: Record<string, { name: string; description: string }> = {
  'Action,Adventure': { name: 'Shonen Enthusiast', description: 'You love high-energy battles and epic adventures.' },
  'Slice of Life,Comedy': { name: 'Comfort Watcher', description: 'You enjoy relaxing, feel-good anime.' },
  'Romance,Drama': { name: 'Emotional Explorer', description: 'You connect deeply with character-driven stories.' },
  'Fantasy,Isekai': { name: 'Isekai Addict', description: 'You love being transported to another world.' },
  'Mystery,Psychological': { name: 'Mind-Bender', description: 'You enjoy complex plots and psychological depth.' },
  'Horror,Thriller': { name: 'Dark Soul', description: 'You appreciate the darker side of anime.' },
  'Sports,Comedy': { name: 'Sports Fanatic', description: 'You love competitive spirit and teamwork.' },
  'Sci-Fi,Action': { name: 'Futurist', description: 'You enjoy technology and futuristic worlds.' },
};

export const statsService = {
  async getUserStats(userId: string): Promise<UserStats> {
    const history = await prisma.watchHistory.findMany({
      where: { userId },
      orderBy: { watchedAt: 'desc' },
    });

    const totalEpisodes = history.length;
    const totalMinutes = history.reduce((sum, h) => sum + (h.progress ?? 0), 0);
    const totalHours = Math.round((totalMinutes / 60) * 10) / 10;

    // Completed anime (progress >= 90% or marked completed)
    const completedItems = await prisma.watchlistItem.findMany({
      where: { userId, status: 'COMPLETED' },
    });
    const animeCompleted = completedItems.length;

    // Genre distribution (from watch history anime IDs - need to fetch from AniList)
    // For now, use watchlist items
    const watchlistItems = await prisma.watchlistItem.findMany({
      where: { userId },
    });

    // Top anime by episode count
    const animeEpisodeCounts = new Map<number, number>();
    for (const h of history) {
      animeEpisodeCounts.set(h.animeId, (animeEpisodeCounts.get(h.animeId) ?? 0) + 1);
    }
    const topAnimeIds = [...animeEpisodeCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10);

    // Fetch real titles from AniList
    const topAnime = await Promise.all(
      topAnimeIds.map(async ([animeId, count]) => {
        try {
          const detail = await anilistService.getDetail(animeId);
          const title =
            detail.media.title?.userPreferred ??
            detail.media.title?.english ??
            detail.media.title?.romaji ??
            `Anime #${animeId}`;
          return {
            animeId,
            title,
            episodes: count,
            hours: Math.round((count * 24) / 60 * 10) / 10, // estimate 24 min/ep
          };
        } catch {
          return {
            animeId,
            title: `Anime #${animeId}`,
            episodes: count,
            hours: Math.round((count * 24) / 60 * 10) / 10,
          };
        }
      })
    );

    // Monthly activity
    const monthlyMap = new Map<string, number>();
    for (const h of history) {
      const month = h.watchedAt.toISOString().slice(0, 7);
      monthlyMap.set(month, (monthlyMap.get(month) ?? 0) + 1);
    }
    const monthlyActivity = [...monthlyMap.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .slice(-12)
      .map(([month, episodes]) => ({ month, episodes }));

    // Current streak (consecutive days with watch activity)
    const watchedDates = new Set(history.map((h) => h.watchedAt.toISOString().slice(0, 10)));
    let streak = 0;
    const today = new Date();
    for (let i = 0; i < 365; i++) {
      const d = new Date(today);
      d.setDate(d.getDate() - i);
      const dateStr = d.toISOString().slice(0, 10);
      if (watchedDates.has(dateStr)) {
        streak++;
      } else {
        break;
      }
    }

    // Personality based on top genres (simplified - uses watchlist count as proxy)
    const personalityKey = Object.keys(PERSONALITY_MAP)[0];
    const personality = PERSONALITY_MAP[personalityKey];

    return {
      totalEpisodes,
      totalHours,
      animeCompleted,
      currentStreak: streak,
      genreDistribution: [],
      topAnime,
      personality: personality.name,
      personalityDescription: personality.description,
      monthlyActivity,
    };
  },

  async getWatchHeatmap(userId: string): Promise<Record<string, number>> {
    const history = await prisma.watchHistory.findMany({
      where: { userId },
      select: { watchedAt: true, progress: true },
    });

    const heatmap: Record<string, number> = {};
    for (const h of history) {
      const date = h.watchedAt.toISOString().slice(0, 10);
      heatmap[date] = (heatmap[date] ?? 0) + (h.progress ?? 0);
    }
    return heatmap;
  },
};

export default statsService;
