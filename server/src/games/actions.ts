/**
 * Game actions other than moves: resign, abort, draw and takeback offers,
 * rematches and claiming victory over an absent opponent.
 *
 * Offers are stored as the color that made them. Every offer and decline
 * leaves a short system line in the players' chat. A player may make each
 * kind of offer at most twice per position (rematch: three times per game),
 * so offer-withdraw loops can't flood the opponent's chat.
 */
import { opposite, type Ack, type Color, type GameAction } from '@gir/shared';
import { UserError } from '../lib/http';
import { postSystemMessage } from './chat';
import {
  asAck,
  broadcast,
  claimOf,
  commit,
  connectedOf,
  endGame,
  expireIfDue,
  getLive,
  isGameId,
  loadStored,
  onSweep,
  requireLive,
  withGameLock,
  type LiveGame,
} from './core';
import { createGame } from './create';
import { reserveForLiveGame } from './seating';
import { bothMoved, buildView, cloneState, colorName, colorOfUser, settleClock, startTurn, toMoveOf, type GameState, type Players } from './state';
import { saveGame } from './store';

type Result = { gameId?: string };

const ACTIONS: ReadonlySet<GameAction> = new Set<GameAction>([
  'resign',
  'abort',
  'drawOffer',
  'drawAccept',
  'drawDecline',
  'takebackOffer',
  'takebackAccept',
  'takebackDecline',
  'rematchOffer',
  'rematchAccept',
  'rematchDecline',
  'claimVictory',
]);
const REMATCH_ACTIONS: ReadonlySet<GameAction> = new Set<GameAction>(['rematchOffer', 'rematchAccept', 'rematchDecline']);

/* ---------------- offer allowance ---------------- */

type OfferKind = 'draw' | 'takeback' | 'rematch';
const OFFER_LIMITS: Record<OfferKind, { max: number; message: string }> = {
  draw: { max: 2, message: 'You have already offered a draw in this position.' },
  takeback: { max: 2, message: 'You have already asked for a takeback in this position.' },
  rematch: { max: 3, message: 'You have already offered a rematch.' },
};
/** Forget offer counts after this long (an ended game may get a few more rematch offers later). */
const OFFER_LOG_TTL_MS = 6 * 3600_000;
/** `${gameId}:${color}:${kind}` → offers made at `ply` (the position; an ended game keeps its ply). */
const offerLog = new Map<string, { ply: number; count: number; at: number }>();

/** Count a new offer, or refuse it when the player has made enough in this position. */
function spendOffer(gameId: string, color: Color, kind: OfferKind, ply: number, now = Date.now()): void {
  const key = `${gameId}:${color}:${kind}`;
  const entry = offerLog.get(key);
  if (entry && entry.ply === ply && now - entry.at < OFFER_LOG_TTL_MS) {
    if (entry.count >= OFFER_LIMITS[kind].max) throw new UserError(OFFER_LIMITS[kind].message);
    entry.count++;
    entry.at = now;
  } else {
    offerLog.set(key, { ply, count: 1, at: now });
  }
}

onSweep((now) => {
  for (const [key, e] of offerLog) if (now - e.at >= OFFER_LOG_TTL_MS) offerLog.delete(key);
});

/** Forget offer counts (shutdown / tests). */
export function resetOfferLimits(): void {
  offerLog.clear();
}

/** Resign, abort, offers, claim victory… rematchAccept returns the new game's id. */
export function performAction(gameId: string, userId: string, action: GameAction): Promise<Ack<Result>> {
  return asAck(async () => {
    if (!ACTIONS.has(action)) throw new UserError('Unknown action.');
    if (!isGameId(gameId)) throw new UserError('Game not found.');
    return withGameLock(gameId, () => (REMATCH_ACTIONS.has(action) ? rematchAction(gameId, userId, action) : liveAction(gameId, userId, action)));
  });
}

/* ------------------------------------------------------------------ */
/* During the game                                                     */
/* ------------------------------------------------------------------ */

