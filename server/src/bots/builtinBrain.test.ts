import { afterAll, describe, expect, it } from 'vitest';
import { isLegal, positionAfter, type Position } from '@gir/shared';
import type { MoveRequest } from './brain';
import {
  createBuiltinBrain,
  fallbackMove,
  poolSizeFromEnv,
  resolveWorkerSpec,
  shutdownBuiltinBrain,
  WorkerPool,
} from './builtinBrain';

const midgame = positionAfter(['G7', 'H8', 'H7', 'F7', 'G8', 'G6', 'J6', 'F9']);
/** A quiet opening: no forced result, so a full-strength search uses its whole budget. */
const opening = positionAfter(['G7', 'H8']);

function request(position: Position, level: number, timeBudgetMs: number): MoveRequest {
  return {
    gameId: 'test',
    moves: [],
    position,
    color: position.toMove,
    level,
    timeControl: { kind: 'unlimited' },
    remainingMs: null,
    timeBudgetMs,
  };
}

const live = () => new AbortController().signal;

afterAll(async () => {
  await shutdownBuiltinBrain();
});

describe('builtin brain (worker pool)', () => {
  const brain = createBuiltinBrain();

  it('has the id "builtin" and returns legal moves', async () => {
    expect(brain.id).toBe('builtin');
    for (const level of [1, 8]) {
      const m = await brain.chooseMove(request(midgame, level, 150), live());
      expect(m).not.toBeNull();
      expect(isLegal(midgame, m!)).toBe(true);
    }
  });

  it('serves concurrent requests in order without blocking the event loop', async () => {
    let ticks = 0;
    const timer = setInterval(() => ticks++, 5);
    const results = await Promise.all([1, 4, 8].map((level) => brain.chooseMove(request(midgame, level, 200), live())));
    clearInterval(timer);
    for (const m of results) expect(isLegal(midgame, m!)).toBe(true);
    expect(ticks).toBeGreaterThan(5);
  });

  it('rejects at once when aborted mid-search and frees the worker', async () => {
    const ac = new AbortController();
    const started = Date.now();
    const pending = brain.chooseMove(request(opening, 8, 20_000), ac.signal);
    setTimeout(() => ac.abort(), 80);
    await expect(pending).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(1000);
    // The stop flag cut the search short: the next request is answered promptly.
    const next = Date.now();
    const m = await brain.chooseMove(request(midgame, 3, 100), live());
    expect(isLegal(midgame, m!)).toBe(true);
    expect(Date.now() - next).toBeLessThan(3000);
  });

  it('rejects queued and already-aborted requests', async () => {
    const ac = new AbortController();
    ac.abort();
    await expect(brain.chooseMove(request(midgame, 5, 100), ac.signal)).rejects.toThrow();

    const first = brain.chooseMove(request(opening, 8, 400), live());
    const queuedCtl = new AbortController();
    const queued = brain.chooseMove(request(opening, 8, 400), queuedCtl.signal);
    queuedCtl.abort();
    await expect(queued).rejects.toThrow();
    expect(isLegal(opening, (await first)!)).toBe(true);
  });

  it('ignores an abort that arrives after the answer', async () => {
    const ac = new AbortController();
    const m = await brain.chooseMove(request(midgame, 2, 50), ac.signal);
    ac.abort();
    expect(isLegal(midgame, m!)).toBe(true);
  });

  it('answers null for a finished game', async () => {
    const won = positionAfter(['G7', 'G8', 'H7', 'H8', 'J7', 'J8', 'K7', 'K8', 'L7']);
    expect(won.outcome).not.toBeNull();
    expect(await brain.chooseMove(request(won, 8, 100), live())).toBeNull();
  });
});

describe('worker failures', () => {
  it('falls back to an in-thread move when the worker crashes', async () => {
    const pool = new WorkerPool({
      size: 1,
      spec: { url: new URL('data:text/javascript,throw new Error("boom")'), execArgv: [] },
    });
    const brain = createBuiltinBrain({ pool });
    try {
      const m = await brain.chooseMove(request(midgame, 6, 100), live());
      expect(isLegal(midgame, m!)).toBe(true);
    } finally {
      await pool.close();
    }
  });

  it('replaces a worker that never answers and still returns a legal move', async () => {
    // A worker that stays alive but ignores every message.
    const pool = new WorkerPool({
      size: 1,
      spec: {
        url: new URL(
          'data:text/javascript,import { parentPort } from "node:worker_threads"; parentPort.postMessage({ type: "ready" }); setInterval(() => {}, 1000);',
        ),
        execArgv: [],
      },
    });
    const brain = createBuiltinBrain({ pool });
    try {
      const started = Date.now();
      const m = await brain.chooseMove(request(midgame, 6, 50), live());
      expect(isLegal(midgame, m!)).toBe(true);
      const waited = Date.now() - started;
      expect(waited).toBeGreaterThanOrEqual(2000);
      expect(waited).toBeLessThan(10_000);
      expect(pool.stats().workers).toBe(0);
    } finally {
      await pool.close();
    }
  }, 30_000);

  it('rejects requests after close', async () => {
    const pool = new WorkerPool({ size: 1 });
    await pool.close();
    await expect(createBuiltinBrain({ pool }).chooseMove(request(midgame, 3, 50), live())).rejects.toThrow(/shut down/);
  });
});

describe('helpers', () => {
  it('parses BOT_WORKERS', () => {
    expect(poolSizeFromEnv(undefined)).toBe(1);
    expect(poolSizeFromEnv('')).toBe(1);
    expect(poolSizeFromEnv('abc')).toBe(1);
    expect(poolSizeFromEnv('0')).toBe(1);
    expect(poolSizeFromEnv('2')).toBe(2);
    expect(poolSizeFromEnv('16')).toBe(2);
  });

  it('resolves the worker for source and bundled runs', () => {
    const src = resolveWorkerSpec('file:///app/server/src/bots/builtinBrain.ts');
    expect(src.url.pathname).toBe('/app/server/src/bots/worker.ts');
    expect(src.execArgv).toEqual(['--import', 'tsx']);
    const dist = resolveWorkerSpec('file:///app/server/dist/index.js');
    expect(dist.url.pathname).toBe('/app/server/dist/bot-worker.js');
    expect(dist.execArgv).toEqual([]);
  });

  it('computes a legal fallback move', () => {
    const m = fallbackMove(midgame, 8);
    expect(isLegal(midgame, m!)).toBe(true);
  });
});
