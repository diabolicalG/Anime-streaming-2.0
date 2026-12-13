import { useEffect, useRef, useState } from 'react';

interface CountdownTimerProps {
  /** Unix timestamp in seconds, when supplied by AniList. Preferred over a relative duration. */
  airingAt?: number | null;
  /** Relative seconds remaining. Used only as a fallback when airingAt is unavailable. */
  timeUntilAiring?: number;
  label?: string;
}

export function CountdownTimer({ airingAt, timeUntilAiring, label }: CountdownTimerProps) {
  const fallbackTargetRef = useRef<number | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!airingAt && timeUntilAiring != null) {
      fallbackTargetRef.current = Date.now() + Math.max(0, timeUntilAiring) * 1000;
    }
    setNow(Date.now());
  }, [airingAt, timeUntilAiring]);

  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(interval);
  }, []);

  const target = airingAt ? airingAt * 1000 : fallbackTargetRef.current;
  if (target == null) return null;

  const remainingMs = target - now;
  if (remainingMs <= 0) {
    return (
      <span className="kuro-countdown kuro-countdown-now">
        {label ? `${label}: ` : ''}Airing now
      </span>
    );
  }

  const totalMinutes = Math.ceil(remainingMs / 60_000);
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  const parts = [
    days > 0 ? `${days}d` : '',
    hours > 0 ? `${hours}h` : '',
    minutes > 0 || (days === 0 && hours === 0) ? `${minutes}m` : '',
  ].filter(Boolean);

  return (
    <span className="kuro-countdown">
      {label ? `${label}: ` : ''}Airs in {parts.join(' ')}
    </span>
  );
}
