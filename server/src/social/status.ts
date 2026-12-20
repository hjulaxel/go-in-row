/**
 * Live status of a player: online (house bots always are) and the live game
 * they are playing right now.
 */
import { currentLiveGameId } from '../games/service';
import { isOnline } from '../realtime/io';

/** Online = has an open socket; house bots never have one but are always available. */
export function isUserOnline(user: { id: string; is_bot: boolean }): boolean {
  return user.is_bot || isOnline(user.id);
}

/**
 * The active realtime/unlimited game `userId` is playing, if any. Guarded so a
 * failure in the games module degrades to "not playing" instead of failing a
 * profile or friends request.
 */
export function liveGameIdOf(userId: string): string | null {
  try {
    return currentLiveGameId(userId) ?? null;
  } catch (err) {
    console.error('[social] currentLiveGameId failed', err);
    return null;
  }
}
