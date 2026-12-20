/**
 * The built-in brain ('builtin') — OWNED BY THE AI AGENT. Runs the shared AI
 * (shared/src/ai) in a worker thread (bots/worker.ts) so searches never block
 * the event loop. Placeholder: runs inline until the worker pool exists.
 */
import { chooseMove } from '@gir/shared/ai';
import type { BotBrain } from './brain';

export function createBuiltinBrain(): BotBrain {
  return {
    id: 'builtin',
    async chooseMove(req) {
      return chooseMove(req.position, req.level, { timeMs: req.timeBudgetMs });
    },
  };
}
