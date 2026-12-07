import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Star, Clock, Calendar, Film, Layers, Lock, Info } from 'lucide-react';
import { movieboxApi } from '../services/moviebox';
import {
  isCollectionLike,
  isSeries,
  type MovieboxDetail,
  type MovieboxItem,
  type MovieboxSeason,
} from '../types/moviebox';
import { MovieArtwork } from '../components/moviebox/MovieArtwork';
import { MovieCard } from '../components/moviebox/MovieCard';
import { MovieGridSkeleton } from '../components/moviebox/MovieSkeleton';
import { MovieEmptyState, MovieErrorState } from '../components/moviebox/MovieStates';

export default function MovieDetailPage() {
  const { subjectId = '' } = useParams<{ subjectId: string }>();

  const detail = useQuery({
    queryKey: ['moviebox', 'detail', subjectId],
    queryFn: () => movieboxApi.detail(subjectId),
    enabled: !!subjectId,
  });

  const series = isSeries(detail.data ?? { subjectType: 0 });

  return (
    <div className="kuro-page">
      <div className="kuro-container kuro-page">
        <Link to="/movies" className="kuro-text-link" style={{ display: 'inline-block', marginBottom: 16 }}>
          ← Back to Movies
        </Link>

        {detail.isLoading ? (
          <MovieGridSkeleton count={6} />
        ) : detail.isError ? (
          <MovieErrorState onRetry={() => detail.refetch()} />
        ) : !detail.data ? (
          <MovieEmptyState message="This title could not be found." />
        ) : (
          <DetailBody detail={detail.data} series={series} />
        )}
      </div>
    </div>
  );
}

