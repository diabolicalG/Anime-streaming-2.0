import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { EpisodeGrid } from './EpisodeGrid';

afterEach(() => cleanup());

describe('EpisodeGrid', () => {
  it('uses the supplied episode count and reports selection', () => {
    const onSelect = vi.fn();
    render(
      <EpisodeGrid
        totalEpisodes={24}
        selectedEpisode={1}
        handleEpisodeSelect={onSelect}
        chunks={[{ start: 1, end: 24 }]}
        chunkIndex={0}
        setChunkIndex={vi.fn()}
        epSearch=""
        setEpSearch={vi.fn()}
      />,
    );

    expect(screen.getByText('EP 24')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'EP 12' }));
    expect(onSelect).toHaveBeenCalledWith(12);
  });

  it('opens subtitle and audio selectors', () => {
    const onOpenSubtitles = vi.fn();
    const onOpenAudio = vi.fn();
    render(
      <EpisodeGrid
        totalEpisodes={12}
        selectedEpisode={1}
        handleEpisodeSelect={vi.fn()}
        chunks={[{ start: 1, end: 12 }]}
        chunkIndex={0}
        setChunkIndex={vi.fn()}
        epSearch=""
        setEpSearch={vi.fn()}
        currentSubtitleLabel="English"
        audioMode="dub"
        onOpenSubtitles={onOpenSubtitles}
        onOpenAudio={onOpenAudio}
      />,
    );

    fireEvent.click(screen.getByText('Subs').closest('button')!);
    fireEvent.click(screen.getByText('Audio').closest('button')!);
    expect(onOpenSubtitles).toHaveBeenCalledOnce();
    expect(onOpenAudio).toHaveBeenCalledOnce();
  });
});
