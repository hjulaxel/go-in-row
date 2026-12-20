/**
 * Username input with live suggestions (GET /api/users?search=…, prefix
 * match). Follows the ARIA combobox pattern: ↑/↓ move through suggestions,
 * Enter picks the highlighted one (otherwise the surrounding form submits),
 * Escape closes the list. Stale responses are ignored and results cached.
 */
import { forwardRef, useEffect, useId, useRef, useState, type InputHTMLAttributes, type KeyboardEvent } from 'react';
import type { PublicUser } from '@gir/shared';
import { FounderBadge } from '../../components/ui/FounderBadge';
import { api } from '../../lib/api';
import { ratingLabel } from '../../lib/format';
import { useDebouncedValue } from './hooks';
import styles from './UserSearch.module.css';

const MIN_CHARS = 2;

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'onSelect'> & {
  value: string;
  onChange: (value: string) => void;
  /** A suggestion was picked (value is already set to its username). */
  onPick?: (user: PublicUser) => void;
  /** Hide some users from the suggestions (yourself, existing friends…). */
  exclude?: (user: PublicUser) => boolean;
};

export const UserSearchInput = forwardRef<HTMLInputElement, Props>(function UserSearchInput(props, ref) {
  const { value, onChange, onPick, exclude, className, onKeyDown, onBlur, onFocus, ...rest } = props;
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [results, setResults] = useState<{ query: string; users: PublicUser[] }>({ query: '', users: [] });
  const cache = useRef(new Map<string, PublicUser[]>());
  const query = value.trim();
  const debounced = useDebouncedValue(query, 200);

  useEffect(() => {
    if (debounced.length < MIN_CHARS) return;
    const key = debounced.toLowerCase();
    const hit = cache.current.get(key);
    if (hit) {
      setResults({ query: debounced, users: hit });
      return;
    }
    let cancelled = false;
    api
      .get<PublicUser[]>(`/api/users?search=${encodeURIComponent(debounced)}`)
      .then((users) => {
        cache.current.set(key, users);
        if (!cancelled) setResults({ query: debounced, users });
      })
      .catch(() => {
        if (!cancelled) setResults({ query: debounced, users: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [debounced]);

  // Only show results that still match what is typed (prefix), minus excluded ones.
  const fresh = query.length >= MIN_CHARS && results.query && query.toLowerCase().startsWith(results.query.toLowerCase());
  const suggestions = fresh
    ? results.users.filter((u) => u.username.toLowerCase().startsWith(query.toLowerCase()) && !(exclude?.(u) ?? false))
    : [];
  const exactOnly = suggestions.length === 1 && suggestions[0].username.toLowerCase() === query.toLowerCase();
  const showList = open && suggestions.length > 0 && !exactOnly;
  const activeIndex = showList && active < suggestions.length ? active : -1;

  const pick = (u: PublicUser) => {
    onChange(u.username);
    setOpen(false);
    setActive(-1);
    onPick?.(u);
  };

  const handleKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!suggestions.length) return;
      e.preventDefault();
      setOpen(true);
      const n = suggestions.length;
      setActive((i) => (e.key === 'ArrowDown' ? (i + 1 + n) % n : i <= 0 ? n - 1 : i - 1));
    } else if (e.key === 'Enter' && activeIndex >= 0) {
      e.preventDefault();
      pick(suggestions[activeIndex]);
    } else if (e.key === 'Escape' && showList) {
      e.preventDefault();
      setOpen(false);
      setActive(-1);
    }
    onKeyDown?.(e);
  };

  return (
    <div className={styles.wrap}>
      <input
        ref={ref}
        {...rest}
        className={`form-control ${className ?? ''}`}
        value={value}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={showList}
        aria-controls={listId}
        aria-activedescendant={activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined}
        autoComplete="off"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onFocus={(e) => {
          setOpen(true);
          onFocus?.(e);
        }}
        onBlur={(e) => {
          setOpen(false);
          setActive(-1);
          onBlur?.(e);
        }}
        onKeyDown={handleKey}
      />
      <ul id={listId} role="listbox" className={styles.list} hidden={!showList} aria-label="Matching players">
        {showList &&
          suggestions.map((u, i) => (
            <li
              key={u.id}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === activeIndex}
              className={`${styles.option} ${i === activeIndex ? styles.active : ''}`}
              // Keep focus in the input so blur doesn't close the list before the click lands.
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setActive(i)}
              onClick={() => pick(u)}
            >
              {u.isBot && <span className="badge badge-bot">Bot</span>}
              <span className={styles.optionName}>{u.username}</span>
              {u.isFounder && <FounderBadge />}
              <span className={styles.optionRating}>{ratingLabel(u)}</span>
            </li>
          ))}
      </ul>
    </div>
  );
});
