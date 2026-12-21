/**
 * Recovery e-mail storage (migration 007): the confirmed address on the
 * account (users.email…) and the links sent by e-mail (email_tokens). The
 * routes are in ./routes.ts.
 */
import { createHash } from 'node:crypto';
import type { Request } from 'express';
import { EMAIL_MAX_LENGTH, EMAIL_RE, NEW_PROVIDER_HOURS, type RecoveryEmail } from '@gir/shared';
import { config } from '../../config';
import { db } from '../../db';
import { canonicalOrigin } from '../../http/security';
import { badRequest } from '../../lib/http';
import { newToken } from '../../lib/ids';
import { mailer, sendMail } from '../../mail/mailer';
import { verifyMessage } from './messages';

/** How long a link to confirm an address works. */
export const VERIFY_HOURS = 24;

export const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

/** A typed address, checked: as typed (trimmed) and lower-cased for lookups. 400 when it isn't one. */
export function parseEmail(raw: string): { email: string; lower: string } {
  const email = raw.trim();
  if (email.length > EMAIL_MAX_LENGTH || !EMAIL_RE.test(email)) throw badRequest('That doesn’t look like an e-mail address.');
  return { email, lower: email.toLowerCase() };
}

/**
 * The site's address for links in e-mails: PUBLIC_URL, else (development)
 * this request's own address. Null in production without PUBLIC_URL, so a
 * link never comes from a request's Host header.
 */
export function siteOrigin(req: Request): string | null {
  const canonical = canonicalOrigin(config.publicUrl);
  if (canonical) return canonical.origin;
  if (config.isProduction) return null;
  const host = req.get('host')?.trim().toLowerCase();
  if (!host || !/^[a-z0-9.-]+(:\d{1,5})?$|^\[[0-9a-f:.]+\](:\d{1,5})?$/.test(host)) return null;
  return `${req.protocol}://${host}`;
}

/** The server can send e-mail with links back to it: the recovery e-mail is on offer. */
export function emailReady(): boolean {
  return !!mailer() && (!config.isProduction || !!canonicalOrigin(config.publicUrl));
}

/**
 * SQL condition: account `u`'s recovery e-mail may reset the password now.
 * One given at sign-up may at once; one added later only after
 * NEW_PROVIDER_HOURS, like a provider (auth/session.ts identityCanConfirm), so
 * someone who briefly gets into the account can't add their own address and
 * reset the password with it straight away.
 */
export const emailCanReset = (u: string) =>
  `(${u}.email IS NOT NULL AND (${u}.email_from_signup OR ${u}.email_confirmed_at <= now() - make_interval(hours => ${NEW_PROVIDER_HOURS})))`;

/** The account's recovery e-mail, as its owner sees it (SignInMethods.email). */
export async function recoveryEmail(userId: string): Promise<RecoveryEmail> {
  const row = await db.one<{ email: string | null; email_confirmed_at: Date | null; can_reset: boolean; pending: string | null }>(
    `SELECT u.email, u.email_confirmed_at, ${emailCanReset('u')} AS can_reset,
       (SELECT t.email FROM email_tokens t
        WHERE t.user_id = u.id AND t.kind = 'verify' AND t.expires_at > now()
        ORDER BY t.created_at DESC LIMIT 1) AS pending
     FROM users u WHERE u.id = $1`,
    [userId],
  );
  return {
    address: row?.email ?? null,
    confirmedAt: row?.email_confirmed_at?.toISOString() ?? null,
    canReset: !!row?.can_reset,
    pending: row?.pending ?? null,
  };
}

/**
 * Send a link that makes `email` the account's recovery e-mail once clicked.
 * An earlier link of the account stops working. Returns false (and forgets
 * the link) when the mail couldn't be sent.
 */
export async function sendVerifyLink(
  user: { id: string; username: string },
  email: string,
  opts: { fromSignup: boolean; origin: string },
): Promise<boolean> {
  const token = newToken();
  const id = sha256(token);
  await db.tx(async (q) => {
    await q.query(`DELETE FROM email_tokens WHERE user_id = $1 AND kind = 'verify'`, [user.id]);
    await q.query(
      `INSERT INTO email_tokens (id, user_id, kind, email, from_signup, expires_at)
       VALUES ($1, $2, 'verify', $3, $4, now() + make_interval(hours => $5))`,
      [id, user.id, email, opts.fromSignup, VERIFY_HOURS],
    );
  });
  const sent = await sendMail(verifyMessage({ to: email, username: user.username, link: `${opts.origin}/verify-email#${token}`, origin: opts.origin }));
  if (!sent) await db.query('DELETE FROM email_tokens WHERE id = $1', [id]);
  return sent;
}
