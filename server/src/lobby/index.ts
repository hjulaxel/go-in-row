/**
 * Lobby module — seeks (real-time in memory, correspondence in the DB),
 * challenges, lobby snapshots and the online/games counters.
 *
 *   GET /api/lobby                → LobbySnapshot
 *   socket lobby:subscribe        → joins room 'lobby', receives 'lobby:snapshot'
 *   socket seek:create/cancel/accept
 *   /api/challenges/*             → challenges/routes.ts
 *
 * Other modules (the house-bot keeper) use the exported seek functions.
 */
import type { Router } from 'express';
import type { GameView, LobbySnapshot } from '@gir/shared';
import { registerChallenges, stopChallenges } from '../challenges';
import { bus } from '../lib/bus';
import { route } from '../lib/http';
import { onConnection } from '../realtime/io';
import { buildSnapshot, requestSnapshot, startBroadcasts, stopBroadcasts } from './broadcast';
import { initSeeks, removeLiveSeeksOf, resetSeeks } from './seeks';
import { attachLobbySocket } from './socket';

export { acceptSeek, cancelSeek, createSeek, listSeekRecords, type SeekRecord } from './seeks';
export { buildSnapshot, currentCounts } from './broadcast';

let unsubscribers: (() => void)[] = [];
/**
 * Socket handlers are registered once per start; a handler from an earlier
 * start (tests restart the server in one process) ignores new sockets.
 */
let generation = 0;

const isLive = (g: GameView) => g.timeControl.kind !== 'correspondence';

export async function registerLobby(api: Router): Promise<void> {
  stopLobby();
  const gen = ++generation;

  await initSeeks(() => requestSnapshot('seeks'));
  startBroadcasts();

  api.get(
    '/lobby',
    route(async (): Promise<LobbySnapshot> => buildSnapshot()),
  );
  await registerChallenges(api);

  onConnection((socket) => {
    if (gen === generation) attachLobbySocket(socket);
  });

  unsubscribers = [
    bus.on('presence:changed', ({ userId, online }) => {
      if (!online) removeLiveSeeksOf(userId);
    }),
    bus.on('game:started', (game) => {
      if (!isLive(game)) return;
      // Playing a live game withdraws both players' real-time seeks.
      removeLiveSeeksOf(game.black.user.id);
      removeLiveSeeksOf(game.white.user.id);
      requestSnapshot('games');
    }),
    bus.on('game:updated', (game) => {
      if (isLive(game)) requestSnapshot('games');
    }),
    bus.on('game:ended', (game) => {
      if (isLive(game)) requestSnapshot('games');
    }),
  ];
}

export function stopLobby(): void {
  for (const off of unsubscribers) off();
  unsubscribers = [];
  stopBroadcasts();
  stopChallenges();
  resetSeeks();
}
