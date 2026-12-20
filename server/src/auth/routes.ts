import { Router } from 'express';
import type { SessionResponse } from '@gir/shared';
import { db } from '../db';
import { conflict, HttpError, route, str, unauthorized } from '../lib/http';
import { disconnectSessions } from '../realtime/io';
import { RateLimiter } from '../social/rateLimit';
import { createGuestUser, findUserByUsername, isUniqueViolation, toMe, type UserRow } from '../users/repo';
import { openAccount } from './accounts';
import { spendIpAllowance } from './limits';
import { oauthRoutes } from './oauth/routes';
import { hashPassword, verifyPassword } from './password';
import { createSession, destroySession } from './session';
import { validateNewPassword, validateNewUsername } from './validation';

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
  /** Count one new account (password or Google/Apple) for the request's IP. */
  const spendRegistration = (ip: string | undefined) =>
    spendIpAllowance(registrations, ip, 'Too many sign-ups from your network. Try again later.');

  /** Current session user; creates a guest (and its session cookie) on first visit. */
  r.get(
    '/session',
    route(async (req, res): Promise<SessionResponse> => {
      if (req.user) return { user: toMe(req.user) };
      spendIpAllowance(newGuests, req.ip, 'Too many new visitors from your network. Try again later.');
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
      spendRegistration(req.ip);
      const hash = await hashPassword(password);

      let opened: { user: UserRow; upgraded: boolean };
      try {
        // A guest is upgraded in place so its games stay attached to the new account.
        opened = await openAccount(db, req.user, username, hash);
      } catch (err) {
        // Someone registered the same name between the check above and now.
        if (isUniqueViolation(err)) throw conflict('That username is taken.');
        throw err;
      }
      if (!opened.upgraded) {
        if (req.user) await destroySession(req, res);
        await createSession(res, opened.user.id);
      }
      return { user: toMe(opened.user) };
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

  oauthRoutes(r, { spendRegistration });
  return r;
}
