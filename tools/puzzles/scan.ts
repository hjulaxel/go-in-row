/**
 * One seed → one self-play game → every position checked for a win puzzle
 * and a defend puzzle (verify.ts), each found puzzle rated (rate.ts).
 * Deterministic (the same seed gives the same result), except for the
 * time-limited engine look that defenceHolds takes after a save: on a much
 * slower machine it may miss a win it would otherwise drop a puzzle for.
 */
import { toCoord } from '@gir/shared';
import { playGame } from './selfplay';
import { rateMove } from './rate';
import { SearchLimit } from './solver';
import { verifyDefend, verifyWin, type Theme, type Verdict } from './verify';

export interface Candidate {
  seed: number;
  /** Moves to the puzzle position. */
  moves: string[];
  kind: 'win' | 'defend';
  winIn: number;
  line: string[];
  themes: Theme[];
  rating: number;
  /** Share of bot tries that found the first move, per level from 1. */
  found: number[];
}

export interface GameScan {
  seed: number;
  levels: { black: number; white: number };
  plies: number;
  candidates: Candidate[];
  rejected: Record<string, number>;
}

/** Positions before this ply are too empty to hold a real tactic. */
const FIRST_PLY = 6;

export function scanGame(seed: number): GameScan {
  const game = playGame(seed);
  const rejected: Record<string, number> = {};
  const candidates: Candidate[] = [];
  const reject = (kind: string, reason: string) => {
    const key = `${kind}: ${reason.replace(/\d+ first moves/, 'several first moves')}`;
    rejected[key] = (rejected[key] ?? 0) + 1;
  };

  for (let ply = FIRST_PLY; ply < game.positions.length; ply++) {
    const pos = game.positions[ply];
    if (pos.outcome) break;
    for (const kind of ['win', 'defend'] as const) {
      let verdict: Verdict;
      try {
        verdict = kind === 'win' ? verifyWin(pos) : verifyDefend(pos);
      } catch (e) {
        if (!(e instanceof SearchLimit)) throw e;
        reject(kind, 'node limit');
        continue;
      }
      if (!verdict.ok) {
        reject(kind, verdict.reason);
        continue;
      }
      const p = verdict.puzzle;
      const first = p.line[0];
      // A win in 1 has a single five point, so "finds the move" = plays it.
      const rating = rateMove(pos, (m) => m === first, seed * 1000 + ply);
      candidates.push({
        seed,
        moves: game.moves.slice(0, ply),
        kind: p.kind,
        winIn: p.winIn,
        line: p.line.map((i) => toCoord(i, pos.size)),
        themes: p.themes,
        rating: rating.rating,
        found: rating.found.slice(1),
      });
    }
  }
  return { seed, levels: game.levels, plies: game.moves.length, candidates, rejected };
}
