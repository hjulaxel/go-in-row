/**
 * Re-checks the stored puzzles with the exact solver (the parts that are
 * quick to prove; the generator proved the rest, uniqueness of long wins
 * included):
 *  - a win puzzle wins in exactly N: within N, not within N − 1 (the full
 *    proof of a win in 4 takes ~15 s for the set, so it runs only with
 *    PUZZLES_DEEP=1; otherwise the line after the first reply is proved);
 *  - each stored reply holds out longest: the solver then needs exactly the
 *    remaining moves;
 *  - for short wins (2 moves) every alternative first move is refuted;
 *  - a defend puzzle's threat is real, and after the saving move the
 *    attacker has no forced five within 4 moves (with PUZZLES_DEEP=1: within
 *    SAVE_DEPTH, 6, as the generator proved; that takes several minutes).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fromCoord, replay } from '@gir/shared';
import type { PuzzleFile } from '../../client/src/features/puzzles/types';
import { CELLS, Solver, SolverBoard } from './solver';
import { SAVE_DEPTH } from './verify';

const file = JSON.parse(readFileSync(new URL('../../client/src/features/puzzles/puzzles.json', import.meta.url), 'utf8')) as PuzzleFile;

function boardOf(moves: string): SolverBoard {
  const { positions, error } = replay(moves.split(' '));
  if (error) throw new Error(`does not replay: ${moves}`);
  return SolverBoard.fromPosition(positions[positions.length - 1]);
}

const DEEP = !!process.env.PUZZLES_DEEP;

describe('stored puzzles, proved again', () => {
  it('win puzzles take exactly N moves, against the longest defence', { timeout: DEEP ? 300_000 : 30_000 }, () => {
    for (const p of file.puzzles.filter((q) => q.kind === 'win')) {
      const b = boardOf(p.moves);
      const s = new Solver(b);
      if (DEEP || p.winIn < 4) expect(s.win(p.winIn), `${p.id} wins in ${p.winIn}`).toBe(true);
      if (p.winIn > 1) expect(s.win(p.winIn - 1), `${p.id} not faster`).toBe(false);
      const line = p.line.split(' ').map((m) => fromCoord(m)!);
      for (let i = 0; i + 1 < line.length; i += 2) {
        expect(b.play(line[i])).toBe(1);
        expect(b.play(line[i + 1])).toBe(1);
        const left = p.winIn - (i / 2 + 1);
        expect(s.win(left), `${p.id}: still wins after the reply ${p.line.split(' ')[i + 1]}`).toBe(true);
        if (left > 1) expect(s.win(left - 1), `${p.id}: the reply ${p.line.split(' ')[i + 1]} holds out longest`).toBe(false);
      }
    }
  });

  it('wins in 2 have one winning first move', () => {
    for (const p of file.puzzles.filter((q) => q.kind === 'win' && q.winIn === 2)) {
      const b = boardOf(p.moves);
      const s = new Solver(b);
      const winners: number[] = [];
      for (let m = 0; m < CELLS; m++) {
        if (b.play(m) === 0) continue;
        if (s.loses(1)) winners.push(m);
        b.undo();
      }
      expect(winners, p.id).toEqual([fromCoord(p.line.split(' ')[0])]);
    }
  });

  it('defend puzzles: the threat is real and the defence holds', { timeout: DEEP ? 3_600_000 : 60_000 }, () => {
    for (const p of file.puzzles.filter((q) => q.kind === 'defend')) {
      const b = boardOf(p.moves);
      const threat = b.clone();
      threat.passTurn();
      expect(new Solver(threat).win(p.winIn), `${p.id}: threat in ${p.winIn}`).toBe(true);
      expect(b.play(fromCoord(p.line)!)).toBe(1);
      const depth = DEEP ? SAVE_DEPTH : 4;
      expect(new Solver(b, { maxNodes: 100_000_000 }).winIn(depth), `${p.id}: holds for ${depth} moves`).toBeNull();
    }
  });
});
