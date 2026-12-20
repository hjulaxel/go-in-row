/**
 * Keyboard alternative to clicking the board: type a coordinate ("K10") and
 * press Enter. Used by the analysis board and the tutorial exercises.
 */
import { useId, useState, type FormEvent } from 'react';
import { COLUMN_LETTERS, fromCoord } from '@gir/shared';
import styles from './MoveInput.module.css';

export function MoveInput(props: {
  size: number;
  /** Called with a valid board index; return an error message to show, or nothing. */
  onMove: (idx: number) => string | void;
  disabled?: boolean;
  label?: string;
}) {
  const { size, onMove, disabled, label = 'Type a move' } = props;
  const id = useId();
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const text = value.trim();
    if (!text) return;
    const idx = fromCoord(text, size);
    if (idx === null) {
      setError(`“${text}” is not a point on this board (columns A–${lastColumn(size)}, no I; rows 1–${size}).`);
      return;
    }
    const err = onMove(idx);
    if (err) setError(err);
    else {
      setError(null);
      setValue('');
    }
  };

  return (
    <form className={styles.form} onSubmit={submit}>
      <label htmlFor={id} className="visually-hidden">
        {label}
      </label>
      <input
        id={id}
        className={`form-control ${styles.input}`}
        value={value}
        onChange={(e) => {
          setValue(e.target.value);
          if (error) setError(null);
        }}
        placeholder={`${label} (e.g. ${size >= 13 ? 'G7' : 'E5'})`}
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        maxLength={4}
        disabled={disabled}
        aria-invalid={!!error}
        aria-describedby={error ? `${id}-err` : undefined}
      />
      <button type="submit" className="btn btn-sm btn-ghost" disabled={disabled || !value.trim()}>
        Play
      </button>
      {error && (
        <div id={`${id}-err`} className={`form-error ${styles.error}`} role="alert">
          {error}
        </div>
      )}
    </form>
  );
}

function lastColumn(size: number): string {
  return COLUMN_LETTERS[size - 1] ?? COLUMN_LETTERS[COLUMN_LETTERS.length - 1];
}
