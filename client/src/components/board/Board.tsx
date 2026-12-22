/**
 * The goban. Pure SVG, scales to its container's width. Used by the game
 * page, analysis board, lessons and (via MiniBoard) game lists.
 *
 *   <Board board={pos.board} lastMove={pos.lastMove} ko={pos.ko}
 *          turn={myTurn ? myStone : null} canPlay={(i) => isLegal(pos, i)}
 *          onPlay={(i) => send(i)} coordinates theme={prefs.boardTheme} />
 *
 * Indices: idx = y * size + x, (0,0) = top-left (see shared/engine.ts).
 */
import { memo, useId, useMemo, useState, type PointerEvent } from 'react';
import { BOARD_SIZE, columnLabels, type BoardTheme, type Stone } from '@gir/shared';
import styles from './Board.module.css';
import { circlePath, crossPath, strikePath } from './sketch';

export type MarkKind = 'circle' | 'square' | 'triangle' | 'cross' | 'dot' | 'label';

export interface BoardMark {
  idx: number;
  kind: MarkKind;
  /** Text for kind 'label' (e.g. "A", "1"). */
  label?: string;
  /** CSS color; defaults to a color contrasting with the stone underneath. */
  color?: string;
}

export interface BoardShade {
  idx: number;
  /** CSS color of the translucent square behind the point (threat overlays, hints). */
  color: string;
}

export interface BoardArrow {
  from: number;
  to: number;
  color?: string;
}

export interface BoardProps {
  board: readonly Stone[];
  size?: number;
  lastMove?: number | null;
  /** Point forbidden by ko for the side to move. */
  ko?: number | null;
  /** Winning line (cells in order). */
  winLine?: readonly number[] | null;
  /** Stones removed by the last move; drawn fading out. Change `fadeKey` to replay the animation. */
  fading?: readonly { idx: number; stone: 1 | 2 }[];
  fadeKey?: string | number;
  marks?: readonly BoardMark[];
  shades?: readonly BoardShade[];
  /** Suggested-move circle(s), e.g. engine best move. */
  hints?: readonly { idx: number; color: string; label?: string }[];
  /** Stone color to preview under the pointer; null/undefined = not interactive. */
  turn?: 1 | 2 | null;
  onPlay?: (idx: number) => void;
  /** Return false for illegal points: no hover preview. Clicks still reach onPlay so the parent can explain why. */
  canPlay?: (idx: number) => boolean;
  /** A move awaiting confirmation, drawn translucent with a pulsing ring. */
  pending?: number | null;
  /** A premove (the player's next stone, chosen during the opponent's turn): see-through, with a still dashed ring. */
  premove?: { idx: number; stone: 1 | 2 } | null;
  /** Move numbers drawn on stones: idx → number. */
  numbers?: ReadonlyMap<number, number> | null;
  coordinates?: boolean;
  theme?: BoardTheme;
  highlightLastMove?: boolean;
  className?: string;
  ariaLabel?: string;
}

/** Ink of the Paper theme's marks and labels (marks drawn on paper need no contrast colour). */
const SHEET_INK = '#1d2b52';

function hoshi(size: number): number[] {
  if (size < 7) return [];
  const e = size >= 13 ? 3 : 2;
  const pts = [e, size - 1 - e];
  const out = pts.flatMap((y) => pts.map((x) => y * size + x));
  if (size % 2 === 1) out.push(((size - 1) / 2) * size + (size - 1) / 2);
  return out;
}

/** Star points in a 3×3 grid, as the 2020 version drew them. */
function hoshiGrid(size: number): number[] {
  if (size < 7) return [];
  const e = size >= 13 ? 3 : 2;
  const pts = size % 2 === 1 ? [e, (size - 1) / 2, size - 1 - e] : [e, size - 1 - e];
  return pts.flatMap((y) => pts.map((x) => y * size + x));
}

/**
 * The geometry of a theme, in board units (1 = the distance between two
 * points). Point (0,0) sits at the SVG origin and the margins extend from
 * there. Colours are CSS (Board.module.css).
 */
