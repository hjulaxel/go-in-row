// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { fromCoord, initialPosition, play, type Position } from '@gir/shared';
import { MATE_BOUND, WIN_SCORE } from '@gir/shared/ai';
import {
  adviceText,
  blackChances,
  classifyMove,
  moverOf,
  nextOfKind,
  positionScore,
  reviewMoves,
  summarize,
  terminalEval,
  THRESHOLDS,
  UNJUDGED_PLIES,
  type PositionEval,
  type ReviewedMove,
} from './review';
import { browserStore, loadReview, REVIEW_CACHE_SIZE, saveReview, type KeyValueStore } from './reviewCache';
import { evaluatePosition } from './reviewEngine';

const at = (c: string) => fromCoord(c)!;
/** A forced five for the side to move in `moves` moves. */
const win = (moves: number) => WIN_SCORE - (2 * moves - 1);
const ev = (score: number | null, best: string | null, shallow: number | null): PositionEval => ({ score, best: best ? at(best) : null, shallow });

function positionsOf(coords: string[]): Position[] {
  let pos = initialPosition();
  const out = [pos];
  for (const c of coords) {
    const r = play(pos, at(c));
    if (!r.ok) throw new Error(`${c}: ${r.reason}`);
    pos = r.position;
    out.push(pos);
  }
  return out;
}

describe('classifyMove', () => {
  it('never marks the engine’s own move', () => {
    expect(classifyMove(ev(300, 'H7', 0), ev(-200, 'K10', 2000), at('H7'))).toBeNull();
  });

  it('marks by the drop in winning chances, comparing the deep score before with the shallow score after', () => {
    // Equal before; after the move the opponent's shallow score decides.
    const before = ev(0, 'H7', 0);
    expect(classifyMove(before, ev(9999, null, 60), at('G7'))).toBeNull(); // the deep score after is ignored
    expect(classifyMove(before, ev(0, null, 200), at('G7'))?.kind).toBe('inaccuracy'); // 0.5 → 0.31
    expect(classifyMove(before, ev(0, null, 300), at('G7'))?.kind).toBe('mistake'); // 0.5 → 0.23
    const blunder = classifyMove(before, ev(0, null, 500), at('G7'));
    expect(blunder).toMatchObject({ kind: 'blunder', glyph: '??', better: at('H7'), before: 0, after: -500, fiveIn: null });
  });

  it('keeps quiet below the inaccuracy threshold and in decided positions', () => {
    expect(classifyMove(ev(0, 'H7', 0), ev(0, null, 120), at('G7'))).toBeNull();
    // Already far ahead: a big score drop is a small change in winning chances.
    expect(classifyMove(ev(1500, 'H7', 1400), ev(0, null, -900), at('G7'))).toBeNull();
    // Already lost to a forced five: nothing to spoil.
    expect(classifyMove(ev(-win(3), 'H7', -win(3)), ev(0, null, win(2)), at('G7'))).toBeNull();
  });

  it('finds a missed forced five', () => {
    const j = classifyMove(ev(win(3), 'H7', win(3)), ev(0, null, 100), at('G7'));
    expect(j).toMatchObject({ kind: 'missedWin', glyph: '??', better: at('H7'), fiveIn: 3, after: -100 });
  });

  it('gives a missed win a milder glyph when the mover is still far ahead', () => {
    expect(classifyMove(ev(win(2), 'H7', win(2)), ev(0, null, -1200), at('G7'))?.glyph).toBe('?!');
    expect(classifyMove(ev(win(2), 'H7', win(2)), ev(0, null, -200), at('G7'))?.glyph).toBe('?');
  });

  it('does not call a win missed when either search after the move still finds it', () => {
    expect(classifyMove(ev(win(2), 'H7', win(2)), ev(-win(2), null, -win(2)), at('G7'))).toBeNull();
    expect(classifyMove(ev(win(2), 'H7', win(2)), ev(-win(3), null, -500), at('G7'))).toBeNull();
  });

  it('treats a win that comes back after the engine’s reply as delayed, not missed', () => {
    const before = ev(win(3), 'H7', win(3));
    const after = ev(-600, 'L4', -700);
    const again = { reply: at('L4'), eval: ev(win(3), 'J8', win(3)) };
    expect(classifyMove(before, after, at('G7'), again)).toBeNull();
    // A different reply: the comeback may be the opponent's mistake, so the miss stands.
    expect(classifyMove(before, after, at('G7'), { ...again, reply: at('M1') })?.kind).toBe('missedWin');
    // The engine's reply but no win any more: missed.
    expect(classifyMove(before, after, at('G7'), { ...again, eval: ev(900, 'J8', 800) })?.kind).toBe('missedWin');
  });

  it('finds a move that allows a forced five', () => {
    const j = classifyMove(ev(50, 'H7', 30), ev(win(4), null, 200), at('G7'));
    expect(j).toMatchObject({ kind: 'allowedFive', glyph: '??', better: at('H7'), fiveIn: 4, after: -win(4) });
    // Found by the shallow search only: still counts.
    expect(classifyMove(ev(50, 'H7', 30), ev(400, null, win(2)), at('G7'))).toMatchObject({ kind: 'allowedFive', fiveIn: 2 });
  });

  it('gives an allowed five a milder glyph when the mover was already far behind', () => {
    expect(classifyMove(ev(-900, 'H7', -900), ev(win(4), null, win(4)), at('G7'))?.glyph).toBe('?!');
    expect(classifyMove(ev(-250, 'H7', -250), ev(win(4), null, win(4)), at('G7'))?.glyph).toBe('?');
  });

  it('calls it a missed win when the mover had a win and now loses', () => {
    expect(classifyMove(ev(win(2), 'H7', win(2)), ev(win(3), null, win(3)), at('G7'))).toMatchObject({ kind: 'missedWin', glyph: '??' });
  });

  it('needs both evaluations', () => {
    expect(classifyMove(ev(null, null, 0), ev(0, null, 900), at('G7'))).toBeNull();
    expect(classifyMove(ev(0, 'H7', 0), ev(0, null, null), at('G7'))).toBeNull();
  });

  it('uses thresholds that rise from inaccuracy to blunder', () => {
    expect(THRESHOLDS.inaccuracy).toBeLessThan(THRESHOLDS.mistake);
    expect(THRESHOLDS.mistake).toBeLessThan(THRESHOLDS.blunder);
  });
});

