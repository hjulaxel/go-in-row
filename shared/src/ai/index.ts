/**
 * Built-in Go-in-Row AI (shared: runs in a server worker for house bots and
 * in a browser Web Worker for the analysis board).
 *
 * PUBLIC API — keep these signatures stable; server/src/bots and
 * client/src/features/analysis depend on them.
 *
 * NOTE: this file currently holds a placeholder implementation (random move
 * near existing stones). The AI owner replaces the internals.
 */
import { type Position, legalMoves } from '../engine';

export interface SearchOptions {
  /** Soft time budget in ms (default 1000). */
  timeMs?: number;
  /** Hard depth cap (plies). */
  maxDepth?: number;
  /** Source of randomness in [0,1) — pass a seeded RNG for reproducible tests. */
  random?: () => number;
}

export interface AnalysisResult {
  /** Best move index for the side to move, or null if there is no legal move. */
  best: number | null;
  /**
   * Evaluation from the side-to-move's point of view. Roughly: 100 = a clear
   * edge, ±WIN_SCORE (minus distance) = forced win/loss found.
   */
  score: number;
  /** Principal variation, starting with `best`. */
  pv: number[];
  /** Deepest fully searched depth. */
  depth: number;
  nodes: number;
  /** Top candidate moves with scores (side-to-move POV), best first. */
  candidates: { move: number; score: number }[];
}

export const WIN_SCORE = 1_000_000;

/** Strength levels for bots: 1 = beginner … 8 = strongest. */
export const MIN_LEVEL = 1;
export const MAX_LEVEL = 8;

/** Full analysis of a position (used by the analysis board). */
export function analyze(pos: Position, opts: SearchOptions = {}): AnalysisResult {
  const moves = legalMoves(pos);
  const rnd = opts.random ?? Math.random;
  const best = moves.length ? moves[Math.floor(rnd() * moves.length)] : null;
  return { best, score: 0, pv: best === null ? [] : [best], depth: 0, nodes: moves.length, candidates: [] };
}

/**
 * Pick a move at a given strength level. Lower levels must play plausible
 * but beatable moves (they make mistakes on purpose); level 8 plays its best.
 */
export function chooseMove(pos: Position, level: number, opts: SearchOptions = {}): number | null {
  return analyze(pos, opts).best;
}

/** Suggested think time (ms) for a bot of `level` given its remaining clock. */
export function suggestedThinkTime(level: number, remainingMs: number | null, incrementMs: number): number {
  const base = 300 + level * 150;
  if (remainingMs === null) return base;
  return Math.max(150, Math.min(base, remainingMs / 30 + incrementMs * 0.5));
}
