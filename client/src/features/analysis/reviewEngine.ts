/**
 * The engine work of a game review, run inside review.worker.ts: two
 * searches per position (see review.ts for why). Kept out of the worker
 * file so tests can run it directly.
 */
import { analyze } from '@gir/shared/ai';
import type { Position } from '@gir/shared';
import { REVIEW_DEPTH, REVIEW_SHALLOW_TIME_MS, REVIEW_TIME_MS, terminalEval, type PositionEval } from './review';

export interface ReviewBudget {
  /** Depth of the deep search; the shallow one goes one ply less. */
  depth: number;
  /** Time caps (ms): a safety net for the rare position that takes long to reach its depth. */
  timeMs: number;
  shallowTimeMs: number;
}

export const REVIEW_BUDGET: ReviewBudget = { depth: REVIEW_DEPTH, timeMs: REVIEW_TIME_MS, shallowTimeMs: REVIEW_SHALLOW_TIME_MS };

/** Evaluate `positions[k]`, the position after `k` moves of a game whose positions are `positions`. */
export function evaluatePosition(positions: readonly Position[], k: number, budget: ReviewBudget = REVIEW_BUDGET): PositionEval {
  const pos = positions[k];
  const finished = terminalEval(pos);
  if (finished) return finished;
  // Shallow first: the deep search then starts from a warm transposition table.
  const shallow = k > 0 ? analyze(pos, { maxDepth: budget.depth - 1, timeMs: budget.shallowTimeMs, multiPv: 1 }).score : null;
  if (k === positions.length - 1) return { score: null, best: null, shallow };
  const deep = analyze(pos, { maxDepth: budget.depth, timeMs: budget.timeMs, multiPv: 1 });
  return { score: deep.score, best: deep.best, shallow };
}
