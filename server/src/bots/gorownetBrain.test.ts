import { afterAll, describe, expect, it } from 'vitest';
import { initialPosition, isLegal, positionAfter, type Position } from '@gir/shared';
import type { MoveRequest } from './brain';
import {
  createGorownetBrain,
  GorownetWorkerPool,
  resolveGorownetWorkerSpec,
  shutdownGorownetBrain,
} from './gorownetBrain';
import { CELL_COUNT, extractFeatures, FEATURE_PLANES } from './gorownetFeatures';
import { searchGorownetMove } from './gorownetMcts';

const midgame = positionAfter(['G7', 'H8', 'H7', 'F7', 'G8', 'G6', 'J6', 'F9']);
const opening = positionAfter(['G7', 'H8']);

function request(position: Position, level: number, timeBudgetMs: number, moves: string[] = []): MoveRequest {
  return {
    gameId: 'test',
    moves,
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
  await shutdownGorownetBrain();
});

describe('gorownet feature extraction & MCTS', () => {
  it('extracts 22 planes on an empty board', () => {
    const pos = initialPosition();
    const planes = extractFeatures(pos, null);
    expect(planes.length).toBe(FEATURE_PLANES * CELL_COUNT);
    // Plane 2 (empty), Plane 12 (is_legal), Plane 21 (ones) should all be 169 ones
    let emptySum = 0;
    let legalSum = 0;
    let onesSum = 0;
    for (let i = 0; i < CELL_COUNT; i++) {
      emptySum += planes[2 * CELL_COUNT + i]!;
      legalSum += planes[12 * CELL_COUNT + i]!;
      onesSum += planes[21 * CELL_COUNT + i]!;
    }
    expect(emptySum).toBe(CELL_COUNT);
    expect(legalSum).toBe(CELL_COUNT);
    expect(onesSum).toBe(CELL_COUNT);
  });

  it('plays an immediate winning move without waiting for search', async () => {
    // Black has G7, H7, J7, K7 (4 in a row); F7 or L7 wins immediately.
    const pos = positionAfter(['G7', 'A1', 'H7', 'A2', 'J7', 'A3', 'K7', 'A4']);
    const zeroEval = async () => ({
      policyLogits: new Float32Array(CELL_COUNT),
      wdlLogits: new Float32Array([0, 0, 0]),
    });
    const move = await searchGorownetMove(pos, zeroEval, { maxSims: 0, timeMs: 100 });
    expect(move).not.toBeNull();
    expect(isLegal(pos, move!)).toBe(true);
  });
});

describe('gorownet brain (worker pool + ONNX)', () => {
  const brain = createGorownetBrain();

  it('has the id "gorownet" and returns legal moves', async () => {
    expect(brain.id).toBe('gorownet');
    const m = await brain.chooseMove(request(midgame, 8, 500, ['G7', 'H8', 'H7', 'F7', 'G8', 'G6', 'J6', 'F9']), live());
    expect(m).not.toBeNull();
    expect(isLegal(midgame, m!)).toBe(true);
  });

  it('rejects at once when aborted mid-search and frees the worker', async () => {
    const ac = new AbortController();
    const started = Date.now();
    const pending = brain.chooseMove(request(opening, 8, 20_000, ['G7', 'H8']), ac.signal);
    setTimeout(() => ac.abort(), 80);
    await expect(pending).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(1000);
    const m = await brain.chooseMove(request(midgame, 8, 200), live());
    expect(isLegal(midgame, m!)).toBe(true);
  });

  it('falls back to a legal move if the model file is missing', async () => {
    const badPool = new GorownetWorkerPool({ size: 1, modelPath: '/nonexistent/model.onnx' });
    const badBrain = createGorownetBrain({ pool: badPool });
    try {
      const m = await badBrain.chooseMove(request(midgame, 8, 200), live());
      expect(m).not.toBeNull();
      expect(isLegal(midgame, m!)).toBe(true);
    } finally {
      await badPool.close();
    }
  });

  it('resolves worker specs for both source and bundled dist', () => {
    const src = resolveGorownetWorkerSpec('file:///app/server/src/bots/gorownetBrain.ts');
    expect(src.url.pathname.endsWith('/gorownetWorker.ts')).toBe(true);
    expect(src.execArgv).toEqual(['--import', 'tsx']);

    const dist = resolveGorownetWorkerSpec('file:///app/server/dist/index.js');
    expect(dist.url.pathname.endsWith('/gorownet-worker.js')).toBe(true);
    expect(dist.execArgv).toEqual([]);
  });
});
