/**
 * One real-time/unlimited game at a time per person: who is playing a live
 * game, and reservations that keep simultaneous accepts from seating one
 * person in two live games. Re-exported by service.ts.
 */
import { liveGames, type LiveGame } from './core';
import { colorOfUser, lastActivity } from './state';

const isLiveKind = (g: LiveGame) => g.state.timeControl.kind !== 'correspondence';
const byRecentActivity = (a: LiveGame, b: LiveGame) => lastActivity(b.state) - lastActivity(a.state);

/** Id of the active realtime/unlimited game `userId` is playing, if any. */
export function currentLiveGameId(userId: string): string | null {
  const mine = liveGames()
    .filter((g) => isLiveKind(g) && colorOfUser(g.state, userId))
    .sort(byRecentActivity);
  return mine[0]?.state.id ?? null;
}

/** Humans being seated in a new real-time/unlimited game right now (between the checks and createGame). */
const seating = new Set<string>();

/**
 * Reserve players for a new real-time/unlimited game, so that two accepts
 * at the same moment (a seek, a challenge, the computer, a rematch) can't
 * put one person into two live games. Synchronously checks that nobody is
 * playing a live game or being seated in one, then marks them; throws the
 * `busy()` error of the first one who is. Call the returned release() once
 * the game exists (or creating it failed). Only list humans: house bots may
 * play several games at once.
 */
export function reserveForLiveGame(claims: { userId: string; busy: () => Error }[]): () => void {
  for (const c of claims) if (seating.has(c.userId) || currentLiveGameId(c.userId)) throw c.busy();
  for (const c of claims) seating.add(c.userId);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    for (const c of claims) seating.delete(c.userId);
  };
}
