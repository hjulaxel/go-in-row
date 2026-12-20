/**
 * Game state model: the in-memory shape of one game, its mapping from/to the
 * `games` table, and the pure functions that turn it into wire types
 * (GameView / GameSummary). No I/O here.
 *
 * Times are epoch milliseconds in memory and TIMESTAMPTZ in the database.
 */
import {
  speedOf,
  type ClockState,
  type Color,
  type EndReason,
  type GameSource,
  type GameStatus,
  type GameSummary,
  type GameView,
  type PublicUser,
  type TimeControl,
} from '@gir/shared';
import { gameSettings } from './settings';

/** Everything about a game that changes over its life. Cloned before each change (see service.commit). */
export interface GameState {
  id: string;
  status: GameStatus;
  rated: boolean;
  source: GameSource;
  timeControl: TimeControl;
  blackId: string;
  whiteId: string;
  /** Ratings snapshotted when the game started. */
  blackRating: number;
  whiteRating: number;
  blackRatingDiff: number | null;
  whiteRatingDiff: number | null;
  moves: string[];
  moveTimes: number[];
  /** Real-time only: milliseconds remaining for each side, measured at `clockAt`. */
  clock: { black: number; white: number } | null;
  /** Whose clock is running (real-time, both players moved, game active). */
  clockRunning: Color | null;
  /** When `clock` was last settled (epoch ms). */
  clockAt: number;
  /** Correspondence: by when the side to move must play (epoch ms). */
  deadline: number | null;
  /** Before both players moved: by when the side to move must make its first move, else abort. */
  firstMoveDeadline: number | null;
  /** When the side to move started thinking (for move times). */
  turnStartedAt: number;
  winner: Color | null;
  endReason: EndReason | null;
  drawOffer: Color | null;
  takebackOffer: Color | null;
  rematchOffer: Color | null;
  rematchOf: string | null;
  rematchId: string | null;
  createdAt: number;
  lastMoveAt: number | null;
  endedAt: number | null;
}

export interface Players {
  black: PublicUser;
  white: PublicUser;
}

/** A row of the `games` table. */
export interface GameRow {
  id: string;
  status: GameStatus;
  rated: boolean;
  source: GameSource;
  tc_kind: TimeControl['kind'];
  tc_initial: number | null;
  tc_increment: number | null;
  tc_days: number | null;
  black_id: string;
  white_id: string;
  black_rating: number;
  white_rating: number;
  black_rating_diff: number | null;
  white_rating_diff: number | null;
  moves: string[];
  move_times: number[];
  clock_black_ms: number | null;
  clock_white_ms: number | null;
  move_deadline: Date | null;
  winner: Color | null;
  end_reason: EndReason | null;
  draw_offer: Color | null;
  takeback_offer: Color | null;
  rematch_offer: Color | null;
  rematch_of: string | null;
  rematch_id: string | null;
  created_at: Date;
  last_move_at: Date | null;
  ended_at: Date | null;
}

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

/** Side to move (Black moves on even plies; there are no passes). */
export const toMoveOf = (s: Pick<GameState, 'moves'>): Color => (s.moves.length % 2 === 0 ? 'black' : 'white');

/** Both players have made their first move (clocks run, abort no longer allowed). */
export const bothMoved = (s: Pick<GameState, 'moves'>): boolean => s.moves.length >= 2;

export const colorOfUser = (s: Pick<GameState, 'blackId' | 'whiteId'>, userId: string | null | undefined): Color | null =>
  !userId ? null : s.blackId === userId ? 'black' : s.whiteId === userId ? 'white' : null;

export const userIdOf = (s: Pick<GameState, 'blackId' | 'whiteId'>, color: Color): string => (color === 'black' ? s.blackId : s.whiteId);

export const colorName = (c: Color): string => (c === 'black' ? 'Black' : 'White');

/** Last activity (for sorting and the unlimited idle rule). */
export const lastActivity = (s: Pick<GameState, 'lastMoveAt' | 'createdAt'>): number => s.lastMoveAt ?? s.createdAt;

/** Real-time and unlimited games: how long an absent player may be gone before the opponent can claim victory. */
export function claimGraceMs(tc: TimeControl): number {
  if (tc.kind === 'unlimited') return gameSettings.claimGraceUnlimitedMs;
  return speedOf(tc) === 'blitz' ? gameSettings.claimGraceBlitzMs : gameSettings.claimGraceSlowMs;
}

/** Remaining time of `color` at `now` (running clock charged up to `now`). */
export function remainingMs(s: GameState, color: Color, now: number): number {
  if (!s.clock) return Infinity;
  const base = s.clock[color];
  return s.clockRunning === color ? base - (now - s.clockAt) : base;
}

