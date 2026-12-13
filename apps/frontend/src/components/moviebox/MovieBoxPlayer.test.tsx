import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MovieBoxPlayer } from './MovieBoxPlayer';

vi.mock('../player/useHls', () => ({
  useHls: vi.fn(() => ({ error: null })),
}));

afterEach(() => cleanup());

describe('MovieBoxPlayer', () => {
  it('assigns a direct media URL to the video element', () => {
    const { container } = render(
      <MovieBoxPlayer streamUrl="https://cdn.example/movie.mp4" title="Example" />,
    );

    expect(container.querySelector('video')?.getAttribute('src')).toBe(
      'https://cdn.example/movie.mp4',
    );
  });

  it('updates elapsed time from media events', () => {
    const { container } = render(
      <MovieBoxPlayer streamUrl="https://cdn.example/movie.mp4" title="Example" />,
    );
    const video = container.querySelector('video') as HTMLVideoElement;

    Object.defineProperty(video, 'duration', { configurable: true, value: 120 });
    Object.defineProperty(video, 'currentTime', {
      configurable: true,
      writable: true,
      value: 60,
    });

    fireEvent.loadedMetadata(video);
    fireEvent.timeUpdate(video);

    expect(screen.getByText('1:00')).toBeTruthy();
    expect(container.querySelectorAll('input[type="range"]')[0]).toHaveProperty('value', '50');
  });

  it('does not render the central play button when no stream is available', () => {
    render(<MovieBoxPlayer streamUrl={null} title="Example" />);

    expect(screen.queryByTestId('central-play-button')).toBeNull();
    expect(screen.getByText('No stream available for this title.')).toBeTruthy();
  });
});
