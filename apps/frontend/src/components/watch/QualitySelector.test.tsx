import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QualitySelector } from './QualitySelector';
import { usePlayerStore } from '../../store/usePlayerStore';

beforeEach(() => {
  // jsdom has no matchMedia; QualitySelector's useIsCompact probes it on mount.
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockReturnValue({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }),
  );
  usePlayerStore.getState().setQuality('720p');
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('QualitySelector', () => {
  it('does not lock the player quality on mount', () => {
    render(<QualitySelector />);

    expect(usePlayerStore.getState().quality).toBe('720p');
  });
});
