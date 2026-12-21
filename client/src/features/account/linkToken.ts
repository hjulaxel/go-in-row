/**
 * The token in a link from an e-mail (/verify-email#…, /reset-password#…).
 * It sits after "#", which browsers never send to a server (no logs, no
 * Referer); it is taken off the address bar straight after, so it isn't left
 * in the history or shared by copying the address.
 */
import { useEffect, useState } from 'react';

const readToken = () => {
  const raw = window.location.hash.slice(1);
  return /^[A-Za-z0-9_-]{20,100}$/.test(raw) ? raw : null;
};

export function useLinkToken(): string | null {
  // Read once, without side effects (React may run this twice in development).
  const [token] = useState(readToken);
  useEffect(() => {
    if (window.location.hash) window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
  }, []);
  return token;
}
