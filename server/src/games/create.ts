/**
 * Creating games (lobby seeks, challenges, the computer, rematches, house
 * bot showcase games all end up here).
 */
import { initialPosition, type GameSource, type GameView, type TimeControl } from '@gir/shared';
import { bus } from '../lib/bus';
import { badRequest, notFound } from '../lib/http';
import { newId } from '../lib/ids';
import { emitToUser } from '../realtime/io';
import { findUserById, toPublicUser } from '../users/repo';
import { liveView, notifyGameStarted, registerLive } from './core';
import { startTurn, type GameState, type Players } from './state';
import { insertGame } from './store';

export interface CreateGameOptions {
  blackId: string;
  whiteId: string;
  timeControl: TimeControl;
  rated: boolean;
  source: GameSource;
  /** Previous game when this is a rematch. */
  rematchOf?: string;
}

const SOURCES: readonly GameSource[] = ['lobby', 'challenge', 'computer', 'rematch', 'house'];

/**
 * Structural check of a time control coming from another module. Client
 * input is validated upstream with normalizeTimeControl (preset values); this
 * only rejects nonsense, so tests and house bots may use other sane values.
 */
export function checkTimeControl(tc: unknown): TimeControl | null {
  if (!tc || typeof tc !== 'object') return null;
  const o = tc as Record<string, unknown>;
  const int = (v: unknown, lo: number, hi: number) => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;
  if (o.kind === 'unlimited') return { kind: 'unlimited' };
  if (o.kind === 'correspondence') return int(o.daysPerMove, 1, 30) ? { kind: 'correspondence', daysPerMove: o.daysPerMove as number } : null;
  if (o.kind === 'realtime') {
    return int(o.initial, 1, 3 * 3600) && int(o.increment, 0, 180)
      ? { kind: 'realtime', initial: o.initial as number, increment: o.increment as number }
      : null;
  }
  return null;
}

/** Create, persist and start a game; notifies both players ('user:gameStart'). */
export async function createGame(opts: CreateGameOptions): Promise<GameView> {
  if (typeof opts.blackId !== 'string' || typeof opts.whiteId !== 'string') throw badRequest('Missing players.');
  if (opts.blackId === opts.whiteId) throw badRequest('You cannot play against yourself.');
  const timeControl = checkTimeControl(opts.timeControl);
  if (!timeControl) throw badRequest('Invalid time control.');
  if (!SOURCES.includes(opts.source)) throw badRequest('Invalid game source.');

  const [black, white] = await Promise.all([findUserById(opts.blackId), findUserById(opts.whiteId)]);
  if (!black || !white) throw notFound('Player not found.');
  if (timeControl.kind === 'correspondence' && (black.is_guest || white.is_guest)) {
    throw badRequest('Correspondence games require an account.');
  }
  // Rated needs two registered players (bots count); bot-vs-bot showcase games are always casual.
  const rated = !!opts.rated && !black.is_guest && !white.is_guest && !(black.is_bot && white.is_bot) && opts.source !== 'house';

  const now = Date.now();
  const state: GameState = {
    id: newId(8),
    status: 'active',
    rated,
    source: opts.source,
    timeControl,
    blackId: black.id,
    whiteId: white.id,
    blackRating: Math.round(black.rating),
    whiteRating: Math.round(white.rating),
    blackRatingDiff: null,
    whiteRatingDiff: null,
    moves: [],
    moveTimes: [],
    clock: timeControl.kind === 'realtime' ? { black: timeControl.initial * 1000, white: timeControl.initial * 1000 } : null,
    clockRunning: null,
    clockAt: now,
    deadline: null,
    firstMoveDeadline: null,
    turnStartedAt: now,
    winner: null,
    endReason: null,
    drawOffer: null,
    takebackOffer: null,
    rematchOffer: null,
    rematchOf: typeof opts.rematchOf === 'string' ? opts.rematchOf : null,
    rematchId: null,
    createdAt: now,
    lastMoveAt: null,
    endedAt: null,
  };
  startTurn(state, now);
  await insertGame(state);

  const players: Players = { black: toPublicUser(black), white: toPublicUser(white) };
  const game = registerLive(state, [initialPosition()], players);
  const view = liveView(game, now);

  emitToUser(black.id, 'user:gameStart', { gameId: state.id, opponent: players.white, timeControl, source: state.source });
  emitToUser(white.id, 'user:gameStart', { gameId: state.id, opponent: players.black, timeControl, source: state.source });
  notifyGameStarted(state, players);
  bus.emit('game:started', view);
  return view;
}
