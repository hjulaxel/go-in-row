/**
 * Games module: mounts the game REST routes and socket handlers
 * (registerGames), then — once this process is the only one running games
 * on the database (see server.ts) — restores active games and starts the
 * clock / correspondence-deadline machinery (startGames). See service.ts for
 * the module's public API.
 */
import type { Router } from 'express';
import { resetOfferLimits } from './actions';
import { resetChatLimits } from './chat';
import { restoreActiveGames, startSweeper, stopGameEngine } from './core';
import { gameRoutes } from './routes';
import { registerGameSockets } from './sockets';

export async function registerGames(api: Router): Promise<void> {
  stopGameEngine(); // clean slate when a process starts several servers (tests)
  api.use(gameRoutes());
  registerGameSockets();
}

/** Restore the active games from the database and start the sweeper. */
export async function startGames(): Promise<void> {
  await restoreActiveGames();
  startSweeper();
}

/** Stop timers and drop in-memory state (tests / graceful shutdown). Persisted state is untouched. */
export function stopGames(): void {
  stopGameEngine();
  resetChatLimits();
  resetOfferLimits();
}
