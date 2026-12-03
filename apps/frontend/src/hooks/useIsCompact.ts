import { useEffect, useState } from 'react';

/**
 * Returns true when the viewport width is at or below 820px — the breakpoint at
 * which Kuro switches to its compact mobile layout.
 */
export function useIsCompact(): boolean {
  const [isCompact, setIsCompact] = useState<boolean>(false);

  useEffect(() => {
    const mql = window.matchMedia('(max-width: 820px)');
    setIsCompact(mql.matches);
    const handler = (e: MediaQueryListEvent) => setIsCompact(e.matches);
    mql.addEventListener('change', handler);
    return () => mql.removeEventListener('change', handler);
  }, []);

  return isCompact;
}
