/**
 * Static, captioned board diagram for the rules page and learn cards.
 *
 *   <Diagram setup={{ size: 7, black: 'D3 C4', white: 'D4' }}
 *            marks={[{ points: 'D5', kind: 'label', label: 'a' }]}
 *            caption="Black captures at a." />
 */
import { useMemo, type ReactNode } from 'react';
import { usePreferences } from '../../state/session';
import { Board, type BoardMark, type BoardShade, type MarkKind } from '../../components/board/Board';
import { buildPosition, parseCoords, type SetupSpec } from './setup';
import styles from './Learn.module.css';

export interface DiagramMark {
  /** Space-separated coordinates. */
  points: string;
  kind: MarkKind;
  label?: string;
  /** CSS color, e.g. 'var(--bad)'. */
  color?: string;
}

export function Diagram(props: {
  setup: SetupSpec;
  marks?: DiagramMark[];
  /** Translucent squares behind points. */
  shades?: { points: string; color: string }[];
  /** Draw the winning line if the setup moves ended the game with five. */
  showWinLine?: boolean;
  /** Mark the stones removed by the last setup move with a cross. */
  showCaptured?: boolean;
  caption: ReactNode;
  /** Accessible description of the picture. */
  alt: string;
  coordinates?: boolean;
  className?: string;
}) {
  const { setup, marks, shades, showWinLine = true, showCaptured = false, caption, alt, coordinates = true, className } = props;
  const prefs = usePreferences();
  const pos = useMemo(() => buildPosition(setup), [setup]);

  const boardMarks = useMemo<BoardMark[]>(() => {
    const out: BoardMark[] = [];
    if (showCaptured) for (const idx of pos.lastCaptured) out.push({ idx, kind: 'cross', color: 'var(--bad)' });
    for (const m of marks ?? []) {
      for (const idx of parseCoords(m.points, setup.size)) out.push({ idx, kind: m.kind, label: m.label, color: m.color });
    }
    return out;
  }, [marks, pos, setup.size, showCaptured]);

  const boardShades = useMemo<BoardShade[]>(
    () => (shades ?? []).flatMap((s) => parseCoords(s.points, setup.size).map((idx) => ({ idx, color: s.color }))),
    [shades, setup.size],
  );

  return (
    <figure className={`${styles.diagram} ${className ?? ''}`}>
      <Board
        board={pos.board}
        size={pos.size}
        lastMove={pos.lastMove}
        ko={pos.ko}
        winLine={showWinLine ? (pos.outcome?.line ?? null) : null}
        marks={boardMarks}
        shades={boardShades}
        coordinates={coordinates}
        theme={prefs.boardTheme}
        ariaLabel={alt}
      />
      <figcaption>{caption}</figcaption>
    </figure>
  );
}

/** Lays out two or more diagrams side by side (stacking on narrow screens). */
export function DiagramRow({ children }: { children: ReactNode }) {
  return <div className={styles.diagramRow}>{children}</div>;
}
