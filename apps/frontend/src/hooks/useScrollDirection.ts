import { useEffect, useState } from 'react';

/**
 * Tracks scroll direction ('up' | 'down') using a passive scroll listener.
 * Useful for auto-hiding the mobile bottom navigation on scroll down and
 * showing it again on scroll up.
 */
export function useScrollDirection(): 'up' | 'down' | undefined {
  const [scrollDirection, setScrollDirection] = useState<'up' | 'down' | undefined>(undefined);

  useEffect(() => {
    let lastScrollY = window.scrollY;
    let ticking = false;

    const updateScrollDir = () => {
      const scrollY = window.scrollY;
      const direction = scrollY > lastScrollY ? 'down' : 'up';
      if (direction !== scrollDirection && Math.abs(scrollY - lastScrollY) > 6) {
        setScrollDirection(direction);
      }
      lastScrollY = scrollY > 0 ? scrollY : 0;
      ticking = false;
    };

    const onScroll = () => {
      if (!ticking) {
        window.requestAnimationFrame(updateScrollDir);
        ticking = true;
      }
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [scrollDirection]);

  return scrollDirection;
}