interface Look {
  /** [top and left, bottom and right] margins; `coords: null` = never has coordinates. */
  margin: { coords: readonly [number, number] | null; plain: readonly [number, number] };
  /** Distance of the coordinate labels' centres from the board's frame. */
  labelAt: number;
  /** Coordinates on the top and left only, instead of on all four sides. */
  labelsTopLeft?: boolean;
  stoneR: number;
  /** Lines through the points (default), between them so stones sit in squares, or through them and on to the board's edge. */
  grid?: 'squares' | 'toEdge';
  hoshi: (size: number) => number[];
  hoshiR: number;
  /** Stones lit from the lower right instead of the upper left. */
  litFromBelow?: boolean;
}

const DEFAULT_LOOK: Look = {
  // With coordinates the margin is wide enough that edge stones (r 0.47 + shadow)
  // stay clear of the labels.
  margin: { coords: [1.2, 1.2], plain: [0.6, 0.6] },
  labelAt: 0.38,
  stoneR: 0.47,
  hoshi,
  hoshiR: 0.1,
};

/**
 * Themes with a geometry of their own. The legacy ones copy the versions of the
 * game from before this site, measured from their drawing code and images. Where
 * they had coordinates, those use today's notation (so they match move lists)
 * but sit where the originals put them.
 */
const LOOKS: Partial<Record<BoardTheme, Look>> = {
  // Squared paper: points are the squares' centres, so the margin is a whole
  // square plus a half. It is a plain sheet, so it never has coordinates.
  paper: { ...DEFAULT_LOOK, margin: { coords: null, plain: [1, 1] }, hoshi: () => [] },
  // Python and pygame: 30 px a point, stones r 13 px, star points r 3 px, labels
  // in a 45 px margin on the top and left, 15 px on the other two sides.
  legacy2020: {
    margin: { coords: [1.5, 0.5], plain: [0.5, 0.5] },
    labelAt: 0.78,
    labelsTopLeft: true,
    stoneR: 13 / 30,
    hoshi: hoshiGrid,
    hoshiR: 0.1,
  },
  // Python and tkinter: a 500 px canvas of 13 squares (38.5 px) that the stones
  // fill, a centre dot r 1/5 square, 20 px strips of labels on the top and left.
  legacy2021: {
    margin: { coords: [1.02, 0.52], plain: [0.52, 0.52] },
    labelAt: 0.26,
    labelsTopLeft: true,
    stoneR: 0.5,
    grid: 'squares',
    hoshi: (size) => (size % 2 === 1 ? [((size - 1) / 2) * size + (size - 1) / 2] : []),
    hoshiR: 0.2,
  },
  // Java and Swing: every point is the same 131 px picture of a crossing, so the
  // lines run off the board; stones r 53.5 px. No star points, no coordinates.
  legacy2023: {
    margin: { coords: null, plain: [0.5, 0.5] },
    labelAt: 0,
    stoneR: 53.5 / 131,
    grid: 'toEdge',
    hoshi: () => [],
    hoshiR: 0,
    litFromBelow: true,
  },
  // The first web version, as of 22 July 2026: 46.6 px squares with 2 px lines
  // between them, stones 72% of a square, a 6 px wooden frame.
  legacy2026: {
    margin: { coords: null, plain: [0.65, 0.65] },
    labelAt: 0,
    stoneR: 16 / 46.6,
    grid: 'squares',
    hoshi: () => [],
    hoshiR: 0,
  },
};

