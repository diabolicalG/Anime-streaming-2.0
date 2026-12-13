import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AudioModeToggle } from './AudioModeToggle';

afterEach(() => cleanup());

describe('AudioModeToggle', () => {
  it('renders both SUB and DUB buttons', () => {
    render(<AudioModeToggle audioMode="sub" onSelect={vi.fn()} />);

    expect(screen.getByRole('button', { name: 'SUB' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'DUB' })).toBeTruthy();
  });

  it('marks aria-pressed according to the audioMode prop', () => {
    const { rerender } = render(<AudioModeToggle audioMode="sub" onSelect={vi.fn()} />);

    expect(screen.getByRole('button', { name: 'SUB' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'DUB' }).getAttribute('aria-pressed')).toBe('false');

    rerender(<AudioModeToggle audioMode="dub" onSelect={vi.fn()} />);

    expect(screen.getByRole('button', { name: 'SUB' }).getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByRole('button', { name: 'DUB' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('calls onSelect with dub when DUB is clicked while sub is active', () => {
    const onSelect = vi.fn();
    render(<AudioModeToggle audioMode="sub" onSelect={onSelect} />);

    fireEvent.click(screen.getByRole('button', { name: 'DUB' }));

    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith('dub');
  });

  it('does not call onSelect when the active SUB button is clicked', () => {
    const onSelect = vi.fn();
    render(<AudioModeToggle audioMode="sub" onSelect={onSelect} />);

    fireEvent.click(screen.getByRole('button', { name: 'SUB' }));

    expect(onSelect).not.toHaveBeenCalled();
  });
});
