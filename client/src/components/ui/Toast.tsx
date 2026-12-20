/**
 * Toasts (bottom-right). `const toast = useToast(); toast({ title, body, kind, action })`.
 */
import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import styles from './Toast.module.css';

export interface ToastOptions {
  title: string;
  body?: string;
  kind?: 'info' | 'success' | 'error' | 'game';
  /** ms; 0 = sticky until dismissed. Default 5000 (errors 7000). */
  duration?: number;
  actions?: { label: string; onClick: () => void; primary?: boolean }[];
}

interface ToastItem extends ToastOptions {
  id: number;
}

const ToastContext = createContext<(t: ToastOptions) => () => void>(() => () => undefined);
let nextId = 1;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const dismiss = useCallback((id: number) => setItems((xs) => xs.filter((x) => x.id !== id)), []);
  const push = useCallback(
    (t: ToastOptions) => {
      const id = nextId++;
      setItems((xs) => [...xs.slice(-4), { ...t, id }]);
      const duration = t.duration ?? (t.kind === 'error' ? 7000 : 5000);
      if (duration > 0) setTimeout(() => dismiss(id), duration);
      return () => dismiss(id);
    },
    [dismiss],
  );
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className={styles.stack} aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`${styles.toast} ${styles[t.kind ?? 'info']}`} role={t.kind === 'error' ? 'alert' : 'status'}>
            <div className={styles.text}>
              <div className={styles.title}>{t.title}</div>
              {t.body && <div className={styles.body}>{t.body}</div>}
              {t.actions && (
                <div className={styles.actions}>
                  {t.actions.map((a) => (
                    <button
                      key={a.label}
                      type="button"
                      className={`btn btn-sm ${a.primary ? 'btn-primary' : 'btn-ghost'}`}
                      onClick={() => {
                        a.onClick();
                        dismiss(t.id);
                      }}
                    >
                      {a.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <button type="button" className={styles.close} aria-label="Dismiss" onClick={() => dismiss(t.id)}>
              ×
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): (t: ToastOptions) => () => void {
  return useContext(ToastContext);
}
