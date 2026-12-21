import { describe, expect, it } from 'vitest';
import { fromCoord, play, replay, type Position } from '@gir/shared';
import { defenceHolds } from './verify';

function afterSave(moves: string, save: string): Position {
  const { positions } = replay(moves.split(' '));
  const r = play(positions[positions.length - 1], fromCoord(save)!);
  if (!r.ok) throw new Error(`${save} is illegal`);
  return r.position;
}

describe('defenceHolds', () => {
  it('rejects a save that only delays the loss', { timeout: 60_000 }, () => {
    // Was puzzle 5mlg90: after B7 nothing wins within 4, but Black forces five in 6.
    const after = afterSave('E6 C4 B6 C6 C5 D4 E8 E4 B4 F4 G4 F5 B5', 'B7');
    expect(defenceHolds(after)).toBe('the save only delays the loss');
  });

  it('accepts a save that holds', { timeout: 60_000 }, () => {
    // Puzzle f3if8c: L8 stops White's attack for good.
    const after = afterSave('K9 M7 M8 L6 J8 N8 J4 G6 J9 J7 K8 K7', 'L8');
    expect(defenceHolds(after, { engineMs: 500 })).toBeNull();
  });

  it('treats a save it cannot prove as no save', () => {
    const after = afterSave('K9 M7 M8 L6 J8 N8 J4 G6 J9 J7 K8 K7', 'L8');
    expect(defenceHolds(after, { maxNodes: 1000 })).toBe('the save is unproven (search limit)');
  });
});
