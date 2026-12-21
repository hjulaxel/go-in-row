/**
 * The single Socket.IO connection. Connected by SessionProvider once a
 * session cookie exists, and reconnected when the user signs in/out.
 *
 *   const r = await emitAck('seek:accept', { seekId });   // r.ok / r.error
 *   useSocketEvent('game:state', (g) => ...);
 */
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { io, type Socket } from 'socket.io-client';
import type { Ack, ClientToServerEvents, ServerToClientEvents } from '@gir/shared';
import { createConnectionNotice } from './connectionNotice';

export type AppSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

export const socket: AppSocket = io({
  autoConnect: false,
  withCredentials: true,
  transports: ['websocket', 'polling'],
  reconnectionDelay: 500,
  reconnectionDelayMax: 4000,
});

/** Reconnect so the server picks up a new session identity. */
export function reconnectSocket(): void {
  if (socket.connected || socket.active) socket.disconnect();
  socket.connect();
}

type AckPayload<E extends keyof ClientToServerEvents> = Parameters<ClientToServerEvents[E]>[0];
type AckResult<E extends keyof ClientToServerEvents> = Parameters<ClientToServerEvents[E]> extends [unknown, (r: infer R) => void]
  ? R
  : Parameters<ClientToServerEvents[E]> extends [unknown, ((r: infer R) => void)?]
    ? R
    : Ack;

/** Emit an event that takes an ack; resolves with the ack (or a timeout error). */
export function emitAck<E extends keyof ClientToServerEvents>(event: E, payload: AckPayload<E>, timeoutMs = 10_000): Promise<AckResult<E>> {
  return new Promise((resolve) => {
    const s = socket as unknown as Socket;
    s.timeout(timeoutMs).emit(event, payload, (err: unknown, res: AckResult<E>) => {
      if (err) resolve({ ok: false, error: socket.connected ? 'The server did not answer in time.' : 'Not connected.' } as AckResult<E>);
      else resolve(res);
    });
  });
}

/** Subscribe to a server event for the lifetime of a component. */
export function useSocketEvent<E extends keyof ServerToClientEvents>(event: E, handler: ServerToClientEvents[E]): void {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    const fn = ((...args: unknown[]) => (ref.current as (...a: unknown[]) => void)(...args)) as never;
    socket.on(event, fn);
    return () => {
      socket.off(event, fn);
    };
  }, [event]);
}

/** Run `fn` on every (re)connect — e.g. to re-join a game room or the lobby. */
export function useOnConnect(fn: () => void, deps: unknown[] = []): void {
  useEffect(() => {
    if (socket.connected) fn();
    socket.on('connect', fn);
    return () => {
      socket.off('connect', fn);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

export type ConnectionStatus = 'connected' | 'connecting' | 'offline';
let status: ConnectionStatus = 'connecting';
let everConnected = false;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
};

/** Whether the connection has been down long enough to tell the user (see connectionNotice.ts). */
let noticeShown = false;
const pageVisible = () => typeof document === 'undefined' || document.visibilityState === 'visible';
const notice = createConnectionNotice({ connected: false, visible: pageVisible() }, (show) => {
  noticeShown = show;
  notify();
});
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => notice.setVisible(pageVisible()));

const setStatus = (s: ConnectionStatus) => {
  if (s === 'connected') everConnected = true;
  status = s;
  notice.setConnected(s === 'connected');
  notify();
};
socket.on('connect', () => setStatus('connected'));
socket.on('disconnect', () => setStatus('connecting'));
socket.io.on('reconnect_failed', () => setStatus('offline'));
socket.on('connect_error', () => setStatus(socket.active ? 'connecting' : 'offline'));

/** The live status, for disabling what needs the server. Flickers on every brief drop. */
export function useConnectionStatus(): ConnectionStatus {
  return useSyncExternalStore(subscribe, () => status);
}

export type ConnectionProblem = 'connecting' | 'reconnecting' | 'offline';

/** What to tell the user about the connection: null unless it has been down for a while. */
export function useConnectionProblem(): ConnectionProblem | null {
  return useSyncExternalStore(subscribe, () => {
    if (!noticeShown || status === 'connected') return null;
    if (status === 'offline') return 'offline';
    return everConnected ? 'reconnecting' : 'connecting';
  });
}

/** Estimated (serverNow - clientNow) in ms, refined from every GameView.serverNow. */
let serverOffset = 0;
export function noteServerTime(serverNow: number): void {
  const sample = serverNow - Date.now();
  serverOffset = serverOffset === 0 ? sample : serverOffset * 0.8 + sample * 0.2;
}
export const serverNow = () => Date.now() + serverOffset;
