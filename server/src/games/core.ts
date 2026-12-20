/**
 * The live-game engine room: every active game is held in memory as a
 * LiveGame (state + replayed positions + timer + who is connected).
 *
 * Invariants
 *  - Every change to a game runs inside `withGameLock(gameId)`, so moves,
 *    offers, timers and the sweeper never interleave for one game.
 *  - Changes are made on a *copy* of the state, persisted first, and only then
 *    swapped in (`commit`). A failed write leaves memory untouched.
 *  - After every change the full GameView is broadcast to `game:<id>` and the
 *    bus gets 'game:updated' (+ 'game:ended').
 *  - Timers: one per real-time game (first-move abort or flag). Correspondence
 *    deadlines and idle unlimited games are handled by a sweeper.
 */
import {
  formatTimeControl,
  opposite,
  replay,
  type Ack,
  type Color,
  type EndReason,
  type GameView,
  type Position,
  type PublicUser,
} from '@gir/shared';
import { db } from '../db';
import { bus } from '../lib/bus';
import { HttpError, UserError } from '../lib/http';
import { notify, type NotifyInput } from '../notifications/service';
import { gameRoom, getIo } from '../realtime/io';
import { publicUsersById } from '../users/repo';
import { gameSettings } from './settings';
import {
  applyEnd,
  bothMoved,
  buildView,
  claimGraceMs,
  cloneState,
  lastActivity,
  outcomeFor,
  remainingMs,
  stateFromRow,
  toMoveOf,
  userIdOf,
  type GameRow,
  type GameState,
  type Players,
} from './state';
import { loadActiveRows, loadGameRow, loadPlayers, saveEndedGame, saveGame } from './store';

export interface LiveGame {
  state: GameState;
  /** positions[i] = position after i moves (index 0 = empty board). */
  positions: Position[];
  players: Players;
  timer: NodeJS.Timeout | null;
  /** When each human player stopped watching the game (null = watching, or a bot). */
  absentSince: Record<Color, number | null>;
}

const COLORS: readonly Color[] = ['black', 'white'];
/** setTimeout's maximum delay; longer waits are re-armed when they fire. */
const MAX_TIMEOUT_MS = 2_147_483_000;

const live = new Map<string, LiveGame>();
/** False until the active games were restored at boot: until then an active game may just not be loaded yet. */
let restored = false;

export const getLive = (gameId: string): LiveGame | undefined => live.get(gameId);
export const liveGames = (): LiveGame[] => [...live.values()];
export const liveCount = (): number => live.size;

/** Game ids are short base62 strings; anything else can't exist. */
export function isGameId(v: unknown): v is string {
  return typeof v === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(v);
}

/* ------------------------------------------------------------------ */
/* Locks                                                               */
/* ------------------------------------------------------------------ */

const locks = new Map<string, Promise<void>>();

/** Run `fn` after every earlier task for the same game has finished. */
export function withGameLock<T>(gameId: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(gameId) ?? Promise.resolve();
  const run = prev.then(fn);
  const tail = run.then(
    () => undefined,
    () => undefined,
  );
  locks.set(gameId, tail);
  void tail.then(() => {
    if (locks.get(gameId) === tail) locks.delete(gameId);
  });
  return run;
}

/** Turn a service call into an Ack: expected failures become { ok: false, error }. */
export async function asAck<T extends object>(fn: () => Promise<T>): Promise<Ack<T>> {
  try {
    const value = await fn();
    return { ok: true, ...value };
  } catch (err) {
    if (err instanceof UserError || err instanceof HttpError) return { ok: false, error: err.message };
    throw err;
  }
}

/** The live game, or a UserError explaining why it can't be played. */
export async function requireLive(gameId: unknown): Promise<LiveGame> {
  if (!isGameId(gameId)) throw new UserError('Game not found.');
  const game = live.get(gameId);
  if (game) return game;
  const row = await db.one<{ status: string }>('SELECT status FROM games WHERE id = $1', [gameId]);
  if (row?.status === 'active' && !restored) throw new UserError('The server is restarting. Try again in a moment.');
  throw new UserError(row ? 'The game is over.' : 'Game not found.');
}

