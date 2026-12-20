/** Where a notification leads and how it is titled — shared by the bell and the toasts. */
import type { AppNotification, GameStartPayload, NotificationKind, PublicUser } from '@gir/shared';

export const NOTIFICATION_TITLES: Record<NotificationKind, string> = {
  friendRequest: 'Friend request',
  friendAccepted: 'New friend',
  challenge: 'Challenge',
  challengeDeclined: 'Challenge declined',
  gameStarted: 'Game started',
  yourTurn: 'Your turn',
  gameOver: 'Game over',
};

/** In-app path a notification opens, or null when there is nothing to open. */
export function notificationTarget(n: AppNotification): string | null {
  switch (n.kind) {
    case 'friendRequest':
      return '/friends';
    case 'friendAccepted':
      return n.actor && !n.actor.isGuest ? `/@/${n.actor.username}` : '/friends';
    case 'challenge':
    case 'challengeDeclined':
      return n.challengeId ? `/challenge/${n.challengeId}` : n.gameId ? `/game/${n.gameId}` : null;
    default:
      return n.gameId ? `/game/${n.gameId}` : null;
  }
}

/** "alice", "Anonymous", "Kestrel (bot)" — for plain-text places like desktop notifications. */
export function plainName(u: PublicUser | null | undefined): string {
  if (!u) return 'Someone';
  if (u.isGuest) return 'Anonymous';
  return u.isBot ? `${u.username} (bot)` : u.username;
}

/**
 * How the global listener presents an incoming notification:
 *  - kinds with a dedicated listener (challenges, game starts) are left to it;
 *  - no toast or sound for a turn or result of the game the user is looking
 *    at (the game page shows it), but when the tab is hidden the desktop
 *    notification and the blinking title still go out: a correspondence
 *    player with the game open in a background tab must hear about their turn.
 */
export function notificationAlerts(
  n: Pick<AppNotification, 'kind' | 'gameId'>,
  ctx: { path: string; hidden: boolean },
): { toast: boolean; desktop: boolean; flash: string | null } {
  if (n.kind === 'challenge' || n.kind === 'challengeDeclined' || n.kind === 'gameStarted') return { toast: false, desktop: false, flash: null };
  const viewingGame = !!n.gameId && ctx.path === `/game/${n.gameId}`;
  return {
    toast: !(viewingGame && (n.kind === 'yourTurn' || n.kind === 'gameOver')),
    desktop: ctx.hidden,
    flash: ctx.hidden && n.kind === 'yourTurn' ? 'Your turn' : null,
  };
}

/**
 * Toast title for a game that starts without the user starting it here, or
 * null when the page change says it all (games the user started, rematches,
 * computer games). A correspondence game that does not open by itself gets
 * the "has started" toast with an Open button.
 */
export function gameStartToastTitle(p: Pick<GameStartPayload, 'opponent' | 'source'>, ctx: { own: boolean; opensDirectly: boolean }): string | null {
  if (ctx.own) return null;
  if (!ctx.opensDirectly) return 'Your correspondence game has started';
  if (p.source === 'lobby') return `${plainName(p.opponent)} joined your game`;
  if (p.source === 'challenge') return `${plainName(p.opponent)} accepted your challenge`;
  return null;
}

/** The challenge id of a /challenge/<id> path, or null. */
export function challengeIdOfPath(path: string): string | null {
  const m = /^\/challenge\/([^/]+)\/?$/.exec(path);
  if (!m) return null;
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return m[1];
  }
}
