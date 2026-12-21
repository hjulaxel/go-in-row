/**
 * Puzzle rush scores, kept in localStorage like the puzzle rating (works
 * for guests, follows other tabs through the `storage` event): for each
 * mode the best score ever, the best today (by the player's own calendar)
 * and how many runs were played, plus the mode chosen last.
 *
 *   const records = useRushRecords();
 *   const { today, best } = modeScores(records, '3min', new Date());
 *   const { improved, previous } = saveRush('3min', score);
 */
import { useSyncExternalStore } from 'react';
import { isRushMode, RUSH_MODES, type RushMode } from './rush';

const STORAGE_KEY = 'gir.puzzleRush.v1';

export interface ModeRecord {
  runs: number;
  best: number;
  /** Today's best: `key` is the local date it was set on. */
  day: { key: string; score: number } | null;
}

export interface RushRecords {
  /** The mode played last, offered first next time. */
  mode: RushMode;
  modes: Record<RushMode, ModeRecord>;
}

export interface ModeScores {
  today: number;
  best: number;
  runs: number;
}

const EMPTY_MODE: ModeRecord = { runs: 0, best: 0, day: null };
export const EMPTY_RECORDS: RushRecords = { mode: '3min', modes: { '3min': EMPTY_MODE, '5min': EMPTY_MODE, survival: EMPTY_MODE } };

/** The local calendar date, "2026-12-21". */
export function dayKey(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function modeScores(r: RushRecords, mode: RushMode, date: Date): ModeScores {
  const m = r.modes[mode];
  return { today: m.day?.key === dayKey(date) ? m.day.score : 0, best: m.best, runs: m.runs };
}

/**
 * Add a finished run. `improved` says which record it beat: the best ever
 * (`best`), only today's (`today`), or none. A score of 0 sets no record.
 */
export function addRun(
  r: RushRecords,
  mode: RushMode,
  score: number,
  date: Date,
): { records: RushRecords; improved: 'best' | 'today' | null; previous: ModeScores } {
  const previous = modeScores(r, mode, date);
  const m = r.modes[mode];
  const record: ModeRecord = {
    runs: m.runs + 1,
    best: Math.max(m.best, score),
    day: score > previous.today ? { key: dayKey(date), score } : m.day,
  };
  const improved = score > previous.best ? 'best' : score > previous.today ? 'today' : null;
  return { records: { mode, modes: { ...r.modes, [mode]: record } }, improved, previous };
}

export function parseRecords(raw: string | null): RushRecords {
  if (!raw) return EMPTY_RECORDS;
  try {
    const v = JSON.parse(raw) as { mode?: unknown; modes?: Record<string, Partial<ModeRecord> | undefined> };
    const count = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? Math.floor(x) : 0);
    const one = (x: Partial<ModeRecord> | undefined): ModeRecord => {
      if (!x || typeof x !== 'object') return EMPTY_MODE;
      const d = x.day;
      const day = d && typeof d.key === 'string' && typeof d.score === 'number' ? { key: d.key, score: count(d.score) } : null;
      return { runs: count(x.runs), best: count(x.best), day };
    };
    const modes = Object.fromEntries(RUSH_MODES.map((m) => [m.id, one(v.modes?.[m.id])])) as Record<RushMode, ModeRecord>;
    return { mode: isRushMode(v.mode) ? v.mode : '3min', modes };
  } catch {
    return EMPTY_RECORDS; // corrupt value: start fresh
  }
}

/* ---------------- the store ---------------- */

const listeners = new Set<() => void>();
let cache: { raw: string | null; value: RushRecords } | null = null;
/** In-memory copy when storage is unavailable (private mode, full). */
let memory: RushRecords | null = null;

function readRaw(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function snapshot(): RushRecords {
  if (memory) return memory;
  const raw = readRaw();
  if (cache && cache.raw === raw) return cache.value;
  cache = { raw, value: parseRecords(raw) };
  return cache.value;
}

function write(next: RushRecords): void {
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

export function useRushRecords(): RushRecords {
  return useSyncExternalStore(subscribe, snapshot, () => EMPTY_RECORDS);
}

/** Store a finished run's score. */
export function saveRush(mode: RushMode, score: number, date = new Date()): { improved: 'best' | 'today' | null; previous: ModeScores } {
  const { records, improved, previous } = addRun(snapshot(), mode, score, date);
  write(records);
  return { improved, previous };
}

/** Remember the mode picked on the start screen. */
export function setRushMode(mode: RushMode): void {
  const cur = snapshot();
  if (cur.mode !== mode) write({ ...cur, mode });
}
