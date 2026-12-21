import { describe, expect, it } from 'vitest';
import { fromCoord } from '@gir/shared';
import { seeded } from './data';
import {
  buildRun,
  elapsed,
  formatDuration,
  PER_BAND,
  RUN_BANDS,
  rushMove,
  rushNext,
  rushReply,
  rushStop,
  rushSummary,
  rushTick,
  startRush,
  STRIKES,
  timeLeft,
  type RushState,
} from './rush';
import { addRun, EMPTY_RECORDS, modeScores, parseRecords } from './rushRecords';
import type { Puzzle } from './types';

const c = (s: string) => fromCoord(s)!;

/** Black F7 G7 H7 against far-away white stones; Black to move and win in 2 (J7, E7, K7). */
function puzzle(id: string, rating = 1200): Puzzle {
  return { id, moves: ['F7', 'A1', 'G7', 'A13', 'H7', 'N1'], line: ['J7', 'E7', 'K7'], kind: 'win', winIn: 2, themes: [], rating };
}

const run = Array.from({ length: 8 }, (_, i) => puzzle(`r${i}`, 1000 + i * 100));

/** Solve the current (test) puzzle: J7, the reply, K7. */
function solve(s: RushState, now: number): RushState {
  const a = rushMove(s, c('J7'), now);
  expect(a.verdict).toBe('correct');
  const b = rushMove(rushReply(a.state), c('K7'), now + 1);
  expect(b.verdict).toBe('solved');
  return b.state;
}

function miss(s: RushState, now: number): RushState {
  const r = rushMove(s, c('B2'), now);
  expect(r.verdict).toBe('wrong');
  return r.state;
}

describe('building a run', () => {
  const list: Puzzle[] = Array.from({ length: 250 }, (_, i) => puzzle(`p${i}`, 900 + ((i * 37) % 250) * 6));

  it('ramps up: a few from each difficulty band, easiest first, then the rest', () => {
    const r = buildRun(list, seeded(7));
    expect(r).toHaveLength(list.length);
    expect(new Set(r.map((p) => p.id)).size).toBe(list.length);
    const head = r.slice(0, RUN_BANDS * PER_BAND);
    // Each band's puzzles are no easier than the band before.
    for (let b = 1; b < RUN_BANDS; b++) {
      const prev = head.slice((b - 1) * PER_BAND, b * PER_BAND);
      const cur = head.slice(b * PER_BAND, (b + 1) * PER_BAND);
      expect(Math.min(...cur.map((p) => p.rating))).toBeGreaterThanOrEqual(Math.max(...prev.map((p) => p.rating)));
    }
    expect(head[0].rating).toBeLessThan(1000);
    expect(head[head.length - 1].rating).toBeGreaterThan(2200);
  });

  it('is random, but a seed gives the same run', () => {
    expect(buildRun(list, seeded(1)).map((p) => p.id)).toEqual(buildRun(list, seeded(1)).map((p) => p.id));
    expect(buildRun(list, seeded(1)).map((p) => p.id)).not.toEqual(buildRun(list, seeded(2)).map((p) => p.id));
  });

  it('works with fewer puzzles than bands', () => {
    expect(buildRun(list.slice(0, 3), seeded(1))).toHaveLength(3);
  });
});

