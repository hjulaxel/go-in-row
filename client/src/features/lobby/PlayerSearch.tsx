/**
 * Username input with autocomplete (ARIA combobox), backed by
 * GET /api/users?search=. Typing keeps the raw text; picking a suggestion
 * also reports the matching PublicUser (so callers know e.g. it is a bot).
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import type { PublicUser } from '@gir/shared';
import { UserLink } from '../../components/ui/UserLink';
import { api } from '../../lib/api';
import styles from './PlayerSearch.module.css';

const DEBOUNCE_MS = 180;

export function PlayerSearch(props: {
  value: string;
  onChange: (text: string, user: PublicUser | null) => void;
  /** Hide this user id from suggestions (yourself). */
  excludeId?: string;
  label: string;
  placeholder?: string;
  autoFocus?: boolean;
}) {
  const { value, onChange, excludeId, label, placeholder, autoFocus } = props;
  const id = useId();
  const [results, setResults] = useState<PublicUser[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const requestSeq = useRef(0);
  const skipNextSearch = useRef(false);
  const input = useRef<HTMLInputElement>(null);

  // Focus after the surrounding modal has focused its panel (parent effects run after ours).
  useEffect(() => {
    if (!autoFocus) return;
    const t = window.setTimeout(() => input.current?.focus(), 0);
    return () => window.clearTimeout(t);
  }, [autoFocus]);

  useEffect(() => {
    if (skipNextSearch.current) {
      skipNextSearch.current = false;
      return;
    }
    const q = value.trim();
    if (q.length < 2) {
      setResults([]);
      setOpen(false);
      return;
    }
    const seq = ++requestSeq.current;
    const timer = window.setTimeout(async () => {
      try {
        const users = await api.get<PublicUser[]>(`/api/users?search=${encodeURIComponent(q)}`);
        if (seq !== requestSeq.current) return; // a newer query is in flight
        const list = users.filter((u) => u.id !== excludeId && !u.isGuest);
        setResults(list);
        setActive(-1);
        setOpen(list.length > 0 && document.activeElement === input.current);
        // An exact match typed by hand counts as picked (case-insensitive usernames).
        const exact = list.find((u) => u.username.toLowerCase() === q.toLowerCase());
        if (exact) onChange(value, exact);
      } catch {
        if (seq === requestSeq.current) {
          setResults([]);
          setOpen(false);
        }
      }
    }, DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
    // onChange is intentionally not a dependency: only the text drives searches.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, excludeId]);

  const pick = (u: PublicUser) => {
    skipNextSearch.current = true;
    requestSeq.current++;
    onChange(u.username, u);
    setOpen(false);
    setResults([]);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (!open || results.length === 0) {
      if (e.key === 'ArrowDown' && results.length > 0) setOpen(true);
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => (a + 1) % results.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => (a <= 0 ? results.length - 1 : a - 1));
    } else if (e.key === 'Enter' && active >= 0) {
      e.preventDefault();
      pick(results[active]);
    } else if (e.key === 'Escape') {
      // Close the list without closing the surrounding dialog.
      e.stopPropagation();
      e.nativeEvent.stopImmediatePropagation();
      setOpen(false);
    }
  };

  const listId = `${id}-list`;
  return (
    <div className={styles.wrap}>
      <label className="form-label" htmlFor={`${id}-input`}>
        {label}
      </label>
      <input
        ref={input}
        id={`${id}-input`}
        className="form-control"
        type="text"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open && active >= 0 ? `${id}-opt-${active}` : undefined}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        maxLength={20}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value, null)}
        onKeyDown={onKeyDown}
        onFocus={() => results.length > 0 && setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 120)}
      />
      {open && (
        <ul id={listId} role="listbox" className={styles.list} aria-label="Matching players">
          {results.map((u, i) => (
            <li
              key={u.id}
              id={`${id}-opt-${i}`}
              role="option"
              aria-selected={i === active}
              className={i === active ? styles.active : undefined}
              onMouseDown={(e) => {
                e.preventDefault(); // keep focus in the input
                pick(u);
              }}
              onMouseEnter={() => setActive(i)}
            >
              <UserLink user={u} rating plain avatar={20} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
