/**
 * Friend presence: tells a player's online friends when that player comes
 * online, goes offline, or starts / finishes a live game ('friends:presence').
 *
 * Also keeps `users.last_seen_at` accurate (profiles show "last seen") and
 * marks a correspondence player's "your turn" notification as read once they
 * have moved in that game.
 */
import type { GameView, PresencePayload } from '@gir/shared';
import { db } from '../db';
import { bus } from '../lib/bus';
import { clearYourTurn } from '../notifications/service';
import { emitToUser, isOnline } from '../realtime/io';
import { acceptedFriendIds } from './friends';
import { liveGameIdOf } from './status';

async function broadcastToFriends(payload: PresencePayload): Promise<void> {
  const friendIds = await acceptedFriendIds(payload.userId);
  for (const friendId of friendIds) {
    if (isOnline(friendId)) emitToUser(friendId, 'friends:presence', payload);
  }
}

async function onPresenceChanged(userId: string, online: boolean): Promise<void> {
  await db.query('UPDATE users SET last_seen_at = now() WHERE id = $1', [userId]);
  await broadcastToFriends({ userId, online, playingGameId: online ? liveGameIdOf(userId) : null });
}

/** A live game started or ended: both human players' friends see the new "playing" state. */
async function onLiveGameChanged(game: GameView, started: boolean): Promise<void> {
  if (game.timeControl.kind === 'correspondence') return;
  for (const player of [game.black, game.white]) {
    const { user } = player;
    if (user.isGuest || user.isBot) continue;
    let playingGameId = liveGameIdOf(user.id);
    if (started && !playingGameId && game.status === 'active') playingGameId = game.id;
    if (!started && playingGameId === game.id) playingGameId = null;
    await broadcastToFriends({ userId: user.id, online: isOnline(user.id), playingGameId });
  }
}

/** The player who just moved in a correspondence game no longer needs their "your turn" reminder. */
async function onGameUpdated(game: GameView): Promise<void> {
  if (game.timeControl.kind !== 'correspondence' || game.status !== 'active' || !game.moves.length) return;
  const mover = game.toMove === 'black' ? game.white.user : game.black.user;
  if (mover.isGuest || mover.isBot) return;
  await clearYourTurn(mover.id, game.id);
}

const logFailure = (what: string) => (err: unknown) => console.error(`[social] ${what} failed`, err);

/** Subscribe to the bus. Returns the unsubscribe function. */
export function startFriendPresence(): () => void {
  const offs = [
    bus.on('presence:changed', ({ userId, online }) => {
      onPresenceChanged(userId, online).catch(logFailure('presence update'));
    }),
    bus.on('game:started', (game) => {
      onLiveGameChanged(game, true).catch(logFailure('game start presence'));
    }),
    bus.on('game:ended', (game) => {
      onLiveGameChanged(game, false).catch(logFailure('game end presence'));
    }),
    bus.on('game:updated', (game) => {
      onGameUpdated(game).catch(logFailure('your-turn cleanup'));
    }),
  ];
  return () => offs.forEach((off) => off());
}
