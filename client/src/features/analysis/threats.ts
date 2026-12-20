/**
 * Threat overlay for the analysis board: points where either side would
 * make five right now, and groups in atari with their last liberty.
 */
import { atariGroups, winningPoints, type Color, type Position } from '@gir/shared';
import type { BoardMark, BoardShade } from '../../components/board/Board';

export interface Threats {
  blackWins: number[];
  whiteWins: number[];
  atari: { color: Color; stones: number[]; liberty: number }[];
}

export const NO_THREATS: Threats = { blackWins: [], whiteWins: [], atari: [] };

export function threatsOf(pos: Position): Threats {
  if (pos.outcome) return NO_THREATS;
  return {
    blackWins: winningPoints(pos, 'black'),
    whiteWins: winningPoints(pos, 'white'),
    atari: atariGroups(pos),
  };
}

/** Colors used on the board and in the legend (CSS variables only). */
export const THREAT_COLORS = {
  black: 'var(--stone-black)',
  white: 'var(--stone-white)',
  atari: 'var(--bad)',
} as const;

export function threatOverlay(t: Threats): { shades: BoardShade[]; marks: BoardMark[] } {
  const shades: BoardShade[] = [
    ...t.blackWins.map((idx) => ({ idx, color: THREAT_COLORS.black })),
    ...t.whiteWins.map((idx) => ({ idx, color: THREAT_COLORS.white })),
  ];
  const seen = new Set<number>();
  const marks: BoardMark[] = [];
  for (const g of t.atari) {
    if (seen.has(g.liberty)) continue;
    seen.add(g.liberty);
    marks.push({ idx: g.liberty, kind: 'triangle', color: THREAT_COLORS.atari });
  }
  return { shades, marks };
}
