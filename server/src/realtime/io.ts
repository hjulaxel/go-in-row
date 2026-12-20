/**
 * Socket.IO server, socket authentication (same session cookie as HTTP),
 * presence tracking and room helpers.
 *
 * Rooms:  `user:<userId>` (every socket of a user), `game:<gameId>` (players +
 * spectators of a game), `lobby` (lobby subscribers).
 *
 * Feature modules add their own handlers with `onConnection(socket => ...)`.
 */
import type { Server as HttpServer } from 'node:http';
import { Server, type Socket } from 'socket.io';
import type { ClientToServerEvents, ServerToClientEvents } from '@gir/shared';
import { config } from '../config';
import { db } from '../db';
import { bus } from '../lib/bus';
import { userFromCookieHeader } from '../auth/session';
import { HttpError, UserError } from '../lib/http';
import { isAllowedOrigin } from '../http/security';

export interface SocketData {
  /** null = no session (can only watch). */
  userId: string | null;
  /** The session the socket authenticated with (see disconnectSessions). */
  sessionId: string | null;
  isGuest: boolean;
  username: string | null;
}

export type GameServer = Server<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>;
export type GameSocket = Socket<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>;

let io: GameServer | null = null;
const connectionHandlers: ((socket: GameSocket) => void)[] = [];

export function getIo(): GameServer {
  if (!io) throw new Error('Socket.IO not initialised');
  return io;
}

/** Register a per-connection handler (call during module registration). */
export function onConnection(handler: (socket: GameSocket) => void): void {
  connectionHandlers.push(handler);
}

export const userRoom = (userId: string) => `user:${userId}`;
/** Every socket opened with one session (one browser). */
const sessionRoom = (sessionId: string) => `session:${sessionId}`;
export const gameRoom = (gameId: string) => `game:${gameId}`;
export const LOBBY_ROOM = 'lobby';

export function emitToUser<E extends keyof ServerToClientEvents>(
  userId: string,
  event: E,
  ...args: Parameters<ServerToClientEvents[E]>
): void {
  io?.to(userRoom(userId)).emit(event, ...args);
}

/**
 * Close the sockets opened with these sessions (sign-out, "signed out
 * everywhere else" after a password change): a socket authenticates once,
 * at connect, so it would otherwise keep acting for the user.
 */
export function disconnectSessions(sessionIds: string[]): void {
  if (!io) return;
  for (const id of sessionIds) io.in(sessionRoom(id)).disconnectSockets(true);
}

/**
 * disconnectSessions once the response has gone out: when this browser's own
 * session was rotated (auth/session.ts rotateSession), its tab reloads the
 * session after the disconnect and must already have the new cookie.
 */
export function disconnectSessionsAfter(res: { once(event: 'close', fn: () => void): unknown }, sessionIds: (string | null)[]): void {
  const ids = sessionIds.filter((id): id is string => !!id);
  if (ids.length) res.once('close', () => disconnectSessions(ids));
}

/* ---------------- presence ---------------- */

const socketCounts = new Map<string, number>();
const offlineTimers = new Map<string, NodeJS.Timeout>();
/** Grace period so a page reload doesn't flash "offline". */
const OFFLINE_GRACE_MS = 4000;

export function isOnline(userId: string): boolean {
  return (socketCounts.get(userId) ?? 0) > 0 || offlineTimers.has(userId);
}

/** Connected (human or guest) user ids. */
export function onlineUserIds(): string[] {
  const ids = new Set<string>([...socketCounts.keys(), ...offlineTimers.keys()]);
  return [...ids];
}

function markConnected(userId: string): void {
  const pending = offlineTimers.get(userId);
  if (pending) {
    clearTimeout(pending);
    offlineTimers.delete(userId);
  }
  const n = (socketCounts.get(userId) ?? 0) + 1;
  socketCounts.set(userId, n);
  if (n === 1 && !pending) bus.emit('presence:changed', { userId, online: true });
}

function markDisconnected(userId: string): void {
  const n = (socketCounts.get(userId) ?? 1) - 1;
  if (n > 0) {
    socketCounts.set(userId, n);
    return;
  }
  socketCounts.delete(userId);
  offlineTimers.set(
    userId,
    setTimeout(() => {
      offlineTimers.delete(userId);
      if (!socketCounts.has(userId)) bus.emit('presence:changed', { userId, online: false });
    }, OFFLINE_GRACE_MS),
  );
}

/* ---------------- setup ---------------- */

export function createIo(httpServer: HttpServer): GameServer {
  io = new Server<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>(httpServer, {
    cors: config.isProduction ? undefined : { origin: true, credentials: true },
    pingInterval: 10_000,
    pingTimeout: 8_000,
    // Client messages are tiny (moves, chat lines, offers); the default is 1 MB.
    maxHttpBufferSize: 64 * 1024,
    // A page on another site must not open a socket with the visitor's cookie
    // (cross-site WebSocket hijacking). Same check as API writes.
    allowRequest: config.isProduction
      ? (req, callback) => {
          const ok = isAllowedOrigin(req, config.publicUrl);
          callback(ok ? null : 'Cross-site connection refused', ok);
        }
      : undefined,
  });

  io.use(async (socket, next) => {
    try {
      const found = await userFromCookieHeader(socket.handshake.headers.cookie);
      socket.data.userId = found?.user.id ?? null;
      socket.data.sessionId = found?.sessionId ?? null;
      socket.data.isGuest = found?.user.is_guest ?? true;
      socket.data.username = found?.user.username ?? null;
      next();
    } catch (err) {
      next(err as Error);
    }
  });

  io.on('connection', (socket) => {
    const { userId, sessionId } = socket.data;
    if (sessionId) {
      socket.join(sessionRoom(sessionId));
      // Ended between the handshake's check and the join (a sign-out or a new
      // token at that moment): disconnectSessions missed this socket.
      void db
        .one('SELECT 1 FROM sessions WHERE id = $1', [sessionId])
        .then((row) => {
          if (!row) socket.disconnect(true);
        })
        .catch(() => undefined);
    }
    if (userId) {
      socket.join(userRoom(userId));
      markConnected(userId);
      socket.on('disconnect', () => markDisconnected(userId));
    }
    for (const handler of connectionHandlers) {
      try {
        handler(socket);
      } catch (err) {
        console.error('[io] connection handler failed', err);
      }
    }
  });

  return io;
}

/**
 * Wrap a socket event handler: catches errors and always answers the ack
 * (if the client sent one) with { ok: false, error }.
 */
export function safeHandler<A extends unknown[]>(
  name: string,
  fn: (...args: A) => Promise<void> | void,
): (...args: A) => void {
  return (...args: A) => {
    const ack = args[args.length - 1];
    Promise.resolve()
      .then(() => fn(...args))
      .catch((err) => {
        const expected = err instanceof UserError || err instanceof HttpError;
        if (!expected) console.error(`[io] ${name} failed`, err);
        const message = expected ? (err as Error).message : 'Server error';
        if (typeof ack === 'function') ack({ ok: false, error: message });
      });
  };
}
