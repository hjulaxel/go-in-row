/**
 * The GoRowNet neural brain ('gorownet'): runs `gorownet_main.onnx` (2.7 MB,
 * 696k params, trained on 4.66M self-play games) + PUCT MCTS on CPU inside a
 * lazily started worker-thread pool (`bots/gorownetWorker.ts`).
 *
 * Lifecycle mirrors `builtinBrain.ts`:
 * - Pool size: GOROWNET_WORKERS (default 1, max 2). Workers start on the first
 *   request, are unref'd, and retire after 10 idle minutes so Railway can sleep.
 * - AbortSignal cuts the MCTS search immediately via a SharedArrayBuffer flag.
 * - Any model/worker error, crash, or timeout falls back to `fallbackMove`
 *   (the built-in engine) so games never stall or crash-loop.
 */
import { Worker } from 'node:worker_threads';
import { isLegal, legalMoves, type Position } from '@gir/shared';
import { MAX_LEVEL, MIN_LEVEL } from '@gir/shared/ai';
import type { BotBrain, MoveRequest } from './brain';
import { fallbackMove, type PoolStats, type WorkerSpec } from './builtinBrain';
import type { GorownetModelKey, GorownetThinkRequest, GorownetWorkerInit, GorownetWorkerReply } from './gorownetWorker';

export const MAX_GOROWNET_WORKERS = 2;
const TIMEOUT_GRACE_MS = 2500;
const BOOT_GRACE_MS = 20_000;
const CRASH_WINDOW_MS = 60_000;
const MAX_CRASHES_IN_WINDOW = 3;
const DEGRADED_MS = 5 * 60_000;
const IDLE_RETIRE_MS = 10 * 60_000;
const MIN_BUDGET_MS = 20;
const MAX_BUDGET_MS = 120_000;

export function resolveGorownetWorkerSpec(moduleUrl: string = import.meta.url): WorkerSpec {
  const fromSource = new URL(moduleUrl).pathname.endsWith('.ts');
  return fromSource
    ? { url: new URL('./gorownetWorker.ts', moduleUrl), execArgv: ['--import', 'tsx'] }
    : { url: new URL('./gorownet-worker.js', moduleUrl), execArgv: [] };
}

export function gorownetPoolSizeFromEnv(raw: string | undefined = process.env.GOROWNET_WORKERS): number {
  const n = Math.floor(Number(raw));
  if (!raw || !Number.isFinite(n) || n < 1) return 1;
  return Math.min(MAX_GOROWNET_WORKERS, n);
}

function abortReason(signal: AbortSignal): Error {
  const reason: unknown = signal.reason;
  if (reason instanceof Error) return reason;
  const err = new Error(typeof reason === 'string' ? reason : 'The move request was aborted');
  err.name = 'AbortError';
  return err;
}

interface Job {
  id: number;
  position: Position;
  moves: string[];
  level: number;
  timeMs: number;
  modelKey: GorownetModelKey;
  maxSims: number;
  signal: AbortSignal;
  onAbort: () => void;
  resolve: (move: number | null) => void;
  reject: (err: Error) => void;
  settled: boolean;
  timer: NodeJS.Timeout | null;
}

interface Slot {
  worker: Worker;
  stop: Int32Array;
  ready: boolean;
  dead: boolean;
  job: Job | null;
  idleTimer: NodeJS.Timeout | null;
}

export interface GorownetPoolOptions {
  size?: number;
  spec?: WorkerSpec;
  modelPath?: string;
}

export class GorownetWorkerPool {
  private readonly size: number;
  private readonly spec: WorkerSpec;
  private readonly modelPath: string | undefined;
  private readonly slots: Slot[] = [];
  private readonly queue: Job[] = [];
  private nextId = 1;
  private crashes: number[] = [];
  private degradedUntil = 0;
  private closed = false;

  constructor(opts: GorownetPoolOptions = {}) {
    this.size = Math.max(1, Math.min(MAX_GOROWNET_WORKERS, Math.floor(opts.size ?? gorownetPoolSizeFromEnv())));
    this.spec = opts.spec ?? resolveGorownetWorkerSpec();
    this.modelPath = opts.modelPath;
  }

  get isClosed(): boolean {
    return this.closed;
  }

  stats(): PoolStats {
    return {
      workers: this.slots.length,
      busy: this.slots.filter((s) => s.job).length,
      queued: this.queue.length,
      degraded: Date.now() < this.degradedUntil,
    };
  }

