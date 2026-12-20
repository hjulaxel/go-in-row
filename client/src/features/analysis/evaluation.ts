/**
 * Turning engine scores into what the analysis board shows: an evaluation
 * bar (Black's share), a score text ("+1.3", "#3") and a sentence.
 *
 * Engine scores are from the side to move's point of view; the board
 * always shows them from Black's point of view (+ = good for Black).
 */
import { WIN_SCORE } from '@gir/shared/ai';
import type { Color } from '@gir/shared';

/** Scores this close to ±WIN_SCORE are forced wins ("mate" in chess terms). */
const FORCED_WIN_MARGIN = 1000;

export interface EvalView {
  /** Score from Black's point of view (engine units, 100 ≈ a clear edge). */
  blackScore: number;
  /** 0…1, the part of the bar that is Black's. */
  blackShare: number;
  /** "+1.3", "-0.4", "0.0" or "#3" */
  text: string;
  /** Set when a forced five was found. */
  forced: { winner: Color; moves: number } | null;
  /** Human sentence for screen readers and tooltips. */
  sentence: string;
}

export function evalView(score: number, toMove: Color): EvalView {
  const blackScore = toMove === 'black' ? score : -score;
  const abs = Math.abs(blackScore);
  if (abs >= WIN_SCORE - FORCED_WIN_MARGIN) {
    const plies = Math.max(0, WIN_SCORE - abs);
    const moves = Math.max(1, Math.ceil(plies / 2));
    const winner: Color = blackScore > 0 ? 'black' : 'white';
    const name = winner === 'black' ? 'Black' : 'White';
    return {
      blackScore,
      blackShare: winner === 'black' ? 1 : 0,
      text: `#${moves}`,
      forced: { winner, moves },
      sentence: `${name} can force five in ${moves} ${moves === 1 ? 'move' : 'moves'}`,
    };
  }
  const pawns = blackScore / 100;
  const text = Math.abs(pawns) < 0.05 ? '0.0' : `${pawns > 0 ? '+' : '-'}${Math.abs(pawns).toFixed(1)}`;
  // Logistic curve borrowed from Lichess's win-chance formula; keep a sliver of each color visible.
  const share = 1 / (1 + Math.exp(-0.00368208 * blackScore));
  const blackShare = Math.min(0.97, Math.max(0.03, share));
  const sentence =
    text === '0.0'
      ? 'The position is balanced'
      : `${pawns > 0 ? 'Black' : 'White'} is ${Math.abs(pawns) >= 3 ? 'winning' : Math.abs(pawns) >= 1 ? 'better' : 'slightly better'} (${text})`;
  return { blackScore, blackShare, text, forced: null, sentence };
}

/** The bar and score for a finished position: full for the winner, even for a draw. */
export function outcomeView(winner: Color | null): EvalView {
  if (winner === null) {
    return { blackScore: 0, blackShare: 0.5, text: '½', forced: null, sentence: 'Draw: no legal moves' };
  }
  const name = winner === 'black' ? 'Black' : 'White';
  return {
    blackScore: winner === 'black' ? WIN_SCORE : -WIN_SCORE,
    blackShare: winner === 'black' ? 1 : 0,
    text: winner === 'black' ? '1–0' : '0–1',
    forced: null,
    sentence: `${name} has won with five in a row`,
  };
}

/** Compact node count: 950, 12.3k, 4.1M */
export function formatNodes(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k`;
  return `${(n / 1_000_000).toFixed(1)}M`;
}