/* ------------------------------------------------------------------ */
/* Connections                                                         */
/* ------------------------------------------------------------------ */

/** gameId → socketId → userId, for sockets of a game's PLAYERS that watch it. */
const watchers = new Map<string, Map<string, string>>();

function isWatching(gameId: string, userId: string): boolean {
  const sockets = watchers.get(gameId);
  if (!sockets) return false;
  for (const uid of sockets.values()) if (uid === userId) return true;
  return false;
}

export function connectedOf(s: Pick<GameState, 'id' | 'blackId' | 'whiteId'>, players: Players): Record<Color, boolean> {
  return {
    black: players.black.isBot || isWatching(s.id, s.blackId),
    white: players.white.isBot || isWatching(s.id, s.whiteId),
  };
}

/**
 * Real-time and unlimited games: who may claim victory because the opponent
 * left, and from when. (Correspondence players are not expected to stay.)
 */
export function claimOf(game: LiveGame): { color: Color; at: number } | null {
  const s = game.state;
  if (s.status !== 'active' || s.timeControl.kind === 'correspondence') return null;
  const { black, white } = game.absentSince;
  const grace = claimGraceMs(s.timeControl);
  if (black !== null && white === null) return { color: 'white', at: black + grace };
  if (white !== null && black === null) return { color: 'black', at: white + grace };
  return null;
}

function updateAbsence(game: LiveGame, now: number): void {
  for (const color of COLORS) {
    const present = game.players[color].isBot || isWatching(game.state.id, userIdOf(game.state, color));
    if (present) game.absentSince[color] = null;
    else game.absentSince[color] ??= now;
  }
}

/**
 * A socket of a player opened (`present`) or closed the game. Recomputes
 * `connected` / `claimVictory` and broadcasts when either changed.
 */
export function setPlayerSocket(gameId: string, socketId: string, userId: string, present: boolean): void {
  const game = live.get(gameId);
  const before = game ? connectionKey(game) : null;
  const wasWatching = isWatching(gameId, userId);

  let sockets = watchers.get(gameId);
  if (present) {
    if (!sockets) watchers.set(gameId, (sockets = new Map()));
    sockets.set(socketId, userId);
  } else if (sockets) {
    sockets.delete(socketId);
    if (!sockets.size) watchers.delete(gameId);
  }

  if (game) {
    updateAbsence(game, Date.now());
    if (connectionKey(game) !== before) broadcast(liveView(game), false);
  } else if (wasWatching !== isWatching(gameId, userId)) {
    // Ended game: the rematch UI shows whether the opponent is still there.
    void viewOfStored(gameId)
      .then((view) => view && broadcast(view, false))
      .catch((err) => console.error(`[games] ${gameId}: connection broadcast failed`, err));
  }
}

/**
 * An unlimited game whose human players have all been gone longer than the
 * claim grace is abandoned: nobody can claim it (both left), it only ends by
 * the idle rule. Such games are not shown as "in progress".
 */
export function isAbandoned(game: LiveGame, now = Date.now()): boolean {
  const s = game.state;
  if (s.status !== 'active' || s.timeControl.kind !== 'unlimited') return false;
  const grace = claimGraceMs(s.timeControl);
  let humans = 0;
  for (const color of COLORS) {
    if (game.players[color].isBot) continue;
    humans++;
    const since = game.absentSince[color];
    if (since === null || now - since < grace) return false;
  }
  return humans > 0;
}

function connectionKey(game: LiveGame): string {
  return JSON.stringify([connectedOf(game.state, game.players), claimOf(game)]);
}

/* ------------------------------------------------------------------ */
/* Views & broadcast                                                   */
/* ------------------------------------------------------------------ */

export function liveView(game: LiveGame, now = Date.now()): GameView {
  return buildView(game.state, game.players, { connected: connectedOf(game.state, game.players), claimVictory: claimOf(game), now });
}

