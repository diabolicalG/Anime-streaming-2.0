import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../services/api';

interface ScheduleItem {
  id: number;
  airingAt: number;
  timeUntilAiring: number;
  episode: number;
  media: {
    id: number;
    title: { romaji: string; english: string; userPreferred: string };
    coverImage: { large: string; medium: string };
    format: string;
    status: string;
  };
}

interface ScheduleResponse {
  success: boolean;
  data: {
    schedules: ScheduleItem[];
    pageInfo: { total: number; hasNextPage: boolean };
  };
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function formatDate(d: Date): string {
  return d.toISOString().split('T')[0];
}

function formatTime(ts: number): string {
  const d = new Date(ts * 1000);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function countdown(ts: number): string {
  const diff = ts * 1000 - Date.now();
  if (diff <= 0) return 'Aired';
  const h = Math.floor(diff / 3600000);
  const m = Math.floor((diff % 3600000) / 60000);
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

export default function SchedulePage() {
  const [selectedDate, setSelectedDate] = useState(() => new Date());

  const dateStr = formatDate(selectedDate);

  const { data, isLoading } = useQuery<ScheduleResponse>({
    queryKey: ['schedule', dateStr],
    queryFn: async () => {
      const { data } = await api.get<ScheduleResponse>('/api/anime/schedule', {
        params: { date: dateStr },
      });
      return data;
    },
    staleTime: 5 * 60 * 1000,
  });

  const schedules = data?.data?.schedules ?? [];

  // Generate 7 days
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() + i - 3);
    return d;
  });

  return (
    <div className="kuro-container kuro-page">
      <div className="kuro-page-head">
        <div className="kuro-eyebrow">AIRING SCHEDULE</div>
        <h1 className="kuro-page-title">What's Airing</h1>
        <p className="kuro-page-copy">Browse anime airing each day. Click to watch.</p>
      </div>

      {/* Day selector */}
      <div className="kuro-schedule-days" style={{ display: 'flex', gap: 8, overflowX: 'auto', padding: '12px 0' }}>
        {days.map((d) => {
          const isSelected = formatDate(d) === dateStr;
          return (
            <button
              key={formatDate(d)}
              type="button"
              className={`kuro-schedule-day ${isSelected ? 'is-active' : ''}`}
              onClick={() => setSelectedDate(d)}
              style={{
                minWidth: 60,
                padding: '8px 12px',
                borderRadius: 8,
                border: isSelected ? '2px solid var(--kuro-accent)' : '1px solid var(--kuro-border)',
                background: isSelected ? 'rgba(99,102,241,0.15)' : 'transparent',
                color: isSelected ? 'var(--kuro-accent)' : 'var(--kuro-text)',
                cursor: 'pointer',
                textAlign: 'center',
              }}
            >
              <div style={{ fontSize: 12, opacity: 0.7 }}>{DAYS[d.getDay()]}</div>
              <div style={{ fontSize: 18, fontWeight: 600 }}>{d.getDate()}</div>
            </button>
          );
        })}
      </div>

      {/* Schedule list */}
      {isLoading ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 16 }}>
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="skeleton" style={{ height: 80, borderRadius: 8 }} />
          ))}
        </div>
      ) : schedules.length === 0 ? (
        <div className="kuro-panel" style={{ padding: 40, textAlign: 'center', marginTop: 16 }}>
          <p className="kuro-page-copy">No anime airing on this day.</p>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 16 }}>
          {schedules.map((item) => (
            <Link
              key={item.id}
              to={`/anime/${item.media.id}`}
              className="kuro-schedule-item"
              style={{
                display: 'flex',
                gap: 12,
                padding: 12,
                borderRadius: 8,
                border: '1px solid var(--kuro-border)',
                textDecoration: 'none',
                color: 'inherit',
                alignItems: 'center',
              }}
            >
              <img
                src={item.media.coverImage?.medium ?? item.media.coverImage?.large}
                alt={item.media.title.userPreferred}
                style={{ width: 50, height: 70, objectFit: 'cover', borderRadius: 4 }}
                loading="lazy"
              />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 4 }}>
                  {item.media.title.userPreferred ?? item.media.title.romaji}
                </div>
                <div style={{ fontSize: 12, opacity: 0.7 }}>
                  Episode {item.episode} · {item.media.format?.replace(/_/g, ' ')}
                </div>
                <div style={{ fontSize: 12, opacity: 0.6, marginTop: 4 }}>
                  {formatTime(item.airingAt)} · {countdown(item.airingAt)}
                </div>
              </div>
              <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--kuro-accent)' }}>
                EP {item.episode}
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
