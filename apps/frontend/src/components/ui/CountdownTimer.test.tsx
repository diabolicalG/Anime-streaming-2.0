import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { CountdownTimer } from './CountdownTimer';

afterEach(() => cleanup());

describe('CountdownTimer', () => {
  it('formats days, hours, and minutes from an absolute airing time', () => {
    const airingAt = Math.floor(Date.now() / 1000) + (2 * 24 * 3600) + (3 * 3600) + (4 * 60);
    render(<CountdownTimer airingAt={airingAt} label="EP 13" />);
    expect(screen.getByText('EP 13: Airs in 2d 3h 4m')).toBeTruthy();
  });

  it('synchronizes when a new airing time is supplied', () => {
    const first = Math.floor(Date.now() / 1000) + 7200;
    const second = Math.floor(Date.now() / 1000) - 10;
    const { rerender } = render(<CountdownTimer airingAt={first} label="EP 13" />);
    expect(screen.getByText(/Airs in 2h/)).toBeTruthy();

    rerender(<CountdownTimer airingAt={second} label="EP 14" />);
    expect(screen.getByText('EP 14: Airing now')).toBeTruthy();
  });
});