describe('a rush', () => {
  it('scores solved puzzles and moves on to the next', () => {
    let s = startRush('3min', run, 0);
    s = solve(s, 1000);
    expect(s.phase).toBe('between');
    expect(s.results).toEqual([{ puzzle: run[0], solved: true, ms: 1001 }]);
    s = rushNext(s, 1500);
    expect(s.index).toBe(1);
    expect(s.phase).toBe('playing');
    expect(s.shownAt).toBe(1500);
    expect(s.current.puzzle.id).toBe('r1');
  });

  it('a wrong move is a strike and moves on; the third ends the run', () => {
    let s = startRush('survival', run, 0);
    s = rushNext(miss(s, 100), 200);
    expect(s.strikes).toBe(1);
    expect(s.index).toBe(1);
    s = rushNext(solve(s, 300), 400);
    s = rushNext(miss(s, 500), 600);
    expect(s.strikes).toBe(2);
    s = miss(s, 700);
    expect(s.strikes).toBe(STRIKES);
    expect(s.phase).toBe('over');
    expect(s.endReason).toBe('strikes');
    expect(s.endedAt).toBe(700);
    // The failed puzzle keeps the wrong move, for the board to show.
    expect(s.current.wrong?.idx).toBe(c('B2'));
    expect(rushSummary(s)).toMatchObject({ score: 1, strikes: 3, timeMs: 700, bestStreak: 1, highest: 1100 });
  });

  it('a wrong move in the middle of a line counts too', () => {
    let s = startRush('3min', run, 0);
    s = rushReply(rushMove(s, c('J7'), 10).state);
    s = miss(s, 20);
    expect(s.strikes).toBe(1);
    expect(s.results[0].solved).toBe(false);
  });

  it('illegal moves change nothing and are no strike', () => {
    const s = startRush('3min', run, 0);
    const r = rushMove(s, c('F7'), 50);
    expect(r.verdict).toBe('illegal');
    expect(r.message).toMatch(/occupied/);
    expect(r.state).toBe(s);
  });

  it('takes no move while the opponent answers or between puzzles', () => {
    const s = startRush('3min', run, 0);
    const a = rushMove(s, c('J7'), 10).state;
    expect(rushMove(a, c('K7'), 20).verdict).toBe('illegal');
    const b = solve(s, 10);
    expect(rushMove(b, c('A2'), 20).verdict).toBe('illegal');
  });

  it('timed runs end when the clock runs out, at the moment it did', () => {
    let s = startRush('3min', run, 1000);
    expect(timeLeft(s, 1000)).toBe(180_000);
    expect(timeLeft(s, 61_000)).toBe(120_000);
    s = solve(s, 2000);
    expect(rushTick(s, 180_999)).toBe(s);
    const over = rushTick(s, 181_500);
    expect(over).toMatchObject({ phase: 'over', endReason: 'time', endedAt: 181_000 });
    expect(timeLeft(over, 999_999)).toBe(0);
    expect(elapsed(over, 999_999)).toBe(180_000);
    // A move after the time is up ends the run instead of counting.
    const late = rushMove(rushNext(s, 3000), c('J7'), 200_000);
    expect(late.verdict).toBe('over');
    expect(late.state.endedAt).toBe(181_000);
    expect(rushSummary(late.state).score).toBe(1);
    // So does moving on to the next puzzle.
    expect(rushNext(s, 190_000).phase).toBe('over');
  });

  it('five minutes is five minutes; Survival has no clock', () => {
    expect(timeLeft(startRush('5min', run, 0), 0)).toBe(300_000);
    const s = startRush('survival', run, 0);
    expect(timeLeft(s, 10_000_000)).toBeNull();
    expect(rushTick(s, 10_000_000)).toBe(s);
  });

  it('"End run" ends it now (or when the time ran out, if that came first)', () => {
    const s = startRush('3min', run, 0);
    expect(rushStop(s, 5000)).toMatchObject({ phase: 'over', endReason: 'stopped', endedAt: 5000 });
    expect(rushStop(s, 999_000)).toMatchObject({ endReason: 'time', endedAt: 180_000 });
  });

  it('runs out of puzzles gracefully', () => {
    let s = startRush('survival', run.slice(0, 1), 0);
    s = rushNext(solve(s, 10), 20);
    expect(s).toMatchObject({ phase: 'over', endReason: 'allDone' });
  });

  it('sums up the run', () => {
    let s = startRush('survival', run, 0);
    s = rushNext(solve(s, 4000), 4000); // 4 s
    s = rushNext(solve(s, 10_000), 10_000); // 6 s
    s = rushNext(miss(s, 12_000), 12_000); // 2 s
    s = rushStop(solve(s, 20_000), 20_000); // 8 s
    expect(rushSummary(s)).toEqual({ score: 3, strikes: 1, timeMs: 20_000, perPuzzleMs: 5000.75, highest: 1300, bestStreak: 2 });
    expect(rushSummary(startRush('3min', run, 0))).toMatchObject({ score: 0, perPuzzleMs: null, highest: null });
  });

  it('formats durations', () => {
    expect(formatDuration(4400)).toBe('4 s');
    expect(formatDuration(125_000)).toBe('2 min 05 s');
  });
});

describe('rush records', () => {
  const day1 = new Date(2026, 11, 21, 10);
  const day1Late = new Date(2026, 11, 21, 23, 30);
  const day2 = new Date(2026, 11, 22, 9);

  it('keeps the best ever and today’s best for each mode', () => {
    let r = EMPTY_RECORDS;
    let a = addRun(r, '3min', 12, day1);
    expect(a.improved).toBe('best');
    expect(a.previous).toEqual({ today: 0, best: 0, runs: 0 });
    r = a.records;
    a = addRun(r, '3min', 9, day1Late);
    expect(a.improved).toBeNull();
    r = a.records;
    expect(modeScores(r, '3min', day1)).toEqual({ today: 12, best: 12, runs: 2 });
    // A new day: today's best starts again.
    expect(modeScores(r, '3min', day2)).toEqual({ today: 0, best: 12, runs: 2 });
    a = addRun(r, '3min', 7, day2);
    expect(a.improved).toBe('today');
    expect(modeScores(a.records, '3min', day2).today).toBe(7);
    // Other modes are separate, and the last mode played is remembered.
    expect(modeScores(a.records, '5min', day2)).toEqual({ today: 0, best: 0, runs: 0 });
    expect(addRun(a.records, 'survival', 3, day2).records.mode).toBe('survival');
  });

  it('a score of 0 sets no record', () => {
    const a = addRun(EMPTY_RECORDS, 'survival', 0, day1);
    expect(a.improved).toBeNull();
    expect(a.records.modes.survival).toEqual({ runs: 1, best: 0, day: null });
  });

  it('reads stored records defensively', () => {
    expect(parseRecords(null)).toEqual(EMPTY_RECORDS);
    expect(parseRecords('{oops')).toEqual(EMPTY_RECORDS);
    const r = parseRecords(JSON.stringify({ mode: 'nope', modes: { '3min': { runs: 4, best: -3, day: { key: 'x' } }, '5min': 'junk' } }));
    expect(r.mode).toBe('3min');
    expect(r.modes['3min']).toEqual({ runs: 4, best: 0, day: null });
    expect(r.modes['5min']).toEqual({ runs: 0, best: 0, day: null });
    expect(r.modes.survival).toEqual({ runs: 0, best: 0, day: null });
  });
});