export const Board = memo(function Board(props: BoardProps) {
  const {
    board,
    size = BOARD_SIZE,
    lastMove = null,
    ko = null,
    winLine = null,
    fading,
    fadeKey,
    marks,
    shades,
    hints,
    turn = null,
    onPlay,
    canPlay,
    pending = null,
    premove = null,
    numbers,
    coordinates: showCoordinates = true,
    theme = 'wood',
    highlightLastMove = true,
    className,
    ariaLabel,
  } = props;

  const uid = useId().replace(/:/g, '');
  const [hover, setHover] = useState<number | null>(null);
  const sheet = theme === 'paper';
  const look = LOOKS[theme] ?? DEFAULT_LOOK;
  const labelled = showCoordinates ? look.margin.coords : null;
  const [near, far] = labelled ?? look.margin.plain;
  const W = size - 1 + near + far;
  /** Coordinate labels: top and left, bottom and right. */
  const labelNear = look.labelAt - near;
  const labelFar = size - 1 + far - look.labelAt;
  const pos = (i: number) => {
    const x = i % size;
    return [x, (i - x) / size] as const;
  };
  const interactive = !!turn && !!onPlay;
  const letters = useMemo(() => columnLabels(size), [size]);

  const lines = useMemo(() => {
    const out: JSX.Element[] = [];
    if (sheet) {
      // The sheet's squares run edge to edge; a ruled line marks the playing area.
      const end = W - near;
      for (let v = ((near - 0.5) % 1) - near; v < end - 0.001; v += 1) {
        if (v < 0.001 - near) continue;
        out.push(<line key={`sh${v}`} x1={v} y1={-near} x2={v} y2={end} className={styles.sheetLine} />);
        out.push(<line key={`sv${v}`} x1={-near} y1={v} x2={end} y2={v} className={styles.sheetLine} />);
      }
      out.push(<rect key="frame" x={-0.5} y={-0.5} width={size} height={size} className={styles.sheetFrame} />);
      return out;
    }
    // Squares have their lines half a step out, which takes one more of them.
    const first = look.grid === 'squares' ? -0.5 : 0;
    const count = look.grid === 'squares' ? size + 1 : size;
    const from = look.grid ? -0.5 : 0;
    const to = size - 1 - from;
    for (let i = 0; i < count; i++) {
      // Edge lines get a class: some themes draw the board's frame heavier.
      const edge = i === 0 || i === count - 1 ? styles.edge : undefined;
      const at = first + i;
      out.push(<line key={`h${i}`} x1={from} y1={at} x2={to} y2={at} className={edge} />);
      out.push(<line key={`v${i}`} x1={at} y1={from} x2={at} y2={to} className={edge} />);
    }
    return out;
  }, [size, near, W, sheet, look.grid]);

  const onPointer = (e: PointerEvent<SVGSVGElement>) => {
    if (!interactive) return;
    const svg = e.currentTarget;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const ctm = svg.getScreenCTM();
    if (!ctm) return;
    const p = pt.matrixTransform(ctm.inverse());
    const x = Math.round(p.x);
    const y = Math.round(p.y);
    const idx = x >= 0 && y >= 0 && x < size && y < size ? y * size + x : null;
    if (idx !== hover) setHover(idx);
  };

  const ghostAllowed = (i: number) => board[i] === 0 && (!canPlay || canPlay(i));
  const contrast = (i: number) => (sheet ? SHEET_INK : board[i] === 1 ? '#f4f4f4' : board[i] === 2 ? '#1a1a1a' : 'var(--board-ink)');

  const stone = (i: number, s: 1 | 2, extra?: { opacity?: number; className?: string; key?: string }) => {
    const [cx, cy] = pos(i);
    if (sheet) {
      // Black plays crosses, White circles, in pen.
      return (
        <g key={extra?.key ?? `s${i}`} className={extra?.className} opacity={extra?.opacity}>
          <path d={s === 1 ? crossPath(cx, cy, i) : circlePath(cx, cy, i)} className={s === 1 ? styles.cross : styles.circle} />
        </g>
      );
    }
    return (
      <g key={extra?.key ?? `s${i}`} className={extra?.className} opacity={extra?.opacity}>
        <circle cx={cx + 0.05} cy={cy + 0.07} r={look.stoneR} fill="rgba(0,0,0,0.32)" className={styles.stoneShadow} />
        <circle cx={cx} cy={cy} r={look.stoneR} fill={`url(#${uid}${s === 1 ? 'b' : 'w'})`} className={s === 1 ? styles.stoneBlack : styles.stoneWhite} />
      </g>
    );
  };

  const markEl = (mk: BoardMark, k: string) => {
    const [cx, cy] = pos(mk.idx);
    const c = mk.color ?? contrast(mk.idx);
    const sw = 0.08;
    switch (mk.kind) {
      case 'circle':
        return <circle key={k} cx={cx} cy={cy} r={0.24} fill="none" stroke={c} strokeWidth={sw} />;
      case 'square':
        return <rect key={k} x={cx - 0.2} y={cy - 0.2} width={0.4} height={0.4} fill="none" stroke={c} strokeWidth={sw} />;
      case 'triangle':
        return <polygon key={k} points={`${cx},${cy - 0.26} ${cx + 0.24},${cy + 0.17} ${cx - 0.24},${cy + 0.17}`} fill="none" stroke={c} strokeWidth={sw} />;
      case 'cross':
        return (
          <g key={k} stroke={c} strokeWidth={sw} strokeLinecap="round">
            <line x1={cx - 0.2} y1={cy - 0.2} x2={cx + 0.2} y2={cy + 0.2} />
            <line x1={cx + 0.2} y1={cy - 0.2} x2={cx - 0.2} y2={cy + 0.2} />
          </g>
        );
      case 'dot':
        return <circle key={k} cx={cx} cy={cy} r={0.13} fill={c} />;
      case 'label':
        return (
          <g key={k}>
            {board[mk.idx] === 0 && <circle cx={cx} cy={cy} r={0.3} className={styles.labelBg} />}
            <text x={cx} y={cy} className={styles.markLabel} fill={c}>
              {mk.label}
            </text>
          </g>
        );
    }
  };

  const hoverIdx = interactive && hover !== null && hover !== pending && hover !== premove?.idx && ghostAllowed(hover) ? hover : null;

  return (
    <svg
      className={`${styles.board} ${interactive ? styles.interactive : ''} ${className ?? ''}`}
      data-theme={theme}
      viewBox={`${-near} ${-near} ${W} ${W}`}
      role="img"
      aria-label={ariaLabel ?? 'Go in Row board'}
      onPointerMove={onPointer}
      onPointerLeave={() => setHover(null)}
      onClick={(e) => {
        if (!interactive) return;
        const svg = e.currentTarget;
        const pt = svg.createSVGPoint();
        pt.x = e.clientX;
        pt.y = e.clientY;
        const ctm = svg.getScreenCTM();
        if (!ctm) return;
        const p = pt.matrixTransform(ctm.inverse());
        const x = Math.round(p.x);
        const y = Math.round(p.y);
        if (x < 0 || y < 0 || x >= size || y >= size) return;
        const idx = y * size + x;
        if (board[idx] !== 0) return;
        // Also called for points canPlay rejects, so the parent can explain why (ko, suicide).
        onPlay?.(idx);
      }}
      style={{ cursor: interactive ? (hover !== null && !ghostAllowed(hover) ? 'not-allowed' : 'pointer') : undefined }}
    >
      <defs>
        {look.litFromBelow ? (
          <>
            <radialGradient id={`${uid}b`} fx="71%" fy="71%">
              <stop offset="0" stopColor="#959595" />
              <stop offset="1" stopColor="#1c1c1c" />
            </radialGradient>
            <radialGradient id={`${uid}w`} fx="71%" fy="71%">
              <stop offset="0" stopColor="#fbfbfb" />
              <stop offset="1" stopColor="#a1a1a1" />
            </radialGradient>
          </>
        ) : (
          <>
            <radialGradient id={`${uid}b`} cx="35%" cy="30%" r="75%">
              <stop offset="0" stopColor="#6e6e6e" />
              <stop offset="0.45" stopColor="#262626" />
              <stop offset="1" stopColor="#060606" />
            </radialGradient>
            <radialGradient id={`${uid}w`} cx="35%" cy="30%" r="75%">
              <stop offset="0" stopColor="#ffffff" />
              <stop offset="0.5" stopColor="#efece3" />
              <stop offset="1" stopColor="#bcb6a4" />
            </radialGradient>
          </>
        )}
      </defs>

      <rect x={-near} y={-near} width={W} height={W} className={styles.surface} />
      <g className={styles.lines}>{lines}</g>
      {look.hoshi(size).map((i) => {
        const [cx, cy] = pos(i);
        return <circle key={`h${i}`} cx={cx} cy={cy} r={look.hoshiR} className={styles.hoshi} />;
      })}

      {labelled && (
        <g className={styles.coords}>
          {letters.map((l, x) => (
            <g key={l}>
              <text x={x} y={labelNear}>{l}</text>
              {!look.labelsTopLeft && <text x={x} y={labelFar}>{l}</text>}
            </g>
          ))}
          {Array.from({ length: size }, (_, y) => (
            <g key={y}>
              <text x={labelNear} y={y}>{size - y}</text>
              {!look.labelsTopLeft && <text x={labelFar} y={y}>{size - y}</text>}
            </g>
          ))}
        </g>
      )}

      {shades?.map((s) => {
        const [cx, cy] = pos(s.idx);
        return <rect key={`sh${s.idx}`} x={cx - 0.5} y={cy - 0.5} width={1} height={1} fill={s.color} className={styles.shade} />;
      })}

      {fading?.map((f) => stone(f.idx, f.stone, { key: `f${f.idx}-${fadeKey ?? ''}`, className: styles.fading }))}

      {sheet && highlightLastMove && lastMove !== null && board[lastMove] !== 0 && (() => {
        // A light pencil shade in the latest move's square, under the ink.
        const [cx, cy] = pos(lastMove);
        return <rect x={cx - 0.5} y={cy - 0.5} width={1} height={1} className={styles.lastMark} />;
      })()}

      {board.map((s, i) => (s ? stone(i, s as 1 | 2) : null))}

      {winLine && winLine.length > 1 && (() => {
        const [x1, y1] = pos(winLine[0]);
        const [x2, y2] = pos(winLine[winLine.length - 1]);
        if (sheet) {
          // Struck through with the pen, the way a won game on paper is marked.
          return <path d={strikePath(x1, y1, x2, y2, winLine[0])} className={styles.winLine} />;
        }
        return <line x1={x1} y1={y1} x2={x2} y2={y2} className={styles.winLine} />;
      })()}

      {!sheet && highlightLastMove && lastMove !== null && board[lastMove] !== 0 && (() => {
        const [cx, cy] = pos(lastMove);
        return <circle cx={cx} cy={cy} r={0.2} fill="none" stroke={contrast(lastMove)} strokeWidth={0.075} />;
      })()}

      {ko !== null && board[ko] === 0 && (() => {
        const [cx, cy] = pos(ko);
        return <rect x={cx - 0.19} y={cy - 0.19} width={0.38} height={0.38} className={styles.ko} />;
      })()}

      {numbers &&
        [...numbers].map(([i, n]) =>
          board[i] ? (
            <text key={`n${i}`} x={pos(i)[0]} y={pos(i)[1]} className={styles.number} fill={contrast(i)}>
              {n}
            </text>
          ) : null,
        )}

      {hints?.map((h) => {
        const [cx, cy] = pos(h.idx);
        return (
          <g key={`hint${h.idx}`}>
            <circle cx={cx} cy={cy} r={0.4} fill="none" stroke={h.color} strokeWidth={0.1} opacity={0.9} />
            {h.label && (
              <text x={cx} y={cy} className={styles.markLabel} fill={h.color}>
                {h.label}
              </text>
            )}
          </g>
        );
      })}

      {marks?.map((mk, k) => markEl(mk, `m${k}`))}

      {pending !== null && turn && board[pending] === 0 && (
        <g>
          {stone(pending, turn, { opacity: 0.65, key: 'pending' })}
          <circle cx={pos(pending)[0]} cy={pos(pending)[1]} r={look.stoneR} className={styles.pendingRing} />
        </g>
      )}

      {premove && board[premove.idx] === 0 && (
        <g data-premove={premove.idx}>
          {stone(premove.idx, premove.stone, { opacity: 0.5, key: 'premove' })}
          <circle cx={pos(premove.idx)[0]} cy={pos(premove.idx)[1]} r={look.stoneR} className={styles.premoveRing} />
        </g>
      )}

      {hoverIdx !== null && turn && stone(hoverIdx, turn, { opacity: 0.45, key: 'ghost' })}
    </svg>
  );
});
