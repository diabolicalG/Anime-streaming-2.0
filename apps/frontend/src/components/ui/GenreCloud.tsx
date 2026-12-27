const GENRES = [
  'Action', 'Adventure', 'Comedy', 'Drama', 'Fantasy', 'Horror', 'Mystery',
  'Romance', 'Sci-Fi', 'Slice of Life', 'Sports', 'Supernatural', 'Thriller',
  'Mecha', 'Music', 'Ecchi', 'Harem', 'Isekai', 'Psychological', 'Historical',
  'Military', 'Police', 'School',
];

interface GenreCloudProps {
  activeGenre?: string;
  onGenreSelect?: (genre: string) => void;
  className?: string;
}

export function GenreCloud({
  activeGenre,
  onGenreSelect,
  className,
}: GenreCloudProps) {
  return (
    <div className={`kuro-chip-row ${className ?? ''}`}>
      {GENRES.map((genre) => (
        <button
          key={genre}
          type="button"
          className={`kuro-chip ${
            activeGenre === genre ? 'is-active' : ''
          }`}
          onClick={() => onGenreSelect?.(genre)}
        >
          {genre}
        </button>
      ))}
    </div>
  );
}
