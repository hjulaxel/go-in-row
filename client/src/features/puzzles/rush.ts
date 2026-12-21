/**
 * Puzzle rush, after chess.com's Puzzle Rush: solve as many puzzles as you
 * can. Puzzles start easy and get harder; a wrong move is a strike and moves
 * on to the next puzzle, and the third strike ends the run. Timed modes also
 * end when the clock runs out; Survival has no clock.
 *
 * A pure state machine like session.ts, which it drives for each puzzle.
 * Every call that depends on the clock takes `now` (ms, any monotonic
 * clock), so tests can run a whole rush without waiting:
 *
 *   let s = startRush('3min', buildRun(list), now);
 *   const r = rushMove(s, idx, now);        // illegal | wrong | correct | solved | over
 *   s = r.state;
 *   if (s.phase === 'reply') s = rushReply(s);        // after a short pause
 *   if (s.phase === 'between') s = rushNext(s, now);  // after a short pause
 *   s = rushTick(s, now);                    // ends a timed run when the time is up
 */
import { shuffle } from './data';
import { opponentReply, startPuzzle, tryMove, type PuzzleState } from './session';
import type { Puzzle } from './types';

export type RushMode = '3min' | '5min' | 'survival';

export const RUSH_MODES: readonly { id: RushMode; label: string; ms: number | null }[] = [
  { id: '3min', label: '3 minutes', ms: 180_000 },
  { id: '5min', label: '5 minutes', ms: 300_000 },
  { id: 'survival', label: 'Survival', ms: null },
];

export function isRushMode(v: unknown): v is RushMode {
  return RUSH_MODES.some((m) => m.id === v);
}

/** The clock of a mode (null: no clock). */
export function modeMs(mode: RushMode): number | null {
  return RUSH_MODES.find((m) => m.id === mode)?.ms ?? null;
}

/** The third mistake ends the run. */
export const STRIKES = 3;

/** The run's ramp: puzzles sorted by difficulty are cut into bands, and a few are drawn from each band in turn. */
export const RUN_BANDS = 10;
export const PER_BAND = 5;

export type RushPhase =
  /** The player's turn. */
  | 'playing'
  /** A right move; the opponent answers next. */
  | 'reply'
  /** The puzzle is over (solved or missed); the next one comes up next. */
  | 'between'
  | 'over';

export type EndReason = 'time' | 'strikes' | 'stopped' | 'allDone';

export interface RushResult {
  puzzle: Puzzle;
  solved: boolean;
  /** Time spent on it. */
  ms: number;
}

export interface RushState {
  mode: RushMode;
  run: readonly Puzzle[];
  /** Index into `run` of the current puzzle. */
  index: number;
  current: PuzzleState;
  phase: RushPhase;
  startedAt: number;
  /** When the current puzzle came up. */
  shownAt: number;
  strikes: number;
  /** Finished puzzles, in order. */
  results: RushResult[];
  endedAt: number | null;
  endReason: EndReason | null;
}

export type RushVerdict = 'illegal' | 'wrong' | 'correct' | 'solved' | 'over';

/* ---------------- the run ---------------- */

/**
 * The puzzles of a run, easiest first: PER_BAND puzzles drawn from each of
 * RUN_BANDS difficulty bands, in order, then everything else by rating (a
 * long Survival run can play the whole set).
 */
export function buildRun(list: readonly Puzzle[], random: () => number = Math.random): Puzzle[] {
  // Shuffle first so equal ratings come in a random order (sort is stable).
  const sorted = shuffle(list, random).sort((a, b) => a.rating - b.rating);
  const bands = Math.min(RUN_BANDS, sorted.length);
  const head: Puzzle[] = [];
  const rest: Puzzle[] = [];
  for (let b = 0; b < bands; b++) {
    const band = sorted.slice(Math.floor((b * sorted.length) / bands), Math.floor(((b + 1) * sorted.length) / bands));
    const drawn = shuffle(band, random);
    head.push(...drawn.slice(0, PER_BAND).sort((a, c) => a.rating - c.rating));
    rest.push(...drawn.slice(PER_BAND));
  }
  return [...head, ...rest.sort((a, b) => a.rating - b.rating)];
}

/** Start a run: the clock starts now. */
export function startRush(mode: RushMode, run: readonly Puzzle[], now: number): RushState {
  if (!run.length) throw new Error('A rush needs puzzles.');
  return {
    mode,
    run,
    index: 0,
    current: startPuzzle(run[0]),
    phase: 'playing',
    startedAt: now,
    shownAt: now,
    strikes: 0,
    results: [],
    endedAt: null,
    endReason: null,
  };
}

/* ---------------- the clock ---------------- */

