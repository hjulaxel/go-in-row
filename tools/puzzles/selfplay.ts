/**
 * Seeded bot-vs-bot games for the puzzle generator. Every random choice comes
 * from the seed, and the engine runs with depth caps and a generous time
 * budget, so a seed always gives the same game on any machine.
 */
import { initialPosition, isLegal, play, toCoord, type Position } from '@gir/shared';
import { chooseMove, seededRandom } from '@gir/shared/ai';

export type Rng = () => number;

/** Depth caps per level for self-play: the levels' own caps, smaller for the deep ones so games stay quick. */
export const PLAY_DEPTHS = [1, 2, 2, 3, 4, 4, 5, 5];
/** Depth caps per level for rating puzzles: close to what each level reaches in a real game. */
export const RATE_DEPTHS = [1, 2, 2, 3, 4, 6, 7, 8];
/** Long enough that a capped search always finishes its depth: results don't depend on machine speed. */
const NO_DEADLINE_MS = 120_000;

/** A move for `level` that does not depend on the machine's speed. */
export function botMove(pos: Position, level: number, rng: Rng, depths: readonly number[] = PLAY_DEPTHS): number | null {
  return chooseMove(pos, level, { random: rng, timeMs: NO_DEADLINE_MS, maxDepth: depths[level - 1] });
}

export interface SelfPlayGame {
  seed: number;
  levels: { black: number; white: number };
  moves: string[];
  positions: Position[];
}

/** Levels are weighted towards the middle: weak bots blunder into tactics, strong ones set them up. */
const LEVEL_WEIGHTS = [1, 3, 4, 4, 3, 2, 1, 1];

function pickLevel(rng: Rng): number {
  const total = LEVEL_WEIGHTS.reduce((a, b) => a + b, 0);
  let r = rng() * total;
  for (let i = 0; i < LEVEL_WEIGHTS.length; i++) {
    r -= LEVEL_WEIGHTS[i];
    if (r < 0) return i + 1;
  }
  return 4;
}

/** A random legal point near the centre or near existing stones: varied but natural openings. */
function openingMove(pos: Position, rng: Rng): number {
  const size = pos.size;
  const stones: number[] = [];
  pos.board.forEach((s, i) => s && stones.push(i));
  for (let tries = 0; tries < 200; tries++) {
    let x: number;
    let y: number;
    if (!stones.length) {
      x = 3 + Math.floor(rng() * 7);
      y = 3 + Math.floor(rng() * 7);
    } else {
      const s = stones[Math.floor(rng() * stones.length)];
      x = (s % size) + Math.floor(rng() * 5) - 2;
      y = Math.floor(s / size) + Math.floor(rng() * 5) - 2;
    }
    if (x < 1 || y < 1 || x >= size - 1 || y >= size - 1) continue;
    const idx = y * size + x;
    if (isLegal(pos, idx)) return idx;
  }
  return Math.floor(size * size / 2);
}

export function playGame(seed: number, maxPlies = 160): SelfPlayGame {
  const rng = seededRandom(seed);
  // Close levels make longer, richer games; a gap of up to two keeps some blunders.
  const black = pickLevel(rng);
  const white = Math.min(8, Math.max(1, black + Math.floor(rng() * 5) - 2));
  const levels = rng() < 0.5 ? { black, white } : { black: white, white: black };
  const openingPlies = 2 + Math.floor(rng() * 5);
  let pos = initialPosition();
  const moves: string[] = [];
  const positions: Position[] = [pos];
  while (!pos.outcome && moves.length < maxPlies) {
    const level = pos.toMove === 'black' ? levels.black : levels.white;
    const idx = moves.length < openingPlies ? openingMove(pos, rng) : botMove(pos, level, rng);
    if (idx === null) break;
    const r = play(pos, idx);
    if (!r.ok) throw new Error(`self-play produced an illegal move (seed ${seed})`);
    pos = r.position;
    moves.push(toCoord(idx, pos.size));
    positions.push(pos);
  }
  return { seed, levels, moves, positions };
}
