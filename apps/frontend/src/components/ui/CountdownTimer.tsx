import { useEffect, useState } from 'react';

interface CountdownTimerProps {
  timeUntilAiring: number;
  label?: string;
}

export function CountdownTimer({ timeUntilAiring, label }: CountdownTimerProps) {
  const [time, setTime] = useState(timeUntilAiring);

  useEffect(() => {
    if (timeUntilAiring <= 0) {
      setTime(0);
      return;
    }

    const interval = setInterval(() => {
      setTime((t) => {
        if (t <= 1) return 0;
        return t - 1;
      });
    }, 1000);

    return () => clearInterval(interval);
  }, [timeUntilAiring]);

  if (time <= 0) {
    return (
      <span className="kuro-countdown kuro-countdown-now">
        {label ? `${label}: ` : ''}Airing now
      </span>
    );
  }

  const hours = Math.floor(time / 3600);
  const minutes = Math.floor((time % 3600) / 60);

  const hoursStr = hours > 0 ? `${hours}h ` : '';
  const minutesStr = minutes > 0 ? `${minutes}m` : '';

  return (
    <span className="kuro-countdown">
      {label ? `${label}: ` : ''}Airs in {hoursStr}{minutesStr}
    </span>
  );
}
