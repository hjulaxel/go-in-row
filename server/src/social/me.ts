/**
 * The signed-in player's own settings:
 *
 *   PATCH /api/me/preferences  PreferencesPatch      → SessionResponse  (guests too)
 *   PATCH /api/me/profile      ProfilePatch          → UserProfile      (account)
 *   POST  /api/me/password     ChangePasswordRequest → { ok }           (account)
 *
 * Changing the password signs out every other session of the account and
 * closes their sockets. Without the current password (forgotten, or an
 * account made with Google/Apple that has none yet) it takes "Confirm it's
 * you" with a connected provider in the last few minutes (auth/session.ts).
 */
import { Router } from 'express';
import type { SessionResponse, UserProfile } from '@gir/shared';
import { checkAccountPassword, resetAccountPasswordLimits } from '../auth/limits';
import { hashPassword } from '../auth/password';
import { validateNewPassword } from '../auth/validation';
import { requireAccount, requireRecentVerification, requireUser, rotateSession } from '../auth/session';
import { db } from '../db';
import { badRequest, route, str } from '../lib/http';
import { disconnectSessionsAfter } from '../realtime/io';
import { toMe, type UserRow } from '../users/repo';
import { buildProfile } from './players';
import { normalizeBio, parsePreferencesPatch } from './validation';

export function meRouter(): Router {
  const r = Router();

  r.patch(
    '/me/preferences',
    route(async (req): Promise<SessionResponse> => {
      const user = requireUser(req);
      const patch = parsePreferencesPatch(req.body);
      if (!Object.keys(patch).length) return { user: toMe(user) };
      // Merge atomically in SQL so two quick toggles from different tabs can't overwrite each other.
      const updated = await db.one<UserRow>(
        `UPDATE users
         SET preferences = (CASE WHEN jsonb_typeof(preferences) = 'object' THEN preferences ELSE '{}'::jsonb END) || $2::jsonb
         WHERE id = $1 RETURNING *`,
        [user.id, JSON.stringify(patch)],
      );
      if (!updated) throw badRequest('Your session has ended. Reload the page.');
      req.user = updated;
      return { user: toMe(updated) };
    }),
  );

  r.patch(
    '/me/profile',
    route(async (req): Promise<UserProfile> => {
      let user = requireAccount(req);
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      if (body.bio !== undefined) {
        const bio = normalizeBio(body.bio);
        const updated = await db.one<UserRow>('UPDATE users SET bio = $2 WHERE id = $1 RETURNING *', [user.id, bio]);
        if (updated) user = req.user = updated;
      }
      return buildProfile(user, user);
    }),
  );

  r.post(
    '/me/password',
    route(async (req, res) => {
      const user = requireAccount(req);
      const currentPassword = str(req.body, 'currentPassword', { optional: true, max: 300 });
      const newPassword = str(req.body, 'newPassword', { max: 300 });
      if (!currentPassword) {
        // A new password without the old one: only right after confirming with Google or Apple.
        await requireRecentVerification(req, {
          providerOnly: true,
          message: 'To set a password without the current one, continue with Google or Apple first.',
        });
        validateNewPassword(newPassword);
      } else {
        if (!user.password_hash) throw badRequest('Your account has no password: you sign in with Google or Apple.');
        if (!(await checkAccountPassword(req, user.id, currentPassword, user.password_hash))) {
          throw badRequest('Your current password is not correct.');
        }
        validateNewPassword(newPassword);
        if (newPassword === currentPassword) throw badRequest('Choose a new password that differs from the current one.');
      }
      const hash = await hashPassword(newPassword);
      // In one transaction with the account locked: the password is still the
      // one checked (no lost update with a change racing this one), every other
      // session ends, copies of this browser's cookie included, and a password
      // sign-in racing it either waits and ends here or fails (createSession
      // whilePasswordIs).
      const ended = await rotateSession(req, res, user.id, {
        endOthers: true,
        keepConfirmation: true,
        whilePasswordIs: user.password_hash,
        alsoDo: async (q) => {
          await q.query('UPDATE users SET password_hash = $2 WHERE id = $1', [user.id, hash]);
        },
      });
      disconnectSessionsAfter(res, ended);
      return { ok: true };
    }),
  );

  return r;
}

/** Reset in-memory state (tests / shutdown). */
export function resetPasswordLimits(): void {
  resetAccountPasswordLimits();
}
