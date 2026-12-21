import { describe, expect, it } from 'vitest';
import { fromCoord } from '@gir/shared';
import { dailyPool, dailyPuzzle, dayNumber, pickNext } from './data';
import { applyFinish, applyRating, EMPTY_PROGRESS, parseProgress, ratingChange, START_RATING } from './progress';
import { analysisLink, movesLeft, opponentReply, outcomeOf, promptText, revealNext, startPuzzle, tryMove } from './session';
import { matchesFilter, type Puzzle } from './types';

const c = (s: string) => fromCoord(s)!;

function puzzle(over: Partial<Puzzle> = {}): Puzzle {
  return {
    id: 'test01',
    // Black F7 G7 H7 against far-away white stones; Black to move.
    moves: ['F7', 'A1', 'G7', 'A13', 'H7', 'N1'],
    line: ['J7', 'E7', 'K7'],
    kind: 'win',
    winIn: 2,
    themes: [],
    rating: 1200,
    ...over,
  };
}

describe('solving a puzzle', () => {
  it('starts after the opponent’s last move, with the solver to move', () => {
    const s = startPuzzle(puzzle());
    expect(s.solver).toBe('black');
    expect(s.start.lastMove).toBe(c('N1'));
    expect(s.before.board[c('N1')]).toBe(0);
    expect(promptText(s.puzzle, s.solver)).toBe('Black to play and win in 2');
    expect(movesLeft(s)).toBe(2);
  });

  it('plays the line: right move, the reply, then any five finishes it', () => {
    let s = startPuzzle(puzzle());
    const r1 = tryMove(s, c('J7'));
    expect(r1.verdict).toBe('correct');
    expect(r1.state.phase).toBe('reply');
    s = opponentReply(r1.state);
    expect(s.phase).toBe('playing');
    expect(s.position.board[c('E7')]).toBe(2);
    expect(movesLeft(s)).toBe(1);
    const r2 = tryMove(s, c('K7'));
    expect(r2.verdict).toBe('solved');
    expect(r2.state.position.outcome?.winner).toBe('black');
    expect(outcomeOf(r2.state)).toBe('clean');
  });

  it('accepts a different five on the last move', () => {
    // The stored reply doesn't block, so Black has two fives; either counts.
    let s = startPuzzle(puzzle({ line: ['J7', 'B2', 'K7'] }));
    s = opponentReply(tryMove(s, c('J7')).state);
    const r = tryMove(s, c('E7'));
    expect(r.verdict).toBe('solved');
  });

  it('says why a wrong move fails and counts the mistake', () => {
    const s = startPuzzle(puzzle());
    const r = tryMove(s, c('B7'));
    expect(r.verdict).toBe('wrong');
    expect(r.message).toBe('That doesn’t win in 2.');
    expect(r.state.mistakes).toBe(1);
    expect(r.state.position).toBe(s.position); // nothing placed
    expect(r.state.phase).toBe('playing');
    // Solving afterwards counts as solved with mistakes.
    const done = tryMove(opponentReply(tryMove(r.state, c('J7')).state), c('K7')).state;
    expect(outcomeOf(done)).toBe('mistakes');
  });

  it('rejects illegal moves without counting them', () => {
    const s = startPuzzle(puzzle());
    const r = tryMove(s, c('F7'));
    expect(r.verdict).toBe('illegal');
    expect(r.message).toMatch(/occupied/);
    expect(r.state.mistakes).toBe(0);
  });

  it('defend puzzles: the saving move solves; others explain the threat', () => {
    // White F7 G7 H7 J7 is blocked at E7 by Black: K7 is White's only five.
    const p = puzzle({ moves: ['E7', 'F7', 'A13', 'G7', 'B13', 'H7', 'N1', 'J7'], line: ['K7'], kind: 'defend', winIn: 1, themes: ['defend'] });
    const s = startPuzzle(p);
    expect(promptText(p, s.solver)).toBe('Black to play: stop White’s attack');
    const wrong = tryMove(s, c('A1'));
    expect(wrong.verdict).toBe('wrong');
    expect(wrong.message).toBe('Then White makes five at K7.');
    expect(tryMove(s, c('K7')).verdict).toBe('solved');
  });

  it('"Show solution" plays the rest of the line, then the puzzle is over', () => {
    let s = startPuzzle(puzzle());
    s = revealNext(s);
    expect(s.phase).toBe('reveal');
    s = revealNext(revealNext(s));
    expect(s.phase).toBe('failed');
    expect(s.position.outcome?.winner).toBe('black');
    expect(outcomeOf(s)).toBe('revealed');
  });

  it('links to the analysis board without giving the answer away', () => {
    const s = startPuzzle(puzzle());
    expect(analysisLink(s)).toBe('/analysis?moves=F7,A1,G7,A13,H7,N1');
    const after = revealNext(revealNext(revealNext(s)));
    expect(analysisLink(after)).toBe('/analysis?moves=F7,A1,G7,A13,H7,N1,J7,E7,K7&ply=6');
  });
});

