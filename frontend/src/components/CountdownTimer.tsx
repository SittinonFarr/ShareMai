import { useEffect, useRef, useState } from 'react';

interface CountdownTimerProps {
  expiresAt: string;
  onExpire?: () => void;
}

function getRemainingSeconds(expiresAt: string): number {
  const diffMs = new Date(expiresAt).getTime() - Date.now();
  return Math.max(0, Math.ceil(diffMs / 1000));
}

function formatMmSs(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function CountdownTimer({ expiresAt, onExpire }: CountdownTimerProps) {
  const [remaining, setRemaining] = useState(() =>
    getRemainingSeconds(expiresAt),
  );
  const expiredRef = useRef(false);

  useEffect(() => {
    expiredRef.current = false;
    const tick = () => {
      const next = getRemainingSeconds(expiresAt);
      setRemaining(next);
      if (next === 0 && !expiredRef.current) {
        expiredRef.current = true;
        onExpire?.();
      }
    };

    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [expiresAt, onExpire]);

  const isExpired = remaining === 0;
  const isUrgent = remaining > 0 && remaining <= 30;

  return (
    <span
      className={`countdown-timer${isExpired ? ' expired' : isUrgent ? ' urgent' : ''}`}
      aria-live="polite"
    >
      {formatMmSs(remaining)}
    </span>
  );
}
