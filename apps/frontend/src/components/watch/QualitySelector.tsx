import { useEffect } from 'react';
import { usePlayerStore } from '../../store/usePlayerStore';
import { useShallow } from 'zustand/react/shallow';
import { useIsCompact } from '../../hooks/useIsCompact';

interface QualitySelectorProps {
}

export function QualitySelector({ }: QualitySelectorProps) {
  const { } = usePlayerStore(
    useShallow((state) => ({ quality: state.quality }))
  );
  const setQuality = usePlayerStore((s) => s.setQuality);
  const isCompact = useIsCompact();

  // Lock initial quality to 480p via an effect (not during render) so it does not
  // race hls.js level selection. Manual quality selection is still preserved.
  useEffect(() => {
    setQuality('480p');
  }, [setQuality]);

  return (
    <div className={`quality-selector ${isCompact ? 'quality-selector-compact' : ''}`} role="radiogroup" aria-label="Quality">
      {/* Quality selector is locked to 480p - button hidden */}
    </div>
  );
}