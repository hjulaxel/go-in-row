/**
 * Gameplay timing constants (docs/ARCHITECTURE.md, "Gameplay timing").
 *
 * A mutable object rather than plain constants so integration tests can
 * shrink the waits (e.g. a 200 ms first-move grace). Production code must
 * never change these values; tests restore them with `resetGameSettings()`.
 */
import { FIRST_MOVE_SECONDS } from '@gir/shared';

const DAY_MS = 86_400_000;

const DEFAULTS = {
  /** Time each side has for its very first move in a real-time game. */
  firstMoveMs: FIRST_MOVE_SECONDS * 1000,
  /** A real-time player absent this long lets the opponent claim victory (blitz). */
  claimGraceBlitzMs: 30_000,
  /** Same for rapid and classical games. */
  claimGraceSlowMs: 60_000,
  /** Same for unlimited games (no clock, so a little more patience). */
  claimGraceUnlimitedMs: 120_000,
  /** How often correspondence deadlines and idle unlimited games are checked. */
  sweepIntervalMs: 60_000,
  /** Length of one "day" of a correspondence time control. */
  correspondenceDayMs: DAY_MS,
  /** An unlimited game idle this long is decided against the side to move. */
  unlimitedIdleMs: 3 * DAY_MS,
  /** Chat rate limit: at most `chatRateMax` messages per `chatRateWindowMs` per player and game. */
  chatRateWindowMs: 10_000,
  chatRateMax: 5,
  /** Retry delay when a timer-driven game update fails (e.g. the database is briefly unavailable). */
  timerRetryMs: 5_000,
};

export type GameSettings = typeof DEFAULTS;

export const gameSettings: GameSettings = { ...DEFAULTS };

/** Restore production values (tests). */
export function resetGameSettings(): void {
  Object.assign(gameSettings, DEFAULTS);
}
