/**
 * Puzzle difficulty from the house bots: how low a level still finds the
 * first move. Levels map to ratings the way the bots' own ratings start
 * (800 + 160 × level), so a puzzle that level 3 solves sits near a level-3
 * bot's rating.
 *
 * Each level gets a few seeded tries (the weaker levels are noisy). With
 * p(L) the share of tries at level L that find the move:
 *
 *   rating = 800 + 160 × (1 + Σ over levels (1 − p(L)))
 *
 * which is 800 + 160 × L when levels below L never find it and L and above
 * always do; partial finds land in between. Once two levels in a row always
 * find it, the levels above are assumed to as well.
 */
import type { Position } from '@gir/shared';
import { seededRandom } from '@gir/shared/ai';
import { botMove, RATE_DEPTHS } from './selfplay';

export const TRIES = [4, 4, 4, 4, 3, 3, 2, 1];
const MAX_LEVEL = 8;

export interface Rating {
  rating: number;
  /** Share of tries that found the move, per level (1-based index; levels not run are omitted). */
  found: number[];
}

export function rateMove(pos: Position, isAnswer: (move: number) => boolean, seed: number): Rating {
  const found: number[] = [];
  let missed = 0;
  let streak = 0;
  for (let level = 1; level <= MAX_LEVEL; level++) {
    if (streak >= 2) break;
    let hits = 0;
    const tries = TRIES[level - 1];
    for (let t = 0; t < tries; t++) {
      const m = botMove(pos, level, seededRandom(seed * 131 + level * 17 + t), RATE_DEPTHS);
      if (m !== null && isAnswer(m)) hits++;
    }
    const p = hits / tries;
    found[level] = p;
    missed += 1 - p;
    streak = p === 1 ? streak + 1 : 0;
  }
  return { rating: Math.round(800 + 160 * (1 + missed)), found };
}
