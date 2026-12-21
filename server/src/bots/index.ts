/**
 * Bots module: house bot roster, the bot runner (plays bot turns in every
 * game), the lobby keeper (keeps the lobby lively; only with house bots on)
 * and the "play with the computer" routes.
 *
 * Brains (the move-choosing engines) are pluggable, see bots/brain.ts and
 * docs/BOTS.md. Tests shrink every delay with configureBots() before
 * starting the server; BOT_PACE_SCALE (e.g. 0.1) speeds up bot pacing in a
 * running server (end-to-end tests).
 */
import type { Router } from 'express';
import * as games from '../games/service';
import { bus } from '../lib/bus';
import { acceptSeek, cancelSeek, createSeek, listSeekRecords } from '../lobby';
import { onlineUserIds } from '../realtime/io';
import { publicUsersById } from '../users/repo';
import { getBrain, registerBrain } from './brain';
import { createBuiltinBrain, shutdownBuiltinBrain } from './builtinBrain';
import { createGorownetBrain, shutdownGorownetBrain } from './gorownetBrain';
import { DEFAULT_KEEPER_TIMING, LobbyKeeper, type KeeperTiming } from './keeper';
import { countShowcaseGames, getHouseBot, isHouseBot, listHouseBots, listRivalries, seedRoster, setLobbyBotsEnabled } from './roster';
import { botsRouter, resetComputerGameLimits } from './routes';
import { BotRunner, DEFAULT_RUNNER_TIMING, type RunnerTiming } from './runner';

export interface BotsOptions {
  /** Start house bots: lobby seeks, bot-vs-bot games. */
  houseBots: boolean;
}

export interface BotsTuning {
  runner?: Partial<RunnerTiming>;
  keeper?: Partial<KeeperTiming>;
}

let tuning: BotsTuning = {};
let runner: BotRunner | null = null;
let keeper: LobbyKeeper | null = null;
let unsubscribers: (() => void)[] = [];

/** Override timings for the next startBots() (tests: call before startTestServer()). Pass {} to reset. */
export function configureBots(next: BotsTuning): void {
  tuning = next;
}

function envPaceScale(): Partial<RunnerTiming> {
  const raw = process.env.BOT_PACE_SCALE;
  if (raw === undefined || raw === '') return {};
  const scale = Number(raw);
  return Number.isFinite(scale) && scale >= 0 ? { paceScale: scale } : {};
}

/** Seed the roster and mount the routes. The bots start playing with startBots(). */
export async function registerBots(api: Router): Promise<void> {
  stopBots();
  registerBrain(createBuiltinBrain());
  registerBrain(createGorownetBrain({ id: 'gorownet-nano', modelKey: 'nano', maxSims: 16 }));
  registerBrain(createGorownetBrain({ id: 'gorownet-micro', modelKey: 'micro', maxSims: 32 }));
  registerBrain(createGorownetBrain({ id: 'gorownet-mini', modelKey: 'mini', maxSims: 80 }));
  registerBrain(createGorownetBrain({ id: 'gorownet', modelKey: 'main', maxSims: 200 }));
  await seedRoster();
  api.use(botsRouter());
}

/**
 * Start the runner (bots play their games) and, with house bots on, the
 * lobby keeper. Called once the active games are restored (server.ts).
 */
export async function startBots(opts: BotsOptions): Promise<void> {
  const botRunner = new BotRunner(
    {
      games: {
        getGameView: games.getGameView,
        submitMove: games.submitMove,
        performAction: games.performAction,
        postChat: games.postChat,
        listActiveGamesForUser: games.listActiveGamesForUser,
      },
      getBot: getHouseBot,
      listBots: () => listHouseBots({ includeRetired: true }),
      getBrain,
    },
    { ...DEFAULT_RUNNER_TIMING, ...envPaceScale(), ...tuning.runner },
  );
  runner = botRunner;
  botRunner.start();
  unsubscribers.push(
    bus.on('game:started', (view) => botRunner.onStarted(view)),
    bus.on('game:updated', (view) => botRunner.handleGame(view)),
    bus.on('game:ended', (view) => botRunner.handleGame(view)),
  );

  if (!opts.houseBots) {
    await withdrawBotCorrespondenceSeeks();
    return;
  }
  setLobbyBotsEnabled(true);

  const lobbyKeeper = new LobbyKeeper(
    {
      lobby: { listSeekRecords, createSeek, cancelSeek, acceptSeek },
      games: { createGame: games.createGame, currentLiveGameId: games.currentLiveGameId, listLiveGames: games.listLiveGames },
      bots: () => listHouseBots(),
      rivalries: listRivalries,
      countShowcaseGames,
      ratings: async (ids) => {
        const users = await publicUsersById(ids);
        return new Map([...users].map(([id, u]) => [id, u.rating]));
      },
      humansOnline: () => onlineUserIds().filter((id) => !isHouseBot(id)).length,
    },
    { ...DEFAULT_KEEPER_TIMING, ...tuning.keeper },
  );
  keeper = lobbyKeeper;
  lobbyKeeper.start();
  unsubscribers.push(
    bus.on('game:ended', (view) => lobbyKeeper.onGameEnded(view)),
    bus.on('presence:changed', ({ userId, online }) => {
      if (online && !isHouseBot(userId)) lobbyKeeper.nudge();
    }),
  );
}

/** With house bots off, stored bot correspondence seeks would linger: withdraw them. */
async function withdrawBotCorrespondenceSeeks(): Promise<void> {
  for (const seek of listSeekRecords().correspondence) {
    if (!seek.owner.isBot) continue;
    try {
      await cancelSeek(seek.ownerId, seek.id);
    } catch (err) {
      console.warn('[bots] could not withdraw bot seek', seek.id, err);
    }
  }
}

/** Clear all timers and abort pending thinks (tests / graceful shutdown). */
export function stopBots(): void {
  setLobbyBotsEnabled(false);
  resetComputerGameLimits();
  for (const off of unsubscribers) off();
  unsubscribers = [];
  runner?.stop();
  keeper?.stop();
  runner = null;
  keeper = null;
  void shutdownBuiltinBrain();
  void shutdownGorownetBrain();
}

/** The running runner / keeper (tests and diagnostics). */
export function botInternals(): { runner: BotRunner | null; keeper: LobbyKeeper | null } {
  return { runner, keeper };
}