async function liveAction(gameId: string, userId: string, action: GameAction): Promise<Result> {
  const game = await requireLive(gameId);
  const color = colorOfUser(game.state, userId);
  if (!color) throw new UserError('You are not playing in this game.');
  if (await expireIfDue(game)) throw new UserError('The game is over.');
  const s = game.state;
  const them = opposite(color);
  const say = (text: string) => postSystemMessage({ id: s.id, blackId: s.blackId, whiteId: s.whiteId, players: game.players }, text);

  switch (action) {
    case 'resign':
      // Before both players moved there is nothing to resign: the game is simply aborted.
      if (!bothMoved(s)) await endGame(game, null, 'aborted');
      else await endGame(game, them, 'resign');
      return {};

    case 'abort':
      if (bothMoved(s)) throw new UserError('Both players have moved, so the game can no longer be aborted. Resign instead.');
      await endGame(game, null, 'aborted');
      return {};

    case 'drawOffer':
      if (!bothMoved(s)) throw new UserError('You can offer a draw once both players have moved.');
      if (s.drawOffer === them) {
        await endGame(game, null, 'agreement');
        return {};
      }
      if (s.drawOffer === color) return {};
      spendOffer(s.id, color, 'draw', s.moves.length);
      await setOffers(game, { drawOffer: color });
      await say(`${colorName(color)} offers a draw`);
      return {};

    case 'drawAccept':
      if (s.drawOffer !== them) throw new UserError('There is no draw offer to accept.');
      await endGame(game, null, 'agreement');
      return {};

    case 'drawDecline':
      if (s.drawOffer === them) {
        await setOffers(game, { drawOffer: null });
        await say(`${colorName(color)} declines the draw`);
      } else if (s.drawOffer === color) {
        await setOffers(game, { drawOffer: null }); // withdraw own offer
      } else {
        throw new UserError('There is no draw offer to decline.');
      }
      return {};

    case 'takebackOffer': {
      const ownMoves = color === 'black' ? Math.ceil(s.moves.length / 2) : Math.floor(s.moves.length / 2);
      if (!ownMoves) throw new UserError('You have no move to take back.');
      if (s.takebackOffer === them) throw new UserError('Your opponent is already asking for a takeback.');
      if (s.takebackOffer === color) return {};
      spendOffer(s.id, color, 'takeback', s.moves.length);
      await setOffers(game, { takebackOffer: color });
      await say(`${colorName(color)} proposes a takeback`);
      return {};
    }

    case 'takebackAccept':
      if (s.takebackOffer !== them) throw new UserError('There is no takeback proposal to accept.');
      await takeBack(game, them);
      await say(`${colorName(color)} accepts the takeback`);
      return {};

    case 'takebackDecline':
      if (s.takebackOffer === them) {
        await setOffers(game, { takebackOffer: null });
        await say(`${colorName(color)} declines the takeback`);
      } else if (s.takebackOffer === color) {
        await setOffers(game, { takebackOffer: null });
      } else {
        throw new UserError('There is no takeback proposal to decline.');
      }
      return {};

    case 'claimVictory': {
      if (s.timeControl.kind === 'correspondence') throw new UserError('Victory cannot be claimed in correspondence games.');
      const claim = claimOf(game);
      if (!claim || claim.color !== color) throw new UserError('Your opponent is still connected.');
      const wait = claim.at - Date.now();
      if (wait > 0) throw new UserError(`You can claim victory in ${Math.ceil(wait / 1000)} seconds.`);
      if (bothMoved(s)) await endGame(game, color, 'abandoned');
      else await endGame(game, null, 'aborted');
      return {};
    }

    default:
      throw new UserError('Unknown action.');
  }
}

async function setOffers(game: LiveGame, patch: Partial<Pick<GameState, 'drawOffer' | 'takebackOffer'>>): Promise<void> {
  const next = cloneState(game.state);
  Object.assign(next, patch);
  await commit(game, next);
}

/**
 * Undo `proposer`'s last move: one ply if it is the last move, two if the
 * opponent already replied. Clocks are not restored; the clock that was
 * running is charged up to now (time limits were checked by the caller).
 */
