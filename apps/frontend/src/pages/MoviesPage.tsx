import { Link } from 'react-router-dom';

export default function MoviesPage() {
  return (
    <div className="kuro-page">
      <div className="kuro-container kuro-page">
        <div className="kuro-page-head">
          <div className="kuro-eyebrow">MOVIES</div>
          <h1 className="kuro-page-title">Movies are coming soon</h1>
          <p className="kuro-page-copy">
            The movie catalogue isn't integrated yet. Check back later.
          </p>
        </div>
        <Link to="/" className="kuro-button kuro-button-primary">
          Back to welcome
        </Link>
      </div>
    </div>
  );
}