describe('scores of a position', () => {
  it('averages the deep and shallow scores, unless one is a forced five', () => {
    expect(positionScore(ev(400, 'H7', -200))).toBe(100);
    expect(positionScore(ev(400, 'H7', null))).toBe(400);
    expect(positionScore(ev(null, null, -200))).toBe(-200);
    expect(positionScore(ev(win(3), 'H7', 500))).toBe(win(3));
    expect(positionScore(ev(500, 'H7', -win(2)))).toBe(-win(2));
  });

  it('evaluates finished positions without a search', () => {
    const won = positionsOf(['G7', 'A13', 'H7', 'A12', 'J7', 'A11', 'K7', 'B13', 'L7']);
    const last = won[won.length - 1];
    expect(last.outcome?.winner).toBe('black');
    expect(terminalEval(last)).toEqual({ score: -WIN_SCORE, best: null, shallow: -WIN_SCORE });
    expect(terminalEval(won[3])).toBeNull();
  });

  it('turns evaluations into Black’s winning chances for the graph', () => {
    const ps = positionsOf(['G7', 'H8', 'G8']);
    const chances = blackChances(ps, [ev(0, 'G7', null), ev(-300, 'H8', -200), ev(100, 'G9', 300), null]);
    expect(chances[0]).toBeCloseTo(0.5);
    expect(chances[1]).toBeGreaterThan(0.5); // White to move and worse
    expect(chances[2]).toBeGreaterThan(0.5); // Black to move and better
    expect(chances[3]).toBeNull();
    const won = positionsOf(['G7', 'A13', 'H7', 'A12', 'J7', 'A11', 'K7', 'B13', 'L7']);
    expect(blackChances(won, won.map(() => null)).at(-1)).toBe(1);
  });
});

