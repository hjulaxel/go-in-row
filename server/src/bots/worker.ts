/**
 * Worker-thread entry of the built-in brain: runs the shared AI search
 * (shared/src/ai) off the main event loop. Spawned by builtinBrain.ts.
 *
 * Production: server/build.mjs bundles this file to dist/bot-worker.js.
 * Development / tests: the .ts file is started with `--import tsx`.
 *
 * Protocol (structured-clone messages):
 *   worker → parent  { type: 'ready' }                       once, after start-up
 *   parent → worker  { type: 'think', id, position, level, timeMs }
 *   worker → parent  { type: 'move', id, move, elapsedMs, depth? }
 *                    { type: 'error', id, message }
 * Stopping early: `workerData.stopFlag` is an Int32Array over a
 * SharedArrayBuffer. The parent stores 1 in slot 0 to cut the current search
 * short (the worker still answers, with the best move found so far); it
 * resets the flag to 0 before sending the next job.
 */
import { parentPort, workerData } from 'node:worker_threads';
import { chooseMove } from '@gir/shared/ai';
import type { Position } from '@gir/shared';

export interface ThinkRequest {
  type: 'think';
  id: number;
  position: Position;
  level: number;
  timeMs: number;
}

export type WorkerReply =
  | { type: 'ready' }
  | { type: 'move'; id: number; move: number | null; elapsedMs: number }
  | { type: 'error'; id: number; message: string };

export interface WorkerInit {
  stopFlag: Int32Array;
}

function isThinkRequest(msg: unknown): msg is ThinkRequest {
  if (!msg || typeof msg !== 'object') return false;
  const m = msg as Partial<ThinkRequest>;
  return (
    m.type === 'think' &&
    Number.isInteger(m.id) &&
    typeof m.level === 'number' &&
    typeof m.timeMs === 'number' &&
    !!m.position &&
    typeof m.position === 'object' &&
    Array.isArray(m.position.board)
  );
}

const port = parentPort;
if (!port) throw new Error('bots/worker.ts must run inside a worker thread');

const init = workerData as Partial<WorkerInit> | undefined;
const stopFlag = init?.stopFlag instanceof Int32Array ? init.stopFlag : null;
const shouldStop = stopFlag ? () => Atomics.load(stopFlag, 0) !== 0 : undefined;

port.on('message', (msg: unknown) => {
  if (!isThinkRequest(msg)) return;
  const started = Date.now();
  let reply: WorkerReply;
  try {
    const move = chooseMove(msg.position, msg.level, { timeMs: msg.timeMs, shouldStop });
    reply = { type: 'move', id: msg.id, move, elapsedMs: Date.now() - started };
  } catch (err) {
    reply = { type: 'error', id: msg.id, message: err instanceof Error ? err.message : String(err) };
  }
  port.postMessage(reply);
});

port.postMessage({ type: 'ready' } satisfies WorkerReply);
