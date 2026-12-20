import { describe, expect, it } from 'vitest';
import { illegalReason, initialPosition, play, positionFromSetup, type Position } from '../engine';
import { fromCoord } from '../notation';
import { FastBoard } from './board';
import { FIVE, FOUR, OPEN2, OPEN3, OPEN4, SHAPE_BY_KEY, slotOf } from './patterns';
import { seededRandom } from './random';

function expectSame(b: FastBoard, pos: Position): void {
  for (let i = 0; i < b.n; i++) {
    if (b.cells[i] !== pos.board[i]) throw new Error(`cell ${i}: fast ${b.cells[i]} engine ${pos.board[i]}`);
  }
  expect(b.toMove).toBe(pos.toMove === 'black' ? 1 : 2);
  expect(b.ko).toBe(pos.ko ?? -1);
  expect(b.caps[1]).toBe(pos.captures.black);
  expect(b.caps[2]).toBe(pos.captures.white);
}

/** Random move biased towards existing stones, so captures, suicide and ko happen often. */
function randomCandidate(pos: Position, rnd: () => number): number {
  const n = pos.size * pos.size;
  if (rnd() < 0.25) return Math.floor(rnd() * n);
  const occupied: number[] = [];
  for (let i = 0; i < n; i++) if (pos.board[i]) occupied.push(i);
  if (!occupied.length) return Math.floor(rnd() * n);
  const s = occupied[Math.floor(rnd() * occupied.length)];
  const dx = Math.floor(rnd() * 3) - 1;
  const dy = Math.floor(rnd() * 3) - 1;
  const x = Math.min(pos.size - 1, Math.max(0, (s % pos.size) + dx));
  const y = Math.min(pos.size - 1, Math.max(0, Math.floor(s / pos.size) + dy));
  return y * pos.size + x;
}

describe('pattern tables', () => {
  const key = (cells: Record<number, number>) => {
    let k = 0;
    for (const [off, code] of Object.entries(cells)) k |= code << (2 * slotOf(Number(off)));
    return k;
  };
  it('classifies basic shapes for the placed colour', () => {
    // _ X X X [c] _   → straight four (two winning points)
    expect(SHAPE_BY_KEY[1][key({ [-3]: 1, [-2]: 1, [-1]: 1 })]).toBe(OPEN4);
    // O X X X [c] _   → simple four
    expect(SHAPE_BY_KEY[1][key({ [-4]: 2, [-3]: 1, [-2]: 1, [-1]: 1 })]).toBe(FOUR);
    // X X [c] X X      → five
    expect(SHAPE_BY_KEY[1][key({ [-2]: 1, [-1]: 1, 1: 1, 2: 1 })]).toBe(FIVE);
    // _ _ O [c] _ _ → open two; _ O O [c] _ → open three
    expect(SHAPE_BY_KEY[2][key({ [-1]: 2 })]).toBe(OPEN2); // a lone neighbour makes an open two
    expect(SHAPE_BY_KEY[2][key({ [-2]: 2, [-1]: 2 })]).toBe(OPEN3);
    // walls count as blocked
    expect(SHAPE_BY_KEY[1][key({ [-1]: 3, 1: 1, 2: 1, 3: 1 })]).toBe(FOUR);
  });
});

describe('FastBoard parity with the engine', () => {
  for (const size of [13, 9, 7]) {
    it(`random games on ${size}×${size}`, () => {
      const rnd = seededRandom(1000 + size);
      let games = 0;
      let captures = 0;
      let kos = 0;
      let suicides = 0;
      let fives = 0;
      const gamesToPlay = size === 13 ? 40 : 60;
      while (games < gamesToPlay) {
        games++;
        let pos = initialPosition(size);
        const b = new FastBoard(size);
        const history: Position[] = [pos];
        for (let step = 0; step < size * size * 3 && !pos.outcome; step++) {
          const m = randomCandidate(pos, rnd);
          const reason = illegalReason(pos, m);
          const ok = b.make(m);
          if (ok !== (reason === null)) {
            throw new Error(`legality mismatch at ${m}: engine ${reason ?? 'legal'}, fast ${ok}`);
          }
          if (reason === 'suicide') suicides++;
          if (!ok) continue;
          const r = play(pos, m);
          if (!r.ok) throw new Error('engine refused a legal move');
          pos = r.position;
          history.push(pos);
          if (r.captured.length) captures++;
          if (pos.ko !== null) kos++;
          expect(b.lastWin).toBe(pos.outcome?.reason === 'five');
          if (b.lastWin) fives++;
          expectSame(b, pos);
          if (step % 17 === 0) expect(b.verify()).toEqual([]);
          // Occasionally take a few moves back and replay them.
          if (rnd() < 0.08 && history.length > 4 && !pos.outcome) {
            const back = 1 + Math.floor(rnd() * 3);
            const hashes: [number, number][] = [];
            for (let i = 0; i < back; i++) {
              hashes.push([b.hashLo, b.hashHi]);
              b.unmake();
              history.pop();
            }
            pos = history[history.length - 1];
            expectSame(b, pos);
            expect(b.verify()).toEqual([]);
          }
        }
        expect(b.verify()).toEqual([]);
      }
      // The fuzz really exercised the interesting rules.
      expect(captures).toBeGreaterThan(20);
      expect(kos).toBeGreaterThan(0);
      expect(suicides).toBeGreaterThan(0);
      expect(fives).toBeGreaterThan(0);
    });
  }

  it('hashes transpositions identically and restores the hash on unmake', () => {
    const at = (c: string) => fromCoord(c, 13)!;
    const a = new FastBoard(13);
    const b = new FastBoard(13);
    const h0 = [a.hashLo, a.hashHi];
    for (const c of ['G7', 'H8', 'F6', 'J9']) a.make(at(c));
    for (const c of ['F6', 'J9', 'G7', 'H8']) b.make(at(c));
    expect([a.hashLo, a.hashHi]).toEqual([b.hashLo, b.hashHi]);
    for (let i = 0; i < 4; i++) a.unmake();
    expect([a.hashLo, a.hashHi]).toEqual(h0);
  });

  it('builds from an engine position with ko and captures', () => {
    // White captures at the ko shape; black may not retake immediately.
    const at = (c: string) => fromCoord(c, 13)!;
    let pos = positionFromSetup({
      black: ['G7', 'F8', 'G9'].map(at),
      white: ['H7', 'H9', 'J8'].map(at),
      toMove: 'black',
    });
    pos = (play(pos, at('H8')) as { position: Position }).position; // black stone that white captures next
    pos = (play(pos, at('A1')) as { position: Position }).position;
    pos = (play(pos, at('A3')) as { position: Position }).position;
    const r = play(pos, at('G8'));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    pos = r.position;
    expect(pos.ko).toBe(at('H8'));
    const b = FastBoard.fromPosition(pos);
    expectSame(b, pos);
    expect(b.make(at('H8'))).toBe(false);
    expect(b.verify()).toEqual([]);
  });
});
