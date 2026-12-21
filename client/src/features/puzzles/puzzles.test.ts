/**
 * Every stored puzzle, checked with the rules engine: the moves replay
 * legally, the solution is legal move by move, a win puzzle ends in five
 * (and not earlier), a defend puzzle ends with no five left for the
 * opponent, and no position appears twice (also mirrored or rotated).
 * The deeper proofs (only one winning move, longest defence) are made by
 * the generator; tools/puzzles/puzzles.test.ts re-checks the cheap ones.
 */
import { describe, expect, it } from 'vitest';
import { fromCoord, opposite, play, replay, winningPoints, type Position } from '@gir/shared';
import file from './puzzles.json';
import { fromRecord, THEME_LABELS, type PuzzleFile } from './types';

const records = (file as unknown as PuzzleFile).puzzles;
const puzzles = records.map(fromRecord);

function key(pos: Position, t: number): string {
  const n = pos.size;
  const cells = new Array<number>(n * n);
  for (let i = 0; i < n * n; i++) {
    let x = i % n;
    let y = (i - x) / n;
    if (t & 1) x = n - 1 - x;
    if (t & 2) y = n - 1 - y;
    if (t & 4) [x, y] = [y, x];
    cells[y * n + x] = pos.board[i];
  }
  return `${pos.toMove}:${cells.join('')}`;
}

describe('stored puzzles', () => {
  it('has a good number of them, with unique ids', () => {
    expect(puzzles.length).toBeGreaterThanOrEqual(150);
    expect(puzzles.length).toBeLessThanOrEqual(400);
    const ids = new Set(puzzles.map((p) => p.id));
    expect(ids.size).toBe(puzzles.length);
    for (const p of puzzles) expect(p.id).toMatch(/^[0-9a-z]{6}$/);
  });

  it('every puzzle is well formed', () => {
    for (const p of puzzles) {
      expect(['win', 'defend']).toContain(p.kind);
      expect(p.winIn).toBeGreaterThanOrEqual(1);
      expect(p.winIn).toBeLessThanOrEqual(4);
      expect(p.rating).toBeGreaterThanOrEqual(800);
      expect(p.rating).toBeLessThanOrEqual(2400);
      for (const t of p.themes) expect(Object.keys(THEME_LABELS)).toContain(t);
      expect(p.themes.includes('defend')).toBe(p.kind === 'defend');
      expect(p.line.length).toBe(p.kind === 'win' ? 2 * p.winIn - 1 : 1);
    }
  });

  it('moves replay legally and the solution is legal, ending in five or a saved position', () => {
    for (const p of puzzles) {
      const { positions, error } = replay(p.moves);
      expect(error, `${p.id} replays`).toBeNull();
      let pos = positions[positions.length - 1];
      expect(pos.outcome, `${p.id} is not over`).toBeNull();
      const solver = pos.toMove;
      for (let i = 0; i < p.line.length; i++) {
        const idx = fromCoord(p.line[i]);
        expect(idx, `${p.id} move ${p.line[i]}`).not.toBeNull();
        const last = i === p.line.length - 1;
        if (p.kind === 'win' && i % 2 === 0 && !last) {
          // A five any sooner would make the puzzle shorter than it says.
          expect(winningPoints(pos, solver), `${p.id}: no early five`).toEqual([]);
        }
        const r = play(pos, idx!);
        expect(r.ok, `${p.id}: ${p.line[i]} is legal`).toBe(true);
        if (!r.ok) break;
        pos = r.position;
        if (!last) expect(pos.outcome, `${p.id}: not over after ${p.line[i]}`).toBeNull();
      }
      if (p.kind === 'win') {
        expect(pos.outcome?.reason, `${p.id} ends in five`).toBe('five');
        expect(pos.outcome?.winner).toBe(solver);
      } else {
        expect(pos.outcome, `${p.id}: the defence doesn't end the game`).toBeNull();
        expect(winningPoints(pos, opposite(solver)), `${p.id}: no five left for the attacker`).toEqual([]);
      }
    }
  });

  it('no position appears twice, also mirrored or rotated', () => {
    const seen = new Map<string, string>();
    for (const p of puzzles) {
      const { positions } = replay(p.moves);
      const pos = positions[positions.length - 1];
      for (let t = 0; t < 8; t++) {
        const k = key(pos, t);
        const other = seen.get(k);
        expect(other === undefined || other === p.id, `${p.id} repeats ${other}`).toBe(true);
        seen.set(k, p.id);
      }
    }
  });

  it('has every kind', () => {
    const kinds = new Set(puzzles.map((p) => (p.kind === 'defend' ? 'defend' : `win${p.winIn}`)));
    for (const k of ['win2', 'win3', 'win4', 'defend']) expect(kinds).toContain(k);
  });
});
