/**
 * Pieces of the username field shared by sign-up (/signup) and choosing a
 * name after a first Google/Apple sign-in (/signup/finish).
 */
import { useEffect, useState, type ReactNode } from 'react';
import type { PublicUser } from '@gir/shared';
import { api } from '../../lib/api';
import { useDebouncedValue } from './hooks';
import styles from './Auth.module.css';

export type Availability = 'unknown' | 'checking' | 'available' | 'taken';

/**
 * The line under a field: an error, a success note or help text. Always
 * rendered (fixed height) so messages never shift the form under the pointer.
 */
export function FieldMessage(props: { id: string; error?: string | null; ok?: string | null; children?: ReactNode }) {
  const { id, error, ok, children } = props;
  const cls = error ? styles.msgError : ok ? styles.msgOk : styles.msgHelp;
  return (
    <div id={id} className={`${styles.fieldMsg} ${cls}`} aria-live="polite">
      {error ?? ok ?? children}
    </div>
  );
}

/**
 * Is `name` free? Asks the player search (exact matches come first) after
 * the user paused typing. '' = nothing to check. Errors leave it 'unknown';
 * the server checks again on submit anyway.
 */
export function useUsernameAvailability(name: string): Availability {
  const debounced = useDebouncedValue(name, 400);
  const [result, setResult] = useState<{ name: string; availability: Availability }>({ name: '', availability: 'unknown' });

  useEffect(() => {
    if (!debounced) return;
    let cancelled = false;
    setResult({ name: debounced, availability: 'checking' });
    api
      .get<PublicUser[]>(`/api/users?search=${encodeURIComponent(debounced)}`)
      .then((users) => {
        if (cancelled) return;
        const taken = users.some((u) => u.username.toLowerCase() === debounced.toLowerCase());
        setResult({ name: debounced, availability: taken ? 'taken' : 'available' });
      })
      .catch(() => !cancelled && setResult({ name: debounced, availability: 'unknown' }));
    return () => {
      cancelled = true;
    };
  }, [debounced]);

  if (!name) return 'unknown';
  if (name.toLowerCase() !== result.name.toLowerCase()) return 'unknown';
  return name === debounced || result.availability !== 'checking' ? result.availability : 'unknown';
}
