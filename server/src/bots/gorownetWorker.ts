/**
 * Worker-thread entry of the GoRowNet neural brains ('gorownet', 'gorownet-mini',
 * 'gorownet-micro', 'gorownet-nano'): lazily loads checkpoint ONNX models via
 * `onnxruntime-node` and runs PUCT MCTS off the main event loop.
 *
 * Production: `server/build.mjs` bundles this file to `dist/gorownet-worker.js`
 * and copies `models/gorownet_*.onnx` into `dist/models/`.
 * Development / tests: started from source via `--import tsx`.
 */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parentPort, workerData } from 'node:worker_threads';
import * as ort from 'onnxruntime-node';
import { BOARD_SIZE, fromCoord, type Position } from '@gir/shared';
import { FEATURE_PLANES } from './gorownetFeatures';
import { searchGorownetMove, type BoardEvaluator } from './gorownetMcts';

export type GorownetModelKey = 'nano' | 'micro' | 'mini' | 'main';

export const MODEL_FILES: Record<GorownetModelKey, string> = {
  nano: 'gorownet_5k.onnx',
  micro: 'gorownet_20k.onnx',
  mini: 'gorownet_50k.onnx',
  main: 'gorownet_main.onnx',
};

export interface GorownetThinkRequest {
  type: 'think';
  id: number;
  position: Position;
  moves: string[];
  level: number;
  timeMs: number;
  modelKey: GorownetModelKey;
  maxSims: number;
}

export type GorownetWorkerReply =
  | { type: 'ready' }
  | { type: 'move'; id: number; move: number | null; elapsedMs: number }
  | { type: 'error'; id: number; message: string };

export interface GorownetWorkerInit {
  stopFlag: Int32Array;
  modelPath?: string;
}

function resolveModelPath(modelKey: GorownetModelKey, override?: string): string {
  if (override) return override;
  if (modelKey === 'main' && process.env.GOROWNET_MODEL_PATH) return process.env.GOROWNET_MODEL_PATH;
  const filename = MODEL_FILES[modelKey] ?? MODEL_FILES.main;
  const candidates = [
    // Production bundle: dist/gorownet-worker.js -> dist/models/<file>
    fileURLToPath(new URL(`./models/${filename}`, import.meta.url)),
    // Dev / vitest source: server/src/bots/gorownetWorker.ts -> server/models/<file>
    fileURLToPath(new URL(`../../models/${filename}`, import.meta.url)),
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
    typeof m.maxSims === 'number' &&
    typeof m.modelKey === 'string' &&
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
const overridePath = init?.modelPath;

const sessions = new Map<string, Promise<ort.InferenceSession>>();

function getSession(modelKey: GorownetModelKey): Promise<ort.InferenceSession> {
  const key = overridePath ? `override:${overridePath}` : modelKey;
  let p = sessions.get(key);
  if (!p) {
    const path = resolveModelPath(modelKey, overridePath);
    p = ort.InferenceSession.create(path, {
      executionProviders: ['cpu'],
      intraOpNumThreads: 1,
      interOpNumThreads: 1,
    });
    sessions.set(key, p);
  }
  return p;
}

function evaluatorFor(modelKey: GorownetModelKey): BoardEvaluator {
  return async (planes) => {
    const session = await getSession(modelKey);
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
}

let chain: Promise<void> = Promise.resolve();

port.on('message', (msg: unknown) => {
  if (!isThinkRequest(msg)) return;
  chain = chain.then(async () => {
    const started = Date.now();
    let reply: GorownetWorkerReply;
    try {
      const secondLastMove = secondLastMoveFromHistory(msg.moves, msg.position.size);
      const move = await searchGorownetMove(msg.position, evaluatorFor(msg.modelKey), {
        maxSims: msg.maxSims,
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

port.postMessage({ type: 'ready' } satisfies GorownetWorkerReply);
