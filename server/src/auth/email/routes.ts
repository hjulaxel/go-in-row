/**
 * Optional recovery e-mail (docs/ARCHITECTURE.md, "Recovery e-mail"):
 *
 *   PUT    /auth/email                     send a link to confirm an address (needs "Confirm it's you")
 *   DELETE /auth/email                     remove it (same)
 *   POST   /auth/email/verify              the link in that mail: the address is now the recovery e-mail
 *   POST   /auth/password-reset/request    "Forgot password?": a link to every account with that address
 *   POST   /auth/password-reset/check      which account a reset link is for
 *   POST   /auth/password-reset            the new password; signs out every device, signs this one in
 *
 * Links carry a random token after "#" (never sent to the server by the
 * browser, so not in logs or Referer headers); the page posts it here. Only
 * its SHA-256 is stored, and each works once.
 */
import type { Request, Router } from 'express';
import {
  EMAIL_MAX_LENGTH,
  NEW_PROVIDER_HOURS,
  type PasswordResetCheckResponse,
  type SessionResponse,
  type SignInMethods,
  type VerifyEmailResponse,
} from '@gir/shared';
import { db } from '../../db';
import { conflict, HttpError, notFound, route, str } from '../../lib/http';
import { newToken } from '../../lib/ids';
import { sendMail } from '../../mail/mailer';
import { disconnectSessionsAfter } from '../../realtime/io';
import { RateLimiter } from '../../social/rateLimit';
import { findUserById, toMe } from '../../users/repo';
import { spendIpAllowance } from '../limits';
import { signInMethods } from '../oauth/routes';
import { hashPassword } from '../password';
import { createSession, destroySession, requireAccount, requireRecentVerification } from '../session';
import { validateNewPassword } from '../validation';
import { changedNotice, resetMessage, resetNotYetMessage } from './messages';
import { emailCanReset, emailReady, parseEmail, sendVerifyLink, sha256, siteOrigin } from './store';

/** How long a reset link works. */
const RESET_MINUTES = 60;
/** At most this many accounts get a reset link for one address. */
const MAX_ACCOUNTS_PER_ADDRESS = 5;

export const EMAIL_LIMITS = {
  /** "Forgot password?" requests per address (IPv6: /64) per hour. */
  resetRequestsPerIpPerHour: 10,
  /** Reset mails to one address per hour (more requests are answered the same, but send nothing). */
  resetMailsPerAddressPerHour: 3,
  /** Links opened (confirm, check, reset) per address per 10 minutes. */
  linksPerIpPer10Min: 30,
  /** New addresses per account per hour (each sends a mail). */
  changesPerAccountPerHour: 5,
} as const;

const EXPIRED = 'That link has expired or was already used.';

/** Where links point, or 404 when this server can't send e-mail. */
function readyOrigin(req: Request): string {
  const origin = emailReady() ? siteOrigin(req) : null;
  if (!origin) throw notFound('E-mail isn’t set up on this server.');
  return origin;
}