async function takeBack(game: LiveGame, proposer: Color): Promise<void> {
  const s = game.state;
  const plies = toMoveOf(s) === proposer ? 2 : 1;
  if (plies > s.moves.length) throw new UserError('There is no move to take back.');
  const now = Date.now();
  const next = cloneState(s);
  settleClock(next, now);
  next.moves.splice(-plies);
  next.moveTimes.splice(-plies);
  next.takebackOffer = null;
  next.drawOffer = null;
  next.lastMoveAt = now;
  startTurn(next, now);
  await commit(game, next, game.positions.slice(0, next.moves.length + 1));
}

/* ------------------------------------------------------------------ */
/* After the game: rematch                                             */
/* ------------------------------------------------------------------ */

async function rematchAction(gameId: string, userId: string, action: GameAction): Promise<Result> {
  if (getLive(gameId)) throw new UserError('The game is still in progress.');
  const stored = await loadStored(gameId);
  if (!stored) throw new UserError('Game not found.');
  const { state: s, players } = stored;
  if (s.status === 'active') throw new UserError('The game is still in progress.'); // not restored yet
  const color = colorOfUser(s, userId);
  if (!color) throw new UserError('You are not playing in this game.');
  const them = opposite(color);
  const say = (text: string) => postSystemMessage({ id: s.id, blackId: s.blackId, whiteId: s.whiteId, players }, text);

  switch (action) {
    case 'rematchOffer':
      if (s.rematchId) throw new UserError('A rematch has already been created.');
      if (s.rematchOffer === them) return acceptRematch(s, players, color);
      if (s.rematchOffer === color) return {};
      spendOffer(s.id, color, 'rematch', s.moves.length);
      await saveStored(s, players, { rematchOffer: color });
      await say(`${colorName(color)} offers a rematch`);
      return {};

    case 'rematchAccept':
      if (s.rematchId) return { gameId: s.rematchId };
      if (s.rematchOffer !== them) throw new UserError('There is no rematch offer to accept.');
      return acceptRematch(s, players, color);

    case 'rematchDecline':
      if (s.rematchOffer === them) {
        await saveStored(s, players, { rematchOffer: null });
        await say(`${colorName(color)} declines the rematch`);
      } else if (s.rematchOffer === color) {
        await saveStored(s, players, { rematchOffer: null });
      } else {
        throw new UserError('There is no rematch offer to decline.');
      }
      return {};

    default:
      throw new UserError('Unknown action.');
  }
}

/**
 * New game with colors swapped, same time control and rated flag. A live
 * rematch needs both humans free (neither may have started another live
 * game since), and reserves them until it exists.
 */
async function acceptRematch(s: GameState, players: Players, acceptor: Color): Promise<Result> {
  const release =
    s.timeControl.kind === 'correspondence'
      ? () => undefined
      : reserveForLiveGame(
          (['black', 'white'] as const)
            .filter((c) => !players[c].isBot)
            .map((c) => ({
              userId: players[c].id,
              busy: () => new UserError(c === acceptor ? 'Finish your current game first.' : 'Your opponent is playing another game right now.'),
            })),
        );
  try {
    const view = await createGame({
      blackId: s.whiteId,
      whiteId: s.blackId,
      timeControl: s.timeControl,
      rated: s.rated,
      source: 'rematch',
      rematchOf: s.id,
    });
    await saveStored(s, players, { rematchOffer: null, rematchId: view.id });
    return { gameId: view.id };
  } finally {
    release();
  }
}

/** Persist a change to an ended game and broadcast it. */
async function saveStored(s: GameState, players: Players, patch: Partial<Pick<GameState, 'rematchOffer' | 'rematchId'>>): Promise<void> {
  const next = cloneState(s);
  Object.assign(next, patch);
  await saveGame(next);
  const now = Date.now();
  broadcast(buildView(next, players, { connected: connectedOf(next, players), claimVictory: null, now }), false);
}
