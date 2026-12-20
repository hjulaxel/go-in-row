/**
 * Local analysis engine (Web Worker). Runs the shared Go-in-Row AI off the
 * main thread so the board stays responsive. One request at a time: the
 * page restarts the worker to cancel a search that is no longer wanted.
 */
import { analyze, type AnalysisResult } from '@gir/shared/ai';
import type { Position } from '@gir/shared';

export interface EngineRequest {
  id: number;
  position: Position;
  timeMs: number;
}

export type EngineResponse = { id: number; ok: true; result: AnalysisResult; timeMs: number } | { id: number; ok: false; error: string };

const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = (e: MessageEvent<EngineRequest>) => {
  const { id, position, timeMs } = e.data;
  let reply: EngineResponse;
  try {
    reply = { id, ok: true, result: analyze(position, { timeMs }), timeMs };
  } catch (err) {
    reply = { id, ok: false, error: err instanceof Error ? err.message : String(err) };
  }
  ctx.postMessage(reply);
};
