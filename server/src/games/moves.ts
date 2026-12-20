/**
 * Playing a move: validation, Fischer clocks, move times, offers, game end
 * by five in a row / no legal moves, correspondence "your turn" notices.
 */
import { fromCoord, ILLEGAL_MESSAGES, opposite, play, toCoord, type Ack } from '@gir/shared';
import { UserError } from '../lib/http';
import { asAck, commit, displayName, expireIfDue, isGameId, requireLive, safeNotify, withGameLock } from './core';
import { applyEnd, cloneState, colorOfUser, settleClock, startTurn, toMoveOf } from './state';

/** Play a move as `userId`. `ply` must equal the number of moves already played. */
export function submitMove(gameId: string, userId: string, move: string, ply: number): Promise<Ack> {
  return asAck(async () => {
    if (typeof move !== 'string' || move.length > 4 || !Number.isInteger(ply)) throw new UserError('Invalid move.');
    if (!isGameId(gameId)) throw new UserError('Game not found.');
    return withGameLock(gameId, () => playMove(gameId, userId, move, ply));
  });
}

async function playMove(gameId: string, userId: string, move: string, ply: number): Promise<object> {
  const game = await requireLive(gameId);
  const s = game.state;
  const color = colorOfUser(s, userId);
  if (!color) throw new UserError('You are not playing in this game.');
  if (ply !== s.moves.length) throw new UserError('Out of sync — refresh');
  if (toMoveOf(s) !== color) throw new UserError('Not your turn.');
  const idx = fromCoord(move);
  if (idx === null) throw new UserError(ILLEGAL_MESSAGES.offBoard);
  const result = play(game.positions[game.positions.length - 1], idx);
  if (!result.ok) throw new UserError(ILLEGAL_MESSAGES[result.reason]);

  const now = Date.now();
  // A deadline may have passed a moment before its timer (or the sweeper) fired.
  if (await expireIfDue(game, now)) {
    throw new UserError(game.state.status === 'aborted' ? 'Too late: the game was aborted.' : 'Your time ran out.');
  }
  const next = cloneState(s);

  const spent = now - next.turnStartedAt;
  const clockWasRunning = next.clockRunning === color;
  settleClock(next, now);
  if (next.clock && clockWasRunning && next.timeControl.kind === 'realtime') {
    next.clock[color] += next.timeControl.increment * 1000;
  }
  next.moves.push(toCoord(idx));
  next.moveTimes.push(Math.max(0, spent));
  next.lastMoveAt = now;
  // A move answers the opponent's draw offer (declined) and any takeback proposal.
  if (next.drawOffer && next.drawOffer !== color) next.drawOffer = null;
  next.takebackOffer = null;
  startTurn(next, now);

  const outcome = result.position.outcome;
  if (outcome) applyEnd(next, outcome.winner, outcome.reason, now);
  await commit(game, next, [...game.positions, result.position]);

  if (!outcome && next.timeControl.kind === 'correspondence') {
    const opponent = game.players[opposite(color)];
    safeNotify(opponent, {
      kind: 'yourTurn',
      text: `Your turn against ${displayName(game.players[color])}`,
      actorId: userId,
      gameId,
    });
  }
  return {};
}
