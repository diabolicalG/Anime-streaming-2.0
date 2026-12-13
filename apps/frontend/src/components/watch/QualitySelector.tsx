import { useIsCompact } from '../../hooks/useIsCompact';

interface QualitySelectorProps {
}

export function QualitySelector({ }: QualitySelectorProps) {
  const isCompact = useIsCompact();

  return (
    <div className={`quality-selector ${isCompact ? 'quality-selector-compact' : ''}`} role="radiogroup" aria-label="Quality">
      {/* Quality is managed by the player (ABR) / VideoPlayer menu; no mount-time lock here. */}
    </div>
  );
}
