/**
 * Game service — the public API of the games module. Everything that creates
 * or changes a game goes through here. Other modules (lobby, challenges,
 * bots) only use the exported functions below; their signatures are stable.
 *
 * Responsibilities (implemented across this folder):
 *  - create.ts   creating games, 'user:gameStart', 'game:started'
 *  - moves.ts    moves, Fischer clocks, five in a row / no-move draws
 *  - actions.ts  resign, abort, draw/takeback/rematch offers, claim victory
 *  - chat.ts     player-only chat with rate limit, system lines
 *  - seating.ts  one live game per person (currentLiveGameId, reservations)
 *  - core.ts     in-memory active games, per-game locks, write-through
 *                persistence, flag / first-move timers, deadline sweeper,
 *                connection tracking, broadcasting 'game:state' + bus events
 *  - store.ts    SQL; ratings (Glicko-2, rating.ts) applied when a game ends
 */
import type { Ack, ChatMessage, GameAction, GameSummary, GameView } from '@gir/shared';
import { performAction as runAction } from './actions';
import { getChat as readChat, postChat as writeChat } from './chat';
import { getLive, isAbandoned, isGameId, liveCount, liveGames, liveView, viewOfStored, type LiveGame } from './core';
import { createGame as create, type CreateGameOptions } from './create';
import { submitMove as playMove } from './moves';
import { buildSummary, lastActivity, remainingMs, toMoveOf, userIdOf, colorOfUser } from './state';

export type { CreateGameOptions } from './create';

/** Create, persist and start a game; notifies both players ('user:gameStart'). */
export async function createGame(opts: CreateGameOptions): Promise<GameView> {
  return create(opts);
}

/** Current view of any game (active games from memory, others from the DB). */
export async function getGameView(gameId: string): Promise<GameView | null> {
  if (!isGameId(gameId)) return null;
  const game = getLive(gameId);
  if (game) return liveView(game);
  return viewOfStored(gameId);
}

/** Chat history visible to `viewerId` (players only; [] for spectators). */
export async function getChat(gameId: string, viewerId: string | null): Promise<ChatMessage[]> {
  return readChat(gameId, viewerId);
}

/** Play a move as `userId`. `ply` must equal the number of moves already played. */
export async function submitMove(gameId: string, userId: string, move: string, ply: number): Promise<Ack> {
  return playMove(gameId, userId, move, ply);
}

/** Resign, abort, offers, claim victory… rematchAccept returns the new game's id. */
export async function performAction(gameId: string, userId: string, action: GameAction): Promise<Ack<{ gameId?: string }>> {
  return runAction(gameId, userId, action);
}

export async function postChat(gameId: string, userId: string, text: string): Promise<Ack> {
  return writeChat(gameId, userId, text);
}

const isLiveKind = (g: LiveGame) => g.state.timeControl.kind !== 'correspondence';
const byRecentActivity = (a: LiveGame, b: LiveGame) => lastActivity(b.state) - lastActivity(a.state);

/** Games shown as "in progress" (lobby, /watch): real-time/unlimited, not abandoned by every human. */
function inPlay(now: number): LiveGame[] {
  return liveGames().filter((g) => isLiveKind(g) && !isAbandoned(g, now));
}

/** Active realtime/unlimited games, most recent first (lobby "games in progress"). */
export function listLiveGames(limit = 12): GameSummary[] {
  const n = Math.max(0, Math.floor(Number(limit) || 0));
  // Games with moves first (they make the watch lists look alive), then by activity.
  return inPlay(Date.now())
    .sort((a, b) => Number(b.state.moves.length > 0) - Number(a.state.moves.length > 0) || byRecentActivity(a, b))
    .slice(0, n)
    .map((g) => buildSummary(g.state, g.players));
}

/**
 * Number of games in play: the games listLiveGames() can show (the "N games
 * in play" counter links to that list, so correspondence games don't count).
 */
export function countLiveGames(): number {
  return inPlay(Date.now()).length;
}

/** Number of active games (all kinds, correspondence included). */
export function countActiveGames(): number {
  return liveCount();
}

/** Ids of the bots (house bots) playing any active game right now. */
export function botsInActiveGames(): Set<string> {
  const ids = new Set<string>();
  for (const g of liveGames()) {
    if (g.players.black.isBot) ids.add(g.state.blackId);
    if (g.players.white.isBot) ids.add(g.state.whiteId);
  }
  return ids;
}

export { currentLiveGameId, reserveForLiveGame } from './seating';

/**
 * How soon `userId` must act in a game (epoch ms; Infinity = no time limit):
 * the running clock or first-move deadline in real-time games, the move
 * deadline in correspondence games.
 */
function urgency(g: LiveGame, now: number): number {
  const s = g.state;
  if (s.firstMoveDeadline !== null) return s.firstMoveDeadline;
  if (s.timeControl.kind === 'realtime' && s.clockRunning) return now + remainingMs(s, s.clockRunning, now);
  if (s.timeControl.kind === 'correspondence' && s.deadline !== null) return s.deadline;
  return Infinity;
}

/** Active games (any time control) of a user, most urgent first: their turn first, then by deadline, then by last move. */
export async function listActiveGamesForUser(userId: string): Promise<GameSummary[]> {
  const now = Date.now();
  const mine = liveGames().filter((g) => colorOfUser(g.state, userId));
  const myTurn = (g: LiveGame) => (userIdOf(g.state, toMoveOf(g.state)) === userId ? 0 : 1);
  mine.sort((a, b) => myTurn(a) - myTurn(b) || urgency(a, now) - urgency(b, now) || byRecentActivity(a, b));
  return mine.map((g) => buildSummary(g.state, g.players));
}

/* ------------------------------------------------------------------ */
/* Additional exports (bots, lobby, tests)                             */
/* ------------------------------------------------------------------ */

/** Views of every active game (e.g. the bot runner resuming bot turns after a restart). */
export function listActiveGameViews(): GameView[] {
  const now = Date.now();
  return liveGames().map((g) => liveView(g, now));
}

/** Synchronous view of an active game (null when not active). */
export function getActiveGameView(gameId: string): GameView | null {
  const game = getLive(gameId);
  return game ? liveView(game) : null;
}