  run(
    req: MoveRequest,
    signal: AbortSignal,
    opts: { modelKey?: GorownetModelKey; maxSims?: number } = {},
  ): Promise<number | null> {
    if (signal.aborted) return Promise.reject(abortReason(signal));
    if (this.closed) return Promise.reject(new Error('The GoRowNet brain has been shut down'));
    const position = req.position;
    if (!position || !Array.isArray(position.board) || position.board.length !== position.size * position.size) {
      return Promise.reject(new Error('Invalid position'));
    }
    if (position.outcome) return Promise.resolve(null);
    const level = Math.min(MAX_LEVEL, Math.max(MIN_LEVEL, Math.round(Number(req.level) || MAX_LEVEL)));
    const budget = Number(req.timeBudgetMs);
    const timeMs = Math.min(MAX_BUDGET_MS, Math.max(MIN_BUDGET_MS, Number.isFinite(budget) ? budget : 1000));
    const modelKey: GorownetModelKey = opts.modelKey ?? 'main';
    const maxSims = opts.maxSims ?? 200;

    return new Promise<number | null>((resolve, reject) => {
      const job: Job = {
        id: this.nextId++,
        position,
        moves: Array.isArray(req.moves) ? req.moves : [],
        level,
        timeMs,
        modelKey,
        maxSims,
        signal,
        onAbort: () => this.abort(job),
        resolve,
        reject,
        settled: false,
        timer: null,
      };
      signal.addEventListener('abort', job.onAbort, { once: true });
      this.queue.push(job);
      this.pump();
    });
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    const err = new Error('The GoRowNet brain has been shut down');
    for (const job of this.queue.splice(0)) this.fail(job, err);
    const exits: Promise<unknown>[] = [];
    for (const slot of this.slots.splice(0)) {
      slot.dead = true;
      if (slot.idleTimer) clearTimeout(slot.idleTimer);
      if (slot.job) this.fail(slot.job, err);
      exits.push(slot.worker.terminate().catch(() => undefined));
    }
    await Promise.all(exits);
  }

  private pump(): void {
    while (!this.closed && this.queue.length) {
      if (Date.now() < this.degradedUntil) {
        const job = this.queue.shift()!;
        setImmediate(() => this.settle(job, fallbackMove(job.position, job.level)));
        continue;
      }
      let slot = this.slots.find((s) => !s.job && !s.dead);
      if (!slot && this.slots.length < this.size) slot = this.spawn() ?? undefined;
      if (!slot) break;
      this.dispatch(slot, this.queue.shift()!);
    }
  }

  private spawn(): Slot | null {
    const stop = new Int32Array(new SharedArrayBuffer(4));
    const workerData: GorownetWorkerInit = this.modelPath ? { stopFlag: stop, modelPath: this.modelPath } : { stopFlag: stop };
    let worker: Worker;
    try {
      worker = new Worker(this.spec.url, {
        execArgv: this.spec.execArgv,
        workerData,
        name: 'gir-gorownet-worker',
        resourceLimits: { maxOldGenerationSizeMb: 384 },
      });
    } catch (err) {
      console.error('[bots] could not start a GoRowNet worker', err);
      this.recordCrash();
      return null;
    }
    worker.unref();
    const slot: Slot = { worker, stop, ready: false, dead: false, job: null, idleTimer: null };
    worker.on('message', (msg: GorownetWorkerReply) => this.onMessage(slot, msg));
    worker.on('error', (err) => this.onExit(slot, err));
    worker.on('exit', (code) => this.onExit(slot, code === 0 ? null : new Error(`exit code ${code}`)));
    this.slots.push(slot);
    return slot;
  }

  private dispatch(slot: Slot, job: Job): void {
    if (slot.idleTimer) {
      clearTimeout(slot.idleTimer);
      slot.idleTimer = null;
    }
    slot.job = job;
    Atomics.store(slot.stop, 0, 0);
    const msg: GorownetThinkRequest = {
      type: 'think',
      id: job.id,
      position: job.position,
      moves: job.moves,
      level: job.level,
      timeMs: job.timeMs,
      modelKey: job.modelKey,
      maxSims: job.maxSims,
    };
    try {
      slot.worker.postMessage(msg);
    } catch (err) {
      console.error('[bots] could not send request to GoRowNet worker', err);
      slot.job = null;
      this.retire(slot);
      this.recordCrash();
      this.settle(job, fallbackMove(job.position, job.level));
      return;
    }
    this.armTimeout(slot, job, job.timeMs + TIMEOUT_GRACE_MS + (slot.ready ? 0 : BOOT_GRACE_MS));
  }

  private armTimeout(slot: Slot, job: Job, limitMs: number): void {
    if (job.timer) clearTimeout(job.timer);
    job.timer = setTimeout(() => this.onTimeout(slot, job, limitMs), limitMs);
    job.timer.unref();
  }

