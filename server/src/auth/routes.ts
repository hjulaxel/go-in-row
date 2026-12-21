import { Router } from 'express';
import { EMAIL_MAX_LENGTH, type SessionResponse } from '@gir/shared';
import { db } from '../db';
import { conflict, HttpError, route, str, unauthorized } from '../lib/http';
import { disconnectSessions, disconnectSessionsAfter } from '../realtime/io';
import { RateLimiter } from '../social/rateLimit';
import { createGuestUser, findUserByUsername, isUniqueViolation, toMe, type UserRow } from '../users/repo';
import { openAccount } from './accounts';
import { emailRoutes } from './email/routes';
import { emailReady, parseEmail, sendVerifyLink, siteOrigin } from './email/store';
import { ipKey, spendIpAllowance } from './limits';
import { forgetOAuthFlows, oauthRoutes } from './oauth/routes';
import { hashPassword, verifyPassword } from './password';
import { createSession, destroySession, justRotated, rotateSession } from './session';
import { validateNewPassword, validateNewUsername } from './validation';

/**
 * Brute-force guard: 10 wrong logins per IP per 10 minutes. Each attempt is
 * counted before the (slow) password check and given back when it was
 * right, so parallel guesses can't all slip past the limit.
 */
const loginAttempts = new RateLimiter(10, 10 * 60_000);

/** Tests. */
export function resetLoginLimits(): void {
  loginAttempts.clear();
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
      // A tab whose request crossed this browser's new token: it retries with the new cookie.
      if (justRotated(req)) throw conflict('Your session was just renewed. Try again.');
      spendIpAllowance(newGuests, req.ip, 'Too many new visitors from your network. Try again later.');
      const guest = await createGuestUser();
      await createSession(req, res, guest.id);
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
      // Optional recovery e-mail (only offered when the server can send e-mail).
      const rawEmail = str(req.body, 'email', { optional: true, max: EMAIL_MAX_LENGTH + 50 }).trim();
      const email = rawEmail && emailReady() ? parseEmail(rawEmail).email : null;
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
      if (opened.upgraded) {
        // The guest's session (perhaps copied) doesn't carry over: a new one.
        disconnectSessionsAfter(res, await rotateSession(req, res, opened.user.id, { endOthers: true, currentMayBeGone: true }));
      } else {
        if (req.user) disconnectSessionsAfter(res, [await destroySession(req, res)]);
        await createSession(req, res, opened.user.id);
      }
      // A link to confirm it, in the background: the account exists either way. Given at sign-up, it
      // can reset the password as soon as it's confirmed.
      const origin = email ? siteOrigin(req) : null;
      if (email && origin) {
        void sendVerifyLink(opened.user, email, { fromSignup: true, origin }).catch((err) =>
          console.error('[auth] sign-up e-mail link failed:', err),
        );
      }
      return { user: toMe(opened.user) };
    }),
  );

  r.post(
    '/auth/login',
    route(async (req, res): Promise<SessionResponse> => {
      const ip = ipKey(req.ip ?? 'unknown');
      const username = str(req.body, 'username', { max: 40 }).trim();
      const password = str(req.body, 'password', { max: 300 });
      if (!loginAttempts.take(ip)) throw new HttpError(429, 'Too many attempts. Try again in a few minutes.');
      const user = await findUserByUsername(username);
      if (!user || user.is_guest || user.is_bot || !user.password_hash || !(await verifyPassword(password, user.password_hash))) {
        throw unauthorized('Wrong username or password.');
      }
      loginAttempts.refund(ip);
      // The session here (another account's) ends, sockets included.
      if (req.user) disconnectSessionsAfter(res, [await destroySession(req, res)]);
      // Not if the password changed while it was being checked (that signs everyone out).
      if (!(await createSession(req, res, user.id, { whilePasswordIs: user.password_hash }))) throw unauthorized('Wrong username or password.');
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
      // A Google/Apple sign-up left unfinished in this browser goes too.
      await forgetOAuthFlows(req, res);
      await destroySession(req, res);
      if (sessionId) disconnectSessions([sessionId]);
      return { ok: true };
    }),
  );

  oauthRoutes(r, { spendRegistration });
  emailRoutes(r);
  return r;
}