describe('puzzle rating and progress', () => {
  it('moves like Elo, faster for new players', () => {
    expect(ratingChange(1500, 1500, true, 0)).toBe(24);
    expect(ratingChange(1500, 1500, false, 0)).toBe(-24);
    expect(ratingChange(1500, 1500, true, 50)).toBe(10);
    expect(ratingChange(1200, 1800, true, 50)).toBeGreaterThan(ratingChange(1200, 1000, true, 50));
  });

  it('rates only the first attempt and tracks streak and solved', () => {
    const p = puzzle();
    const a = applyRating(EMPTY_PROGRESS, p, true);
    expect(a.delta).toBe(24);
    expect(a.progress.rating).toBe(START_RATING + 24);
    expect(applyRating(a.progress, p, false).delta).toBeNull();
    const done = applyFinish(a.progress, p, 'clean');
    expect(done).toMatchObject({ solved: 1, streak: 1, bestStreak: 1 });
    // Finishing again (a retry) changes nothing.
    expect(applyFinish(done, p, 'revealed')).toBe(done);
    const q = puzzle({ id: 'test02' });
    const lost = applyFinish(applyRating(done, q, false).progress, q, 'revealed');
    expect(lost).toMatchObject({ solved: 1, streak: 0, bestStreak: 1, played: 2 });
  });

  it('reads stored progress defensively', () => {
    expect(parseProgress(null)).toEqual(EMPTY_PROGRESS);
    expect(parseProgress('not json')).toEqual(EMPTY_PROGRESS);
    const p = parseProgress(JSON.stringify({ rating: 99999, history: [{ id: 'x', delta: 5, outcome: 'nope' }, null, 3], filter: 'defend' }));
    expect(p.rating).toBe(3000);
    expect(p.history).toEqual([{ id: 'x', delta: 5, outcome: null }]);
    expect(p.filter).toBe('defend');
  });
});

describe('choosing puzzles', () => {
  const list: Puzzle[] = Array.from({ length: 40 }, (_, i) =>
    puzzle({ id: `p${String(i).padStart(5, '0')}`, rating: 900 + i * 25, kind: i % 5 === 0 ? 'defend' : 'win', winIn: 1 + (i % 4), themes: i % 5 === 0 ? ['defend'] : [] }),
  );

  it('the daily puzzle is the same all day, changes daily, and doesn’t repeat within a cycle', () => {
    const morning = new Date('2026-12-21T00:10:00Z');
    const evening = new Date('2026-12-21T23:50:00Z');
    expect(dailyPuzzle(list, morning)?.id).toBe(dailyPuzzle(list, evening)?.id);
    const pool = dailyPool(list);
    expect(pool.every((p) => p.kind === 'defend' || p.winIn >= 2)).toBe(true);
    const start = dayNumber(new Date('2027-03-01T12:00:00Z'));
    const cycleStart = start - (start % pool.length);
    const ids = new Set<string>();
    for (let d = cycleStart; d < cycleStart + pool.length; d++) ids.add(dailyPuzzle(list, new Date(d * 86_400_000 + 3600_000))!.id);
    expect(ids.size).toBe(pool.length);
  });

  it('picks unplayed puzzles near the player’s rating, within the filter', () => {
    let seed = 1;
    const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 30; i++) {
      const p = pickNext(list, { rating: 1300, filter: 'all', played: [], random })!;
      expect(Math.abs(p.rating - 1300)).toBeLessThanOrEqual(100);
    }
    const defend = pickNext(list, { rating: 1300, filter: 'defend', played: [], random })!;
    expect(matchesFilter(defend, 'defend')).toBe(true);
    const near = list.filter((p) => Math.abs(p.rating - 1300) <= 100).map((p) => p.id);
    const next = pickNext(list, { rating: 1300, filter: 'all', played: near, random })!;
    expect(near).not.toContain(next.id);
    expect(pickNext(list, { rating: 1300, filter: 'all', played: list.map((p) => p.id), exclude: 'p00000', random })).not.toBeNull();
  });
});

