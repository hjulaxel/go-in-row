/**
 * Lobby socket events: subscribe/unsubscribe to lobby snapshots and
 * create/cancel/accept seeks. Every handler answers its ack; expected
 * failures arrive as `{ ok: false, error }` with a readable message.
 */
import type { Ack } from '@gir/shared';
import { UserError } from '../lib/http';
import { LOBBY_ROOM, safeHandler, type GameSocket } from '../realtime/io';
import { buildSnapshot, currentCounts } from './broadcast';
import { acceptSeek, cancelSeek, createSeek } from './seeks';

type AckFn<T extends object = object> = (r: Ack<T>) => void;

function ackOf<T extends object>(ack: unknown): AckFn<T> {
  return typeof ack === 'function' ? (ack as AckFn<T>) : () => undefined;
}

function sessionUser(socket: GameSocket): string {
  const id = socket.data.userId;
  if (!id) throw new UserError('Your session has expired. Reload the page.');
  return id;
}

function seekIdOf(payload: unknown): unknown {
  return payload && typeof payload === 'object' ? (payload as { seekId?: unknown }).seekId : undefined;
}

export function attachLobbySocket(socket: GameSocket): void {
  // The top bar shows the counters on every page.
  socket.emit('counts', currentCounts());

  socket.on(
    'lobby:subscribe',
    safeHandler('lobby:subscribe', async () => {
      await socket.join(LOBBY_ROOM);
      socket.emit('lobby:snapshot', await buildSnapshot());
    }),
  );

  socket.on('lobby:unsubscribe', () => {
    void socket.leave(LOBBY_ROOM);
  });

  socket.on(
    'seek:create',
    safeHandler('seek:create', async (req: unknown, ack: unknown) => {
      const seek = await createSeek(sessionUser(socket), req);
      ackOf<{ seekId: string }>(ack)({ ok: true, seekId: seek.id });
    }),
  );

  socket.on(
    'seek:cancel',
    safeHandler('seek:cancel', async (payload: unknown, ack?: unknown) => {
      await cancelSeek(sessionUser(socket), seekIdOf(payload));
      ackOf(ack)({ ok: true });
    }),
  );

  socket.on(
    'seek:accept',
    safeHandler('seek:accept', async (payload: unknown, ack: unknown) => {
      const { gameId } = await acceptSeek(sessionUser(socket), seekIdOf(payload));
      ackOf<{ gameId: string }>(ack)({ ok: true, gameId });
    }),
  );
}
