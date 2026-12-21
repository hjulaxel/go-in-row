/**
 * Finished game reviews, kept in localStorage by game id so that reopening
 * a game's analysis shows its review at once. Only the most recently used
 * REVIEW_CACHE_SIZE games are kept.
 */
import { REVIEW_DEPTH, type PositionEval } from './review';

const KEY = 'gir.reviews';
export const REVIEW_CACHE_SIZE = 20;
/** Bump when the engine budget or the meaning of the stored numbers changes: older entries are then ignored. */
export const REVIEW_CACHE_VERSION = `1-d${REVIEW_DEPTH}`;

/** Minimal storage interface (window.localStorage in the app, a fake in tests). */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

type Packed = [score: number | null, best: number | null, shallow: number | null];

interface Entry {
  id: string;
  /** The game's moves, comma-separated: a review only fits the moves it was made for. */
  moves: string;
  evals: Packed[];
}

interface Stored {
  v: string;
  entries: Entry[];
}

const isNum = (x: unknown) => x === null || (typeof x === 'number' && Number.isFinite(x));
const isPacked = (x: unknown): x is Packed => Array.isArray(x) && x.length === 3 && x.every(isNum);

function readEntries(store: KeyValueStore): Entry[] {
  try {
    const raw = store.getItem(KEY);
    if (!raw) return [];
    const data = JSON.parse(raw) as Partial<Stored>;
    if (data?.v !== REVIEW_CACHE_VERSION || !Array.isArray(data.entries)) return [];
    return data.entries.filter(
      (e): e is Entry => !!e && typeof e.id === 'string' && typeof e.moves === 'string' && Array.isArray(e.evals) && e.evals.every(isPacked),
    );
  } catch {
    return [];
  }
}

function writeEntries(store: KeyValueStore, entries: Entry[]): void {
  try {
    store.setItem(KEY, JSON.stringify({ v: REVIEW_CACHE_VERSION, entries } satisfies Stored));
  } catch {
    // Storage full or disabled: the review just isn't remembered.
  }
}

/** The stored review of game `id`, if there is one for exactly these moves. */
export function loadReview(store: KeyValueStore, id: string, moves: readonly string[]): PositionEval[] | null {
  const entry = readEntries(store).find((e) => e.id === id);
  if (!entry || entry.moves !== moves.join(',') || entry.evals.length !== moves.length + 1) return null;
  return entry.evals.map(([score, best, shallow]) => ({ score, best, shallow }));
}

/** Store (or refresh) the review of game `id` as the most recent one, dropping the oldest beyond the limit. */
export function saveReview(store: KeyValueStore, id: string, moves: readonly string[], evals: readonly PositionEval[]): void {
  const entry: Entry = { id, moves: moves.join(','), evals: evals.map((e) => [e.score, e.best, e.shallow]) };
  const rest = readEntries(store).filter((e) => e.id !== id);
  writeEntries(store, [entry, ...rest].slice(0, REVIEW_CACHE_SIZE));
}

/** window.localStorage, or null where it can't be used. */
export function browserStore(): KeyValueStore | null {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}