export function emailRoutes(r: Router): void {
  const resetRequests = new RateLimiter(EMAIL_LIMITS.resetRequestsPerIpPerHour, 3600_000);
  const resetMails = new RateLimiter(EMAIL_LIMITS.resetMailsPerAddressPerHour, 3600_000);
  const links = new RateLimiter(EMAIL_LIMITS.linksPerIpPer10Min, 10 * 60_000);
  const changes = new RateLimiter(EMAIL_LIMITS.changesPerAccountPerHour, 3600_000);
  const spendLink = (req: Request) => spendIpAllowance(links, req.ip, 'Too many attempts. Try again in a few minutes.');

  r.put(
    '/auth/email',
    route(async (req): Promise<SignInMethods> => {
      const user = requireAccount(req);
      const { email, lower } = parseEmail(str(req.body, 'email', { max: EMAIL_MAX_LENGTH + 50 }));
      const origin = readyOrigin(req);
      // It changes how the account can be recovered, like connecting Google or Apple.
      await requireRecentVerification(req);
      const current = await db.one<{ email_lower: string | null }>('SELECT email_lower FROM users WHERE id = $1', [user.id]);
      if (current?.email_lower === lower) {
        // Already the recovery e-mail: only a change waiting for its link is dropped.
        await db.query(`DELETE FROM email_tokens WHERE user_id = $1 AND kind = 'verify'`, [user.id]);
        return signInMethods(req);
      }
      if (!changes.take(user.id)) throw new HttpError(429, 'You just did that. Try again in a little while.');
      if (!(await sendVerifyLink(user, email, { fromSignup: false, origin }))) {
        throw new HttpError(503, 'Couldn’t send the e-mail just now. Try again later.');
      }
      return signInMethods(req);
    }),
  );

  r.delete(
    '/auth/email',
    route(async (req): Promise<SignInMethods> => {
      const user = requireAccount(req);
      await requireRecentVerification(req);
      const old = await db.tx(async (q) => {
        const row = await q.one<{ email: string | null }>('SELECT email FROM users WHERE id = $1 FOR NO KEY UPDATE', [user.id]);
        await q.query(
          'UPDATE users SET email = NULL, email_lower = NULL, email_confirmed_at = NULL, email_from_signup = FALSE WHERE id = $1',
          [user.id],
        );
        await q.query('DELETE FROM email_tokens WHERE user_id = $1', [user.id]);
        return row?.email ?? null;
      });
      const origin = siteOrigin(req);
      if (old && origin) void sendMail(changedNotice({ to: old, username: user.username, newAddress: null, origin }));
      return signInMethods(req);
    }),
  );

  /** Signed in or not (the link may be opened on another device). */
  r.post(
    '/auth/email/verify',
    route(async (req): Promise<VerifyEmailResponse> => {
      const token = str(req.body, 'token', { max: 100 });
      spendLink(req);
      const done = await db.tx(async (q) => {
        const t = await q.one<{ user_id: string; email: string; from_signup: boolean }>(
          `DELETE FROM email_tokens WHERE id = $1 AND kind = 'verify' AND expires_at > now()
           RETURNING user_id, email, from_signup`,
          [sha256(token)],
        );
        if (!t) return null;
        const user = await q.one<{ username: string; email: string | null }>(
          'SELECT username, email FROM users WHERE id = $1 AND NOT is_guest AND NOT is_bot FOR NO KEY UPDATE',
          [t.user_id],
        );
        if (!user) return null;
        await q.query(
          'UPDATE users SET email = $2, email_lower = $3, email_confirmed_at = now(), email_from_signup = $4 WHERE id = $1',
          [t.user_id, t.email, t.email.toLowerCase(), t.from_signup],
        );
        // Reset links sent to the address before stop working.
        await q.query(`DELETE FROM email_tokens WHERE user_id = $1 AND kind = 'reset'`, [t.user_id]);
        return { username: user.username, email: t.email, old: user.email };
      });
      if (!done) throw new HttpError(410, EXPIRED);
      // The address it replaces hears about it (someone else may have changed it).
      const origin = siteOrigin(req);
      if (done.old && done.old.toLowerCase() !== done.email.toLowerCase() && origin) {
        void sendMail(changedNotice({ to: done.old, username: done.username, newAddress: done.email, origin }));
      }
      return { username: done.username, email: done.email };
    }),
  );

  /** Reset links (or, for an address added less than a day ago, a note saying when) to each account with `lower`. */
  async function sendResetLinks(lower: string, origin: string): Promise<void> {
    if (!resetMails.take(lower)) return;
    const accounts = await db.query<{ id: string; username: string; email: string; can_reset: boolean; reset_from: Date }>(
      `SELECT u.id, u.username, u.email, ${emailCanReset('u')} AS can_reset,
         u.email_confirmed_at + make_interval(hours => ${NEW_PROVIDER_HOURS}) AS reset_from
       FROM users u
       WHERE u.email_lower = $1 AND NOT u.is_guest AND NOT u.is_bot
       ORDER BY u.created_at LIMIT ${MAX_ACCOUNTS_PER_ADDRESS}`,
      [lower],
    );
    for (const a of accounts) {
      if (!a.can_reset) {
        await sendMail(resetNotYetMessage({ to: a.email, username: a.username, from: a.reset_from, origin }));
        continue;
      }
      const token = newToken();
      await db.query(
        `INSERT INTO email_tokens (id, user_id, kind, email, expires_at)
         VALUES ($1, $2, 'reset', $3, now() + make_interval(mins => $4))`,
        [sha256(token), a.id, a.email, RESET_MINUTES],
      );
      const sent = await sendMail(resetMessage({ to: a.email, username: a.username, link: `${origin}/reset-password#${token}`, origin }));
      if (!sent) await db.query('DELETE FROM email_tokens WHERE id = $1', [sha256(token)]);
    }
  }

  r.post(
    '/auth/password-reset/request',
    route(async (req) => {
      const origin = readyOrigin(req);
      const { lower } = parseEmail(str(req.body, 'email', { max: EMAIL_MAX_LENGTH + 50 }));
      spendIpAllowance(resetRequests, req.ip, 'Too many requests from your network. Try again later.');
      // In the background: the answer is the same, and as quick, whether or not an account has the address.
      void sendResetLinks(lower, origin).catch((err) => console.error('[auth] reset links failed:', err));
      return { ok: true };
    }),
  );

  r.post(
    '/auth/password-reset/check',
    route(async (req): Promise<PasswordResetCheckResponse> => {
      const token = str(req.body, 'token', { max: 100 });
      spendLink(req);
      const row = await db.one<{ username: string }>(
        `SELECT u.username FROM email_tokens t JOIN users u ON u.id = t.user_id
         WHERE t.id = $1 AND t.kind = 'reset' AND t.expires_at > now()
           AND u.email_lower = lower(t.email) AND NOT u.is_guest AND NOT u.is_bot AND ${emailCanReset('u')}`,
        [sha256(token)],
      );
      if (!row) throw new HttpError(410, EXPIRED);
      return { username: row.username };
    }),
  );

  r.post(
    '/auth/password-reset',
    route(async (req, res): Promise<SessionResponse> => {
      const token = str(req.body, 'token', { max: 100 });
      const newPassword = str(req.body, 'newPassword', { max: 300 });
      validateNewPassword(newPassword);
      spendLink(req);
      const hash = await hashPassword(newPassword);
      // One transaction with the account locked, like a password change
      // (social/me.ts): the link is used up, and every session of the account
      // ends (a password sign-in racing it waits and ends here, or fails).
      const done = await db.tx(async (q) => {
        const t = await q.one<{ user_id: string; email: string }>(
          `DELETE FROM email_tokens WHERE id = $1 AND kind = 'reset' AND expires_at > now() RETURNING user_id, email`,
          [sha256(token)],
        );
        if (!t) return null;
        // Still the account's recovery e-mail (not removed or changed since the mail went out).
        const still = await q.one(
          `SELECT 1 FROM users u
           WHERE u.id = $1 AND NOT u.is_guest AND NOT u.is_bot AND u.email_lower = lower($2) AND ${emailCanReset('u')}
           FOR NO KEY UPDATE`,
          [t.user_id, t.email],
        );
        if (!still) return null;
        await q.query('UPDATE users SET password_hash = $2 WHERE id = $1', [t.user_id, hash]);
        await q.query(`DELETE FROM email_tokens WHERE user_id = $1 AND kind = 'reset'`, [t.user_id]);
        const ended = await q.query<{ id: string }>('DELETE FROM sessions WHERE user_id = $1 RETURNING id', [t.user_id]);
        return { userId: t.user_id, ended: ended.map((s) => s.id) };
      });
      if (!done) throw new HttpError(410, EXPIRED);
      // This browser's session (a guest, or another account) ends too; then it is signed in to the account.
      const previous = req.sessionId ? await destroySession(req, res) : null;
      if (!(await createSession(req, res, done.userId, { whilePasswordIs: hash }))) {
        throw conflict('Your password was changed again meanwhile. Sign in with the newest one.');
      }
      disconnectSessionsAfter(res, [...done.ended, previous]);
      const user = await findUserById(done.userId);
      if (!user) throw new HttpError(410, EXPIRED);
      return { user: toMe(user) };
    }),
  );
}
