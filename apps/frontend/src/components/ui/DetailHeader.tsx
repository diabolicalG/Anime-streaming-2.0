import type { AniListMedia } from '../../types/streaming';

interface DetailHeaderProps {
  anime: AniListMedia;
}

export function DetailHeader({ anime }: DetailHeaderProps) {
  const title = anime.title.english || anime.title.romaji || anime.title.userPreferred;

  return (
    <div className="kuro-page-head">
      <div className="kuro-eyebrow">NOW SHOWING</div>
      <h1 className="kuro-page-title">{title}</h1>
      <p className="kuro-page-copy">
        {(anime.title.english ? anime.title.romaji : anime.title.native) || ''} · {anime.season ?? '—'}{' '}
        {anime.seasonYear ?? ''} · {anime.format}
      </p>
    </div>
  );
}
