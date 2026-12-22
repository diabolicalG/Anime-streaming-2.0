import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Sparkles, Search } from 'lucide-react';
import { api } from '../services/api';
import { AnimeCard } from '../components/ui/AnimeCard';
import type { AniListMedia } from '../types/streaming';

const MOOD_CHIPS = [
  'Uplifting', 'Dark', 'Short & Sweet', 'Binge-worthy', 'Comfort watch',
  'Mind-bending', 'Emotional', 'Action-packed', 'Relaxing', 'Intense',
];

interface MoodResult extends AniListMedia {
  _score: number;
  _reason: string;
}

export default function MoodMatchPage() {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<MoodResult[]>([]);

  const mutation = useMutation({
    mutationFn: async (q: string) => {
      const { data } = await api.post('/api/anime/recommendations/mood', { query: q, limit: 20 });
      return data.data as MoodResult[];
    },
    onSuccess: (data) => setResults(data),
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (query.trim()) mutation.mutate(query.trim());
  };

  const handleChip = (chip: string) => {
    setQuery(chip);
    mutation.mutate(chip);
  };

  return (
    <div className="kuro-container kuro-page">
      <div className="kuro-page-head">
        <div className="kuro-eyebrow">AI MOOD MATCH</div>
        <h1 className="kuro-page-title">What are you in the mood for?</h1>
        <p className="kuro-page-copy">
          Describe your mood or pick a vibe. We'll find anime that matches.
        </p>
      </div>

      <form onSubmit={handleSubmit} style={{ display: 'flex', gap: 8, marginBottom: 24 }}>
        <div style={{ flex: 1, position: 'relative' }}>
          <Search size={18} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', opacity: 0.5 }} />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="e.g. something uplifting but not too long..."
            style={{ width: '100%', padding: '12px 12px 12px 40px', borderRadius: 8, border: '1px solid var(--kuro-border)', background: 'var(--kuro-bg-secondary)', color: 'inherit', fontSize: 14 }}
          />
        </div>
        <button type="submit" className="kuro-button kuro-button-primary" disabled={mutation.isPending}>
          {mutation.isPending ? 'Matching...' : 'Match'}
        </button>
      </form>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 24 }}>
        {MOOD_CHIPS.map((chip) => (
          <button
            key={chip}
            type="button"
            className="kuro-filter"
            onClick={() => handleChip(chip)}
            style={{ cursor: 'pointer' }}
          >
            {chip}
          </button>
        ))}
      </div>

      {mutation.isError && (
        <div className="kuro-panel" style={{ padding: 24, textAlign: 'center', marginBottom: 24 }}>
          <p className="kuro-page-copy">Failed to fetch recommendations. Try again.</p>
        </div>
      )}

      {results.length > 0 && (
        <section>
          <div className="kuro-section-head" style={{ marginBottom: 12 }}>
            <span className="kuro-eyebrow">RESULTS</span>
            <h2 className="kuro-section-title">{results.length} matches</h2>
          </div>
          <div className="kuro-card-grid">
            {results.map((anime) => (
              <div key={anime.id} style={{ position: 'relative' }}>
                <AnimeCard anime={anime} />
                <div style={{ position: 'absolute', top: 8, right: 8, background: 'rgba(99,102,241,0.9)', color: '#fff', fontSize: 11, padding: '2px 6px', borderRadius: 4, fontWeight: 600 }}>
                  {anime._score} pts
                </div>
                <div style={{ fontSize: 11, opacity: 0.6, marginTop: 4, padding: '0 4px' }}>
                  {anime._reason}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {!mutation.isPending && results.length === 0 && !mutation.isError && (
        <div className="kuro-panel" style={{ padding: 40, textAlign: 'center' }}>
          <Sparkles size={48} style={{ opacity: 0.3, marginBottom: 12 }} />
          <p className="kuro-page-copy">Pick a mood or describe what you're feeling.</p>
        </div>
      )}
    </div>
  );
}
