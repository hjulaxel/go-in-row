/**
 * The built-in brain ('builtin'): the shared AI (shared/src/ai) running in a
 * small pool of worker threads (bots/worker.ts), so bot searches never block
 * the event loop.
 *
 * - Pool size: BOT_WORKERS (default 1, at most 2). Workers start lazily on
 *   the first request, never keep the process alive (unref), and are retired
 *   after 10 idle minutes.
 * - Requests queue FIFO. Each one may run for its budget + 2 s; after that
 *   the worker is considered stuck: it is replaced and a quick in-thread
 *   shallow move is returned instead.
 * - Abort (the AbortSignal passed to chooseMove): the promise rejects with
 *   the signal's reason at once, the search in the worker is cut short via a
 *   shared stop flag, and its result is dropped.
 * - A crashed worker is respawned; its request gets the in-thread fallback
 *   move. Three failures within a minute switch the pool to in-thread
 *   fallback moves for five minutes (so a broken install cannot crash-loop).
 *
 * The worker file is resolved next to this module: `worker.ts` through tsx
 * when running from source, `bot-worker.js` when running from the bundled
 * dist/ (server/build.mjs emits both bundles side by side).
 */
import { Worker } from 'node:worker_threads';
import { isLegal, legalMoves, type Position } from '@gir/shared';
import { chooseMove, MAX_LEVEL, MIN_LEVEL } from '@gir/shared/ai';
import type { BotBrain, MoveRequest } from './brain';
import type { ThinkRequest, WorkerInit, WorkerReply } from './worker';

/** Upper bound for BOT_WORKERS (each worker is a full search thread). */
export const MAX_BOT_WORKERS = 2;
/** Extra time a worker gets beyond the request's budget before it is replaced. */
const TIMEOUT_GRACE_MS = 2000;
/** Extra allowance for a worker that is still starting up (tsx compiles on the fly in dev). */
const BOOT_GRACE_MS = 15_000;
const CRASH_WINDOW_MS = 60_000;
const MAX_CRASHES_IN_WINDOW = 3;
const DEGRADED_MS = 5 * 60_000;
const IDLE_RETIRE_MS = 10 * 60_000;
/** Budget of the in-thread fallback search (blocks the event loop briefly). */
const FALLBACK_TIME_MS = 60;
const MIN_BUDGET_MS = 20;
const MAX_BUDGET_MS = 120_000;

export interface WorkerSpec {
  url: URL;
  execArgv: string[];
}

/** Where the worker script lives for the current runtime (source via tsx, or bundled dist). */
export function resolveWorkerSpec(moduleUrl: string = import.meta.url): WorkerSpec {
  const fromSource = new URL(moduleUrl).pathname.endsWith('.ts');
  return fromSource
    ? { url: new URL('./worker.ts', moduleUrl), execArgv: ['--import', 'tsx'] }
    : { url: new URL('./bot-worker.js', moduleUrl), execArgv: [] };
}

/** Pool size from BOT_WORKERS: default 1, clamped to 1..MAX_BOT_WORKERS. */
export function poolSizeFromEnv(raw: string | undefined = process.env.BOT_WORKERS): number {
  const n = Math.floor(Number(raw));
  if (!raw || !Number.isFinite(n) || n < 1) return 1;
  return Math.min(MAX_BOT_WORKERS, n);
}

function abortReason(signal: AbortSignal): Error {
  const reason: unknown = signal.reason;
  if (reason instanceof Error) return reason;
  const err = new Error(typeof reason === 'string' ? reason : 'The move request was aborted');
  err.name = 'AbortError';
  return err;
}

/**
 * A quick, always-legal move computed on the calling thread: a shallow
 * search, or failing that any legal move. Null only when none exists.
 */
export function fallbackMove(position: Position, level: number): number | null {
  try {
    const m = chooseMove(position, Math.min(level, 4), { timeMs: FALLBACK_TIME_MS, maxDepth: 2 });
    if (m !== null && isLegal(position, m)) return m;
  } catch (err) {
    console.error('[bots] in-thread fallback search failed', err);
  }
  const moves = legalMoves(position);
  return moves.length ? moves[Math.floor(moves.length / 2)] : null;
}

interface Job {
  id: number;
  position: Position;
  level: number;
  timeMs: number;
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

export interface PoolStats {
  workers: number;
  busy: number;
  queued: number;
  degraded: boolean;
}

export interface WorkerPoolOptions {
  size?: number;
  /** Override the worker script (tests). */
  spec?: WorkerSpec;
}

/** FIFO pool of AI worker threads. */
export class WorkerPool {
  private readonly size: number;
  private readonly spec: WorkerSpec;
  private readonly slots: Slot[] = [];
  private readonly queue: Job[] = [];
  private nextId = 1;
  private crashes: number[] = [];
  private degradedUntil = 0;
  private closed = false;