/** View of a game that is not in memory (finished / aborted), or null if unknown. */
export async function viewOfStored(gameId: string): Promise<GameView | null> {
  const stored = await loadStored(gameId);
  if (!stored) return null;
  return buildView(stored.state, stored.players, { connected: connectedOf(stored.state, stored.players), claimVictory: null, now: Date.now() });
}

export async function loadStored(gameId: string): Promise<{ state: GameState; players: Players } | null> {
  const row = await loadGameRow(gameId);
  if (!row) return null;
  const players = await loadPlayers(row.black_id, row.white_id);
  if (!players) return null;
  return { state: stateFromRow(row, Date.now()), players };
}

/**
 * Re-read the players of an active game (a guest may have registered, a
 * rating may have changed in another game). Not broadcast on its own.
 */
export async function refreshLivePlayers(gameId: string): Promise<void> {
  const game = live.get(gameId);
  if (!game) return;
  const fresh = await loadPlayers(game.state.blackId, game.state.whiteId);
  if (fresh && live.get(gameId) === game) {
    // Keep the bot flags stable: they drive `connected`.
    game.players = { black: { ...fresh.black, isBot: game.players.black.isBot }, white: { ...fresh.white, isBot: game.players.white.isBot } };
  }
}

export function broadcast(view: GameView, ended: boolean): void {
  try {
    getIo().to(gameRoom(view.id)).emit('game:state', view);
  } catch {
    // Socket.IO not initialised (unit tests without a server): nothing to send.
  }
  bus.emit('game:updated', view);
  if (ended) bus.emit('game:ended', view);
}

/* ------------------------------------------------------------------ */
/* Commit                                                              */
/* ------------------------------------------------------------------ */

/** Add a game to the registry (creation or restore) and arm its timer. */
export function registerLive(state: GameState, positions: Position[], players: Players): LiveGame {
  const now = Date.now();
  const game: LiveGame = { state, positions, players, timer: null, absentSince: { black: null, white: null } };
  updateAbsence(game, now);
  live.set(state.id, game);
  schedule(game);
  return game;
}

/**
 * Make `next` the current state of `game`: persist it (with stats and
 * ratings in one transaction when the game ends), then swap it in, re-arm the
 * timer and broadcast. Must run inside the game's lock.
 */
export async function commit(game: LiveGame, next: GameState, positions: Position[] = game.positions): Promise<GameView> {
  const ending = next.status !== 'active';
  if (ending) await saveEndedGame(next);
  else await saveGame(next);

  game.state = next;
  game.positions = positions;
  if (!ending) {
    schedule(game);
    const view = liveView(game);
    broadcast(view, false);
    return view;
  }

  clearTimer(game);
  live.delete(next.id);
  try {
    // Ratings may have changed: show the new ones on the final view.
    const fresh = await loadPlayers(next.blackId, next.whiteId);
    if (fresh) game.players = fresh;
  } catch (err) {
    console.error(`[games] ${next.id}: could not refresh players`, err);
  }
  const view = liveView(game);
  broadcast(view, true);
  notifyGameOver(game);
  return view;
}

/** End a live game now. Must run inside the game's lock. */
export function endGame(game: LiveGame, winner: Color | null, reason: EndReason, now = Date.now()): Promise<GameView> {
  const next = cloneState(game.state);
  applyEnd(next, winner, reason, now);
  return commit(game, next);
}

/* ------------------------------------------------------------------ */
/* Notifications                                                       */
/* ------------------------------------------------------------------ */

/** Display name used in notification texts. */
export const displayName = (u: PublicUser): string => (u.isGuest ? 'Anonymous' : u.username);

/** notify() without letting a notification failure break gameplay. */
export function safeNotify(user: PublicUser, input: NotifyInput): void {
  if (user.isBot) return;
  Promise.resolve()
    .then(() => notify(user.id, input))
    .catch((err) => console.error(`[games] notify ${input.kind} failed`, err));
}

const REASON_PHRASES: Record<EndReason, string> = {
  five: 'with five in a row',
  resign: 'by resignation',
  timeout: 'on time',
  agreement: 'by agreement',
  noMoves: '(no legal moves)',
  abandoned: 'by abandonment',
  aborted: '',
};

