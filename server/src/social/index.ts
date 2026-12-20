/**
 * Accounts & social module — OWNED BY THE ACCOUNTS & SOCIAL AGENT.
 *
 * Mounts: /me (preferences, profile, password — "my games" lives in games/),
 * profiles, user search, leaderboard, friends and notifications. Starts the
 * friend-presence fan-out and the hourly housekeeping job.
 *
 *   me.ts            PATCH /me/preferences, PATCH /me/profile, POST /me/password
 *   avatars.ts       PUT/DELETE /me/avatar, GET /avatars/:id (profile pictures)
 *   players.ts       GET /users?search=, GET /users/:username, GET /leaderboard
 *   friends.ts       /friends, /friends/requests/…
 *   presence.ts      'friends:presence' + last-seen tracking (bus listeners)
 *   housekeeping.ts  expired sessions, stale guest accounts
 *   ../notifications notify(), GET /notifications, POST /notifications/read
 */
import type { Router } from 'express';
import { notificationsRouter } from '../notifications/routes';
import { avatarsRouter, resetAvatarLimits } from './avatars';
import { friendsRouter, resetFriendLimits } from './friends';
import { startHousekeeping, stopHousekeeping } from './housekeeping';
import { meRouter, resetPasswordLimits } from './me';
import { playersRouter } from './players';
import { startFriendPresence } from './presence';

let stopPresence: (() => void) | null = null;

export async function registerSocial(api: Router): Promise<void> {
  stopSocial();
  api.use(meRouter());
  api.use(avatarsRouter());
  api.use(playersRouter());
  api.use(friendsRouter());
  api.use(notificationsRouter());
  stopPresence = startFriendPresence();
  startHousekeeping();
}

/** Stop timers and bus listeners (tests / graceful shutdown). */
export function stopSocial(): void {
  stopPresence?.();
  stopPresence = null;
  stopHousekeeping();
  resetFriendLimits();
  resetPasswordLimits();
  resetAvatarLimits();
}
