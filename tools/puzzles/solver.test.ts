import { describe, expect, it } from 'vitest';
import { fromCoord, isLegal, play, positionFromSetup, replay, type Position } from '@gir/shared';
import { seededRandom } from '@gir/shared/ai';
import { CELLS, SearchLimit, Solver, SolverBoard } from './solver';

const c = (s: string) => fromCoord(s)!;
const pts = (s: string) => s.split(/\s+/).filter(Boolean).map(c);

function setup(black: string, white: string, toMove: 'black' | 'white' = 'black'): Position {
  return positionFromSetup({ black: pts(black), white: pts(white), toMove });
}

describe('SolverBoard mirrors the rules engine', () => {
  it('agrees on legality, captures, ko and fives over random games', () => {
    const rnd = seededRandom(7);
    let checkedMoves = 0;
    for (let game = 0; game < 60; game++) {
      let pos = positionFromSetup({});
      const b = SolverBoard.fromPosition(pos);
      // Dense play in a small area makes captures, ko and suicide common.
      const area = 3 + Math.floor(rnd() * 5);
      const lo = 6 - Math.floor(area / 2);
      for (let ply = 0; ply < 140 && !pos.outcome; ply++) {
        // One comparison per ply: a per-point expect() made this test slow under load.
        const mismatch = [...Array(CELLS).keys()].find((i) => b.isLegal(i) !== isLegal(pos, i));
        expect(mismatch, `legality differs at ${mismatch}`).toBeUndefined();
        const x = lo + Math.floor(rnd() * area);
        const y = lo + Math.floor(rnd() * area);
        let idx = y * 13 + x;
        if (!isLegal(pos, idx)) {
          const legal = [...Array(CELLS).keys()].filter((i) => isLegal(pos, i));
          if (!legal.length) break;
          idx = legal[Math.floor(rnd() * legal.length)];
        }
        const r = play(pos, idx);
        if (!r.ok) throw new Error('expected legal');
        const before = { cells: b.cells.slice(), h: [b.h1, b.h2, b.h3], ko: b.ko, toMove: b.toMove };
        const res = b.play(idx);
        expect(res).toBe(r.position.outcome?.reason === 'five' ? 2 : 1);
        expect([...b.cells]).toEqual(r.position.board);
        expect(b.ko).toBe(r.position.ko ?? -1);
        expect([...b.lastCaptured()].sort((p, q) => p - q)).toEqual([...r.captured].sort((p, q) => p - q));
        // Undo restores everything, including the hashes.
        b.undo();
        expect([...b.cells]).toEqual([...before.cells]);
        expect([b.h1, b.h2, b.h3, b.ko, b.toMove]).toEqual([...before.h, before.ko, before.toMove]);
        b.play(idx);
        // Hashes are a function of the position, whatever the path.
        const fresh = SolverBoard.fromPosition(r.position);
        expect([b.h1, b.h2, b.h3]).toEqual([fresh.h1, fresh.h2, fresh.h3]);
        pos = r.position;
        checkedMoves++;
      }
    }
    expect(checkedMoves).toBeGreaterThan(3000);
  });

  it('allows five even when the point would be suicide', () => {
    // Black's five point at E5 is surrounded by white stones.
    const pos = setup('A5 B5 C5 D5', 'E4 E6 F5');
    const b = SolverBoard.fromPosition(pos);
    expect(b.fivePoints(1, true)).toEqual([c('E5')]);
    expect(b.play(c('E5'))).toBe(2);
  });
});

describe('Solver', () => {
  it('finds a win in one and nothing shorter', () => {
    const s = new Solver(SolverBoard.fromPosition(setup('E7 F7 G7 H7', 'E8 F8 G8')));
    expect(s.winIn(3)).toBe(1);
  });

  it('an open three is a win in two; a closed one is not', () => {
    // Black: F7 G7 H7 open on both sides → J7 or E7 makes an open four.
    const open = new Solver(SolverBoard.fromPosition(setup('F7 G7 H7 A1', 'A13 B13 N1')));
    expect(open.winIn(3)).toBe(2);
    const closed = new Solver(SolverBoard.fromPosition(setup('F7 G7 H7 A1', 'E7 B13 N1')));
    expect(closed.win(2)).toBe(false);
  });

  it('respects the defender’s threats: a four must be answered', () => {
    // Black has an open three, but White has a four (five point at E10).
    const pos = setup('F7 G7 H7 A1', 'A10 B10 C10 D10', 'black');
    const s = new Solver(SolverBoard.fromPosition(pos));
    expect(s.win(2)).toBe(false);
    // Blocking E10 costs Black the tempo: White then stops the three.
    expect(s.win(3)).toBe(false);
    expect(new Solver(SolverBoard.fromPosition(setup('F7 G7 H7 A1', 'A10 B10 C10 B12', 'black'))).win(2)).toBe(true);
  });

  it('a double three is a win in three', () => {
    // Black E5 F6 and G4 F4 style: a move at F5? Build a clear 3-3:
    // Row 7: E7 F7 _ (G7) ; column G: G5 G6 _ (G7). G7 makes two open threes.
    const pos = setup('E7 F7 G5 G6 A1', 'A13 N13 N1 B13');
    const s = new Solver(SolverBoard.fromPosition(pos));
    expect(s.win(2)).toBe(false);
    expect(s.win(3)).toBe(true);
  });

  it('leaves the board unchanged after searching', () => {
    const pos = setup('E7 F7 G5 G6 A1', 'A13 N13 N1 B13');
    const b = SolverBoard.fromPosition(pos);
    const cells = b.cells.slice();
    const h = [b.h1, b.h2, b.h3];
    new Solver(b).win(3);
    expect([...b.cells]).toEqual([...cells]);
    expect([b.h1, b.h2, b.h3]).toEqual(h);
  });

  it('keeps its transposition table bounded and still answers right', () => {
    // A defend puzzle's position after the save: a search of a few hundred thousand nodes.
    const { positions } = replay('K9 M7 M8 L6 J8 N8 J4 G6 J9 J7 K8 K7 L8'.split(' '));
    const pos = positions[positions.length - 1];
    const free = new Solver(SolverBoard.fromPosition(pos));
    const small = new Solver(SolverBoard.fromPosition(pos), { maxEntries: 50 });
    for (let k = 1; k <= 6; k++) {
      expect(small.win(k)).toBe(free.win(k));
      expect(small.entries).toBeLessThanOrEqual(50);
    }
    expect(free.entries).toBeGreaterThan(200);
  });

  it('stops with SearchLimit when the node budget runs out', () => {
    const { positions } = replay('K9 M7 M8 L6 J8 N8 J4 G6 J9 J7 K8 K7 L8'.split(' '));
    const s = new Solver(SolverBoard.fromPosition(positions[positions.length - 1]), { maxNodes: 1000 });
    expect(() => s.winIn(6)).toThrow(SearchLimit);
  });
});