/** Charge the running clock up to `now` (no increment) so `clock` is measured at `now`. */
export function settleClock(s: GameState, now: number): void {
  if (s.clock && s.clockRunning) {
    s.clock[s.clockRunning] = Math.max(0, s.clock[s.clockRunning] - (now - s.clockAt));
  }
  s.clockAt = now;
}

/**
 * Recompute the turn-dependent timing fields after the move list changed
 * (a move or a takeback): running clock, first-move deadline and the
 * correspondence deadline for the new side to move. Call after settleClock.
 */
export function startTurn(s: GameState, now: number): void {
  const side = toMoveOf(s);
  s.turnStartedAt = now;
  s.clockAt = now;
  if (s.timeControl.kind === 'correspondence') {
    s.deadline = now + s.timeControl.daysPerMove * gameSettings.correspondenceDayMs;
  }
  if (bothMoved(s)) {
    s.firstMoveDeadline = null;
    s.clockRunning = s.clock ? side : null;
  } else {
    s.clockRunning = null;
    s.firstMoveDeadline =
      s.timeControl.kind === 'realtime' ? now + gameSettings.firstMoveMs : s.timeControl.kind === 'correspondence' ? s.deadline : null;
  }
}

/** Freeze a game as ended (status, result, clocks, offers). */
export function applyEnd(s: GameState, winner: Color | null, reason: EndReason, now: number): void {
  settleClock(s, now);
  s.status = reason === 'aborted' ? 'aborted' : 'finished';
  s.winner = reason === 'aborted' ? null : winner;
  s.endReason = reason;
  s.endedAt = now;
  s.clockRunning = null;
  s.firstMoveDeadline = null;
  s.deadline = null;
  s.drawOffer = null;
  s.takebackOffer = null;
  s.rematchOffer = null;
}

export function cloneState(s: GameState): GameState {
  return {
    ...s,
    moves: [...s.moves],
    moveTimes: [...s.moveTimes],
    clock: s.clock ? { ...s.clock } : null,
    timeControl: { ...s.timeControl },
  };
}

/* ------------------------------------------------------------------ */
/* Row mapping                                                         */
/* ------------------------------------------------------------------ */

export function timeControlOfRow(r: Pick<GameRow, 'tc_kind' | 'tc_initial' | 'tc_increment' | 'tc_days'>): TimeControl {
  if (r.tc_kind === 'realtime') return { kind: 'realtime', initial: r.tc_initial ?? 0, increment: r.tc_increment ?? 0 };
  if (r.tc_kind === 'correspondence') return { kind: 'correspondence', daysPerMove: r.tc_days ?? 1 };
  return { kind: 'unlimited' };
}

const ms = (d: Date | null): number | null => (d ? d.getTime() : null);

/**
 * Build the state of a stored game. For active games this is a *restore*:
 * the running clock resumes from its persisted remaining time at `now` and a
 * pending first move gets a fresh grace period, so nobody loses time to a
 * server restart. Correspondence deadlines are absolute and kept as stored.
 */
export function stateFromRow(r: GameRow, now: number): GameState {
  const timeControl = timeControlOfRow(r);
  const moves = Array.isArray(r.moves) ? r.moves.map(String) : [];
  const rawTimes = Array.isArray(r.move_times) ? r.move_times.map(Number) : [];
  const moveTimes = moves.map((_, i) => (Number.isFinite(rawTimes[i]) ? rawTimes[i] : 0));
  const active = r.status === 'active';
  const s: GameState = {
    id: r.id,
    status: r.status,
    rated: r.rated,
    source: r.source,
    timeControl,
    blackId: r.black_id,
    whiteId: r.white_id,
    blackRating: r.black_rating,
    whiteRating: r.white_rating,
    blackRatingDiff: r.black_rating_diff,
    whiteRatingDiff: r.white_rating_diff,
    moves,
    moveTimes,
    clock:
      timeControl.kind === 'realtime'
        ? {
            black: r.clock_black_ms ?? timeControl.initial * 1000,
            white: r.clock_white_ms ?? timeControl.initial * 1000,
          }
        : null,
    clockRunning: null,
    clockAt: now,
    deadline: null,
    firstMoveDeadline: null,
    turnStartedAt: now,
    winner: r.winner,
    endReason: r.end_reason,
    drawOffer: active ? r.draw_offer : null,
    takebackOffer: active ? r.takeback_offer : null,
    rematchOffer: active ? null : r.rematch_offer,
    rematchOf: r.rematch_of,
    rematchId: r.rematch_id,
    createdAt: r.created_at.getTime(),
    lastMoveAt: ms(r.last_move_at),
    endedAt: ms(r.ended_at),
  };
  if (active) {
    if (timeControl.kind === 'correspondence') {
      s.deadline = ms(r.move_deadline) ?? lastActivity(s) + timeControl.daysPerMove * gameSettings.correspondenceDayMs;
      if (!bothMoved(s)) s.firstMoveDeadline = s.deadline;
    } else if (timeControl.kind === 'realtime') {
      if (bothMoved(s)) s.clockRunning = toMoveOf(s);
      else s.firstMoveDeadline = now + gameSettings.firstMoveMs;
    }
  }
  return s;
}

