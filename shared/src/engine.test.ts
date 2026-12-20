import { describe, expect, it } from 'vitest';
import {
  atariGroups,
  illegalReason,
  initialPosition,
  legalMoves,
  play,
  positionFromSetup,
  winningPoints,
  type Position,
} from './engine';
import { formatRecord, fromCoord, parseRecord, positionAfter, replay, toCoord } from './notation';

const S = 13;
const at = (c: string) => fromCoord(c, S)!;
const P = (black: string[], white: string[], toMove: 'black' | 'white' = 'black') =>
  positionFromSetup({ black: black.map(at), white: white.map(at), toMove });

function mustPlay(pos: Position, c: string): Position {
  const r = play(pos, at(c));
  if (!r.ok) throw new Error(`${c} illegal: ${r.reason}`);
  return r.position;
}

describe('notation', () => {
  it('maps corners and skips I', () => {
    expect(toCoord(0, S)).toBe('A13');
    expect(toCoord(S * S - 1, S)).toBe('N1');
    expect(toCoord(12 * S, S)).toBe('A1');
    expect(toCoord(8, S)).toBe('J13');
    expect(fromCoord('a1', S)).toBe(12 * S);
    expect(fromCoord('I5', S)).toBeNull();
    expect(fromCoord('O1', S)).toBeNull();
    expect(fromCoord('A14', S)).toBeNull();
    for (let i = 0; i < S * S; i++) expect(fromCoord(toCoord(i, S), S)).toBe(i);
  });

  it('round-trips a record', () => {
    const moves = ['G7', 'H8', 'G8', 'H7'];
    const text = formatRecord({ tags: { Black: 'a', White: 'b', Result: '*' }, moves });
    const rec = parseRecord(text);
    expect(rec.moves).toEqual(moves);
    expect(rec.tags.Black).toBe('a');
  });
});

