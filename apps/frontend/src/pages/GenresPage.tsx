const GENRES = [
  'Action', 'Adventure', 'Comedy', 'Drama', 'Fantasy', 'Horror', 'Mystery',
  'Romance', 'Sci-Fi', 'Slice of Life', 'Sports', 'Supernatural', 'Thriller',
  'Mecha', 'Music', 'Ecchi', 'Harem', 'Isekai', 'Psychological', 'Historical',
  'Military', 'Police', 'School',
];

export default function GenresPage() {
  return (
    <div className="kuro-container kuro-page">
      <div className="kuro-page-head">
        <div className="kuro-eyebrow">BROWSE BY GENRE</div>
        <h1 className="kuro-page-title">Genres</h1>
        <p className="kuro-page-copy">
          Explore anime by genre. Click any genre to view titles in that category.
        </p>
      </div>

      <div className="kuro-page-container" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: 12 }}>
        {GENRES.map((genre) => (
          <a
            key={genre}
            href={`/browse?genre=${encodeURIComponent(genre)}`}
            className="kuro-chip kuro-chip--genre"
            style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: 14, textDecoration: 'none', background: 'var(--kuro-surface-2)', border: '1px solid var(--kuro-border)', color: 'var(--kuro-text)', fontSize: 13, fontWeight: 600 }}
          >
            {genre}
          </a>
        ))}
      </div>
    </div>
  );
}
