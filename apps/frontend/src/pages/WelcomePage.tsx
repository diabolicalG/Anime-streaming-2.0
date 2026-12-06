import { Link } from 'react-router-dom';

type CatalogueItem = {
  title: string;
  blurb: string;
  to: string;
  disabled: boolean;
};

// Catalogue driving the landing-page cards.
const CATALOGUE: CatalogueItem[] = [
  {
    title: 'Anime',
    blurb: 'Sub and dub anime across every season and genre.',
    to: '/anime',
    disabled: false,
  },
  {
    title: 'Movies',
    blurb: 'Feature films from around the world.',
    to: '/movies',
    disabled: false,
  },
];

export default function WelcomePage() {
  return (
    <div className="kuro-page">
      <div className="kuro-container kuro-welcome">
        <div className="kuro-eyebrow">KURO</div>
        <h1 className="kuro-welcome__title">Welcome</h1>
        <p className="kuro-welcome__subtitle">
          Your home for anime and film. Pick a catalogue to start browsing.
        </p>

        <div className="kuro-welcome__cards">
          {CATALOGUE.map((item) => (
            <Link
              key={item.title}
              to={item.to}
              className="kuro-welcome__card"
            >
              <div className="kuro-welcome__card-body">
                <h2 className="kuro-welcome__card-title">{item.title}</h2>
                <p className="kuro-welcome__card-blurb">{item.blurb}</p>
              </div>
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}
