/** Where a notification leads and how it is titled — shared by the bell and the toasts. */
import type { AppNotification, NotificationKind, PublicUser } from '@gir/shared';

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