describe('reviewing a game', () => {
  // White blocks one end of Black's line early, then ignores the four (8… A11 allows five);
  // Black misses it (9. N1) and White blocks the other end.
  const coords = ['G7', 'F7', 'H7', 'A13', 'J7', 'A12', 'K7', 'A11', 'N1', 'L7'];
  const ps = positionsOf(coords);
  const moves = coords.map(at);
  const evals: PositionEval[] = [
    ev(0, 'G7', null), // 0: Black to move
    ev(80, 'F7', -40), // 1: White to move
    ev(150, 'H7', 120), // 2
    ev(-100, 'J7', -120), // 3
    ev(250, 'J7', 200), // 4: after 4… A13, a small loss for White
    ev(-300, 'K7', -280), // 5
    ev(350, 'K7', 300), // 6
    ev(-50, 'L7', -80), // 7: White must block L7
    ev(win(1), 'L7', win(1)), // 8: Black can make five
    ev(300, 'L7', 250), // 9: Black didn't; White to move
    ev(null, null, -200), // 10: last position
  ];
  const reviewed = reviewMoves(ps, moves, evals);

  it('judges each move with the mover’s colour', () => {
    expect(reviewed).toHaveLength(coords.length);
    expect(reviewed.map((m) => m.color).slice(0, 3)).toEqual(['black', 'white', 'black']);
    expect(moverOf(1)).toBe('black');
    expect(moverOf(2)).toBe('white');
    expect(moverOf(1, 'white')).toBe('white');
  });

  it('leaves the first move of each player alone', () => {
    const early = positionsOf(['A1', 'N13']);
    const r = reviewMoves(early, [at('A1'), at('N13')], [ev(0, 'G7', null), ev(900, 'G7', 900), ev(0, null, -900)]);
    expect(UNJUDGED_PLIES).toBe(2);
    expect(r.every((m) => m.judgement === null)).toBe(true);
  });

  it('finds the decisive moments', () => {
    const kinds = Object.fromEntries(reviewed.filter((m) => m.judgement).map((m) => [m.ply, m.judgement!.kind]));
    expect(kinds).toEqual({ 8: 'allowedFive', 9: 'missedWin' });
    expect(reviewed[7].judgement).toMatchObject({ glyph: '??', better: at('L7'), fiveIn: 1 });
    expect(reviewed[8].judgement).toMatchObject({ glyph: '??', better: at('L7'), fiveIn: 1 });
  });

  it('counts each player’s marked moves and steps through them', () => {
    const s = summarize(reviewed);
    expect(s.black).toEqual({ missedWin: 1, allowedFive: 0, blunder: 0, mistake: 0, inaccuracy: 0 });
    expect(s.white).toEqual({ missedWin: 0, allowedFive: 1, blunder: 0, mistake: 0, inaccuracy: 0 });

    const list: ReviewedMove[] = [3, 5, 9].map((ply) => ({
      ply,
      color: 'black',
      move: 0,
      judgement: { kind: 'mistake', glyph: '?', better: null, before: 0, after: 0, fiveIn: null },
    }));
    expect(nextOfKind(list, 'black', 'mistake', 0)).toBe(3);
    expect(nextOfKind(list, 'black', 'mistake', 3)).toBe(5);
    expect(nextOfKind(list, 'black', 'mistake', 9)).toBe(3); // wraps around
    expect(nextOfKind(list, 'white', 'mistake', 0)).toBeNull();
    expect(nextOfKind(list, 'black', 'blunder', 0)).toBeNull();
  });

  it('explains a judged move in a sentence', () => {
    const missed = reviewed[8].judgement!;
    expect(adviceText(missed, 'black', 13)).toBe('Better was L7: Black forces five in 1 move.');
    const allowed = reviewed[7].judgement!;
    expect(adviceText(allowed, 'white', 13)).toBe('Black can now force five in 1 move. Better was L7.');
    expect(adviceText({ ...allowed, fiveIn: 3 }, 'white', 13)).toBe('Black can now force five in 3 moves. Better was L7.');
    expect(adviceText({ kind: 'blunder', glyph: '??', better: at('H7'), before: 0, after: -500, fiveIn: null }, 'white', 13)).toBe('Better was H7.');
  });
});

