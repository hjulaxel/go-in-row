/**
 * "Play with the computer":
 *
 *   GET  /api/bots                  → BotInfo[] (weakest first)
 *   POST /api/bots/:username/play   PlayComputerRequest → { gameId }
 *
 * `startComputerGame` is also used by challenges (challenging a bot by name
 * starts a computer game at once).
 */
import { Router } from 'express';
import { normalizeTimeControl, type BotInfo, type ColorChoice, type GameView, type TimeControl } from '@gir/shared';
import { requireUser } from '../auth/session';
import { createGame, currentLiveGameId, listActiveGamesForUser, reserveForLiveGame } from '../games/service';
import { badRequest, conflict, forbidden, HttpError, notFound, route } from '../lib/http';
import { isLiveTimeControl, parseColorChoice, seatPlayers } from '../lobby/pairing';
import { RateLimiter } from '../social/rateLimit';
import { publicUsersById, type UserRow } from '../users/repo';
import { findHouseBotByUsername, listHouseBots, type HouseBot } from './roster';

/**
 * Active correspondence games one person may have against house bots. Every
 * bot move runs a search on the shared worker, so an unbounded number would
 * starve the bots' real-time games.
 */
export const MAX_CORRESPONDENCE_GAMES_VS_BOTS = 10;
export const BOT_CORRESPONDENCE_LIMIT_MESSAGE = `You already have ${MAX_CORRESPONDENCE_GAMES_VS_BOTS} correspondence games against the computer. Finish one first.`;

/** Has `humanId` reached MAX_CORRESPONDENCE_GAMES_VS_BOTS? */
export async function botCorrespondenceLimitReached(humanId: string): Promise<boolean> {
  const games = await listActiveGamesForUser(humanId);
  const vsBots = games.filter((g) => g.timeControl.kind === 'correspondence' && (g.black.user.isBot || g.white.user.isBot));
  return vsBots.length >= MAX_CORRESPONDENCE_GAMES_VS_BOTS;
}

/** Computer games one person may start per 5 minutes (directly or by challenging a bot). */
const computerGames = new RateLimiter(20, 5 * 60_000);

/** Forget rate-limit history (tests / restart). */
export function resetComputerGameLimits(): void {
  computerGames.clear();
}

export interface ComputerGameRequest {
  timeControl: TimeControl;
  /** The human's colour preference. */
  color: ColorChoice;
  rated: boolean;
}

/** Humans currently starting a computer game (guards double clicks). */
const starting = new Set<string>();

/** Validate an untrusted PlayComputerRequest. */
export function parsePlayComputerRequest(body: unknown): ComputerGameRequest {
  if (!body || typeof body !== 'object') throw badRequest('Invalid request.');
  const o = body as Record<string, unknown>;
  const timeControl = normalizeTimeControl(o.timeControl);
  if (!timeControl) throw badRequest('Pick a valid time control.');
  const color = parseColorChoice(o.color);
  if (!color) throw badRequest('Pick black, white or random.');
  if (o.rated !== undefined && typeof o.rated !== 'boolean') throw badRequest('Invalid request.');
  return { timeControl, color, rated: o.rated === true };
}

/**
 * Start a game between a human and a house bot (source 'computer'). Rated
 * only when the human is registered and asked for it.
 */
export async function startComputerGame(human: UserRow, bot: HouseBot, req: ComputerGameRequest): Promise<GameView> {
  if (human.is_bot) throw forbidden('Computer players cannot start games this way.');
  if (human.is_guest && req.rated) throw forbidden('Create an account to play rated games.');
  if (human.is_guest && req.timeControl.kind === 'correspondence') throw forbidden('Create an account to play correspondence games.');
  if (starting.has(human.id)) throw conflict('Your game is already being set up.');
  if (computerGames.isLimited(human.id)) throw new HttpError(429, 'You are starting games too quickly. Wait a few minutes and try again.');
  const live = isLiveTimeControl(req.timeControl);
  if (!live && (await botCorrespondenceLimitReached(human.id))) throw conflict(BOT_CORRESPONDENCE_LIMIT_MESSAGE);
  if (starting.has(human.id)) throw conflict('Your game is already being set up.');
  const release = live ? reserveForLiveGame([{ userId: human.id, busy: () => conflict('Finish your current game first.') }]) : () => undefined;
  starting.add(human.id);
  try {
    const seating = seatPlayers(human.id, req.color, bot.id);
    const game = await createGame({ ...seating, timeControl: req.timeControl, rated: req.rated && !human.is_guest, source: 'computer' });
    computerGames.hit(human.id);
    return game;
  } finally {
    starting.delete(human.id);
    release();
  }
}

/** Every active house bot with its current rating. */
export async function listBotInfo(): Promise<BotInfo[]> {
  const bots = listHouseBots();
  const users = await publicUsersById(bots.map((b) => b.id));
  return bots.flatMap((b) => {
    const user = users.get(b.id);
    if (!user) return [];
    return [{ user, level: b.level, description: b.description, busy: currentLiveGameId(b.id) !== null }];
  });
}

export function botsRouter(): Router {
  const r = Router();

  r.get(
    '/bots',
    route(async (): Promise<BotInfo[]> => listBotInfo()),
  );

  r.post(
    '/bots/:username/play',
    route(async (req): Promise<{ gameId: string }> => {
      const human = requireUser(req);
      const bot = findHouseBotByUsername(String(req.params.username ?? ''));
      if (!bot) throw notFound('No computer player with that name.');
      const game = await startComputerGame(human, bot, parsePlayComputerRequest(req.body));
      return { gameId: game.id };
    }),
  );

  return r;
}
