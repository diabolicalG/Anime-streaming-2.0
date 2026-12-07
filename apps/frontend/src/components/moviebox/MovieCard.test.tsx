import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom/server';
import { MovieCard } from './MovieCard';
import { MovieHero } from './MovieHero';
import type { MovieboxItem } from '../../types/moviebox';

const item = (overrides: Partial<MovieboxItem> = {}): MovieboxItem => ({
  subjectId: '1',
  id: '1',
  title: 'The Odyssey',
  cover: 'https://cdn/x.jpg',
  poster: 'https://cdn/x.jpg',
  score: '8.3',
  releaseTime: '2026',
  subjectType: 1,
  runtime: '2h 52m',
  season: null,
  episode: null,
  description: 'A voyage.',
  actionType: 'movie',
  categoryId: null,
  deepLink: '',
  isPost: false,
  streamUrl: '',
  isCollection: false,
  items: [],
  ...overrides,
});

function render(node: React.ReactElement): string {
  return renderToStaticMarkup(
    <StaticRouter location="/movies">{node}</StaticRouter>
  );
}

describe('MovieCard (SSR)', () => {
  it('links to the correct detail route using the stable subjectId', () => {
    const html = render(<MovieCard item={item({ subjectId: 'abc' })} />);
    expect(html).toContain('href="/movies/abc"');
  });

  it('renders the title, year, runtime and rating', () => {
    const html = render(<MovieCard item={item()} />);
    expect(html).toContain('The Odyssey');
    expect(html).toContain('2026');
    expect(html).toContain('2h 52m');
    expect(html).toContain('8.3');
  });

  it('uses fallback artwork when poster and cover are missing', () => {
    const html = render(<MovieCard item={item({ poster: '', cover: '' })} />);
    expect(html).toContain('data:image/svg+xml');
  });

  it('labels a series distinctly from a movie', () => {
    const movie = render(<MovieCard item={item({ subjectType: 1 })} />);
    const series = render(<MovieCard item={item({ subjectType: 2, actionType: 'series' })} />);
    expect(movie).toContain('>Movie<');
    expect(series).toContain('>Series<');
  });

  it('labels category/collection items as Collection and never as playable', () => {
    const html = render(
      <MovieCard item={item({ actionType: 'category', isCollection: true })} />
    );
    expect(html).toContain('>Collection<');
    expect(html).not.toContain('>Play<');
  });
});

describe('MovieHero (SSR)', () => {
  it('renders a featured banner with a details link', () => {
    const html = render(<MovieHero item={item({ subjectId: 'hero1' })} />);
    expect(html).toContain('kuro-hero');
    expect(html).toContain('href="/movies/hero1"');
    expect(html).toContain('The Odyssey');
  });
});