  private onMessage(slot: Slot, msg: GorownetWorkerReply): void {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'ready') {
      slot.ready = true;
      if (slot.job) this.armTimeout(slot, slot.job, slot.job.timeMs + TIMEOUT_GRACE_MS);
      return;
    }
    const job = slot.job;
    if (!job || job.id !== msg.id) return;
    slot.job = null;
    if (job.timer) clearTimeout(job.timer);
    if (!job.settled) {
      if (msg.type === 'move' && this.acceptable(job.position, msg.move)) {
        this.settle(job, msg.move);
      } else {
        if (msg.type === 'error') {
          console.error(`[bots] GoRowNet worker failed: ${msg.message}`);
          this.recordCrash();
        } else {
          console.error('[bots] GoRowNet worker returned an illegal move', msg.move);
        }
        this.settle(job, fallbackMove(job.position, job.level));
      }
    }
    this.scheduleIdleRetire(slot);
    this.pump();
  }

  private acceptable(position: Position, move: number | null): boolean {
    if (move === null) return legalMoves(position).length === 0;
    return Number.isInteger(move) && isLegal(position, move);
  }

  private onTimeout(slot: Slot, job: Job, limitMs: number): void {
    if (slot.job !== job) return;
    console.warn(`[bots] GoRowNet worker did not answer within ${limitMs} ms; restarting it`);
    slot.job = null;
    this.retire(slot);
    this.recordCrash();
    this.settle(job, fallbackMove(job.position, job.level));
    this.pump();
  }

  private onExit(slot: Slot, err: Error | null): void {
    if (slot.dead) return;
    slot.dead = true;
    this.removeSlot(slot);
    if (this.closed) return;
    if (err) {
      console.error('[bots] GoRowNet worker crashed', err);
      this.recordCrash();
    }
    const job = slot.job;
    slot.job = null;
    if (job) {
      if (job.timer) clearTimeout(job.timer);
      this.settle(job, fallbackMove(job.position, job.level));
    }
    this.pump();
  }

  private abort(job: Job): void {
    if (job.settled) return;
    const queued = this.queue.indexOf(job);
    if (queued >= 0) this.queue.splice(queued, 1);
    const slot = this.slots.find((s) => s.job === job);
    if (slot) Atomics.store(slot.stop, 0, 1);
    this.fail(job, abortReason(job.signal));
  }

  private settle(job: Job, move: number | null): void {
    if (job.settled) return;
    job.settled = true;
    job.signal.removeEventListener('abort', job.onAbort);
    job.resolve(move);
  }

  private fail(job: Job, err: Error): void {
    if (job.settled) return;
    job.settled = true;
    job.signal.removeEventListener('abort', job.onAbort);
    job.reject(err);
  }

  private retire(slot: Slot): void {
    if (slot.dead) return;
    slot.dead = true;
    if (slot.idleTimer) clearTimeout(slot.idleTimer);
    this.removeSlot(slot);
    slot.worker.terminate().catch(() => undefined);
  }

  private removeSlot(slot: Slot): void {
    const i = this.slots.indexOf(slot);
    if (i >= 0) this.slots.splice(i, 1);
  }

  private scheduleIdleRetire(slot: Slot): void {
    if (slot.idleTimer) clearTimeout(slot.idleTimer);
    slot.idleTimer = setTimeout(() => {
      if (!slot.job && !slot.dead) this.retire(slot);
    }, IDLE_RETIRE_MS);
    slot.idleTimer.unref();
  }

  private recordCrash(): void {
    const now = Date.now();
    this.crashes = this.crashes.filter((t) => now - t < CRASH_WINDOW_MS);
    this.crashes.push(now);
    if (this.crashes.length >= MAX_CRASHES_IN_WINDOW && now >= this.degradedUntil) {
      this.degradedUntil = now + DEGRADED_MS;
      this.crashes = [];
      console.error(`[bots] GoRowNet workers keep failing; falling back to built-in moves for ${DEGRADED_MS / 60_000} minutes`);
    }
  }
}

export interface GorownetBrain extends BotBrain {
  stats(): PoolStats;
}

let sharedPool: GorownetWorkerPool | null = null;

function defaultPool(): GorownetWorkerPool {
  if (!sharedPool || sharedPool.isClosed) sharedPool = new GorownetWorkerPool();
  return sharedPool;
}

export interface CreateGorownetBrainOptions {
  id?: string;
  modelKey?: GorownetModelKey;
  maxSims?: number;
  pool?: GorownetWorkerPool;
}

export function createGorownetBrain(opts: CreateGorownetBrainOptions = {}): GorownetBrain {
  const pool = () => opts.pool ?? defaultPool();
  const id = opts.id ?? 'gorownet';
  const modelKey: GorownetModelKey = opts.modelKey ?? 'main';
  const maxSims = opts.maxSims ?? 200;
  return {
    id,
    chooseMove: (req, signal) => pool().run(req, signal, { modelKey, maxSims }),
    stats: () => pool().stats(),
  };
}

export async function shutdownGorownetBrain(): Promise<void> {
  const pool = sharedPool;
  sharedPool = null;
  await pool?.close();
}
