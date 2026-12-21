/**
 * Game review engine (Web Worker). Separate from the analysis board's live
 * engine (engine.worker.ts), so the two never queue behind each other.
 * Analyses the requested positions one after another and posts each result
 * as soon as it is ready. The page terminates the worker to cancel.
 */
import type { Position } from '@gir/shared';
import type { PositionEval } from './review';
import { evaluatePosition } from './reviewEngine';

export interface ReviewRequest {
  /** Every position of the game, from the start. */
  positions: Position[];
  /** Indices into `positions` to evaluate, in this order. */
  todo: number[];
}

export type ReviewResponse = { kind: 'eval'; index: number; eval: PositionEval } | { kind: 'done' } | { kind: 'error'; error: string };

const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = (e: MessageEvent<ReviewRequest>) => {
  const { positions, todo } = e.data;
  try {
    for (const index of todo) {
      const reply: ReviewResponse = { kind: 'eval', index, eval: evaluatePosition(positions, index) };
      ctx.postMessage(reply);
    }
    ctx.postMessage({ kind: 'done' } satisfies ReviewResponse);
  } catch (err) {
    ctx.postMessage({ kind: 'error', error: err instanceof Error ? err.message : String(err) } satisfies ReviewResponse);
  }
};
