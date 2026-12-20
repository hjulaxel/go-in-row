import { Router } from 'express';
import { PASSWORD_MIN_LENGTH, USERNAME_RE, type SessionResponse } from '@gir/shared';
import { db } from '../db';
import { badRequest, conflict, HttpError, route, str, unauthorized } from '../lib/http';
import { createGuestUser, createUser, findUserByUsername, toMe, type UserRow } from '../users/repo';
import { hashPassword, verifyPassword } from './password';
import { createSession, destroySession } from './session';

const RESERVED = /^(guest|anon|admin|bot|system|moderator)/i;

// Tiny in-memory brute-force guard: 10 failed logins per IP per 10 minutes.
const failures = new Map<string, { count: number; resetAt: number }>();
function checkThrottle(ip: string): void {
  const f = failures.get(ip);
  if (f && f.resetAt > Date.now() && f.count >= 10) throw new HttpError(429, 'Too many attempts. Try again in a few minutes.');
}
function recordFailure(ip: string): void {
  const f = failures.get(ip);
  if (!f || f.resetAt < Date.now()) failures.set(ip, { count: 1, resetAt: Date.now() + 600_000 });
  else f.count++;
}

export function validateNewUsername(username: string): void {
  if (!USERNAME_RE.test(username)) {
    throw badRequest('Usernames are 3–20 characters: letters, digits, "_" or "-", starting with a letter or digit.');
  }
  if (RESERVED.test(username)) throw badRequest('That username is reserved.');
}

export function validateNewPassword(password: string): void {
  if (password.length < PASSWORD_MIN_LENGTH) throw badRequest(`Passwords need at least ${PASSWORD_MIN_LENGTH} characters.`);
  if (password.length > 200) throw badRequest('That password is too long.');
}

export function authRouter(): Router {
  const r = Router();

  /** Current session user; creates a guest (and its session cookie) on first visit. */
  r.get(
    '/session',
    route(async (req, res): Promise<SessionResponse> => {
      if (req.user) return { user: toMe(req.user) };
      const guest = await createGuestUser();
      await createSession(res, guest.id);
      return { user: toMe(guest) };
    }),
  );

  r.post(
    '/auth/register',
    route(async (req, res): Promise<SessionResponse> => {
      const username = str(req.body, 'username', { max: 40 }).trim();
      const password = str(req.body, 'password', { max: 300 });
      validateNewUsername(username);
      validateNewPassword(password);
      if (await findUserByUsername(username)) throw conflict('That username is taken.');
      const hash = await hashPassword(password);

      let user: UserRow;
      if (req.user?.is_guest) {
        // Upgrade the guest in place so its games stay attached to the new account.
        const updated = await db.one<UserRow>(
          `UPDATE users SET username = $2, username_lower = $3, password_hash = $4, is_guest = FALSE,
             rating = 1500, rating_rd = 350, rating_vol = 0.06
           WHERE id = $1 RETURNING *`,
          [req.user.id, username, username.toLowerCase(), hash],
        );
        user = updated!;
      } else {
        if (req.user) await destroySession(req, res);
        user = await createUser({ username, passwordHash: hash });
        await createSession(res, user.id);
      }
      return { user: toMe(user) };
    }),
  );

  r.post(
    '/auth/login',
    route(async (req, res): Promise<SessionResponse> => {
      const ip = req.ip ?? 'unknown';
      checkThrottle(ip);
      const username = str(req.body, 'username', { max: 40 }).trim();
      const password = str(req.body, 'password', { max: 300 });
      const user = await findUserByUsername(username);
      if (!user || user.is_guest || user.is_bot || !(await verifyPassword(password, user.password_hash))) {
        recordFailure(ip);
        throw unauthorized('Wrong username or password.');
      }
      if (req.user) await destroySession(req, res);
      await createSession(res, user.id);
      return { user: toMe(user) };
    }),
  );

  /** Ends the session. The client then calls GET /api/session to get a fresh guest. */
  r.post(
    '/auth/logout',
    route(async (req, res) => {
      await destroySession(req, res);
      return { ok: true };
    }),
  );

  return r;
}
