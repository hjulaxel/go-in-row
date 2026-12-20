/**
 * The signed-in player's own settings:
 *
 *   PATCH /api/me/preferences  PreferencesPatch      → SessionResponse  (guests too)
 *   PATCH /api/me/profile      ProfilePatch          → UserProfile      (account)
 *   POST  /api/me/password     ChangePasswordRequest → { ok }           (account)
 *
 * Changing the password signs out every other session of the account and
 * closes their sockets.
 */
import { Router } from 'express';
import type { SessionResponse, UserProfile } from '@gir/shared';
import { verifyPassword, hashPassword } from '../auth/password';
import { validateNewPassword } from '../auth/validation';
import { requireAccount, requireUser } from '../auth/session';
import { db } from '../db';
import { badRequest, HttpError, route, str } from '../lib/http';
import { disconnectSessions } from '../realtime/io';
import { toMe, type UserRow } from '../users/repo';
import { buildProfile } from './players';
import { RateLimiter } from './rateLimit';
import { normalizeBio, parsePreferencesPatch } from './validation';

/** Wrong current-password attempts per account per window. */
const passwordFailures = new RateLimiter(5, 10 * 60_000);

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
    route(async (req) => {
      const user = requireAccount(req);
      const currentPassword = str(req.body, 'currentPassword', { max: 300 });
      const newPassword = str(req.body, 'newPassword', { max: 300 });
      if (passwordFailures.isLimited(user.id)) throw new HttpError(429, 'Too many attempts. Try again in a few minutes.');
      if (!user.password_hash) throw badRequest('Your account has no password: you sign in with Google or Apple.');
      if (!(await verifyPassword(currentPassword, user.password_hash))) {
        passwordFailures.hit(user.id);
        throw badRequest('Your current password is not correct.');
      }
      passwordFailures.reset(user.id);
      validateNewPassword(newPassword);
      if (newPassword === currentPassword) throw badRequest('Choose a new password that differs from the current one.');
      const hash = await hashPassword(newPassword);
      const signedOut = await db.tx(async (q) => {
        await q.query('UPDATE users SET password_hash = $2 WHERE id = $1', [user.id, hash]);
        // Sign out everywhere else; this browser stays signed in.
        return q.query<{ id: string }>('DELETE FROM sessions WHERE user_id = $1 AND id <> $2 RETURNING id', [user.id, req.sessionId ?? '']);
      });
      disconnectSessions(signedOut.map((s) => s.id));
      return { ok: true };
    }),
  );

  return r;
}

/** Reset in-memory state (tests / shutdown). */
export function resetPasswordLimits(): void {
  passwordFailures.clear();
}
