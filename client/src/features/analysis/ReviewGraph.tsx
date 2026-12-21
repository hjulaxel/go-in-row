/**
 * The review's evaluation graph: Black's winning chances over the game,
 * drawn like the evaluation bar lying on its side (Black from the bottom,
 * White from the top). Dots mark judged moves; a click jumps to the move
 * under the pointer. The move list and the arrow keys do the same for
 * keyboard users, so the graph itself is decorative for screen readers.
 */
import { useMemo, useRef, useState } from 'react';
import { linearScale, nearestIndex } from '../account/chartMath';
import { useElementWidth } from '../account/hooks';
import type { MoveKind } from './review';
import styles from './Review.module.css';

const HEIGHT = 84;
const PAD_X = 6;
const PAD_Y = 4;

export interface GraphMark {
  ply: number;
  kind: MoveKind;
}

export function ReviewGraph(props: {
  /** Black's winning chances (0…1) per position; null where not evaluated yet. */
  chances: readonly (number | null)[];
  marks: readonly GraphMark[];
  /** Position shown on the board, if it is on the game's line. */
  current: number | null;
  /** Tooltip text per position ("12. K10 · +1.3"). */
  tips: readonly string[];
  onSelect: (ply: number) => void;
}) {
  const { chances, marks, current, tips, onSelect } = props;
  const wrapRef = useRef<HTMLDivElement>(null);
  const width = useElementWidth(wrapRef, 320);
  const [hover, setHover] = useState<number | null>(null);
  const n = chances.length;

  const geo = useMemo(() => {
    const last = Math.max(1, n - 1);
    const sx = linearScale(0, last, PAD_X, width - PAD_X);
    const sy = linearScale(0, 1, HEIGHT - PAD_Y, PAD_Y);
    const xs = chances.map((_, k) => sx(k));
    // The evaluated part is a prefix (the review runs from the start); draw each evaluated run.
    const runs: { from: number; to: number }[] = [];
    let k = 0;
    while (k < n) {
      if (chances[k] === null) {
        k++;
        continue;
      }
      const from = k;
      while (k + 1 < n && chances[k + 1] !== null) k++;
      runs.push({ from, to: k });
      k++;
    }
    const pt = (i: number) => `${xs[i].toFixed(1)} ${sy(chances[i]!).toFixed(1)}`;
    const bottom = HEIGHT - PAD_Y;
    const shapes = runs.map(({ from, to }) => {
      const points: string[] = [];
      for (let i = from; i <= to; i++) points.push(pt(i));
      // A single point still gets a sliver so it shows.
      const x0 = (xs[from] - (from === to ? 1 : 0)).toFixed(1);
      const x1 = (xs[to] + (from === to ? 1 : 0)).toFixed(1);
      return {
        key: `${from}-${to}`,
        // White's share fills the column; Black's rises from the bottom up to the curve.
        white: `M${x0} ${PAD_Y}H${x1}V${bottom}H${x0}Z`,
        black: `M${x0} ${bottom}L${points.join('L')}L${x1} ${bottom}Z`,
        line: `M${points.join('L')}`,
      };
    });
    return { xs, sy, shapes };
  }, [chances, n, width]);

  const pick = (e: { clientX: number; currentTarget: SVGSVGElement }) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect.width) return null;
    const x = ((e.clientX - rect.left) * width) / rect.width;
    return nearestIndex(geo.xs, x);
  };

  const shown = hover ?? null;
  const tip = shown !== null ? tips[shown] : null;
  const tipX = shown !== null ? geo.xs[shown] : 0;

  return (
    <div ref={wrapRef} className={styles.graphWrap}>
      <svg
        className={styles.graph}
        viewBox={`0 0 ${width} ${HEIGHT}`}
        width="100%"
        height={HEIGHT}
        aria-hidden="true"
        onPointerMove={(e) => setHover(pick(e))}
        onPointerLeave={() => setHover(null)}
        onClick={(e) => {
          const k = pick(e);
          if (k !== null && k >= 0) onSelect(k);
        }}
      >
        <rect className={styles.graphBg} x={0} y={0} width={width} height={HEIGHT} rx={3} />
        {geo.shapes.map((s) => (
          <g key={s.key}>
            <path className={styles.graphWhite} d={s.white} />
            <path className={styles.graphBlack} d={s.black} />
            <path className={styles.graphLine} d={s.line} />
          </g>
        ))}
        <line className={styles.graphMid} x1={0} x2={width} y1={HEIGHT / 2} y2={HEIGHT / 2} />
        {current !== null && current < n && <line className={styles.graphCurrent} x1={geo.xs[current]} x2={geo.xs[current]} y1={0} y2={HEIGHT} />}
        {shown !== null && shown !== current && <line className={styles.graphHover} x1={geo.xs[shown]} x2={geo.xs[shown]} y1={0} y2={HEIGHT} />}
        {marks.map((m) =>
          chances[m.ply] === null || chances[m.ply] === undefined ? null : (
            <circle key={m.ply} className={`${styles.graphDot} ${styles[m.kind]}`} cx={geo.xs[m.ply]} cy={geo.sy(chances[m.ply]!)} r={3.6} />
          ),
        )}
      </svg>
      {tip && (
        <div
          className={`${styles.graphTip} ${tipX < 70 ? styles.tipLeft : tipX > width - 70 ? styles.tipRight : ''}`}
          style={{ left: tipX }}
          aria-hidden="true"
        >
          {tip}
        </div>
      )}
    </div>
  );
}
