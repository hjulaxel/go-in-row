/**
 * Game-setup settings shared by the three "new game" dialogs, and their
 * persistence in localStorage (each dialog remembers its last-used values).
 */
import {
  CORRESPONDENCE_DAYS_CHOICES,
  INCREMENT_SECONDS_CHOICES,
  INITIAL_MINUTES_CHOICES,
  type TimeControl,
} from '@gir/shared';

export type TcKind = TimeControl['kind'];

/** Editable time-control fields; only those matching `kind` are used. */
export interface TcSettings {
  kind: TcKind;
  /** Real time: minutes per side. */
  minutes: number;
  /** Real time: Fischer increment in seconds. */
  increment: number;
  /** Correspondence: days per move. */
  days: number;
}

export const DEFAULT_TC: TcSettings = { kind: 'realtime', minutes: 5, increment: 3, days: 3 };

export function toTimeControl(s: TcSettings): TimeControl {
  if (s.kind === 'unlimited') return { kind: 'unlimited' };
  if (s.kind === 'correspondence') return { kind: 'correspondence', daysPerMove: s.days };
  return { kind: 'realtime', initial: s.minutes * 60, increment: s.increment };
}

const includes = (list: readonly number[], v: unknown): v is number => typeof v === 'number' && list.includes(v);

/** Repair a possibly stale/corrupt stored value into valid settings. */
export function sanitizeTc(input: unknown, fallback: TcSettings = DEFAULT_TC): TcSettings {
  const o = (input && typeof input === 'object' ? input : {}) as Partial<Record<keyof TcSettings, unknown>>;
  const kind: TcKind = o.kind === 'realtime' || o.kind === 'correspondence' || o.kind === 'unlimited' ? o.kind : fallback.kind;
  return {
    kind,
    minutes: includes(INITIAL_MINUTES_CHOICES, o.minutes) ? o.minutes : fallback.minutes,
    increment: includes(INCREMENT_SECONDS_CHOICES, o.increment) ? o.increment : fallback.increment,
    days: includes(CORRESPONDENCE_DAYS_CHOICES, o.days) ? o.days : fallback.days,
  };
}

export function loadStored<T>(key: string, sanitize: (raw: unknown) => T): T {
  let raw: unknown = null;
  try {
    const text = localStorage.getItem(key);
    raw = text ? JSON.parse(text) : null;
  } catch {
    raw = null;
  }
  return sanitize(raw);
}

export function saveStored(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* private mode / quota: settings just won't be remembered */
  }
}

/** Read a boolean field from a stored object, with a default. */
export function storedBool(raw: unknown, field: string, fallback: boolean): boolean {
  const v = raw && typeof raw === 'object' ? (raw as Record<string, unknown>)[field] : undefined;
  return typeof v === 'boolean' ? v : fallback;
}

/** Read a string field from a stored object, with a default. */
export function storedString(raw: unknown, field: string, fallback: string): string {
  const v = raw && typeof raw === 'object' ? (raw as Record<string, unknown>)[field] : undefined;
  return typeof v === 'string' ? v : fallback;
}
