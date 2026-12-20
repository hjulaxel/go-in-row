/**
 * Yes/no confirmation built on Modal (e.g. "Remove alice from your friends?").
 * The confirm button shows progress and the dialog stays open on failure so
 * the error can be shown by the caller (toast).
 *
 * The close handler passed to Modal is kept stable: Modal re-runs its focus
 * effect whenever onClose changes, which would steal focus on every render.
 */
import { useCallback, useRef, type ReactNode } from 'react';
import { Modal } from '../../components/ui/Modal';
import styles from './Account.module.css';

export function ConfirmModal(props: {
  open: boolean;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const { open, title, children, confirmLabel, danger, busy, onConfirm, onClose } = props;
  const latest = useRef({ busy, onClose });
  latest.current = { busy, onClose };
  const close = useCallback(() => {
    if (!latest.current.busy) latest.current.onClose();
  }, []);
  return (
    <Modal open={open} onClose={close} title={title} width={400}>
      <div className="stack">
        <div>{children}</div>
        <div className={styles.modalActions}>
          <button type="button" className="btn btn-ghost" onClick={close} disabled={busy}>
            Cancel
          </button>
          <button type="button" className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`} onClick={onConfirm} disabled={busy}>
            {busy ? 'Working…' : confirmLabel}
          </button>
        </div>
      </div>
    </Modal>
  );
}
