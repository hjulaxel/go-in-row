/**
 * Server-synchronised "now" that re-renders the caller every `intervalMs`
 * while `active` (countdowns: first move, claim victory, correspondence).
 */
import { useEffect, useState } from 'react';
import { serverNow } from '../../lib/socket';

export function useServerNow(active: boolean, intervalMs = 1000): number {
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    if (!active) return;
    setNow(serverNow());
    const t = window.setInterval(() => setNow(serverNow()), intervalMs);
    return () => window.clearInterval(t);
  }, [active, intervalMs]);
  return active ? now : serverNow();
}
