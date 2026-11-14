import { useEffect } from 'react';

export interface KeyboardShortcutHandlers {
  onPlayPause?: () => void;
  onSeekBackward?: () => void;
  onSeekForward?: () => void;
  onVolumeUp?: () => void;
  onVolumeDown?: () => void;
  onMute?: () => void;
  onFullscreen?: () => void;
  onEscape?: () => void;
  onNextEpisode?: () => void;
  onPrevEpisode?: () => void;
}

export function useKeyboardShortcuts(
  handlers: KeyboardShortcutHandlers,
  enabled = true,
): void {
  useEffect(() => {
    if (!enabled) return;

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName.toLowerCase();
        if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
        if (target.isContentEditable) return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      switch (e.key) {
        case ' ':
        case 'Spacebar':
          e.preventDefault();
          handlers.onPlayPause?.();
          break;
        case 'ArrowLeft':
          if (handlers.onSeekBackward) {
            e.preventDefault();
            handlers.onSeekBackward();
          }
          break;
        case 'ArrowRight':
          if (handlers.onSeekForward) {
            e.preventDefault();
            handlers.onSeekForward();
          }
          break;
        case 'ArrowUp':
          if (handlers.onVolumeUp) {
            e.preventDefault();
            handlers.onVolumeUp();
          }
          break;
        case 'ArrowDown':
          if (handlers.onVolumeDown) {
            e.preventDefault();
            handlers.onVolumeDown();
          }
          break;
        case 'm':
        case 'M':
          handlers.onMute?.();
          break;
        case 'f':
        case 'F':
          handlers.onFullscreen?.();
          break;
        case 'Escape':
          handlers.onEscape?.();
          break;
        case 'n':
        case 'N':
          handlers.onNextEpisode?.();
          break;
        case 'p':
        case 'P':
          handlers.onPrevEpisode?.();
          break;
        default:
          break;
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [handlers, enabled]);
}