/** Correspondence games: tell both humans how the game ended. */
function notifyGameOver(game: LiveGame): void {
  const s = game.state;
  if (s.timeControl.kind !== 'correspondence') return;
  for (const color of COLORS) {
    const me = game.players[color];
    const opp = game.players[opposite(color)];
    const name = displayName(opp);
    const how = s.endReason ? REASON_PHRASES[s.endReason] : '';
    const result = outcomeFor(s, color);
    const text =
      result === 'aborted'
        ? `Your game against ${name} was aborted`
        : result === 'draw'
          ? `Your game against ${name} was drawn ${how}`
          : result === 'win'
            ? `You won against ${name} ${how}`
            : `You lost to ${name} ${how}`;
    safeNotify(me, { kind: 'gameOver', text: text.trim(), actorId: opp.id, gameId: s.id });
  }
}

/** Correspondence game created: tell the human players. */
export function notifyGameStarted(state: GameState, players: Players): void {
  if (state.timeControl.kind !== 'correspondence') return;
  for (const color of COLORS) {
    const opp = players[opposite(color)];
    safeNotify(players[color], {
      kind: 'gameStarted',
      text: `Correspondence game against ${displayName(opp)} started (${formatTimeControl(state.timeControl)} per move)`,
      actorId: opp.id,
      gameId: state.id,
    });
  }
}

/* ------------------------------------------------------------------ */
/* Timers                                                              */
/* ------------------------------------------------------------------ */

function clearTimer(game: LiveGame): void {
  if (game.timer) clearTimeout(game.timer);
  game.timer = null;
}

/** When the next timed event of a real-time game is due (first-move abort or flag). */
function nextDueAt(s: GameState): number | null {
  if (s.status !== 'active' || s.timeControl.kind !== 'realtime') return null;
  if (!bothMoved(s)) return s.firstMoveDeadline;
  if (s.clock && s.clockRunning) return s.clockAt + s.clock[s.clockRunning];
  return null;
}

function schedule(game: LiveGame, delayOverride?: number): void {
  clearTimer(game);
  const due = nextDueAt(game.state);
  if (due === null) return;
  const delay = delayOverride ?? Math.min(MAX_TIMEOUT_MS, Math.max(0, due - Date.now()));
  const gameId = game.state.id;
  game.timer = setTimeout(() => onTimer(gameId), delay);
  game.timer.unref?.();
}

function onTimer(gameId: string): void {
  const game = live.get(gameId);
  if (game) game.timer = null;
  withGameLock(gameId, async () => {
    const current = live.get(gameId);
    if (current) await enforceDeadlines(current, Date.now());
  }).catch((err) => {
    console.error(`[games] ${gameId}: timer handling failed, retrying`, err);
    const g = live.get(gameId);
    if (g) schedule(g, gameSettings.timerRetryMs);
  });
}

/** Is a correspondence deadline / unlimited idle limit / first-move deadline / flag due? */
function isDue(s: GameState, now: number): boolean {
  if (s.status !== 'active') return false;
  switch (s.timeControl.kind) {
    case 'realtime':
      if (!bothMoved(s)) return s.firstMoveDeadline !== null && now >= s.firstMoveDeadline;
      return s.clockRunning !== null && remainingMs(s, s.clockRunning, now) <= 0;
    case 'correspondence':
      return s.deadline !== null && now >= s.deadline;
    case 'unlimited':
      return now - lastActivity(s) >= gameSettings.unlimitedIdleMs;
  }
}

/**
 * End the game if a time limit has passed: before both players moved the
 * game is aborted, afterwards the side to move loses on time. Otherwise just
 * re-arm the timer. Must run inside the game's lock.
 */
async function enforceDeadlines(game: LiveGame, now: number): Promise<void> {
  if (!(await expireIfDue(game, now))) schedule(game);
}

/**
 * If a time limit of `game` has passed (even if its timer or the sweeper has
 * not fired yet), end the game accordingly and return true. Called before
 * every move and action so nothing is played after a deadline. Must run
 * inside the game's lock.
 */
