/**
 * Building blocks of the Settings page: a labelled setting row, an
 * accessible switch, the board-theme picker, the live board preview and the
 * floating "Saved" indicator.
 */
import type { ReactNode } from 'react';
import { BOARD_THEMES, type BoardTheme, type Preferences } from '@gir/shared';
import { Board } from '../../components/board/Board';
import { previewPosition, PREVIEW_SIZE, SWATCH_BOARD, SWATCH_SIZE } from './previewPosition';
import type { SaveStatus } from './usePreferenceSaver';
import styles from './Settings.module.css';

/**
 * One setting: label + help on the left, control on the right. `control`
 * says how the label is tied to the control: 'input' uses <label for>,
 * 'group' renders an id (`${id}-label`) for aria-labelledby.
 */
export function SettingRow(props: { id: string; label: string; help?: ReactNode; control?: 'input' | 'group'; wide?: boolean; children: ReactNode }) {
  const { id, label, help, control = 'input', wide, children } = props;
  return (
    <div className={`${styles.row} ${wide ? styles.rowWide : ''}`}>
      <div className={styles.rowText}>
        {control === 'input' ? (
          <label htmlFor={id} className={styles.rowLabel}>
            {label}
          </label>
        ) : (
          <span id={`${id}-label`} className={styles.rowLabel}>
            {label}
          </span>
        )}
        {help && (
          <div id={`${id}-help`} className={styles.rowHelp}>
            {help}
          </div>
        )}
      </div>
      <div className={styles.control}>{children}</div>
    </div>
  );
}

export function Switch(props: { id: string; checked: boolean; onChange: (on: boolean) => void; disabled?: boolean; describedBy?: string }) {
  return (
    <label className="switch">
      <input
        id={props.id}
        type="checkbox"
        role="switch"
        checked={props.checked}
        disabled={props.disabled}
        aria-describedby={props.describedBy}
        onChange={(e) => props.onChange(e.target.checked)}
      />
      <span aria-hidden="true" />
    </label>
  );
}

const THEME_LABELS: Record<BoardTheme, string> = {
  wood: 'Wood',
  kaya: 'Kaya',
  walnut: 'Walnut',
  sakura: 'Sakura',
  paper: 'Paper',
  diagram: 'Diagram',
  midnight: 'Midnight',
  legacy2020: 'Legacy 2020',
  legacy2021: 'Legacy 2021',
  legacy2023: 'Legacy 2023',
  legacy2026: 'Legacy 2026',
};
const THEMES = BOARD_THEMES.map((value) => ({ value, label: THEME_LABELS[value] }));

/** Radio group of board swatches (native radios: arrow keys work). */
export function ThemePicker(props: { labelledBy: string; value: BoardTheme; onChange: (t: BoardTheme) => void }) {
  return (
    <div role="radiogroup" aria-labelledby={props.labelledBy} className={styles.themes}>
      {THEMES.map((t) => (
        <label key={t.value} className={styles.theme}>
          <input
            type="radio"
            name="board-theme"
            value={t.value}
            checked={props.value === t.value}
            onChange={() => props.onChange(t.value)}
            className={`visually-hidden ${styles.themeInput}`}
          />
          <span className={styles.swatch} aria-hidden="true">
            <Board board={SWATCH_BOARD} size={SWATCH_SIZE} coordinates={false} highlightLastMove={false} theme={t.value} />
          </span>
          <span className={styles.themeName}>{t.label}</span>
        </label>
      ))}
    </div>
  );
}

/** A small game drawn with the current board preferences. */
export function BoardPreview({ prefs }: { prefs: Pick<Preferences, 'boardTheme' | 'coordinates' | 'highlightLastMove'> }) {
  const pos = previewPosition();
  return (
    <figure className={styles.preview}>
      <Board
        board={pos.board}
        size={PREVIEW_SIZE}
        lastMove={pos.lastMove}
        theme={prefs.boardTheme}
        coordinates={prefs.coordinates}
        highlightLastMove={prefs.highlightLastMove}
        ariaLabel="Preview of the board with your settings"
      />
      <figcaption className={styles.previewCaption}>Preview</figcaption>
    </figure>
  );
}

/** Floating "Saving… / Saved / Couldn't save" pill; announced politely. */
export function SaveIndicator({ status }: { status: SaveStatus }) {
  return (
    <div className={styles.saveDock} role="status" aria-live="polite">
      {status.state === 'saving' && <span className={styles.savePill}>Saving…</span>}
      {status.state === 'saved' && <span className={`${styles.savePill} ${styles.saved}`}>✓ Saved</span>}
      {status.state === 'error' && <span className={`${styles.savePill} ${styles.saveError}`}>Couldn’t save: {status.message}</span>}
    </div>
  );
}
