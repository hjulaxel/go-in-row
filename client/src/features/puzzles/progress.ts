/**
 * The player's puzzle rating, streak and history, kept in localStorage like
 * the tutorial progress (works for guests, survives reloads, follows other
 * tabs through the `storage` event).
 *
 * Only the first attempt at a puzzle is rated, and it is rated as soon as
 * it is decided: a wrong move costs points at once, so leaving the page
 * doesn't dodge the loss.
 *
 *   const progress = usePuzzleProgress();
 *   const delta = ratePuzzle(puzzle, won);   // null when already rated
 *   finishPuzzle(puzzle, 'clean');
 */
import { useSyncExternalStore } from 'react';
import type { Outcome } from './session';
import type { Puzzle, PuzzleFilter } from './types';

const STORAGE_KEY = 'gir.puzzles.v1';
const HISTORY_LIMIT = 500;

/** Where a new player starts: easy enough to win the first few. */
export const START_RATING = 1200;
const MIN_RATING = 400;
const MAX_RATING = 3000;

export interface HistoryEntry {
  id: string;
  /** Rating change from this puzzle's first attempt. */
  delta: number;
  /** How the first attempt ended (null while it is still going). */
  outcome: Outcome | null;
}

export interface PuzzleProgress {
  rating: number;
  /** Rated puzzles (first attempts). */
  played: number;
  /** Puzzles finished without showing the solution. */
  solved: number;
  /** First attempts solved without a mistake, in a row. */
  streak: number;
  bestStreak: number;
  /** Oldest first. */
  history: HistoryEntry[];
  filter: PuzzleFilter;
}

export const EMPTY_PROGRESS: PuzzleProgress = {
  rating: START_RATING,
  played: 0,
  solved: 0,
  streak: 0,
  bestStreak: 0,
  history: [],
  filter: 'all',
};

/** Elo against the puzzle's rating; new players move faster. */
export function ratingChange(player: number, puzzle: number, won: boolean, played: number): number {
  const expected = 1 / (1 + 10 ** ((puzzle - player) / 400));
  const k = played < 10 ? 48 : played < 30 ? 32 : 20;
  return Math.round(k * ((won ? 1 : 0) - expected));
}

/* ---------------- pure updates ---------------- */

export function applyRating(p: PuzzleProgress, puzzle: Puzzle, won: boolean): { progress: PuzzleProgress; delta: number | null } {
  if (p.history.some((h) => h.id === puzzle.id)) return { progress: p, delta: null };
  const raw = ratingChange(p.rating, puzzle.rating, won, p.played);
  const rating = Math.min(MAX_RATING, Math.max(MIN_RATING, p.rating + raw));
  const delta = rating - p.rating;
  const history = [...p.history, { id: puzzle.id, delta, outcome: null }].slice(-HISTORY_LIMIT);
  const streak = won ? p.streak : 0;
  return { progress: { ...p, rating, played: p.played + 1, history, streak }, delta };
}

export function applyFinish(p: PuzzleProgress, puzzle: Puzzle, outcome: Outcome): PuzzleProgress {
  const i = p.history.findIndex((h) => h.id === puzzle.id);
  // Only the attempt that was rated counts towards the streak and the solved count.
  if (i < 0 || p.history[i].outcome !== null) return p;
  const history = p.history.slice();
  history[i] = { ...history[i], outcome };
  const streak = outcome === 'clean' ? p.streak + 1 : 0;
  return {
    ...p,
    history,
    solved: p.solved + (outcome === 'revealed' ? 0 : 1),
    streak,
    bestStreak: Math.max(p.bestStreak, streak),
  };
}

export function parseProgress(raw: string | null): PuzzleProgress {
  if (!raw) return EMPTY_PROGRESS;
  try {
    const v = JSON.parse(raw) as Partial<PuzzleProgress>;
    const num = (x: unknown, d: number) => (typeof x === 'number' && Number.isFinite(x) ? x : d);
    const outcomes = ['clean', 'mistakes', 'revealed'];
    const history = Array.isArray(v.history)
      ? v.history
          .filter((h): h is HistoryEntry => !!h && typeof h.id === 'string' && typeof h.delta === 'number')
          .map((h) => ({ id: h.id, delta: h.delta, outcome: outcomes.includes(h.outcome as string) ? h.outcome : null }))
      : [];
    return {
      rating: Math.min(MAX_RATING, Math.max(MIN_RATING, num(v.rating, START_RATING))),
      played: num(v.played, 0),
      solved: num(v.solved, 0),
      streak: num(v.streak, 0),
      bestStreak: num(v.bestStreak, 0),
      history,
      filter: typeof v.filter === 'string' ? (v.filter as PuzzleFilter) : 'all',
    };
  } catch {
    return EMPTY_PROGRESS; // corrupt value: start fresh
  }
}

/* ---------------- the store ---------------- */

const listeners = new Set<() => void>();
let cache: { raw: string | null; value: PuzzleProgress } | null = null;
/** In-memory copy when storage is unavailable (private mode, full). */
let memory: PuzzleProgress | null = null;

function readRaw(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function snapshot(): PuzzleProgress {
  if (memory) return memory;
  const raw = readRaw();
  if (cache && cache.raw === raw) return cache.value;
  cache = { raw, value: parseProgress(raw) };
  return cache.value;
}

function write(next: PuzzleProgress): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    memory = null;
  } catch {
    memory = next;
  }
  listeners.forEach((l) => l());
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  const onStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY || e.key === null) cb();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(cb);
    window.removeEventListener('storage', onStorage);
  };
}

export function usePuzzleProgress(): PuzzleProgress {
  return useSyncExternalStore(subscribe, snapshot, () => EMPTY_PROGRESS);
}

/** Rate the first attempt at `puzzle`; returns the rating change, or null if it was rated before. */
export function ratePuzzle(puzzle: Puzzle, won: boolean): number | null {
  const { progress, delta } = applyRating(snapshot(), puzzle, won);
  if (delta !== null) write(progress);
  return delta;
}

export function finishPuzzle(puzzle: Puzzle, outcome: Outcome): void {
  const cur = snapshot();
  const next = applyFinish(cur, puzzle, outcome);
  if (next !== cur) write(next);
}

export function setPuzzleFilter(filter: PuzzleFilter): void {
  write({ ...snapshot(), filter });
}

export function historyEntry(progress: PuzzleProgress, id: string): HistoryEntry | null {
  return progress.history.find((h) => h.id === id) ?? null;
}
