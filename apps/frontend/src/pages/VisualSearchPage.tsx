import { useState, useRef } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Upload, Loader2 } from 'lucide-react';
import { api } from '../services/api';
import { Link } from 'react-router-dom';

interface VisualResult {
  animeId: number;
  title: string;
  episode: number;
  timestamp: number;
  similarity: number;
  video?: string;
  image?: string;
}

export default function VisualSearchPage() {
  const [preview, setPreview] = useState<string | null>(null);
  const [results, setResults] = useState<VisualResult[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const mutation = useMutation({
    mutationFn: async (imageBase64: string) => {
      const { data } = await api.post('/api/anime/search/visual', { image: imageBase64 });
      return data.data as VisualResult[];
    },
    onSuccess: (data) => setResults(data),
  });

  const handleFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      setPreview(result);
      // Extract base64 (remove data:image/...;base64, prefix)
      const base64 = result.split(',')[1];
      mutation.mutate(base64);
    };
    reader.readAsDataURL(file);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const file = e.dataTransfer.files[0];
    if (file && file.type.startsWith('image/')) handleFile(file);
  };

  const handlePaste = (e: React.ClipboardEvent) => {
    const item = Array.from(e.clipboardData.items).find((i) => i.type.startsWith('image/'));
    if (item) {
      const file = item.getAsFile();
      if (file) handleFile(file);
    }
  };

  return (
    <div className="kuro-container kuro-page" onPaste={handlePaste}>
      <div className="kuro-page-head">
        <div className="kuro-eyebrow">VISUAL SEARCH</div>
        <h1 className="kuro-page-title">Find Anime by Screenshot</h1>
        <p className="kuro-page-copy">
          Upload a screenshot or paste an image. We'll identify the anime, episode, and timestamp.
        </p>
      </div>

      <div
        onDrop={handleDrop}
        onDragOver={(e) => e.preventDefault()}
        onClick={() => fileInputRef.current?.click()}
        style={{
          border: '2px dashed var(--kuro-border)',
          borderRadius: 12,
          padding: 40,
          textAlign: 'center',
          cursor: 'pointer',
          marginBottom: 24,
          background: 'var(--kuro-bg-secondary)',
        }}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          style={{ display: 'none' }}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) handleFile(file);
          }}
        />
        {preview ? (
          <img src={preview} alt="Preview" style={{ maxWidth: '100%', maxHeight: 300, borderRadius: 8 }} />
        ) : (
          <>
            <Upload size={48} style={{ opacity: 0.3, marginBottom: 12 }} />
            <p className="kuro-page-copy">Drop an image here, click to upload, or paste (Ctrl+V)</p>
          </>
        )}
      </div>

      {mutation.isPending && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, justifyContent: 'center', padding: 24 }}>
          <Loader2 size={24} className="animate-spin" />
          <span>Searching...</span>
        </div>
      )}

      {mutation.isError && (
        <div className="kuro-panel" style={{ padding: 24, textAlign: 'center', marginBottom: 24 }}>
          <p className="kuro-page-copy">Visual search failed. Try a different image.</p>
        </div>
      )}

      {results.length > 0 && (
        <section>
          <div className="kuro-section-head" style={{ marginBottom: 12 }}>
            <span className="kuro-eyebrow">RESULTS</span>
            <h2 className="kuro-section-title">{results.length} matches</h2>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {results.map((r, i) => (
              <div key={i} className="kuro-panel" style={{ padding: 12, display: 'flex', gap: 12, alignItems: 'center' }}>
                {r.image && (
                  <img src={r.image} alt={r.title} style={{ width: 80, height: 60, objectFit: 'cover', borderRadius: 4 }} />
                )}
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 600, fontSize: 14 }}>{r.title}</div>
                  <div style={{ fontSize: 12, opacity: 0.7 }}>
                    Episode {r.episode} · {Math.floor(r.timestamp / 60)}:{String(Math.floor(r.timestamp % 60)).padStart(2, '0')}
                  </div>
                  <div style={{ fontSize: 12, color: r.similarity > 80 ? '#22c55e' : '#f59e0b' }}>
                    {r.similarity}% match
                  </div>
                </div>
                {r.animeId && (
                  <Link to={`/anime/${r.animeId}`} className="kuro-button kuro-button-primary" style={{ fontSize: 12 }}>
                    Watch
                  </Link>
                )}
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
