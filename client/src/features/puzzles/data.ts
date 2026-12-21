/**
 * The puzzle set: loaded on demand (puzzles.json is its own chunk, so it
 * never weighs on the main bundle), the puzzle of the day, and choosing the
 * next puzzle around the player's rating.
 *
 * Pure apart from loadPuzzles(): no React, no DOM.
 */
import { fromRecord, matchesFilter, type Puzzle, type PuzzleFile, type PuzzleFilter } from './types';

let loading: Promise<Puzzle[]> | null = null;

export function loadPuzzles(): Promise<Puzzle[]> {
  loading ??= import('./puzzles.json')
    .then((m) => (m.default as unknown as PuzzleFile).puzzles.map(fromRecord))
    .catch((err: unknown) => {
      loading = null; // let a later visit retry (e.g. after a deploy replaced the chunk)
      throw err;
    });
  return loading;
}

/** mulberry32: a small seeded generator, so a seed gives the same order everywhere. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---------------- puzzle of the day ---------------- */

const DAY_MS = 86_400_000;

/** Days since 1970 in UTC: everyone gets the same puzzle at the same moment. */
export function dayNumber(date: Date): number {
  return Math.floor(date.getTime() / DAY_MS);
}

/** Puzzles fit for the home page: a real idea (no win in 1), not too hard. */
export function dailyPool(list: readonly Puzzle[]): Puzzle[] {
  return list
    .filter((p) => (p.kind === 'defend' || p.winIn >= 2) && p.rating >= 1000 && p.rating <= 1800)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * Today's puzzle. The pool is walked in a shuffled order that changes every
 * full cycle, so no puzzle repeats until all have had their day.
 */
export function dailyPuzzle(list: readonly Puzzle[], date: Date): Puzzle | null {
  const pool = dailyPool(list);
  if (!pool.length) return null;
  const day = dayNumber(date);
  const cycle = Math.floor(day / pool.length);
  const order = shuffle(pool, seeded(cycle * 7919 + 101));
  return order[day % pool.length];
}

export function shuffle<T>(items: readonly T[], rng: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/* ---------------- the next puzzle ---------------- */

export interface NextOptions {
  rating: number;
  filter: PuzzleFilter;
  /** Ids already played, oldest first. */
  played: readonly string[];
  /** Never this one (the puzzle just shown). */
  exclude?: string | null;
  random?: () => number;
}

/**
 * A puzzle near the player's rating that they haven't played: within 100
 * points if there are a few, widening until there are. Once everything in
 * the filter is played, the ones played longest ago come back.
 */
export function pickNext(list: readonly Puzzle[], opts: NextOptions): Puzzle | null {
  const random = opts.random ?? Math.random;
  const inFilter = list.filter((p) => matchesFilter(p, opts.filter) && p.id !== opts.exclude);
  if (!inFilter.length) return null;
  const played = new Map(opts.played.map((id, i) => [id, i]));
  let pool = inFilter.filter((p) => !played.has(p.id));
  if (!pool.length) {
    // All played: the older half of them, by when they were played.
    const byAge = [...inFilter].sort((a, b) => (played.get(a.id) ?? 0) - (played.get(b.id) ?? 0));
    pool = byAge.slice(0, Math.max(1, Math.ceil(byAge.length / 2)));
  }
  for (let window = 100; window <= 3000; window += 100) {
    const near = pool.filter((p) => Math.abs(p.rating - opts.rating) <= window);
    if (near.length >= Math.min(3, pool.length)) return near[Math.floor(random() * near.length)];
  }
  return pool[Math.floor(random() * pool.length)];
}

/** Filters worth offering: those with at least `min` puzzles. */
export function availableFilters(list: readonly Puzzle[], candidates: readonly PuzzleFilter[], min = 5): PuzzleFilter[] {
  return candidates.filter((f) => f === 'all' || list.filter((p) => matchesFilter(p, f)).length >= min);
}
