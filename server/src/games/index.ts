/**
 * Games module: mounts the game REST routes and socket handlers, restores
 * active games at boot and starts the clock / correspondence-deadline
 * machinery. See service.ts for the module's public API.
 */
import type { Router } from 'express';
import { resetChatLimits } from './chat';
import { restoreActiveGames, startSweeper, stopGameEngine } from './core';
import { gameRoutes } from './routes';
import { registerGameSockets } from './sockets';

export async function registerGames(api: Router): Promise<void> {
  stopGameEngine(); // clean slate when a process starts several servers (tests)
  api.use(gameRoutes());
  registerGameSockets();
  await restoreActiveGames();
  startSweeper();
}

/** Stop timers and drop in-memory state (tests / graceful shutdown). Persisted state is untouched. */
export function stopGames(): void {
  stopGameEngine();
  resetChatLimits();
}