/** Positional parameters ($1…$17) for the full-row UPDATE in store.saveGame. */
export function stateToParams(s: GameState): unknown[] {
  const round = (v: number) => Math.max(0, Math.round(v));
  return [
    s.id,
    s.status,
    JSON.stringify(s.moves),
    JSON.stringify(s.moveTimes.map((t) => Math.max(0, Math.round(t)))),
    s.clock ? round(s.clock.black) : null,
    s.clock ? round(s.clock.white) : null,
    s.deadline !== null ? new Date(s.deadline) : null,
    s.winner,
    s.endReason,
    s.drawOffer,
    s.takebackOffer,
    s.rematchOffer,
    s.rematchId,
    s.lastMoveAt !== null ? new Date(s.lastMoveAt) : null,
    s.endedAt !== null ? new Date(s.endedAt) : null,
    s.blackRatingDiff,
    s.whiteRatingDiff,
  ];
}

/* ------------------------------------------------------------------ */
/* Wire types                                                          */
/* ------------------------------------------------------------------ */

const iso = (t: number | null): string | null => (t === null ? null : new Date(t).toISOString());

export interface ViewExtras {
  connected: { black: boolean; white: boolean };
  claimVictory: { color: Color; at: number } | null;
  now: number;
}

export function buildView(s: GameState, players: Players, extras: ViewExtras): GameView {
  const active = s.status === 'active';
  let clock: ClockState | null = null;
  if (s.clock) {
    clock = { black: Math.max(0, s.clock.black), white: Math.max(0, s.clock.white), running: active ? s.clockRunning : null, at: s.clockAt };
  }
  return {
    id: s.id,
    status: s.status,
    rated: s.rated,
    timeControl: { ...s.timeControl },
    source: s.source,
    black: { user: players.black, rating: s.blackRating, ratingDiff: s.blackRatingDiff },
    white: { user: players.white, rating: s.whiteRating, ratingDiff: s.whiteRatingDiff },
    moves: [...s.moves],
    moveTimes: [...s.moveTimes],
    toMove: toMoveOf(s),
    clock,
    deadline: active && s.timeControl.kind === 'correspondence' ? iso(s.deadline) : null,
    firstMoveDeadline: active ? s.firstMoveDeadline : null,
    winner: s.winner,
    endReason: s.endReason,
    drawOffer: active ? s.drawOffer : null,
    takebackOffer: active ? s.takebackOffer : null,
    rematchOffer: active ? null : s.rematchOffer,
    rematchGameId: s.rematchId,
    connected: { ...extras.connected },
    claimVictory: active ? extras.claimVictory : null,
    createdAt: new Date(s.createdAt).toISOString(),
    lastMoveAt: iso(s.lastMoveAt),
    endedAt: iso(s.endedAt),
    serverNow: extras.now,
  };
}

export function buildSummary(s: GameState, players: Players): GameSummary {
  const active = s.status === 'active';
  return {
    id: s.id,
    status: s.status,
    rated: s.rated,
    timeControl: { ...s.timeControl },
    source: s.source,
    black: { user: players.black, rating: s.blackRating, ratingDiff: s.blackRatingDiff },
    white: { user: players.white, rating: s.whiteRating, ratingDiff: s.whiteRatingDiff },
    moves: [...s.moves],
    toMove: toMoveOf(s),
    winner: s.winner,
    endReason: s.endReason,
    deadline: active && s.timeControl.kind === 'correspondence' ? iso(s.deadline) : null,
    createdAt: new Date(s.createdAt).toISOString(),
    lastMoveAt: iso(s.lastMoveAt),
    endedAt: iso(s.endedAt),
  };
}

/** Which side a finished game's result favours, from `color`'s point of view. */
export function outcomeFor(s: Pick<GameState, 'status' | 'winner'>, color: Color): 'win' | 'loss' | 'draw' | 'aborted' {
  if (s.status === 'aborted') return 'aborted';
  if (!s.winner) return 'draw';
  return s.winner === color ? 'win' : 'loss';
}
