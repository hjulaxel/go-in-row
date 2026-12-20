/**
 * Games module — OWNED BY THE GAMES AGENT.
 * Mounts game REST routes, game socket handlers, restores active games at
 * boot and starts the clock / correspondence-deadline machinery.
 */
import type { Router } from 'express';

export async function registerGames(_api: Router): Promise<void> {
  // Implemented by the games agent.
}

/** Stop timers (tests / graceful shutdown). */
export function stopGames(): void {}