export async function expireIfDue(game: LiveGame, now = Date.now()): Promise<boolean> {
  const s = game.state;
  if (!isDue(s, now)) return false;
  if (bothMoved(s)) await endGame(game, opposite(toMoveOf(s)), 'timeout', now);
  else await endGame(game, null, 'aborted', now);
  return true;
}

/* ------------------------------------------------------------------ */
/* Sweeper (correspondence deadlines, idle unlimited games)            */
/* ------------------------------------------------------------------ */

let sweeper: NodeJS.Timeout | null = null;
const sweepHooks: ((now: number) => void)[] = [];

/** Extra housekeeping run on every sweep (e.g. pruning chat rate limits). */
export function onSweep(fn: (now: number) => void): void {
  if (!sweepHooks.includes(fn)) sweepHooks.push(fn);
}

/**
 * Check every active game against its deadline: correspondence deadlines and
 * idle unlimited games are only enforced here; for real-time games this is a
 * safety net behind their own timers. Exported for tests.
 */
export async function sweepDeadlines(now = Date.now()): Promise<void> {
  for (const fn of sweepHooks) fn(now);
  const due = liveGames().filter((g) => isDue(g.state, now));
  await Promise.all(
    due.map((g) =>
      withGameLock(g.state.id, async () => {
        const current = live.get(g.state.id);
        if (current && isDue(current.state, now)) await enforceDeadlines(current, now);
      }).catch((err) => console.error(`[games] ${g.state.id}: deadline sweep failed`, err)),
    ),
  );
}

export function startSweeper(): void {
  if (sweeper) clearInterval(sweeper);
  sweeper = setInterval(() => void sweepDeadlines(), gameSettings.sweepIntervalMs);
  sweeper.unref?.();
}

/* ------------------------------------------------------------------ */
/* Boot / shutdown                                                     */
/* ------------------------------------------------------------------ */

/**
 * Load every active game from the database into memory. Real-time clocks
 * resume with their persisted remaining time; games whose moves no longer
 * replay (corrupt rows) are aborted. Returns the number of games restored.
 */
export async function restoreActiveGames(): Promise<number> {
  const rows = await loadActiveRows();
  if (!rows.length) {
    restored = true;
    return 0;
  }
  const users = await publicUsersById(rows.flatMap((r) => [r.black_id, r.white_id]));
  const now = Date.now();
  let count = 0;
  for (const row of rows) {
    if (live.has(row.id)) continue; // created by this process since it started
    try {
      if (await restoreOne(row, users, now)) count++;
    } catch (err) {
      console.error(`[games] could not restore game ${row.id}`, err);
    }
  }
  restored = true;
  // Decide correspondence / unlimited games whose deadline passed while we were down.
  await sweepDeadlines(now);
  if (count) console.log(`[games] restored ${count} active game(s)`);
  return count;
}

async function restoreOne(row: GameRow, users: Map<string, PublicUser>, now: number): Promise<boolean> {
  const state = stateFromRow(row, now);
  const { positions, error } = replay(state.moves);
  const black = users.get(row.black_id);
  const white = users.get(row.white_id);
  if (error || !black || !white) {
    console.error(`[games] game ${row.id} cannot be restored (${error ? `illegal move ${error.move}` : 'missing player'}); aborting it`);
    applyEnd(state, null, 'aborted', now);
    await saveGame(state);
    return false;
  }
  const game = registerLive(state, positions, { black, white });
  const outcome = positions[positions.length - 1].outcome;
  if (outcome) {
    // The deciding move was stored but the result was not: finish it now.
    await withGameLock(row.id, () => endGame(game, outcome.winner, outcome.reason, now));
    return false;
  }
  // Players who opened the game while it was being restored get the live view.
  if (watchers.has(row.id)) broadcast(liveView(game), false);
  return true;
}

/** Stop all timers and forget in-memory state (shutdown / tests). The database is untouched. */
export function stopGameEngine(): void {
  if (sweeper) clearInterval(sweeper);
  sweeper = null;
  restored = false;
  for (const game of live.values()) clearTimer(game);
  live.clear();
  watchers.clear();
}
