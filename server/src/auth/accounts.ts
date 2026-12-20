/**
 * Opening an account, shared by password sign-up (POST /api/auth/register)
 * and the first sign-in with Google or Apple (POST /api/auth/oauth/complete).
 */
import type { Queryable } from '../db';
import { createUser, type UserRow } from '../users/repo';

/**
 * Make an account named `username`. A guest is upgraded in place, so the
 * games it played stay with the new account; anyone else (no session, or
 * signed in to another account) gets a new user row. `upgraded` says whether
 * the current session already belongs to the account; when it is false the
 * caller signs the browser in to `user`.
 *
 * Throws a unique violation (see isUniqueViolation) when the name was taken
 * a moment ago.
 */
export async function openAccount(
  q: Queryable,
  current: UserRow | null,
  username: string,
  passwordHash: string | null,
): Promise<{ user: UserRow; upgraded: boolean }> {
  if (current?.is_guest) {
    const updated = await q.one<UserRow>(
      `UPDATE users SET username = $2, username_lower = $3, password_hash = $4, is_guest = FALSE,
         rating = 1500, rating_rd = 350, rating_vol = 0.06
       WHERE id = $1 AND is_guest RETURNING *`,
      [current.id, username, username.toLowerCase(), passwordHash],
    );
    if (updated) return { user: updated, upgraded: true };
  }
  return { user: await createUser({ username, passwordHash }, q), upgraded: false };
}