describe('rules', () => {
  it('alternates colors starting with black', () => {
    let p = initialPosition();
    p = mustPlay(p, 'G7');
    expect(p.board[at('G7')]).toBe(1);
    expect(p.toMove).toBe('white');
    p = mustPlay(p, 'H7');
    expect(p.board[at('H7')]).toBe(2);
    expect(p.ply).toBe(2);
  });

  it('rejects occupied points', () => {
    const p = mustPlay(initialPosition(), 'G7');
    expect(illegalReason(p, at('G7'))).toBe('occupied');
  });

  it('captures a surrounded stone and counts it', () => {
    // White G7 surrounded on three sides by black; black plays the fourth.
    const p = P(['F7', 'H7', 'G8'], ['G7', 'A1']);
    const r = play(p, at('G6'));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.captured).toEqual([at('G7')]);
    expect(r.position.board[at('G7')]).toBe(0);
    expect(r.position.captures.black).toBe(1);
  });

  it('captures a group on the edge', () => {
    const q = P(['A3', 'B2'], ['A1', 'A2', 'B1']);
    const r2 = play(q, at('C1'));
    expect(r2.ok).toBe(true);
    if (r2.ok) expect(r2.captured.sort()).toEqual([at('A1'), at('A2'), at('B1')].sort());
  });

  it('forbids suicide', () => {
    // Black to play A1 inside white's eye.
    const p = P([], ['A2', 'B1']);
    expect(illegalReason(p, at('A1'))).toBe('suicide');
  });

  it('allows a "suicide" that captures', () => {
    // White A1 stone in atari; black B1 + A2 surrounding; black plays... set up white group with one liberty that is black's eye.
    const p = P(['A2', 'C1'], ['B1', 'B2', 'A3'], 'black');
    // A1: black stone would have no liberties, but captures white B1? B1 liberties: A1, (B2 is white) -> group B1,B2 libs: A1, C2, B3. Not captured.
    expect(illegalReason(p, at('A1'))).toBe('suicide');
    const q = P(['A2', 'C1', 'B2'], ['B1'], 'black');
    // B1 white has liberties A1 only -> black A1 captures it.
    const r = play(q, at('A1'));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.captured).toEqual([at('B1')]);
  });

  it('allows a suicide move that completes five in a row', () => {
    // Black C1 D1 E1 F1 ; G1 is surrounded by white (G2, H1) and would be suicide... but five wins.
    const p = P(['B1', 'C1', 'D1', 'E1'], ['A1', 'F2', 'G1']);
    // Black plays F1: neighbours E1 (black), G1 (white), F2 (white). Group B1-F1 liberties: B2,C2,D2,E2 -> not suicide anyway.
    const r = play(p, at('F1'));
    expect(r.ok && r.position.outcome?.winner).toBe('black');
    // A true suicide five: black stones on row 1 with every liberty filled.
    const q = P(['B1', 'C1', 'D1', 'E1'], ['A1', 'B2', 'C2', 'D2', 'E2', 'F2', 'G1'], 'black');
    expect(illegalReason(q, at('F1'))).toBeNull();
    const r2 = play(q, at('F1'));
    expect(r2.ok && r2.position.outcome).toEqual({ winner: 'black', reason: 'five', line: ['B1', 'C1', 'D1', 'E1', 'F1'].map(at) });
  });

  it('detects five in every direction and overlines', () => {
    const rows = ['C3', 'D3', 'E3', 'F3'];
    let r = play(P(rows, ['A13']), at('G3'));
    expect(r.ok && r.position.outcome?.reason).toBe('five');
    const diag = ['C3', 'D4', 'E5', 'F6'];
    r = play(P(diag, ['A13']), at('G7'));
    expect(r.ok && r.position.outcome?.winner).toBe('black');
    const anti = ['C7', 'D6', 'E5', 'F4'];
    r = play(P(anti, ['A13']), at('G3'));
    expect(r.ok && r.position.outcome?.winner).toBe('black');
    const over = ['C3', 'D3', 'F3', 'G3', 'H3'];
    r = play(P(over, ['A13']), at('E3'));
    expect(r.ok && r.position.outcome?.line?.length).toBe(6);
  });

  it('applies the simple ko rule and lifts it after one move', () => {
    // Classic ko shape around D4/E4.
    //   black: C4, D5, D3 ; white: E5, E3, F4, D4 ; black plays E4 capturing D4.
    let p = P(['C4', 'D5', 'D3'], ['E5', 'E3', 'F4', 'D4']);
    const r = play(p, at('E4'));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    p = r.position;
    expect(r.captured).toEqual([at('D4')]);
    expect(p.ko).toBe(at('D4'));
    expect(illegalReason(p, at('D4'))).toBe('ko');
    // White plays elsewhere (ko threat), black answers elsewhere, now white may retake.
    p = mustPlay(p, 'K10');
    expect(p.ko).toBeNull();
    p = mustPlay(p, 'K11');
    expect(illegalReason(p, at('D4'))).toBeNull();
  });

  it('does not mark ko when the capturing stone has more liberties (snapback-like)', () => {
    // Black captures a single stone but the capturing stone keeps 2 liberties.
    const p = P(['F7', 'H7', 'G8'], ['G7', 'A1']);
    const r = play(p, at('G6'));
    expect(r.ok && r.position.ko).toBeNull();
  });

  it('declares a draw when the side to move has no legal move', () => {
    // 5×5 board: black everywhere except isolated single-point eyes (no row,
    // column or long diagonal is full, so there is no five). After black fills
    // one more point, every empty point is suicide for white.
    const size = 5;
    const empties = [[0, 0], [1, 2], [2, 4], [3, 1], [4, 3], [2, 0]].map(([y, x]) => y * size + x);
    const black: number[] = [];
    for (let i = 0; i < size * size; i++) if (!empties.includes(i)) black.push(i);
    const p = positionFromSetup({ size, black, white: [], toMove: 'black' });
    const r = play(p, 10);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.position.outcome).toEqual({ winner: null, reason: 'noMoves', line: null });
    expect(legalMoves({ ...r.position, outcome: null })).toEqual([]);
  });

  it('reports winning points and atari groups', () => {
    const p = P(['C3', 'D3', 'E3', 'F3'], ['G7', 'F7', 'H7', 'G8'], 'white');
    expect(winningPoints(p, 'black').sort()).toEqual([at('B3'), at('G3')].sort());
    const a = P(['F7', 'H7', 'G8'], ['G7']);
    expect(atariGroups(a).map((g) => g.liberty)).toContain(at('G6'));
  });

  it('replays games and stops at illegal moves', () => {
    const { positions, error } = replay(['G7', 'G7']);
    expect(positions.length).toBe(2);
    expect(error).toEqual({ ply: 1, move: 'G7' });
    expect(positionAfter(['G7', 'H8']).ply).toBe(2);
  });
});
