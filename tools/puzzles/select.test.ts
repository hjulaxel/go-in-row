import { describe, expect, it } from 'vitest';
import { positionAfter } from '@gir/shared';
import type { Candidate } from './scan';
import { canonicalKey, selectPuzzles, shortHash } from './select';

function cand(over: Partial<Candidate>): Candidate {
  return { seed: 1, moves: [], kind: 'win', winIn: 2, line: [], themes: [], rating: 1200, found: [], ...over };
}

describe('puzzle selection', () => {
  it('mirrored and rotated positions share a key', () => {
    const a = positionAfter(['G7', 'H8', 'C3']);
    const mirrored = positionAfter(['G7', 'F8', 'L3']); // left-right mirror
    const rotated = positionAfter(['G7', 'F6', 'L11']); // 180°
    expect(canonicalKey(mirrored)).toBe(canonicalKey(a));
    expect(canonicalKey(rotated)).toBe(canonicalKey(a));
    expect(canonicalKey(positionAfter(['G7', 'H8', 'C4']))).not.toBe(canonicalKey(a));
  });

  it('short ids are six base-36 characters', () => {
    expect(shortHash('x')).toMatch(/^[0-9a-z]{6}$/);
    expect(shortHash('x')).not.toBe(shortHash('y'));
  });

  it('keeps one puzzle per attack and drops symmetric duplicates', () => {
    const base = ['G7', 'H8', 'C3', 'D4'];
    const win3 = cand({ moves: base, winIn: 3, line: ['E5', 'F6', 'E6', 'F7', 'E7'] });
    // The same attack two moves later: on win3's line.
    const win2 = cand({ moves: [...base, 'E5', 'F6'], winIn: 2, line: ['E6', 'F7', 'E7'] });
    // A mirror image of win3's position from another game.
    const mirror = cand({ seed: 2, moves: ['G7', 'F8', 'L3', 'K4'], winIn: 3, line: ['J5', 'H6', 'J6', 'H7', 'J7'] });
    const other = cand({ seed: 3, moves: ['A1', 'B2', 'C3'], kind: 'defend', winIn: 2, line: ['D4'], themes: ['defend'] });
    const out = selectPuzzles([win3, win2, mirror, other], 10, 1);
    expect(out).toHaveLength(2);
    expect(out.filter((p) => p.kind === 'defend')).toHaveLength(1);
    expect(out.filter((p) => p.kind === 'win')).toHaveLength(1);
    // Same input, same output.
    expect(selectPuzzles([win3, win2, mirror, other], 10, 1)).toEqual(out);
  });
});