function DetailBody({
  detail,
  series,
}: {
  detail: MovieboxDetail;
  series: boolean;
}) {
  const collection = isCollectionLike(detail);
  const hasScore = detail.score && detail.score !== 'N/A';

  return (
    <>
      <div className="kuro-movie-detail-backdrop">
        <MovieArtwork item={detail} eager />
        <div className="kuro-hero-overlay" />
        <div className="kuro-hero-content">
          <div className="kuro-eyebrow">{series ? 'SERIES' : collection ? 'COLLECTION' : 'MOVIE'}</div>
          <h1>{detail.title}</h1>
          <div className="kuro-meta-row">
            {hasScore ? (
              <>
                <span className="kuro-inline-score">
                  <Star size={13} fill="currentColor" /> {detail.score}
                </span>
                <span>•</span>
              </>
            ) : null}
            {detail.releaseTime ? (
              <>
                <span>
                  <Calendar size={12} /> {detail.releaseTime}
                </span>
                <span>•</span>
              </>
            ) : null}
            {detail.runtime ? (
              <>
                <span>
                  <Clock size={12} /> {detail.runtime}
                </span>
                <span>•</span>
              </>
            ) : null}
            {detail.languages.length > 0 ? (
              <span>
                <Layers size={12} /> {detail.languages.length} audio
              </span>
            ) : null}
          </div>
          <div className="kuro-hero-actions">
            <PlaybackUnavailable />
          </div>
        </div>
      </div>

      {detail.description ? (
        <section className="kuro-section">
          <div className="kuro-section-head">
            <div>
              <div className="kuro-eyebrow">SYNOPSIS</div>
              <h2>Overview</h2>
            </div>
          </div>
          <p style={{ color: '#c8ccd5', lineHeight: 1.7, margin: 0 }}>{detail.description}</p>
        </section>
      ) : null}

      {series ? (
        <SeriesEpisodes subjectId={detail.subjectId} />
      ) : null}

      {detail.cast.length > 0 ? (
        <section className="kuro-section">
          <div className="kuro-section-head">
            <div>
              <div className="kuro-eyebrow">CAST</div>
              <h2>Cast &amp; Crew</h2>
            </div>
          </div>
          <div className="kuro-movie-cast-row">
            {detail.cast.map((member, idx) => (
              <div className="kuro-movie-cast-card" key={`${member.name}-${idx}`}>
                <div className="kuro-movie-cast-avatar">
                  {member.avatar ? (
                    <img src={member.avatar} alt={member.name} loading="lazy" onError={(e) => {
                      (e.currentTarget as HTMLImageElement).style.display = 'none';
                    }} />
                  ) : (
                    <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--kuro-muted-2)' }}>
                      <Film size={22} />
                    </div>
                  )}
                </div>
                <div className="kuro-movie-cast-name">{member.name}</div>
                <div className="kuro-movie-cast-role">{member.role}</div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {detail.languages.length > 0 ? (
        <section className="kuro-section">
          <div className="kuro-section-head">
            <div>
              <div className="kuro-eyebrow">AUDIO</div>
              <h2>Languages</h2>
            </div>
          </div>
          <div className="kuro-movie-lang-row">
            {detail.languages.map((lang, idx) => (
              <span className="kuro-chip" key={`${lang.name}-${idx}`}>
                {lang.name}
              </span>
            ))}
          </div>
        </section>
      ) : null}

      {collection && (detail.collectionItems ?? []).length > 0 ? (
        <section className="kuro-section">
          <div className="kuro-section-head">
            <div>
              <div className="kuro-eyebrow">COLLECTION</div>
              <h2>Included Titles</h2>
            </div>
          </div>
          <div className="kuro-card-grid">
            {(detail.collectionItems ?? []).map((item) => (
              <MovieCard key={item.subjectId || item.id} item={item} compact />
            ))}
          </div>
        </section>
      ) : null}
    </>
  );
}

function PlaybackUnavailable() {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
      <button
        type="button"
        className="kuro-button"
        disabled
        style={{ opacity: 0.6, cursor: 'not-allowed' }}
        title="Playback requires an authorized source; no licensed stream is available."
      >
        <Lock size={16} /> Playback unavailable
      </button>
      <button
        type="button"
        className="kuro-button"
        style={{ fontSize: 11, padding: '0 12px' }}
      >
        <Info size={12} /> Learn more
      </button>
    </div>
  );
}

function SeriesEpisodes({ subjectId }: { subjectId: string }) {
  const episodes = useQuery({
    queryKey: ['moviebox', 'episodes', subjectId],
    queryFn: () => movieboxApi.episodes(subjectId),
    enabled: !!subjectId,
  });
  const [activeSeason, setActiveSeason] = useState<number | null>(null);

  if (episodes.isLoading) {
    return (
      <section className="kuro-section">
        <MovieGridSkeleton count={6} />
      </section>
    );
  }

  if (episodes.isError) {
    return (
      <section className="kuro-section">
        <MovieErrorState onRetry={() => episodes.refetch()} />
      </section>
    );
  }

  const seasons = episodes.data?.seasons ?? [];
  if (seasons.length === 0) {
    return (
      <section className="kuro-section">
        <MovieEmptyState message="No episodes available for this series." />
      </section>
    );
  }

  const selected: MovieboxSeason =
    seasons.find((s) => s.seasonNumber === activeSeason) ?? seasons[0];

  return (
    <section className="kuro-section">
      <div className="kuro-section-head">
        <div>
          <div className="kuro-eyebrow">EPISODES</div>
          <h2>Seasons &amp; Episodes</h2>
        </div>
      </div>

      {seasons.length > 1 ? (
        <div className="kuro-movie-season-select">
          {seasons.map((season) => (
            <button
              key={season.seasonNumber}
              type="button"
              className={
                season.seasonNumber === selected.seasonNumber
                  ? 'kuro-chip is-active'
                  : 'kuro-chip'
              }
              onClick={() => setActiveSeason(season.seasonNumber)}
            >
              Season {season.seasonNumber}
            </button>
          ))}
        </div>
      ) : null}

      {selected.episodes.length === 0 ? (
        <MovieEmptyState message="No episodes in this season." />
      ) : (
        <div className="kuro-movie-episode-grid">
          {selected.episodes.map((ep) => (
            <button
              key={ep.id || ep.episodeNumber}
              type="button"
              className="kuro-movie-episode-btn"
              disabled
              style={{ opacity: 0.6, cursor: 'not-allowed' }}
              title="Playback requires an authorized source; no licensed stream is available."
            >
              <span className="kuro-movie-episode-num">Episode {ep.episodeNumber}</span>
              <span className="kuro-movie-episode-title">{ep.title}</span>
              <span className="kuro-movie-episode-status">
                <Lock size={11} /> Unavailable
              </span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

// Type-only import guard to keep MovieboxItem referenced for documentation.
export type { MovieboxItem };