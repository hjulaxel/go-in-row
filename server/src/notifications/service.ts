/**
 * Notifications — OWNED BY THE ACCOUNTS & SOCIAL AGENT. Other modules call
 * notify(); it stores the notification and pushes 'user:notification' to the
 * user's sockets. Keep this signature stable.
 */
import type { NotificationKind } from '@gir/shared';

export interface NotifyInput {
  kind: NotificationKind;
  /** Ready-to-display sentence. */
  text: string;
  actorId?: string | null;
  gameId?: string | null;
  challengeId?: string | null;
}

export async function notify(_userId: string, _input: NotifyInput): Promise<void> {
  // Implemented by the accounts & social agent.
}
