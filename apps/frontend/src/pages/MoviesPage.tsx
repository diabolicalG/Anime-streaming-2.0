import { Link, useNavigate } from 'react-router-dom';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Search as SearchIcon } from 'lucide-react';
import { api } from '../services/api';
import { usePlayerStore } from '../store/usePlayerStore';
import type { StreamSource } from '../types/streaming';

export default function MoviesPage() {
  const navigate = useNavigate();
  const { setSources, selectSource } = usePlayerStore(
    (s) => ({
      setSources: s.setSources,
      selectSource: s.selectSource,
    })
  );

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Array<{
    id: string;
    title: string;
    type: string;
    year?: number;
    image?: string | null;
  }>>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const fetchMovies = useCallback(async (q: string) => {
    if (!q || !q.trim()) {
      setResults([]);
      setError(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const { data } = await api.get<{
        success: boolean;
        data: Array<{
          id: string;
          title: string;
          type: string;
          year?: number;
          image?: string | null;
        }>;
      }>(`/api/moviebox/search?q=${encodeURIComponent(q.trim())}`);
      if (!data.success) throw new Error('Search failed');
      setResults(data.data ?? []);
    } catch (err: any) {
      setError(err?.message ?? 'MovieBox search failed');
      setResults([]);
    } finally {
      setLoading(false);
    }
  }, []);

  const playMovie = async (id: string) => {
    setLoading(true);
    try {
      const { data } = await api.get<{
        success: boolean;
        data: {
          url: string;
          quality: string;
          isM3U8?: boolean;
          headers?: Record<string, string>;
          sourceLabel?: string;
        };
      }>(`/api/moviebox/movie/${id}/stream`);
      if (!data.success || !data.data?.url) throw new Error('No stream URL returned');

      const source: StreamSource = {
        url: data.data.url,
        quality: data.data.quality ?? '1080P',
        isM3U8: data.data.isM3U8 ?? false,
        headers: data.data.headers,
        sourceLabel: data.data.sourceLabel ?? 'MovieBox',
      };
      setSources([source]);
      selectSource(source);
      navigate('/watch/0/1');
    } catch (err: any) {
      setError(err?.message ?? 'Failed to load movie stream');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    inputRef.current?.focus();
    fetchMovies('2024');
  }, [fetchMovies]);

  return (
    <div className="kuro-page">
      <div className="kuro-container kuro-page">
        <div className="kuro-page-head">
          <div>
            <div className="kuro-eyebrow">MOVIEBOX</div>
            <h1 className="kuro-page-title">Movies</h1>
          </div>
        </div>

        {/* Search bar */}
        <div className="kuro-panel" style={{ padding: 20, marginBottom: 20 }}>
          <div style={{ display: 'flex', gap: 10 }}>
            <input
              ref={inputRef}
              type="text"
              placeholder="Search movies (e.g. Inception)"
              value={query}
              onChange={(e) => setQuery((e.target as HTMLInputElement).value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') fetchMovies((e.target as HTMLInputElement).value);
              }}
              className="kuro-field-input"
              style={{ flex: 1, padding: '10px 14px', borderRadius: 10, background: 'rgba(255,255,255,.025)', border: '1px solid var(--kuro-border)', color: '#fff', fontSize: 13 }}
            />
            <button
              type="button"
              disabled={loading || !query.trim()}
              onClick={() => fetchMovies(query)}
              className="kuro-button kuro-button-primary"
              style={{ padding: '0 20px', minHeight: 42 }}
            >
              {loading ? 'Searching…' : 'Search'}
            </button>
          </div>
          <SearchIcon size={16} style={{ position: 'absolute', left: 18, top: '50%', transform: 'translateY(-50%)', color: 'var(--kuro-muted-2)' }} />
        </div>

        {error && (
          <div className="kuro-page-note" style={{ marginBottom: 12, color: '#ffadb0', background: 'rgba(255,173,176,.08)', borderColor: 'rgba(255,173,176,.25)', padding: 12, borderRadius: 10 }}>
            {error}
          </div>
        )}

        {loading && results.length === 0 && (
          <div className="kuro-page-note" style={{ marginBottom: 12, color: 'var(--kuro-muted)', padding: 12, borderRadius: 10 }}>
            Loading movies…
          </div>
        )}

        {results.length > 0 && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 14 }}>
            {results.map((item) => (
              <div
                key={item.id}
                onClick={() => playMovie(item.id)}
                className="kuro-card"
                style={{ cursor: 'pointer', transition: 'transform .18s ease, border-color .18s ease' }}
              >
                <div className="kuro-card-art" style={{ position: 'relative', aspectRatio: '2/3', overflow: 'hidden', background: '#0f1116', borderRadius: 8, marginBottom: 10 }}>
                  {item.image ? (
                    <img src={item.image} alt={item.title} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                  ) : (
                    <div style={{ width: '100%', height: '100%', background: '#171a22', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--kuro-muted)', fontSize: 11 }}>
                      No poster
                    </div>
                  )}
                </div>
                <div className="kuro-card-body" style={{ padding: '10px 12px 10px' }}>
                  <h3 style={{ margin: '0 0 6px 0', color: '#fff', fontSize: 14, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.title}</h3>
                  <p style={{ margin: 0, color: 'var(--kuro-muted-2)', fontSize: 11 }}>
                    {item.type === 'MOVIE' ? 'Movie' : item.type === 'TV' ? 'Series' : item.type}{item.year ? ` · ${item.year}` : ''}
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}

        {results.length === 0 && !loading && !error && query.trim() && (
          <div className="kuro-page-note" style={{ marginBottom: 12, color: 'var(--kuro-muted)', padding: 12, borderRadius: 10 }}>
            No movies found.
          </div>
        )}

        <Link to="/" className="kuro-button kuro-button-primary" style={{ marginTop: 20 }}>
          Back to welcome
        </Link>
      </div>
    </div>
  );
}