  constructor(opts: WorkerPoolOptions = {}) {
    this.size = Math.max(1, Math.min(MAX_BOT_WORKERS, Math.floor(opts.size ?? poolSizeFromEnv())));
    this.spec = opts.spec ?? resolveWorkerSpec();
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

  /** Choose a move for `req.position`; rejects only when aborted or the pool is closed. */
  run(req: MoveRequest, signal: AbortSignal): Promise<number | null> {
    if (signal.aborted) return Promise.reject(abortReason(signal));
    if (this.closed) return Promise.reject(new Error('The built-in brain has been shut down'));
    const position = req.position;
    if (!position || !Array.isArray(position.board) || position.board.length !== position.size * position.size) {
      return Promise.reject(new Error('Invalid position'));
    }
    if (position.outcome) return Promise.resolve(null);
    const level = Math.min(MAX_LEVEL, Math.max(MIN_LEVEL, Math.round(Number(req.level) || MIN_LEVEL)));
    const budget = Number(req.timeBudgetMs);
    const timeMs = Math.min(MAX_BUDGET_MS, Math.max(MIN_BUDGET_MS, Number.isFinite(budget) ? budget : 1000));

    return new Promise<number | null>((resolve, reject) => {
      const job: Job = {
        id: this.nextId++,
        position,
        level,
        timeMs,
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

  /** Terminate every worker; pending and queued requests reject. */
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    const err = new Error('The built-in brain has been shut down');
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

  /* ------------------------------------------------------------------ */

  private pump(): void {
    while (!this.closed && this.queue.length) {
      if (Date.now() < this.degradedUntil) {
        const job = this.queue.shift()!;
        // Off the current call stack, so run() always returns first.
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
    let worker: Worker;
    try {
      worker = new Worker(this.spec.url, {
        execArgv: this.spec.execArgv,
        workerData: { stopFlag: stop } satisfies WorkerInit,
        name: 'gir-bot-worker',
        resourceLimits: { maxOldGenerationSizeMb: 256 },
      });
    } catch (err) {
      console.error('[bots] could not start an AI worker', err);
      this.recordCrash();
      return null;
    }
    worker.unref();
    const slot: Slot = { worker, stop, ready: false, dead: false, job: null, idleTimer: null };
    worker.on('message', (msg: WorkerReply) => this.onMessage(slot, msg));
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
    const msg: ThinkRequest = { type: 'think', id: job.id, position: job.position, level: job.level, timeMs: job.timeMs };
    try {
      slot.worker.postMessage(msg);
    } catch (err) {
      console.error('[bots] could not send a request to the AI worker', err);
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

  private onMessage(slot: Slot, msg: WorkerReply): void {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'ready') {
      slot.ready = true;
      // A job sent during start-up begins now: drop the start-up allowance.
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
        if (msg.type === 'error') console.error(`[bots] AI worker failed: ${msg.message}`);
        else console.error('[bots] AI worker returned an illegal move', msg.move);
        this.settle(job, fallbackMove(job.position, job.level));
      }
    }
    this.scheduleIdleRetire(slot);
    this.pump();
  }

  /** A worker's answer must be a legal move (null only when none exists). */
  private acceptable(position: Position, move: number | null): boolean {
    if (move === null) return legalMoves(position).length === 0;
    return Number.isInteger(move) && isLegal(position, move);
  }

  private onTimeout(slot: Slot, job: Job, limitMs: number): void {
    if (slot.job !== job) return;
    console.warn(`[bots] AI worker did not answer within ${limitMs} ms; restarting it`);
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
      console.error('[bots] AI worker crashed', err);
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
    // Cut the search short; the slot stays busy until the worker answers
    // (the job's timeout still guards it) and the answer is then dropped.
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
      console.error(`[bots] AI workers keep failing; using quick in-thread moves for ${DEGRADED_MS / 60_000} minutes`);
    }
  }
}

/* ------------------------------------------------------------------ */
/* The brain                                                           */
/* ------------------------------------------------------------------ */

export interface BuiltinBrain extends BotBrain {
  /** Pool diagnostics. */
  stats(): PoolStats;
}

let sharedPool: WorkerPool | null = null;

function defaultPool(): WorkerPool {
  if (!sharedPool || sharedPool.isClosed) sharedPool = new WorkerPool();
  return sharedPool;
}

/**
 * The built-in brain. Without options every brain shares one lazily started
 * pool (registerBots() may create brains repeatedly); pass `pool` to use a
 * dedicated one (tests).
 */
export function createBuiltinBrain(opts: { pool?: WorkerPool } = {}): BuiltinBrain {
  const pool = () => opts.pool ?? defaultPool();
  return {
    id: 'builtin',
    chooseMove: (req, signal) => pool().run(req, signal),
    stats: () => pool().stats(),
  };
}

/** Stop the shared worker pool (graceful shutdown, tests). A later request starts a new one. */
export async function shutdownBuiltinBrain(): Promise<void> {
  const pool = sharedPool;
  sharedPool = null;
  await pool?.close();
}
