/**
 * Numbered move list ("1. G7 H8") with inline capture counts, the viewed move
 * highlighted, click-to-view, and first/prev/next/last controls. Keeps the
 * current move scrolled into view (the list scrolls, never the page), also
 * when the list shrinks because a panel appeared below it.
 */
import { memo, useEffect, useMemo, useRef } from 'react';
import type { Position } from '@gir/shared';
import { IconFirst, IconLast, IconNext, IconPrev } from './icons';
import { moveRows, type MoveCell } from './logic';
import styles from './MoveList.module.css';

export const MoveList = memo(function MoveList(props: {
  moves: readonly string[];
  positions: readonly Position[];
  shownPly: number;
  latestPly: number;
  /** Ply of a move still awaiting the server, drawn dimmed. */
  optimisticPly: number | null;
  onSelect(ply: number): void;
  /** The game has ended (changes the empty-list wording). */
  over?: boolean;
  className?: string;
}) {
  const { moves, positions, shownPly, latestPly, optimisticPly, onSelect, over, className } = props;
  const rows = useMemo(() => moveRows(moves, positions), [moves, positions]);
  const listRef = useRef<HTMLOListElement>(null);

  const scrollToCurrent = useRef<() => void>(() => undefined);
  scrollToCurrent.current = () => {
    const list = listRef.current;
    if (!list) return;
    if (shownPly >= latestPly) {
      list.scrollTop = list.scrollHeight;
      return;
    }
    if (shownPly === 0) {
      list.scrollTop = 0;
      return;
    }
    const cur = list.querySelector<HTMLElement>('[aria-current="true"]');
    if (!cur) return;
    const top = cur.offsetTop;
    const bottom = top + cur.offsetHeight;
    if (top < list.scrollTop) list.scrollTop = top - 4;
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight + 4;
  };

  useEffect(() => scrollToCurrent.current(), [shownPly, latestPly, rows.length]);

  // The list shrinks when the result panel or an offer appears below it: keep the current move visible.
  useEffect(() => {
    const list = listRef.current;
    if (!list || typeof ResizeObserver === 'undefined') return;
    let height = list.clientHeight;
    const ro = new ResizeObserver(() => {
      if (list.clientHeight === height) return;
      height = list.clientHeight;
      scrollToCurrent.current();
    });
    ro.observe(list);
    return () => ro.disconnect();
  }, []);

  const cell = (c: MoveCell | null, color: 'Black' | 'White', number: number) => {
    if (!c) return <span className={styles.empty} />;
    const current = c.ply === shownPly;
    return (
      <button
        type="button"
        className={`${styles.move} ${current ? styles.current : ''} ${c.ply === optimisticPly ? styles.pending : ''}`}
        aria-current={current ? 'true' : undefined}
        aria-label={`Move ${number}, ${color} ${c.coord}${c.captured ? `, captured ${c.captured}` : ''}`}
        onClick={() => onSelect(c.ply)}
      >
        {c.coord}
        {c.captured > 0 && <span className={styles.cap}>×{c.captured}</span>}
      </button>
    );
  };

  return (
    <div className={`${styles.wrap} ${className ?? ''}`}>
      <ol ref={listRef} className={styles.list} aria-label="Moves">
        {rows.length === 0 && <li className={styles.none}>{over ? 'No moves were played.' : 'No moves yet. Black plays first.'}</li>}
        {rows.map((r) => (
          <li key={r.number} className={styles.row}>
            <span className={styles.num} aria-hidden="true">
              {r.number}
            </span>
            {cell(r.black, 'Black', r.number)}
            {cell(r.white, 'White', r.number)}
          </li>
        ))}
      </ol>
      <div className={styles.nav} role="group" aria-label="Move navigation">
        <button type="button" onClick={() => onSelect(0)} disabled={shownPly === 0} aria-label="First move" title="First move (Home)">
          <IconFirst />
        </button>
        <button type="button" onClick={() => onSelect(Math.max(0, shownPly - 1))} disabled={shownPly === 0} aria-label="Previous move" title="Previous move (←)">
          <IconPrev />
        </button>
        <button type="button" onClick={() => onSelect(Math.min(latestPly, shownPly + 1))} disabled={shownPly >= latestPly} aria-label="Next move" title="Next move (→)">
          <IconNext />
        </button>
        <button type="button" onClick={() => onSelect(latestPly)} disabled={shownPly >= latestPly} aria-label="Last move" title="Last move (End)">
          <IconLast />
        </button>
      </div>
    </div>
  );
});
