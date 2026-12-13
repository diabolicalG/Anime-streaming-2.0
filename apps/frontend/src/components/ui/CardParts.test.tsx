import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { CardArt, CardBadge, CardScore, CARD_IMAGE_PLACEHOLDER } from './CardParts';

afterEach(() => cleanup());

describe('CardParts', () => {
  it('does not duplicate badge or score wrappers', () => {
    const { container } = render(
      <CardArt
        src="https://cdn.example/cover.jpg"
        alt="Example"
        badge={<CardBadge>TV</CardBadge>}
        score={<CardScore>8.5</CardScore>}
      />,
    );

    expect(container.querySelectorAll('.kuro-card-badge')).toHaveLength(1);
    expect(container.querySelectorAll('.kuro-card-score')).toHaveLength(1);
  });

  it('falls back when artwork fails to load', () => {
    const { container } = render(
      <CardArt src="https://cdn.example/missing.jpg" alt="Example" />,
    );
    const image = container.querySelector('img')!;
    fireEvent.error(image);
    expect(image.getAttribute('src')).toBe(CARD_IMAGE_PLACEHOLDER);
  });

  it('uses the placeholder when artwork is missing', () => {
    const { container } = render(<CardArt alt="Example" />);
    expect(container.querySelector('img')?.getAttribute('src')).toBe(CARD_IMAGE_PLACEHOLDER);
  });
});
