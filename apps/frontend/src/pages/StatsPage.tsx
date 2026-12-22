import { useQuery } from '@tanstack/react-query';
import { api } from '../services/api';
import { useAuth } from '../hooks/useAuth';

interface UserStats {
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

interface HeatmapData {
  [date: string]: number;
}

export default function StatsPage() {
  const { user } = useAuth();

  const { data: statsData, isLoading: statsLoading } = useQuery<UserStats>({
    queryKey: ['user-stats'],
    queryFn: async () => {
      const { data } = await api.get('/user/stats');
      return data.data;
    },
    enabled: !!user,
  });

  const { data: heatmapData } = useQuery<HeatmapData>({
    queryKey: ['user-heatmap'],
    queryFn: async () => {
      const { data } = await api.get('/user/watch-heatmap');
      return data.data;
    },
    enabled: !!user,
  });

  if (!user) {
    return (
      <div className="kuro-container kuro-page">
        <div className="kuro-panel" style={{ padding: 40, textAlign: 'center' }}>
          <p className="kuro-page-copy">Please log in to view your stats.</p>
        </div>
      </div>
    );
  }

  if (statsLoading) {
    return (
      <div className="kuro-container kuro-page">
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 16 }}>
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="skeleton" style={{ height: 120, borderRadius: 8 }} />
          ))}
        </div>
      </div>
    );
  }

  const stats = statsData;

  return (
    <div className="kuro-container kuro-page">
      <div className="kuro-page-head">
        <div className="kuro-eyebrow">YOUR STATS</div>
        <h1 className="kuro-page-title">Anime Stats Dashboard</h1>
        <p className="kuro-page-copy">Your viewing habits, analyzed.</p>
      </div>

      {/* Summary cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 16, marginBottom: 24 }}>
        <div className="kuro-panel" style={{ padding: 20, textAlign: 'center' }}>
          <div style={{ fontSize: 32, fontWeight: 700, color: 'var(--kuro-accent)' }}>{stats?.totalHours ?? 0}</div>
          <div style={{ fontSize: 12, opacity: 0.7, marginTop: 4 }}>Hours Watched</div>
        </div>
        <div className="kuro-panel" style={{ padding: 20, textAlign: 'center' }}>
          <div style={{ fontSize: 32, fontWeight: 700, color: 'var(--kuro-accent)' }}>{stats?.totalEpisodes ?? 0}</div>
          <div style={{ fontSize: 12, opacity: 0.7, marginTop: 4 }}>Episodes Watched</div>
        </div>
        <div className="kuro-panel" style={{ padding: 20, textAlign: 'center' }}>
          <div style={{ fontSize: 32, fontWeight: 700, color: 'var(--kuro-accent)' }}>{stats?.animeCompleted ?? 0}</div>
          <div style={{ fontSize: 12, opacity: 0.7, marginTop: 4 }}>Anime Completed</div>
        </div>
        <div className="kuro-panel" style={{ padding: 20, textAlign: 'center' }}>
          <div style={{ fontSize: 32, fontWeight: 700, color: '#f59e0b' }}>🔥 {stats?.currentStreak ?? 0}</div>
          <div style={{ fontSize: 12, opacity: 0.7, marginTop: 4 }}>Day Streak</div>
        </div>
      </div>

      {/* Personality card */}
      {stats?.personality && (
        <div className="kuro-panel" style={{ padding: 24, marginBottom: 24, textAlign: 'center', background: 'linear-gradient(135deg, rgba(99,102,241,0.1), rgba(168,85,247,0.1))' }}>
          <div style={{ fontSize: 14, opacity: 0.7, marginBottom: 4 }}>Your Anime Personality</div>
          <div style={{ fontSize: 24, fontWeight: 700, color: 'var(--kuro-accent)', marginBottom: 8 }}>{stats.personality}</div>
          <div style={{ fontSize: 13, opacity: 0.8 }}>{stats.personalityDescription}</div>
        </div>
      )}

      {/* Top Anime */}
      {stats?.topAnime && stats.topAnime.length > 0 && (
        <section className="kuro-section" style={{ marginBottom: 24 }}>
          <div className="kuro-section-head">
            <span className="kuro-eyebrow">TOP 10</span>
            <h2 className="kuro-section-title">Most Watched</h2>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {stats.topAnime.map((anime, i) => (
              <div key={anime.animeId} className="kuro-panel" style={{ padding: 12, display: 'flex', alignItems: 'center', gap: 12 }}>
                <div style={{ fontSize: 18, fontWeight: 700, opacity: 0.3, width: 30, textAlign: 'center' }}>#{i + 1}</div>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 600, fontSize: 14 }}>{anime.title}</div>
                  <div style={{ fontSize: 12, opacity: 0.6 }}>{anime.episodes} episodes · ~{anime.hours}h</div>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Monthly Activity */}
      {stats?.monthlyActivity && stats.monthlyActivity.length > 0 && (
        <section className="kuro-section" style={{ marginBottom: 24 }}>
          <div className="kuro-section-head">
            <span className="kuro-eyebrow">ACTIVITY</span>
            <h2 className="kuro-section-title">Monthly Activity</h2>
          </div>
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 4, height: 120, padding: '0 8px' }}>
            {stats.monthlyActivity.map((m) => {
              const maxEp = Math.max(...stats.monthlyActivity.map((x) => x.episodes), 1);
              const height = (m.episodes / maxEp) * 100;
              return (
                <div key={m.month} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
                  <div style={{ width: '100%', height: `${height}%`, minHeight: 4, background: 'var(--kuro-accent)', borderRadius: 2, opacity: 0.8 }} />
                  <div style={{ fontSize: 9, opacity: 0.5, transform: 'rotate(-45deg)', whiteSpace: 'nowrap' }}>
                    {m.month.slice(5)}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Watch Heatmap */}
      {heatmapData && (
        <section className="kuro-section">
          <div className="kuro-section-head">
            <span className="kuro-eyebrow">HEATMAP</span>
            <h2 className="kuro-section-title">Watch History Heatmap</h2>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(53, 1fr)', gap: 2, maxWidth: '100%', overflowX: 'auto' }}>
            {Array.from({ length: 365 }).map((_, i) => {
              const d = new Date();
              d.setDate(d.getDate() - (364 - i));
              const dateStr = d.toISOString().slice(0, 10);
              const minutes = heatmapData[dateStr] ?? 0;
              const intensity = minutes > 0 ? Math.min(1, minutes / 60) : 0;
              return (
                <div
                  key={dateStr}
                  title={`${dateStr}: ${minutes} min`}
                  style={{
                    width: 10,
                    height: 10,
                    borderRadius: 2,
                    background: intensity > 0
                      ? `rgba(99, 102, 241, ${0.2 + intensity * 0.8})`
                      : 'rgba(255,255,255,0.05)',
                  }}
                />
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
