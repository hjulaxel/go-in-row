import { describe, expect, it } from 'vitest';
import { fromCoord, positionAfter } from '@gir/shared';
import { canPremove, pickPremove, premoveCancelText, premoveStep, type Premove, type PremoveContext } from './premove';

const at = (coord: string) => fromCoord(coord)!;

/** White's view of a 3+2 game after `moves` (Black moved first). */
const ctx = (moves: string[], over: Partial<PremoveContext> = {}): PremoveContext => ({
  enabled: true,
  timeControl: { kind: 'realtime', initial: 180, increment: 2 },
  status: 'active',
  me: 'white',
  moves,
  live: positionAfter(moves),
  viewingLive: true,
  ...over,
});

/** A premove on `coord`, set while `moves` were on the board. */
const premoveOn = (coord: string, moves: string[]): Premove => pickPremove(null, at(coord), ctx(moves))!;

describe('canPremove', () => {
  it('is allowed in a real-time game while the opponent is to move', () => {
    expect(canPremove(ctx(['G7']))).toBe(false); // White to move: a normal move, not a premove
    expect(canPremove(ctx(['G7', 'H8']))).toBe(true);
    expect(canPremove(ctx([], { me: 'white' }))).toBe(true); // before Black's first move
  });

  it('is not allowed in other games, for spectators, when browsing or with the preference off', () => {
    const moves = ['G7', 'H8'];
    expect(canPremove(ctx(moves, { timeControl: { kind: 'correspondence', daysPerMove: 2 } }))).toBe(false);
    expect(canPremove(ctx(moves, { timeControl: { kind: 'unlimited' } }))).toBe(false);
    expect(canPremove(ctx(moves, { me: null }))).toBe(false);
    expect(canPremove(ctx(moves, { viewingLive: false }))).toBe(false);
    expect(canPremove(ctx(moves, { enabled: false }))).toBe(false);
    expect(canPremove(ctx(moves, { status: 'finished' }))).toBe(false);
    expect(canPremove(ctx(moves, { status: 'aborted' }))).toBe(false);
  });

  it('is not allowed once the position is decided', () => {
    // Black has five in a row on row 7; the server's 'finished' state may lag behind.
    const moves = ['C7', 'C2', 'D7', 'D2', 'E7', 'E2', 'F7', 'F2', 'G7'];
    expect(positionAfter(moves).outcome?.winner).toBe('black');
    expect(canPremove(ctx(moves))).toBe(false);
  });
});

describe('pickPremove', () => {
  const moves = ['G7', 'H8', 'G8', 'H9'];

  it('sets a premove on an empty point, remembering the moves it was set on', () => {
    expect(pickPremove(null, at('K10'), ctx(moves))).toEqual({ idx: at('K10'), ply: 4, last: 'H9' });
    expect(pickPremove(null, at('K10'), ctx([]))).toEqual({ idx: at('K10'), ply: 0, last: null });
  });

  it('cancels on the same point and moves to another empty point', () => {
    const p = pickPremove(null, at('K10'), ctx(moves));
    expect(pickPremove(p, at('K10'), ctx(moves))).toBeNull();
    expect(pickPremove(p, at('C3'), ctx(moves))).toEqual({ idx: at('C3'), ply: 4, last: 'H9' });
  });

  it('ignores occupied points and times when no premove can be set', () => {
    const p = pickPremove(null, at('K10'), ctx(moves));
    expect(pickPremove(p, at('G7'), ctx(moves))).toBe(p);
    expect(pickPremove(null, at('G7'), ctx(moves))).toBeNull();
    expect(pickPremove(null, at('K10'), ctx(['G7']))).toBeNull(); // my own turn
    expect(pickPremove(p, at('C3'), ctx(moves, { enabled: false }))).toBe(p);
  });
});

