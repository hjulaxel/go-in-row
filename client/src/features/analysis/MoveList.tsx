/**
 * Lichess-style move list: the main line in two columns (Black, White), with
 * variations shown inline in an indented block after the move they replace,
 * and nested variations in parentheses. Click a move to go there;
 * right-click (or long-press) for promote/delete.
 */
import { memo, useLayoutEffect, useRef, type MouseEvent, type ReactNode } from 'react';
import { toCoord, type Color } from '@gir/shared';
import { KIND_LABELS, type Glyph, type MoveKind } from './review';
import { moveLabel, moveNumbering, pathKey, type Path, type TreeNode } from './tree';
import styles from './Analysis.module.css';
import reviewStyles from './Review.module.css';

/** A game review's mark on a move. */
export interface MoveMark {
  glyph: Glyph;
  kind: MoveKind;
}

export interface MoveListProps {
  root: TreeNode;
  current: Path;
  onSelect: (path: Path) => void;
  onMenu: (path: Path, at: { x: number; y: number }) => void;
  /** Shown after the last main-line move (e.g. "1–0 · Black wins with five in a row"). */
  result: string | null;
  /** Review marks by pathKey of the move's node. */
  marks?: ReadonlyMap<string, MoveMark>;
}

export const MoveList = memo(function MoveList({ root, current, onSelect, onMenu, result, marks }: MoveListProps) {
  const ref = useRef<HTMLDivElement>(null);
  const currentKey = pathKey(current);
  const rootToMove = root.position.toMove;

  // Keep the current move visible without scrolling the whole page.
  useLayoutEffect(() => {
    const box = ref.current;
    const el = box?.querySelector<HTMLElement>('[data-active="true"]');
    if (!box) return;
    if (!el) {
      if (!current.length) box.scrollTop = 0;
      return;
    }
    const top = el.offsetTop;
    const bottom = top + el.offsetHeight;
    if (top < box.scrollTop + 4) box.scrollTop = Math.max(0, top - 24);
    else if (bottom > box.scrollTop + box.clientHeight - 4) box.scrollTop = bottom - box.clientHeight + 24;
  }, [currentKey, current.length]);

  const moveButton = (node: TreeNode, path: Path, label: string, cls: string, variation: boolean) => {
    const key = pathKey(path);
    const active = key === currentKey;
    const { number, color } = moveNumbering(node.position.ply, rootToMove);
    const mark = marks?.get(key);
    const tagged = mark && (mark.kind === 'missedWin' || mark.kind === 'allowedFive');
    return (
      <button
        key={key}
        type="button"
        className={`${cls} ${active ? styles.moveActive : ''}`}
        data-active={active ? 'true' : undefined}
        aria-current={active ? 'true' : undefined}
        aria-label={`${variation ? 'Variation, ' : ''}move ${number}, ${colorName(color)} ${toCoord(node.move!, node.position.size)}${mark ? `, ${KIND_LABELS[mark.kind].one.toLowerCase()}` : ''}`}
        tabIndex={-1}
        onClick={() => onSelect(path)}
        onContextMenu={(e: MouseEvent) => {
          e.preventDefault();
          onMenu(path, { x: e.clientX, y: e.clientY });
        }}
      >
        {label}
        {mark && (
          <span className={reviewStyles[mark.kind]} aria-hidden="true">
            <span className={reviewStyles.moveGlyph}>{mark.glyph}</span>
            {tagged && <span className={reviewStyles.moveTag}>{KIND_LABELS[mark.kind].one.toLowerCase()}</span>}
          </span>
        )}
      </button>
    );
  };

  /** Inline rendering of a variation starting at `start` (which sits at `startPath`). */
  const inlineLine = (start: TreeNode, startPath: Path): ReactNode[] => {
    const out: ReactNode[] = [moveButton(start, startPath, moveLabel(start, rootToMove, true), styles.inlineMove, true)];
    let node = start;
    let path = startPath;
    let forceNumber = false;
    while (node.children.length) {
      const next = node.children[0];
      const nextPath = [...path, next.move!];
      out.push(moveButton(next, nextPath, moveLabel(next, rootToMove, forceNumber), styles.inlineMove, true));
      forceNumber = false;
      for (const alt of node.children.slice(1)) {
        const altPath = [...path, alt.move!];
        out.push(
          <span key={`p${pathKey(altPath)}`} className={styles.paren}>
            {inlineLine(alt, altPath)}
          </span>,
        );
        forceNumber = true;
      }
      node = next;
      path = nextPath;
    }
    return out;
  };

  const cells: ReactNode[] = [];
  let node = root;
  let path: Path = [];
  let needIndex = true;
  while (node.children.length) {
    const child = node.children[0];
    const childPath = [...path, child.move!];
    const { number, color } = moveNumbering(child.position.ply, rootToMove);
    if (color === 'black') cells.push(<span key={`i${pathKey(childPath)}`} className={styles.index}>{number}</span>);
    else if (needIndex) {
      cells.push(<span key={`i${pathKey(childPath)}`} className={styles.index}>{number}</span>);
      cells.push(<span key={`f${pathKey(childPath)}`} className={styles.filler}>…</span>);
    }
    cells.push(moveButton(child, childPath, toCoord(child.move!, child.position.size), styles.move, false));
    needIndex = false;

    const variations = node.children.slice(1);
    if (variations.length) {
      if (color === 'black') cells.push(<span key={`g${pathKey(childPath)}`} className={styles.filler}>…</span>);
      cells.push(
        <div key={`v${pathKey(childPath)}`} className={styles.interrupt}>
          {variations.map((v) => {
            const vPath = [...path, v.move!];
            return (
              <div key={pathKey(vPath)} className={styles.line}>
                {inlineLine(v, vPath)}
              </div>
            );
          })}
        </div>,
      );
      needIndex = true;
    }
    node = child;
    path = childPath;
  }

  return (
    <div ref={ref} className={styles.moves} role="region" aria-label="Moves">
      {cells.length === 0 ? (
        <p className={styles.movesEmpty}>Play a move on the board to start exploring. Variations appear here as you try alternatives.</p>
      ) : (
        <div className={styles.moveGrid}>{cells}</div>
      )}
      {result && <div className={styles.result}>{result}</div>}
    </div>
  );
});

function colorName(c: Color): string {
  return c === 'black' ? 'Black' : 'White';
}
