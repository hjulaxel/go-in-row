/**
 * Game socket handlers: watch / unwatch (room `game:<id>` + player
 * connection tracking), move, action, chat.
 *
 * A player counts as connected while at least one of their sockets watches
 * the game. Watch handling is async, so each socket remembers which games it
 * currently *wants* to watch; a late-finishing watch after an unwatch or a
 * disconnect is not registered (no phantom "connected" players).
 */
import type { Ack, GameAction } from '@gir/shared';
import { UserError } from '../lib/http';
import { gameRoom, onConnection, safeHandler, type GameSocket } from '../realtime/io';
import { getChat } from './chat';
import { isGameId, refreshLivePlayers, setPlayerSocket } from './core';
import { getGameView, performAction, postChat, submitMove } from './service';

let registered = false;

const field = (p: unknown, key: string): unknown => (p && typeof p === 'object' ? (p as Record<string, unknown>)[key] : undefined);

function gameIdOf(p: unknown): string {
  const id = field(p, 'gameId');
  if (!isGameId(id)) throw new UserError('Game not found.');
  return id;
}

function userOf(socket: GameSocket): string {
  const id = socket.data.userId;
  if (!id) throw new UserError('No session. Reload the page.');
  return id;
}

function reply<T extends object>(ack: unknown, result: Ack<T>): void {
  if (typeof ack === 'function') ack(result);
}

/** Install the handlers (once per process; they use module-level state only). */
export function registerGameSockets(): void {
  if (registered) return;
  registered = true;

  onConnection((socket) => {
    /** Games this socket wants to watch (the room membership follows this set). */
    const wanted = new Set<string>();
    /** Games for which this socket is registered as a connected player. */
    const asPlayer = new Set<string>();

    const leave = (gameId: string) => {
      wanted.delete(gameId);
      void socket.leave(gameRoom(gameId));
      if (asPlayer.delete(gameId) && socket.data.userId) setPlayerSocket(gameId, socket.id, socket.data.userId, false);
    };

    socket.on(
      'game:watch',
      safeHandler('game:watch', async (p: unknown, ack: unknown) => {
        const gameId = gameIdOf(p);
        wanted.add(gameId);
        const userId = socket.data.userId;
        await refreshLivePlayers(gameId);
        const first = await getGameView(gameId);
        if (!first) {
          wanted.delete(gameId);
          throw new UserError('Game not found.');
        }
        // Unwatched or disconnected while we were loading: answer, but don't join.
        if (wanted.has(gameId) && socket.connected) {
          void socket.join(gameRoom(gameId));
          const isPlayer = !!userId && (first.black.user.id === userId || first.white.user.id === userId);
          if (isPlayer && !asPlayer.has(gameId)) {
            asPlayer.add(gameId);
            setPlayerSocket(gameId, socket.id, userId, true);
          }
        }
        const [game, chat] = await Promise.all([getGameView(gameId), getChat(gameId, userId)]);
        reply(ack, { ok: true, game: game ?? first, chat });
      }),
    );

    socket.on(
      'game:unwatch',
      safeHandler('game:unwatch', async (p: unknown) => {
        const gameId = field(p, 'gameId');
        if (isGameId(gameId)) leave(gameId);
      }),
    );

    socket.on(
      'game:move',
      safeHandler('game:move', async (p: unknown, ack: unknown) => {
        const userId = userOf(socket);
        const gameId = gameIdOf(p);
        const move = field(p, 'move');
        const ply = field(p, 'ply');
        if (typeof move !== 'string' || typeof ply !== 'number') throw new UserError('Invalid move.');
        reply(ack, await submitMove(gameId, userId, move, ply));
      }),
    );

    socket.on(
      'game:action',
      safeHandler('game:action', async (p: unknown, ack: unknown) => {
        const userId = userOf(socket);
        const gameId = gameIdOf(p);
        const action = field(p, 'action');
        if (typeof action !== 'string') throw new UserError('Unknown action.');
        reply(ack, await performAction(gameId, userId, action as GameAction));
      }),
    );

    socket.on(
      'game:chat',
      safeHandler('game:chat', async (p: unknown, ack: unknown) => {
        const userId = userOf(socket);
        const gameId = gameIdOf(p);
        const text = field(p, 'text');
        if (typeof text !== 'string') throw new UserError('Invalid message.');
        reply(ack, await postChat(gameId, userId, text));
      }),
    );

    socket.on('disconnect', () => {
      for (const gameId of [...wanted, ...asPlayer]) leave(gameId);
    });
  });
}
