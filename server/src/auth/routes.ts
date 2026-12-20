import { Router } from 'express';
import { PASSWORD_MIN_LENGTH, USERNAME_RE, type SessionResponse } from '@gir/shared';
import { db } from '../db';
import { badRequest, conflict, HttpError, route, str, unauthorized } from '../lib/http';
import { disconnectSessions } from '../realtime/io';
import { RateLimiter } from '../social/rateLimit';
import { createGuestUser, createUser, findUserByUsername, isUniqueViolation, toMe, type UserRow } from '../users/repo';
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

/** Requests from this machine (development, tests) are not rate limited per IP. */
const isLocal = (ip: string) => ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';

/**
 * Per-IP allowances. Generous, because many people can share one address
 * (a school, a mobile carrier); they only stop scripts from filling the
 * users table with guests or burning CPU on password hashing.
 */
export const AUTH_IP_LIMITS = {
  guestsPerHour: 300,
  registrationsPerHour: 30,
} as const;

export function authRouter(): Router {
  const r = Router();
  const newGuests = new RateLimiter(AUTH_IP_LIMITS.guestsPerHour, 3600_000);
  const registrations = new RateLimiter(AUTH_IP_LIMITS.registrationsPerHour, 3600_000);
  /** Count one use of `limiter` for the request's IP; 429 once it is used up. */
  const spend = (limiter: RateLimiter, ip: string | undefined, message: string) => {
    if (!ip || isLocal(ip)) return;
    if (limiter.isLimited(ip)) throw new HttpError(429, message);
    limiter.hit(ip);
  };

  /** Current session user; creates a guest (and its session cookie) on first visit. */
  r.get(
    '/session',
    route(async (req, res): Promise<SessionResponse> => {
      if (req.user) return { user: toMe(req.user) };
      spend(newGuests, req.ip, 'Too many new visitors from your network. Try again later.');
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
      spend(registrations, req.ip, 'Too many sign-ups from your network. Try again later.');
      const hash = await hashPassword(password);

      let user: UserRow;
      try {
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
          user = await createUser({ username, passwordHash: hash });
          if (req.user) await destroySession(req, res);
          await createSession(res, user.id);
        }
      } catch (err) {
        // Someone registered the same name between the check above and now.
        if (isUniqueViolation(err)) throw conflict('That username is taken.');
        throw err;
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

  /**
   * Ends the session and closes its sockets. The client then calls
   * GET /api/session to get a fresh guest and reconnects.
   */
  r.post(
    '/auth/logout',
    route(async (req, res) => {
      const sessionId = req.sessionId;
      await destroySession(req, res);
      if (sessionId) disconnectSessions([sessionId]);
      return { ok: true };
    }),
  );

  return r;
}
