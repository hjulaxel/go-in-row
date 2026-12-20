/**
 * The rules page must show exactly what the engine does: every diagram is
 * a legal position and illustrates its claim.
 */
// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  formatRecord,
  fromCoord,
  groupAt,
  illegalReason,
  parseRecord,
  play,
  replay,
  resultToken,
  winningPoints,
  type Position,
} from '@gir/shared';
import { EXAMPLE_GAME, RULE_DIAGRAMS } from './ruleDiagrams';
import { buildPosition, parseCoords, setupProblems } from './setup';

const build = (name: keyof typeof RULE_DIAGRAMS): Position => buildPosition(RULE_DIAGRAMS[name].setup);
const at = (pos: Position, c: string) => fromCoord(c, pos.size)!;

describe('rule diagrams', () => {
  it('are all legal positions with valid marks', () => {
    for (const [name, d] of Object.entries(RULE_DIAGRAMS)) {
      const raw = buildPosition({ ...d.setup, moves: undefined });
      expect(setupProblems(raw.board, raw.size), name).toEqual([]);
      const pos = buildPosition(d.setup);
      for (const m of ('marks' in d ? d.marks : undefined) ?? []) expect(() => parseCoords(m.points, pos.size), name).not.toThrow();
    }
  });

  it('five in a row wins across and diagonally', () => {
    const a = build('fiveAcross');
    expect(a.outcome).toMatchObject({ winner: 'black', reason: 'five' });
    const d = build('fiveDiagonal');
    expect(d.outcome).toMatchObject({ winner: 'white', reason: 'five' });
  });

  it('liberties: 4 in the middle, 3 on the edge, 2 in the corner; groups share', () => {
    const p = build('liberties');
    expect(groupAt(p.board, p.size, at(p, 'D4')).liberties).toHaveLength(4);
    expect(groupAt(p.board, p.size, at(p, 'D1')).liberties).toHaveLength(3);
    expect(groupAt(p.board, p.size, at(p, 'A7')).liberties).toHaveLength(2);
    const g = build('groupLiberties');
    expect(groupAt(g.board, g.size, at(g, 'C4')).stones).toHaveLength(2);
    expect(groupAt(g.board, g.size, at(g, 'C4')).liberties).toHaveLength(6);
    expect(groupAt(g.board, g.size, at(g, 'E2')).stones).toHaveLength(1);
  });

  it('captures a stone, a group, and on the edge and in the corner', () => {
    const one = build('captureAfter');
    expect(one.lastCaptured).toEqual([at(one, 'D4')]);
    const group = build('groupAfter');
    expect(group.lastCaptured).toHaveLength(4);
    const e = build('edges');
    const a = play(e, at(e, 'D2'));
    expect(a.ok && a.captured).toEqual([at(e, 'D1')]);
    const b = play(e, at(e, 'A6'));
    expect(b.ok && b.captured).toEqual([at(e, 'A7')]);
  });

  it('suicide is illegal unless the move captures', () => {
    const s = build('suicide');
    expect(illegalReason(s, at(s, 'D4'))).toBe('suicide');
    const c = build('suicideCaptures');
    const r = play(c, at(c, 'D4'));
    expect(r.ok && r.captured.length).toBe(4);
  });

  it('a move that makes five wins even without liberties', () => {
    const p = build('fiveWithoutLiberties');
    expect(p.outcome).toMatchObject({ winner: 'black', reason: 'five' });
    expect(p.lastCaptured).toEqual([]);
    expect(groupAt(p.board, p.size, at(p, 'F6')).liberties).toEqual([]);
  });

  it('ko forbids the immediate recapture', () => {
    const before = build('koBefore');
    expect(before.ko).toBeNull();
    const after = build('koAfter');
    expect(after.lastCaptured).toEqual([at(after, 'D5')]);
    expect(after.ko).toBe(at(after, 'D5'));
    expect(illegalReason(after, at(after, 'D5'))).toBe('ko');
  });

  it('a capture breaks an open four', () => {
    const before = build('breakBefore');
    expect(winningPoints(before, 'white').sort((x, y) => x - y)).toEqual([at(before, 'G7'), at(before, 'B2')].sort((x, y) => x - y));
    const after = build('breakAfter');
    expect(after.lastCaptured).toEqual([at(after, 'E5')]);
    expect(winningPoints(after, 'white')).toEqual([]);
    expect(illegalReason(after, at(after, 'E5'))).toBe('suicide');
  });
});

describe('example game record', () => {
  it('is legal and ends with Black making five', () => {
    const { positions, error } = replay(EXAMPLE_GAME.moves);
    expect(error).toBeNull();
    const last = positions[positions.length - 1];
    expect(last.outcome).toMatchObject({ winner: 'black', reason: 'five' });
    expect(resultToken('black', 'five', true)).toBe(EXAMPLE_GAME.tags.Result);
    expect(parseRecord(formatRecord(EXAMPLE_GAME)).moves).toEqual(EXAMPLE_GAME.moves);
  });
});
