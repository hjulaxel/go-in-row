/**
 * Lobby module — OWNED BY THE LOBBY & BOTS AGENT.
 * Seeks (realtime in memory, correspondence in the DB), challenges, lobby
 * snapshots and the online/games counters.
 */
import type { Router } from 'express';

export async function registerLobby(_api: Router): Promise<void> {
  // Implemented by the lobby & bots agent.
}

export function stopLobby(): void {}
