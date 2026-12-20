/**
 * Vertical evaluation gauge beside the board: Black's share fills from the
 * bottom, White's from the top. Dimmed while it shows a previous position.
 */
import type { EvalView } from './evaluation';
import styles from './Analysis.module.css';

export function EvalBar({ view, stale }: { view: EvalView | null; stale: boolean }) {
  const pct = view ? view.blackShare * 100 : 50;
  return (
    <div
      className={`${styles.evalBar} ${stale ? styles.evalStale : ''}`}
      role="meter"
      aria-label="Evaluation"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(pct)}
      aria-valuetext={view ? view.sentence : 'No evaluation yet'}
      title={view ? `${view.text} — ${view.sentence}` : undefined}
    >
      <div className={styles.evalBlack} style={{ height: `${pct}%` }} />
      <div className={styles.evalTick} />
    </div>
  );
}
