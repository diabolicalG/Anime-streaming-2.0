interface AudioModeToggleProps {
  audioMode: 'sub' | 'dub';
  onSelect: (m: 'sub' | 'dub') => void;
  className?: string;
  disabled?: boolean;
}

export function AudioModeToggle({ audioMode, onSelect, className, disabled }: AudioModeToggleProps) {
  const modes = ['sub', 'dub'] as const;
  return (
    <div
      role="group"
      aria-label="Audio mode"
      className={className ? `kuro-audio-mode-toggle ${className}` : 'kuro-audio-mode-toggle'}
    >
      {modes.map((mode) => {
        const isActive = audioMode === mode;
        return (
          <button
            key={mode}
            type="button"
            aria-pressed={isActive}
            className={isActive ? 'is-active' : undefined}
            disabled={disabled}
            onClick={() => {
              if (isActive) return;
              onSelect(mode);
            }}
          >
            {mode.toUpperCase()}
          </button>
        );
      })}
    </div>
  );
}
