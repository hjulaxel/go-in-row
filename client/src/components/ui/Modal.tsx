/**
 * Accessible modal dialog: backdrop click and Escape close it, and keyboard
 * focus stays inside it (Tab / Shift+Tab cycle through its controls).
 *
 *   <Modal open={open} onClose={() => setOpen(false)} title="Create a game">…</Modal>
 */
import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import styles from './Modal.module.css';

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

/** Keyboard-reachable elements inside `root`, in document order. */
function focusables(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.getClientRects().length > 0);
}

export function Modal(props: { open: boolean; onClose: () => void; title?: string; width?: number; children: ReactNode }) {
  const { open, onClose, title, width = 440, children } = props;
  const panel = useRef<HTMLDivElement>(null);
  // Callers often pass an inline onClose; keep it in a ref so re-renders
  // don't re-run the focus effect (which would steal focus from inputs).
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeRef.current();
      const root = panel.current;
      if (e.key !== 'Tab' || !root) return;
      const items = focusables(root);
      const active = document.activeElement;
      if (items.length === 0) {
        e.preventDefault();
        root.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const inside = !!active && root.contains(active);
      if (e.shiftKey && (!inside || active === first || active === root)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (!inside || active === last)) {
        e.preventDefault();
        first.focus();
      }
    };
    // Catch focus that still gets out (radio groups, clicks behind the backdrop).
    const onFocusIn = (e: FocusEvent) => {
      const root = panel.current;
      const target = e.target as Element | null;
      // Leave focus alone inside this panel or another (stacked) modal.
      if (!root || !target || root.contains(target) || target.closest?.('[aria-modal="true"]')) return;
      (focusables(root)[0] ?? root).focus();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('focusin', onFocusIn);
    const prev = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('focusin', onFocusIn);
      prev?.focus?.();
    };
  }, [open]);

  if (!open) return null;
  return createPortal(
    <div className={styles.backdrop} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={panel}
        className={styles.panel}
        style={{ maxWidth: width }}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
      >
        {title && (
          <div className={styles.header}>
            <h2>{title}</h2>
            <button type="button" className={styles.close} onClick={onClose} aria-label="Close">
              ×
            </button>
          </div>
        )}
        <div className={styles.content}>{children}</div>
      </div>
    </div>,
    document.body,
  );
}