class MemoryStore implements KeyValueStore {
  data = new Map<string, string>();
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, v);
  }
}

describe('review cache', () => {
  const moves = ['G7', 'H8'];
  const evals = [ev(0, 'G7', null), ev(-50, 'H8', 30), ev(null, null, 20)];

  it('stores and reads back a review for the same moves', () => {
    const store = new MemoryStore();
    expect(loadReview(store, 'g1', moves)).toBeNull();
    saveReview(store, 'g1', moves, evals);
    expect(loadReview(store, 'g1', moves)).toEqual(evals);
    // Different moves (or a different count) don't match.
    expect(loadReview(store, 'g1', ['G7', 'H9'])).toBeNull();
    expect(loadReview(store, 'g1', ['G7'])).toBeNull();
    expect(loadReview(store, 'g2', moves)).toBeNull();
  });

  it('keeps only the most recently saved games', () => {
    const store = new MemoryStore();
    for (let i = 0; i < REVIEW_CACHE_SIZE + 5; i++) saveReview(store, `g${i}`, moves, evals);
    expect(loadReview(store, 'g0', moves)).toBeNull();
    expect(loadReview(store, 'g4', moves)).toBeNull();
    expect(loadReview(store, 'g5', moves)).toEqual(evals);
    // Saving again makes a game the most recent.
    saveReview(store, 'g5', moves, evals);
    saveReview(store, 'new', moves, evals);
    expect(loadReview(store, 'g5', moves)).toEqual(evals);
    expect(loadReview(store, 'g6', moves)).toBeNull();
    const stored = JSON.parse(store.getItem('gir.reviews')!);
    expect(stored.entries).toHaveLength(REVIEW_CACHE_SIZE);
  });

  it('ignores damaged or outdated data and survives a failing storage', () => {
    const store = new MemoryStore();
    store.setItem('gir.reviews', '{not json');
    expect(loadReview(store, 'g1', moves)).toBeNull();
    store.setItem('gir.reviews', JSON.stringify({ v: 'old', entries: [{ id: 'g1', moves: 'G7,H8', evals: [[0, 1, null]] }] }));
    expect(loadReview(store, 'g1', moves)).toBeNull();
    saveReview(store, 'g1', moves, evals);
    expect(loadReview(store, 'g1', moves)).toEqual(evals);

    const broken: KeyValueStore = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('full');
      },
    };
    expect(loadReview(broken, 'g1', moves)).toBeNull();
    expect(() => saveReview(broken, 'g1', moves, evals)).not.toThrow();
    expect(browserStore()).toBeNull(); // no window under node
  });
});

describe('review engine', () => {
  const budget = { depth: 3, timeMs: 2000, shallowTimeMs: 1000 };

  it('searches the first position deep only and the last shallow only', () => {
    const ps = positionsOf(['G7', 'H8']);
    const first = evaluatePosition(ps, 0, budget);
    expect(first.shallow).toBeNull();
    expect(first.score).not.toBeNull();
    expect(first.best).not.toBeNull();
    const last = evaluatePosition(ps, 2, budget);
    expect(last.score).toBeNull();
    expect(last.best).toBeNull();
    expect(last.shallow).not.toBeNull();
  });

  it('finds a five to make, and reads finished positions from the board', () => {
    const coords = ['G7', 'A13', 'H7', 'A12', 'J7', 'A11', 'K7', 'B13', 'L7'];
    const ps = positionsOf(coords);
    const before = evaluatePosition(ps, 8, budget);
    expect(before.score).toBeGreaterThanOrEqual(MATE_BOUND);
    expect([at('F7'), at('L7')]).toContain(before.best);
    // White, to move before that, can't stop an open four.
    expect(evaluatePosition(ps, 7, budget).shallow).toBeLessThanOrEqual(-MATE_BOUND);
    expect(evaluatePosition(ps, 9, budget)).toEqual(terminalEval(ps[9]));
  });
});
