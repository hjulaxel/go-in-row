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

const STONE_R = 0.47;
/** Distance of the coordinate labels' centres from the board's frame (board units). */
const LABEL_AT = 0.38;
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
  // Paper is squared paper: points are the squares' centres, so the margin is a
  // whole square plus a half. It is a plain sheet, so it never has coordinates.
  const sheet = theme === 'paper';
  const coordinates = showCoordinates && !sheet;
  // With coordinates the margin is wide enough that edge stones (r 0.47 + shadow)
  // stay clear of the labels, which sit LABEL_AT from the frame.
  const m = sheet ? 1 : coordinates ? 1.2 : 0.6;
  const W = size - 1 + 2 * m;
  const pos = (i: number) => {
    const x = i % size;
    return [m + x, m + (i - x) / size] as const;
  };
  const interactive = !!turn && !!onPlay;
  const letters = useMemo(() => columnLabels(size), [size]);

  const lines = useMemo(() => {
    const out: JSX.Element[] = [];
    if (sheet) {
      // The sheet's squares run edge to edge; a ruled line marks the playing area.
      for (let v = (m - 0.5) % 1; v < W - 0.001; v += 1) {
        if (v < 0.001) continue;
        out.push(<line key={`sh${v}`} x1={v} y1={0} x2={v} y2={W} className={styles.sheetLine} />);
        out.push(<line key={`sv${v}`} x1={0} y1={v} x2={W} y2={v} className={styles.sheetLine} />);
      }
      out.push(<rect key="frame" x={m - 0.5} y={m - 0.5} width={size} height={size} className={styles.sheetFrame} />);
      return out;
    }
    for (let i = 0; i < size; i++) {
      // Edge lines get a class: some themes draw the board's frame heavier.
      const edge = i === 0 || i === size - 1 ? styles.edge : undefined;
      out.push(<line key={`h${i}`} x1={m} y1={m + i} x2={m + size - 1} y2={m + i} className={edge} />);
      out.push(<line key={`v${i}`} x1={m + i} y1={m} x2={m + i} y2={m + size - 1} className={edge} />);
    }
    return out;
  }, [size, m, W, sheet]);

  const onPointer = (e: PointerEvent<SVGSVGElement>) => {
    if (!interactive) return;
    const svg = e.currentTarget;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const ctm = svg.getScreenCTM();
    if (!ctm) return;
    const p = pt.matrixTransform(ctm.inverse());
    const x = Math.round(p.x - m);
    const y = Math.round(p.y - m);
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
        <circle cx={cx + 0.05} cy={cy + 0.07} r={STONE_R} fill="rgba(0,0,0,0.32)" className={styles.stoneShadow} />
        <circle cx={cx} cy={cy} r={STONE_R} fill={`url(#${uid}${s === 1 ? 'b' : 'w'})`} className={s === 1 ? styles.stoneBlack : styles.stoneWhite} />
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
      viewBox={`0 0 ${W} ${W}`}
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
        const x = Math.round(p.x - m);
        const y = Math.round(p.y - m);
        if (x < 0 || y < 0 || x >= size || y >= size) return;
        const idx = y * size + x;
        if (board[idx] !== 0) return;
        // Also called for points canPlay rejects, so the parent can explain why (ko, suicide).
        onPlay?.(idx);
      }}
      style={{ cursor: interactive ? (hover !== null && !ghostAllowed(hover) ? 'not-allowed' : 'pointer') : undefined }}
    >
      <defs>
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
      </defs>

      <rect x={0} y={0} width={W} height={W} rx={0.18} className={styles.surface} />
      <g className={styles.lines}>{lines}</g>
      {!sheet && hoshi(size).map((i) => {
        const [cx, cy] = pos(i);
        return <circle key={`h${i}`} cx={cx} cy={cy} r={0.1} className={styles.hoshi} />;
      })}

      {coordinates && (
        <g className={styles.coords}>
          {letters.map((l, x) => (
            <g key={l}>
              <text x={m + x} y={LABEL_AT}>{l}</text>
              <text x={m + x} y={W - LABEL_AT}>{l}</text>
            </g>
          ))}
          {Array.from({ length: size }, (_, y) => (
            <g key={y}>
              <text x={LABEL_AT} y={m + y}>{size - y}</text>
              <text x={W - LABEL_AT} y={m + y}>{size - y}</text>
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
          <circle cx={pos(pending)[0]} cy={pos(pending)[1]} r={0.47} className={styles.pendingRing} />
        </g>
      )}

      {premove && board[premove.idx] === 0 && (
        <g data-premove={premove.idx}>
          {stone(premove.idx, premove.stone, { opacity: 0.5, key: 'premove' })}
          <circle cx={pos(premove.idx)[0]} cy={pos(premove.idx)[1]} r={0.47} className={styles.premoveRing} />
        </g>
      )}

      {hoverIdx !== null && turn && stone(hoverIdx, turn, { opacity: 0.45, key: 'ghost' })}
    </svg>
  );
});
