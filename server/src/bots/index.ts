/**
 * Bots module — OWNED BY THE LOBBY & BOTS AGENT (brains by the AI agent).
 * House bot roster, bot runner (plays bot turns), lobby keeper (keeps the
 * lobby lively), "play with the computer" routes.
 */
import type { Router } from 'express';
import { registerBrain } from './brain';
import { createBuiltinBrain } from './builtinBrain';

export interface BotsOptions {
  /** Start house bots: lobby seeks, bot-vs-bot games. */
  houseBots: boolean;
}

export async function registerBots(_api: Router, _opts: BotsOptions): Promise<void> {
  registerBrain(createBuiltinBrain());
  // Roster, runner, keeper and routes: implemented by the lobby & bots agent.
}

export function stopBots(): void {}
