/**
 * Confirmation bar for a pending move (preferences.confirmMoves). Enter and
 * Escape are handled by the game page's keyboard shortcuts; a second click on
 * the same point also confirms.
 */
import { toCoord } from '@gir/shared';
import { IconCheck, IconClose } from './icons';
import styles from './Notices.module.css';

export function ConfirmMove(props: { idx: number; onConfirm(): void; onCancel(): void }) {
  const { idx, onConfirm, onCancel } = props;
  return (
    <div className={`${styles.notice} ${styles.turn}`} role="group" aria-label="Confirm your move">
      <span className={styles.text}>
        Play <strong className={styles.strong}>{toCoord(idx)}</strong>?
      </span>
      <div className={styles.buttons}>
        <button type="button" className="btn btn-primary btn-sm" onClick={onConfirm}>
          <IconCheck /> Confirm
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>
          <IconClose /> Cancel
        </button>
      </div>
      <span className={styles.hint}>
        <kbd>Enter</kbd> to confirm · <kbd>Esc</kbd> to cancel
      </span>
    </div>
  );
}
