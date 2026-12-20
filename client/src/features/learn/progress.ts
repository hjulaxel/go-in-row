/**
 * Tutorial progress, kept in localStorage (works for guests, survives
 * reloads, syncs between tabs through the `storage` event).
 *
 *   const { solved, markSolved, reset } = useTutorialProgress();
 */
import { useCallback, useSyncExternalStore } from 'react';
import { exerciseKey, LESSONS, type Lesson } from './lessons';

const STORAGE_KEY = 'gir.tutorial.v1';
const listeners = new Set<() => void>();
let cache: { raw: string | null; solved: ReadonlySet<string> } | null = null;

function readRaw(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null; // storage disabled (private mode, sandboxed iframe)
  }
}

function snapshot(): ReadonlySet<string> {
  const raw = readRaw();
  if (cache && cache.raw === raw) return cache.solved;
  let solved: ReadonlySet<string> = new Set();
  if (raw) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { solved?: unknown }).solved)) {
        solved = new Set((parsed as { solved: unknown[] }).solved.filter((s): s is string => typeof s === 'string'));
      }
    } catch {
      // Corrupt value: start fresh.
    }
  }
  cache = { raw, solved };
  return solved;
}

function write(solved: ReadonlySet<string>): void {
  try {
    if (solved.size === 0) window.localStorage.removeItem(STORAGE_KEY);
    else window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ solved: [...solved] }));
  } catch {
    // Storage full or disabled: keep the in-memory copy for this page view.
    cache = { raw: readRaw(), solved };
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

const EMPTY: ReadonlySet<string> = new Set();

export function useTutorialProgress() {
  const solved = useSyncExternalStore(subscribe, snapshot, () => EMPTY);
  const markSolved = useCallback((key: string) => {
    const cur = snapshot();
    if (cur.has(key)) return;
    write(new Set([...cur, key]));
  }, []);
  const reset = useCallback(() => write(new Set()), []);
  return { solved, markSolved, reset };
}

export interface LessonProgress {
  done: number;
  total: number;
  complete: boolean;
}

export function lessonProgress(lesson: Lesson, solved: ReadonlySet<string>): LessonProgress {
  const total = lesson.exercises.length;
  const done = lesson.exercises.filter((e) => solved.has(exerciseKey(lesson, e))).length;
  return { done, total, complete: done === total };
}

/** Lessons completed, and the first lesson that isn't (null when all are done). */
export function overallProgress(solved: ReadonlySet<string>) {
  let completed = 0;
  let next: Lesson | null = null;
  for (const l of LESSONS) {
    if (lessonProgress(l, solved).complete) completed++;
    else if (!next) next = l;
  }
  return { completed, total: LESSONS.length, next, started: solved.size > 0 };
}
