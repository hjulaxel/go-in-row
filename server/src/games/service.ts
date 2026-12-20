/**
 * Game service — OWNED BY THE GAMES AGENT. Everything that creates or changes
 * a game goes through here. Other modules (lobby, challenges, bots) only use
 * the exported functions below; keep their signatures stable.
 *
 * Responsibilities: persistence (games table), in-memory state for active
 * games, clocks & flag timers, first-move abort timers, correspondence
 * deadlines, draw/takeback/rematch offers, ratings (Glicko-2) on rated game
 * end, chat, broadcasting `game:state` to `game:<id>` rooms, bus events
 * ('game:started' | 'game:updated' | 'game:ended'), and 'user:gameStart' +
 * notifications to players.
 */
import type { Ack, ChatMessage, GameAction, GameSource, GameSummary, GameView, TimeControl } from '@gir/shared';

export interface CreateGameOptions {
  blackId: string;
  whiteId: string;
  timeControl: TimeControl;
  rated: boolean;
  source: GameSource;
  /** Previous game when this is a rematch. */
  rematchOf?: string;
}

/** Create, persist and start a game; notifies both players ('user:gameStart'). */
export async function createGame(_opts: CreateGameOptions): Promise<GameView> {
  throw new Error('games.createGame: not implemented yet');
}

/** Current view of any game (active games from memory, others from the DB). */
export async function getGameView(_gameId: string): Promise<GameView | null> {
  throw new Error('games.getGameView: not implemented yet');
}

/** Chat history visible to `viewerId` (players only; [] for spectators). */
export async function getChat(_gameId: string, _viewerId: string | null): Promise<ChatMessage[]> {
  return [];
}

/** Play a move as `userId`. `ply` must equal the number of moves already played. */
export async function submitMove(_gameId: string, _userId: string, _move: string, _ply: number): Promise<Ack> {
  throw new Error('games.submitMove: not implemented yet');
}

/** Resign, abort, offers, claim victory… rematchAccept returns the new game's id. */
export async function performAction(_gameId: string, _userId: string, _action: GameAction): Promise<Ack<{ gameId?: string }>> {
  throw new Error('games.performAction: not implemented yet');
}

export async function postChat(_gameId: string, _userId: string, _text: string): Promise<Ack> {
  throw new Error('games.postChat: not implemented yet');
}

/** Active realtime/unlimited games, most recent first (lobby "games in progress"). */
export function listLiveGames(_limit = 12): GameSummary[] {
  return [];
}

/** Number of active games (all kinds). */
export function countActiveGames(): number {
  return 0;
}

/** Id of the active realtime/unlimited game `userId` is playing, if any. */
export function currentLiveGameId(_userId: string): string | null {
  return null;
}

/** Active games (any time control) of a user, most urgent first. */
export async function listActiveGamesForUser(_userId: string): Promise<GameSummary[]> {
  return [];
}
