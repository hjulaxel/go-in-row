/** Time controls, speeds and their labels. */

export type TimeControl =
  /** Live game with a Fischer clock. `initial` and `increment` in seconds. */
  | { kind: 'realtime'; initial: number; increment: number }
  /** Multi-day game: each move must be made within `daysPerMove` days. */
  | { kind: 'correspondence'; daysPerMove: number }
  /** No clock at all (friendly games, games vs the computer). */
  | { kind: 'unlimited' };

export type Speed = 'blitz' | 'rapid' | 'classical' | 'correspondence' | 'unlimited';

/** Quick-pairing presets shown in the lobby (seconds). */
export const REALTIME_PRESETS: ReadonlyArray<{ initial: number; increment: number }> = [
  { initial: 180, increment: 2 },
  { initial: 300, increment: 3 },
  { initial: 600, increment: 5 },
  { initial: 900, increment: 10 },
  { initial: 1800, increment: 20 },
];

/** Allowed values for custom games. */
export const INITIAL_MINUTES_CHOICES = [1, 2, 3, 5, 8, 10, 15, 20, 30, 45, 60] as const;
export const INCREMENT_SECONDS_CHOICES = [0, 1, 2, 3, 5, 8, 10, 15, 20, 30, 45, 60] as const;
export const CORRESPONDENCE_DAYS_CHOICES = [1, 2, 3, 5, 7, 14] as const;

/** Seconds a player has to make their very first move before the game is aborted. */
export const FIRST_MOVE_SECONDS = 30;

export function speedOf(tc: TimeControl): Speed {
  if (tc.kind === 'correspondence') return 'correspondence';
  if (tc.kind === 'unlimited') return 'unlimited';
  // Estimated duration for one side, assuming ~40 moves (as Lichess does).
  const est = tc.initial + 40 * tc.increment;
  if (est < 480) return 'blitz';
  if (est < 1500) return 'rapid';
  return 'classical';
}

export const SPEED_LABELS: Record<Speed, string> = {
  blitz: 'Blitz',
  rapid: 'Rapid',
  classical: 'Classical',
  correspondence: 'Correspondence',
  unlimited: 'Unlimited',
};

/** "5+3", "½+0", "3 days", "∞" */
export function formatTimeControl(tc: TimeControl): string {
  if (tc.kind === 'unlimited') return '∞';
  if (tc.kind === 'correspondence') return tc.daysPerMove === 1 ? '1 day' : `${tc.daysPerMove} days`;
  const m = tc.initial / 60;
  const mins = m === 0.5 ? '½' : m === 0.25 ? '¼' : Number.isInteger(m) ? String(m) : m.toFixed(1);
  return `${mins}+${tc.increment}`;
}

/** Validate untrusted input; returns a clean TimeControl or null. */
export function normalizeTimeControl(input: unknown): TimeControl | null {
  if (!input || typeof input !== 'object') return null;
  const o = input as Record<string, unknown>;
  if (o.kind === 'unlimited') return { kind: 'unlimited' };
  if (o.kind === 'correspondence') {
    const d = Number(o.daysPerMove);
    return (CORRESPONDENCE_DAYS_CHOICES as readonly number[]).includes(d) ? { kind: 'correspondence', daysPerMove: d } : null;
  }
  if (o.kind === 'realtime') {
    const initial = Number(o.initial);
    const increment = Number(o.increment);
    if (!(INITIAL_MINUTES_CHOICES as readonly number[]).includes(initial / 60)) return null;
    if (!(INCREMENT_SECONDS_CHOICES as readonly number[]).includes(increment)) return null;
    return { kind: 'realtime', initial, increment };
  }
  return null;
}

export function sameTimeControl(a: TimeControl, b: TimeControl): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'realtime' && b.kind === 'realtime') return a.initial === b.initial && a.increment === b.increment;
  if (a.kind === 'correspondence' && b.kind === 'correspondence') return a.daysPerMove === b.daysPerMove;
  return true;
}

/** "3:05", "0:09.4" under 10 s, "1:02:03" over an hour. */
export function formatClock(ms: number): string {
  const clamped = Math.max(0, ms);
  if (clamped < 10_000) {
    const tenths = Math.floor(clamped / 100);
    return `0:0${Math.floor(tenths / 10)}.${tenths % 10}`;
  }
  const total = Math.floor(clamped / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

/** "2 days", "5 hours", "12 minutes" — for correspondence deadlines. */
export function formatDuration(ms: number): string {
  const min = Math.max(0, Math.round(ms / 60000));
  if (min < 60) return min === 1 ? '1 minute' : `${min} minutes`;
  const h = Math.round(min / 60);
  if (h < 48) return h === 1 ? '1 hour' : `${h} hours`;
  const d = Math.round(h / 24);
  return `${d} days`;
}

/** Glicko-2 rating deviation above which a rating is shown as provisional ("1500?"). */
export const PROVISIONAL_RD = 110;
