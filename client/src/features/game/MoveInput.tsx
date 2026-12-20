/**
 * Keyboard move entry ("K10" + Enter) — an accessible alternative to clicking
 * the board. With move confirmation on, the first Enter places the pending
 * stone and a second Enter confirms it. During the opponent's turn in a
 * real-time game (`premove`), a typed move becomes the premove.
 */
import { useId, useState, type FormEvent } from 'react';
import { fromCoord } from '@gir/shared';
import styles from './MoveInput.module.css';

/** What the page did with a submitted point. */
export type MoveAttempt = 'played' | 'pending' | 'premoved' | 'rejected';

export function MoveInput(props: { enabled: boolean; premove?: boolean; onMove(idx: number): MoveAttempt; className?: string }) {
  const { enabled, premove = false, onMove, className } = props;
  const id = useId();
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const t = text.trim();
    if (!t) return;
    const idx = fromCoord(t);
    if (idx === null) {
      setError('Type a column A–N (there is no I) and a row 1–13, e.g. K10.');
      return;
    }
    setError(null);
    const r = onMove(idx);
    if (r === 'played' || r === 'premoved') setText('');
  };

  return (
    <form className={`${styles.form} ${className ?? ''}`} onSubmit={onSubmit}>
      <label htmlFor={id} className="visually-hidden">
        Type a move
      </label>
      <input
        id={id}
        className={`form-control ${styles.input}`}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          if (error) setError(null);
        }}
        placeholder={!enabled ? 'Waiting for your turn' : premove ? 'Premove (e.g. K10)' : 'Type a move (e.g. K10)'}
        disabled={!enabled}
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        maxLength={4}
        enterKeyHint="go"
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-err` : undefined}
      />
      {error && (
        <span id={`${id}-err`} className={styles.error} role="alert">
          {error}
        </span>
      )}
    </form>
  );
}
