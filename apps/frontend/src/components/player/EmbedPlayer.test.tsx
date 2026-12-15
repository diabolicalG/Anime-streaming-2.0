// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { EmbedPlayer } from './EmbedPlayer';
import type { StreamSource } from '../../types/streaming';

const embedSource: StreamSource = {
  url: 'https://embed.wcostream.com/inc/embed/index.php?file=x.flv&pid=1',
  quality: '',
  isM3U8: false,
  isEmbed: true,
  audio: 'dub',
};

afterEach(() => cleanup());

describe('EmbedPlayer', () => {
  it('renders a sandboxed iframe pointing at the embed URL', () => {
    render(<EmbedPlayer source={embedSource} />);

    const frame = screen.getByTitle('Stream embed') as HTMLIFrameElement;
    expect(frame).toBeTruthy();
    expect(frame.getAttribute('src')).toBe(embedSource.url);
    const sandbox = frame.getAttribute('sandbox') ?? '';
    expect(sandbox).toContain('allow-scripts');
    expect(frame.getAttribute('referrerpolicy')).toBe('no-referrer');
    // No media element: embeds never go through the HLS player.
    expect(document.querySelector('video')).toBeNull();
  });
});
