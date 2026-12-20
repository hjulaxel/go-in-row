/**
 * Helpers for the games integration tests (not used by production code).
 * Each Player is one browser: a registered (or guest) session plus a socket.
 */
import type { Ack, ChatMessage, GameView, TimeControl } from '@gir/shared';
import { createUser } from '../users/repo';
import { nextEvent, type TestClient, type TestServer, type TestSocket } from '../testing/harness';
import { createGame, type CreateGameOptions } from './service';

export interface Player {
  client: TestClient;
  socket: TestSocket;
  id: string;
  username: string;
}

let counter = 0;
/** Unique valid username per test run ("p1a", "p2a", …). */
export const uniqueName = (prefix = 'p') => `${prefix}${++counter}${Math.random().toString(36).slice(2, 6)}`;

export async function registeredPlayer(srv: TestServer, name = uniqueName()): Promise<Player> {
  const client = await srv.client();
  await client.register(name);
  const socket = await client.socket();
  return { client, socket, id: client.me.id, username: client.me.username };
}

export async function guestPlayer(srv: TestServer): Promise<Player> {
  const client = await srv.client();
  const socket = await client.socket();
  return { client, socket, id: client.me.id, username: client.me.username };
}

/** A bot user straight in the database (no house-bot runner involved). */
export async function botUser(name = uniqueName('bot')): Promise<{ id: string; username: string }> {
  const row = await createUser({ username: name, isBot: true, rating: 1500, ratingRd: 120, botLevel: 3 });
  return { id: row.id, username: row.username };
}

export const BLITZ: TimeControl = { kind: 'realtime', initial: 180, increment: 2 };
export const RAPID: TimeControl = { kind: 'realtime', initial: 600, increment: 5 };

export function newGame(black: { id: string }, white: { id: string }, extra: Partial<CreateGameOptions> = {}): Promise<GameView> {
  return createGame({ blackId: black.id, whiteId: white.id, timeControl: BLITZ, rated: false, source: 'lobby', ...extra });
}

export function watch(p: Player, gameId: string): Promise<Ack<{ game: GameView; chat: ChatMessage[] }>> {
  return p.client.emit(p.socket, 'game:watch', { gameId });
}

export function move(p: Player, gameId: string, coord: string, ply: number): Promise<Ack> {
  return p.client.emit(p.socket, 'game:move', { gameId, move: coord, ply });
}

export function act(p: Player, gameId: string, action: string): Promise<Ack<{ gameId?: string }>> {
  return p.client.emit(p.socket, 'game:action', { gameId, action });
}

export function chat(p: Player, gameId: string, text: string): Promise<Ack> {
  return p.client.emit(p.socket, 'game:chat', { gameId, text });
}

/** Wait for a 'game:state' of `gameId` satisfying `pred`. */
export function stateWhere(s: TestSocket, gameId: string, pred: (g: GameView) => boolean, timeoutMs = 5000): Promise<GameView> {
  return nextEvent(s, 'game:state', timeoutMs, (g) => g.id === gameId && pred(g));
}

/** Play `coords` alternately over sockets, starting at the game's current ply. Fails the test on any refusal. */
export async function playOut(black: Player, white: Player, gameId: string, coords: string[], startPly = 0): Promise<void> {
  for (let i = 0; i < coords.length; i++) {
    const ply = startPly + i;
    const mover = ply % 2 === 0 ? black : white;
    const ack = await move(mover, gameId, coords[i], ply);
    if (!ack.ok) throw new Error(`move ${coords[i]} at ply ${ply} refused: ${ack.error}`);
  }
}

/** Resolves true if `event` arrives within `ms`, false otherwise. */
export function arrives(s: TestSocket, event: 'game:chat' | 'game:state' | 'user:gameStart', ms: number): Promise<boolean> {
  return nextEvent(s, event, ms).then(
    () => true,
    () => false,
  );
}

/** Black wins with G7 H7 J7 K7 L7 (White answers on row 8). */
export const FIVE_FOR_BLACK = ['G7', 'G8', 'H7', 'H8', 'J7', 'J8', 'K7', 'K8', 'L7'];