describe('premoveStep', () => {
  it('waits while the opponent is thinking', () => {
    const moves = ['G7', 'H8'];
    expect(premoveStep(premoveOn('K10', moves), ctx(moves))).toEqual({ kind: 'wait' });
  });

  it('plays the premove once the opponent has moved and it is legal', () => {
    const p = premoveOn('K10', ['G7', 'H8']);
    expect(premoveStep(p, ctx(['G7', 'H8', 'G8']))).toEqual({ kind: 'play', coord: 'K10' });
  });

  it('plays a premove made before the first move of the game', () => {
    const p = premoveOn('H8', []);
    expect(premoveStep(p, ctx(['G7']))).toEqual({ kind: 'play', coord: 'H8' });
  });

  it('cancels it when the opponent played on that point', () => {
    const p = premoveOn('K10', ['G7', 'H8']);
    expect(premoveStep(p, ctx(['G7', 'H8', 'K10']))).toEqual({ kind: 'cancel', coord: 'K10', reason: 'occupied' });
  });

  it('cancels it when the point became suicide', () => {
    // Black A2; White premoves the corner A1; Black B1 takes its last liberty.
    const p = premoveOn('A1', ['A2', 'G7']);
    expect(premoveStep(p, ctx(['A2', 'G7']))).toEqual({ kind: 'wait' });
    expect(premoveStep(p, ctx(['A2', 'G7', 'B1']))).toEqual({ kind: 'cancel', coord: 'A1', reason: 'suicide' });
  });

  it('judges the point on the board after the opponent’s move, captures included', () => {
    // Black A2 and B1 each have A1 as their last liberty. White premoves A1,
    // which has no liberty of its own but captures both: legal.
    const moves = ['A2', 'A3', 'B1', 'B2', 'G7', 'C1'];
    const p = premoveOn('A1', moves);
    expect(premoveStep(p, ctx([...moves, 'H8']))).toEqual({ kind: 'play', coord: 'A1' });
    // Black captures White C1 (C2, D1 and B1 around it): the premove is judged on that board.
    const capture = ['A2', 'A3', 'B1', 'B2', 'C2', 'C1', 'G7', 'H8'];
    const q = premoveOn('K10', capture);
    const after = ctx([...capture, 'D1']);
    expect(after.live.lastCaptured).toEqual([at('C1')]);
    expect(premoveStep(q, after)).toEqual({ kind: 'play', coord: 'K10' });
  });

  it('plays a premove set while my own move was on its way', () => {
    // White clicked H8 (shown at once) and premoved K10 before the server answered.
    const p = premoveOn('K10', ['G7', 'H8']);
    expect(premoveStep(p, ctx(['G7', 'H8']))).toEqual({ kind: 'wait' }); // the server confirmed H8
    expect(premoveStep(p, ctx(['G7', 'H8', 'G8']))).toEqual({ kind: 'play', coord: 'K10' });
  });

  it('drops it when my own move was refused or taken back', () => {
    const p = premoveOn('K10', ['G7', 'H8']);
    expect(premoveStep(p, ctx(['G7']))).toEqual({ kind: 'drop' });
    expect(premoveStep(p, ctx([]))).toEqual({ kind: 'drop' });
  });

  it('drops it when the moves it was set on changed (a takeback, then other moves)', () => {
    const p = premoveOn('K10', ['G7', 'H8', 'G8', 'H9']);
    expect(premoveStep(p, ctx(['G7', 'H8', 'G8', 'H7']))).toEqual({ kind: 'drop' });
    expect(premoveStep(p, ctx(['G7', 'H8', 'G8', 'H7', 'G9']))).toEqual({ kind: 'drop' });
  });

  it('drops it when more than the opponent’s reply happened', () => {
    const p = premoveOn('K10', ['G7', 'H8']);
    expect(premoveStep(p, ctx(['G7', 'H8', 'G8', 'H9']))).toEqual({ kind: 'drop' }); // played from another tab
    expect(premoveStep(p, ctx(['G7', 'H8', 'G8', 'H9', 'C3']))).toEqual({ kind: 'drop' });
  });

  it('drops it when the game ends, the player browses or switches premoves off', () => {
    const moves = ['G7', 'H8'];
    const p = premoveOn('K10', moves);
    expect(premoveStep(p, ctx(moves, { status: 'finished' }))).toEqual({ kind: 'drop' });
    expect(premoveStep(p, ctx(moves, { status: 'aborted' }))).toEqual({ kind: 'drop' });
    expect(premoveStep(p, ctx(moves, { viewingLive: false }))).toEqual({ kind: 'drop' });
    expect(premoveStep(p, ctx(moves, { enabled: false }))).toEqual({ kind: 'drop' });
    expect(premoveStep(p, ctx([...moves, 'G9'], { status: 'finished' }))).toEqual({ kind: 'drop' });
  });

  it('drops it when the opponent’s move wins', () => {
    const moves = ['C7', 'C2', 'D7', 'D2', 'E7', 'E2', 'F7', 'F2'];
    const p = premoveOn('K10', moves);
    // The game:state still says 'active' for a moment; the position already has the five.
    expect(premoveStep(p, ctx([...moves, 'G7']))).toEqual({ kind: 'drop' });
  });
});

describe('premoveCancelText', () => {
  it('explains each reason in a short sentence', () => {
    expect(premoveCancelText('occupied')).toBe('Your opponent played there.');
    expect(premoveCancelText('suicide')).toMatch(/no liberties/);
    expect(premoveCancelText('ko')).toMatch(/^Ko/);
    expect(premoveCancelText('gameOver')).toBe('The game is over.');
  });
});
