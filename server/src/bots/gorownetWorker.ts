/**
 * Worker-thread entry of the GoRowNet neural brain ('gorownet'): loads
 * `gorownet_main.onnx` via `onnxruntime-node` and runs PUCT MCTS off the main
 * event loop. Spawned lazily by `gorownetBrain.ts`.
 *
 * Production: `server/build.mjs` bundles this file to `dist/gorownet-worker.js`
 * and copies `models/gorownet_main.onnx` to `dist/models/gorownet_main.onnx`.
 * Development / tests: started from source via `--import tsx`.
 */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parentPort, workerData } from 'node:worker_threads';
import * as ort from 'onnxruntime-node';
import { BOARD_SIZE, fromCoord, type Position } from '@gir/shared';
import { FEATURE_PLANES } from './gorownetFeatures';
import { searchGorownetMove, type BoardEvaluator } from './gorownetMcts';

export interface GorownetThinkRequest {
  type: 'think';
  id: number;
  position: Position;
  moves: string[];
  level: number;
  timeMs: number;
}

export type GorownetWorkerReply =
  | { type: 'ready' }
  | { type: 'move'; id: number; move: number | null; elapsedMs: number }
  | { type: 'error'; id: number; message: string };

export interface GorownetWorkerInit {
  stopFlag: Int32Array;
  modelPath?: string;
}

/** Simulation cap by bot level (level 8 = full strength within time budget). */
function maxSimsForLevel(level: number): number {
  if (level >= 8) return 200;
  if (level >= 7) return 80;
  if (level >= 6) return 32;
  return 0;
}

function resolveDefaultModelPath(): string {
  if (process.env.GOROWNET_MODEL_PATH) return process.env.GOROWNET_MODEL_PATH;
  const candidates = [
    // Production bundle: dist/gorownet-worker.js -> dist/models/gorownet_main.onnx
    fileURLToPath(new URL('./models/gorownet_main.onnx', import.meta.url)),
    // Dev / vitest source: server/src/bots/gorownetWorker.ts -> server/models/gorownet_main.onnx
    fileURLToPath(new URL('../../models/gorownet_main.onnx', import.meta.url)),
  ];
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return candidates[0]!;
}

function secondLastMoveFromHistory(moves: string[], size: number): number | null {
  if (moves.length < 2) return null;
  return fromCoord(moves[moves.length - 2]!, size);
}

function isThinkRequest(msg: unknown): msg is GorownetThinkRequest {
  if (!msg || typeof msg !== 'object') return false;
  const m = msg as Partial<GorownetThinkRequest>;
  return (
    m.type === 'think' &&
    Number.isInteger(m.id) &&
    typeof m.level === 'number' &&
    typeof m.timeMs === 'number' &&
    Array.isArray(m.moves) &&
    !!m.position &&
    typeof m.position === 'object' &&
    Array.isArray(m.position.board)
  );
}

const port = parentPort;
if (!port) throw new Error('bots/gorownetWorker.ts must run inside a worker thread');

const init = workerData as Partial<GorownetWorkerInit> | undefined;
const stopFlag = init?.stopFlag instanceof Int32Array ? init.stopFlag : null;
const shouldStop = stopFlag ? () => Atomics.load(stopFlag, 0) !== 0 : undefined;
const modelPath = init?.modelPath ?? resolveDefaultModelPath();

let sessionPromise: Promise<ort.InferenceSession> | null = null;
function getSession(): Promise<ort.InferenceSession> {
  if (!sessionPromise) {
    sessionPromise = ort.InferenceSession.create(modelPath, {
      executionProviders: ['cpu'],
      intraOpNumThreads: 1,
      interOpNumThreads: 1,
    });
  }
  return sessionPromise;
}

const evaluate: BoardEvaluator = async (planes) => {
  const session = await getSession();
  const input = new ort.Tensor('float32', planes, [1, FEATURE_PLANES, BOARD_SIZE, BOARD_SIZE]);
  const outputs = await session.run({ board_planes: input });
  const names = session.outputNames;
  const polTensor = outputs[names[0]!]!;
  const wdlTensor = outputs[names[1]!]!;
  return {
    policyLogits: polTensor.data as Float32Array,
    wdlLogits: wdlTensor.data as Float32Array,
  };
};

// Serialize messages so each ONNX session only runs one search at a time.
let chain: Promise<void> = Promise.resolve();

port.on('message', (msg: unknown) => {
  if (!isThinkRequest(msg)) return;
  chain = chain.then(async () => {
    const started = Date.now();
    let reply: GorownetWorkerReply;
    try {
      const secondLastMove = secondLastMoveFromHistory(msg.moves, msg.position.size);
      const move = await searchGorownetMove(msg.position, evaluate, {
        maxSims: maxSimsForLevel(msg.level),
        timeMs: msg.timeMs,
        secondLastMove,
        shouldStop,
      });
      reply = { type: 'move', id: msg.id, move, elapsedMs: Date.now() - started };
    } catch (err) {
      reply = { type: 'error', id: msg.id, message: err instanceof Error ? err.message : String(err) };
    }
    port.postMessage(reply);
  });
});

// Pre-warm ONNX session on worker start so ready signals a live model.
void getSession()
  .then(() => {
    port.postMessage({ type: 'ready' } satisfies GorownetWorkerReply);
  })
  .catch((err) => {
    // Still emit ready so queued requests receive the error and fall back cleanly.
    console.error('[bots] gorownet failed to load model', modelPath, err);
    port.postMessage({ type: 'ready' } satisfies GorownetWorkerReply);
  });