/** Time left on the clock; null in Survival. */
export function timeLeft(s: RushState, now: number): number | null {
  const ms = modeMs(s.mode);
  if (ms === null) return null;
  return Math.max(0, ms - ((s.endedAt ?? now) - s.startedAt));
}

/** Time since the start (to the end, once over). */
export function elapsed(s: RushState, now: number): number {
  return (s.endedAt ?? now) - s.startedAt;
}

function end(s: RushState, at: number, endReason: EndReason): RushState {
  return { ...s, phase: 'over', endedAt: at, endReason };
}

/** End the run now (the "End run" button). */
export function rushStop(s: RushState, now: number): RushState {
  if (s.phase === 'over') return s;
  const due = rushTick(s, now);
  return due.phase === 'over' ? due : end(s, now, 'stopped');
}

/** End a timed run once its time is up (at the moment it ran out, however late this is called). */
export function rushTick(s: RushState, now: number): RushState {
  const ms = modeMs(s.mode);
  if (s.phase === 'over' || ms === null || now - s.startedAt < ms) return s;
  return end(s, s.startedAt + ms, 'time');
}

/* ---------------- moves ---------------- */

export interface RushMoveResult {
  state: RushState;
  verdict: RushVerdict;
  /** Why an illegal move can't be played. */
  message?: string;
}

/**
 * The player's move. A move after the time ran out ends the run instead;
 * an illegal one changes nothing (and is no strike).
 */
export function rushMove(s: RushState, idx: number, now: number): RushMoveResult {
  if (s.phase === 'over') return { state: s, verdict: 'over' };
  const due = rushTick(s, now);
  if (due.phase === 'over') return { state: due, verdict: 'over' };
  if (s.phase !== 'playing') return { state: s, verdict: 'illegal', message: 'Wait for your turn.' };

  const r = tryMove(s.current, idx);
  if (r.verdict === 'illegal') return { state: s, verdict: 'illegal', message: r.message };
  if (r.verdict === 'correct') return { state: { ...s, current: r.state, phase: 'reply' }, verdict: 'correct' };

  const solved = r.verdict === 'solved';
  const strikes = s.strikes + (solved ? 0 : 1);
  const next: RushState = {
    ...s,
    current: r.state,
    phase: 'between',
    strikes,
    results: [...s.results, { puzzle: s.current.puzzle, solved, ms: now - s.shownAt }],
  };
  return { state: strikes >= STRIKES ? end(next, now, 'strikes') : next, verdict: solved ? 'solved' : 'wrong' };
}

/** The opponent's answer to a right move. */
export function rushReply(s: RushState): RushState {
  if (s.phase !== 'reply') return s;
  return { ...s, current: opponentReply(s.current), phase: 'playing' };
}

/** The next puzzle, once the last one is over. The run ends when there are none left. */
export function rushNext(s: RushState, now: number): RushState {
  if (s.phase !== 'between') return s;
  const due = rushTick(s, now);
  if (due.phase === 'over') return due;
  const index = s.index + 1;
  if (index >= s.run.length) return end(s, now, 'allDone');
  return { ...s, index, current: startPuzzle(s.run[index]), phase: 'playing', shownAt: now };
}

/* ---------------- the summary ---------------- */

export interface RushSummary {
  /** Puzzles solved. */
  score: number;
  strikes: number;
  /** From the start to the end. */
  timeMs: number;
  /** Average time per finished puzzle (null if none). */
  perPuzzleMs: number | null;
  /** The hardest puzzle solved (null if none). */
  highest: number | null;
  /** Most puzzles solved in a row. */
  bestStreak: number;
}

export function rushSummary(s: RushState): RushSummary {
  const solved = s.results.filter((r) => r.solved);
  let run = 0;
  let bestStreak = 0;
  for (const r of s.results) {
    run = r.solved ? run + 1 : 0;
    bestStreak = Math.max(bestStreak, run);
  }
  const timeMs = (s.endedAt ?? s.startedAt) - s.startedAt;
  return {
    score: solved.length,
    strikes: s.strikes,
    timeMs,
    perPuzzleMs: s.results.length ? s.results.reduce((t, r) => t + r.ms, 0) / s.results.length : null,
    highest: solved.length ? Math.max(...solved.map((r) => r.puzzle.rating)) : null,
    bestStreak,
  };
}

/** "47 s", "2 min 05 s": a duration for the summary. */
export function formatDuration(ms: number): string {
  const total = Math.round(Math.max(0, ms) / 1000);
  if (total < 60) return `${total} s`;
  return `${Math.floor(total / 60)} min ${String(total % 60).padStart(2, '0')} s`;
}
