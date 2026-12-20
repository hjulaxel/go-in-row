/**
 * Building blocks of the three "new game" dialogs: time-control picker,
 * casual/rated switch and the Lichess-style colour buttons that submit the
 * form (pick black, random or white to start).
 */
import { useId } from 'react';
import { Link } from 'react-router-dom';
import {
  CORRESPONDENCE_DAYS_CHOICES,
  INCREMENT_SECONDS_CHOICES,
  INITIAL_MINUTES_CHOICES,
  REALTIME_PRESETS,
  SPEED_LABELS,
  speedOf,
  type ColorChoice,
} from '@gir/shared';
import { formatTimeControl, timeControlLabel } from '../../lib/format';
import { toTimeControl, type TcKind, type TcSettings } from './settings';
import styles from './GameSetup.module.css';

const KIND_LABELS: Record<TcKind, string> = {
  realtime: 'Real time',
  correspondence: 'Correspondence',
  unlimited: 'Unlimited',
};

/** Use the first allowed kind when the stored one is not available (e.g. correspondence for a guest). */
export function coerceTc(value: TcSettings, kinds: readonly TcKind[], disabled: Partial<Record<TcKind, string>> = {}): TcSettings {
  if (kinds.includes(value.kind) && !disabled[value.kind]) return value;
  const kind = kinds.find((k) => !disabled[k]) ?? kinds[0];
  return { ...value, kind };
}

export function TimeControlPicker(props: {
  value: TcSettings;
  onChange: (v: TcSettings) => void;
  /** Kinds offered, in display order. */
  kinds: readonly TcKind[];
  /** Kinds shown but not selectable, with the reason (tooltip + hint). */
  disabledKinds?: Partial<Record<TcKind, string>>;
}) {
  const { value, onChange, kinds, disabledKinds = {} } = props;
  const id = useId();
  const set = (patch: Partial<TcSettings>) => onChange({ ...value, ...patch });
  const tc = toTimeControl(value);
  const disabledHints = kinds.map((k) => disabledKinds[k]).filter((x): x is string => !!x);

  return (
    <div className={styles.section}>
      {kinds.length > 1 && (
        <div className={`segmented ${styles.kinds}`} role="group" aria-label="Kind of game">
          {kinds.map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={value.kind === k}
              disabled={!!disabledKinds[k]}
              title={disabledKinds[k]}
              onClick={() => set({ kind: k })}
            >
              {KIND_LABELS[k]}
            </button>
          ))}
        </div>
      )}
      {disabledHints.length > 0 && (
        <p className={styles.hint}>
          <Link to="/signup">{disabledHints[0]}</Link>
        </p>
      )}

      {value.kind === 'realtime' && (
        <>
          <div className={styles.chips} role="group" aria-label="Quick presets">
            {REALTIME_PRESETS.map((p) => {
              const minutes = p.initial / 60;
              const active = value.minutes === minutes && value.increment === p.increment;
              const preset = { kind: 'realtime' as const, initial: p.initial, increment: p.increment };
              return (
                <button
                  key={`${p.initial}+${p.increment}`}
                  type="button"
                  className={styles.chip}
                  aria-pressed={active}
                  onClick={() => set({ minutes, increment: p.increment })}
                >
                  <strong>{formatTimeControl(preset)}</strong>
                  <span>{SPEED_LABELS[speedOf(preset)]}</span>
                </button>
              );
            })}
          </div>
          <div className={styles.selects}>
            <div>
              <label className="form-label" htmlFor={`${id}-min`}>
                Minutes per side
              </label>
              <select
                id={`${id}-min`}
                className="form-control"
                value={value.minutes}
                onChange={(e) => set({ minutes: Number(e.target.value) })}
              >
                {INITIAL_MINUTES_CHOICES.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="form-label" htmlFor={`${id}-inc`}>
                Increment in seconds
              </label>
              <select
                id={`${id}-inc`}
                className="form-control"
                value={value.increment}
                onChange={(e) => set({ increment: Number(e.target.value) })}
              >
                {INCREMENT_SECONDS_CHOICES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <p className={styles.summary}>{timeControlLabel(tc)}</p>
        </>
      )}

      {value.kind === 'correspondence' && (
        <>
          <span className="form-label" id={`${id}-days`}>
            Days per move
          </span>
          <div className={styles.chips} role="group" aria-labelledby={`${id}-days`}>
            {CORRESPONDENCE_DAYS_CHOICES.map((d) => (
              <button key={d} type="button" className={styles.chip} aria-pressed={value.days === d} onClick={() => set({ days: d })}>
                <strong>{d}</strong>
                <span>{d === 1 ? 'day' : 'days'}</span>
              </button>
            ))}
          </div>
          <p className={styles.summary}>
            Each player has {formatTimeControl(tc)} per move. You will be notified when it is your turn.
          </p>
        </>
      )}

      {value.kind === 'unlimited' && (
        <p className={styles.summary}>
          No clock. Take your time — but a game left untouched for 3 days is lost by the player to move.
        </p>
      )}
    </div>
  );
}

/** Casual / Rated switch. Pass `disabledReason` for guests (rated games need an account). */
export function ModePicker(props: { rated: boolean; onChange: (rated: boolean) => void; disabledReason?: string }) {
  const { rated, onChange, disabledReason } = props;
  const id = useId();
  return (
    <div className={styles.section}>
      <div className={styles.inline}>
        <span className={styles.inlineLabel} id={id}>
          Mode
        </span>
        <div className="segmented" role="group" aria-labelledby={id}>
          <button type="button" aria-pressed={!rated || !!disabledReason} onClick={() => onChange(false)}>
            Casual
          </button>
          <button type="button" aria-pressed={rated && !disabledReason} disabled={!!disabledReason} title={disabledReason} onClick={() => onChange(true)}>
            Rated
          </button>
        </div>
      </div>
      {disabledReason && (
        <p className={styles.hint}>
          <Link to="/signup">{disabledReason}</Link>
        </p>
      )}
    </div>
  );
}

const COLOR_LABELS: Record<ColorChoice, { short: string; long: string }> = {
  black: { short: 'Black', long: 'Play black (moves first)' },
  random: { short: 'Random', long: 'Random color' },
  white: { short: 'White', long: 'Play white' },
};

/** Three buttons that choose a colour and submit. `busy` shows a spinner on the chosen one. */
export function ColorButtons(props: { onPick: (c: ColorChoice) => void; busy: ColorChoice | null; disabled?: boolean }) {
  const { onPick, busy, disabled } = props;
  return (
    <div className={styles.colors} role="group" aria-label="Choose your color to start">
      {(['black', 'random', 'white'] as const).map((c) => (
        <button
          key={c}
          type="button"
          className={`${styles.colorBtn} ${c === 'random' ? styles.colorRandom : ''}`}
          aria-label={COLOR_LABELS[c].long}
          title={COLOR_LABELS[c].long}
          disabled={disabled || busy !== null}
          aria-busy={busy === c}
          onClick={() => onPick(c)}
        >
          {busy === c ? <span className={`spinner ${styles.colorSpinner}`} /> : <span className={`stone-icon ${c} ${styles.bigStone}`} aria-hidden="true" />}
          <span className={styles.colorCaption}>{COLOR_LABELS[c].short}</span>
        </button>
      ))}
    </div>
  );
}
