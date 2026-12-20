/**
 * Cookie sessions. The cookie holds a random token; the database stores only
 * its SHA-256. Every visitor gets a user row (a guest until they register),
 * created by GET /api/session.
 */
import { createHash } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { parseCookie } from 'cookie';
import { NEW_PROVIDER_HOURS, RECENT_SIGN_IN_MINUTES, type OAuthProvider } from '@gir/shared';
import { config } from '../config';
import { db, type Queryable } from '../db';
import { newToken } from '../lib/ids';
import { conflict, forbidden, unauthorized } from '../lib/http';
import { findUserById, type UserRow } from '../users/repo';

export const SESSION_COOKIE = 'gir_sid';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** The session's user (guest or registered), or null when there is no session. */
      user: UserRow | null;
      sessionId: string | null;
    }
  }
}

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

/** How a session confirmed it's the account's owner: its password, or a provider connected to it. */
export type VerifiedBy = 'password' | OAuthProvider;

export interface NewSessionOptions {
  /** This sign-in also counts as "Confirm it's you" (OAuth intent `recover`: "Forgot password?"). */
  confirmedWith?: VerifiedBy;
  /**
   * Only while the account's password hash is still this one: a password
   * sign-in racing a password change must not outlive it. Returns false
   * (no session) when the password changed meanwhile.
   */
  whilePasswordIs?: string | null;
  /**
   * Only while this provider account is still connected to the user: a
   * Google/Apple sign-in racing its disconnection must not outlive it.
   */
  whileIdentity?: { provider: OAuthProvider; subject: string };
}

const sessionExpiry = () => new Date(Date.now() + config.sessionDays * 86400_000);

function setSessionCookie(req: Request, res: Response, token: string, expires: Date): void {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProduction,
    expires,
    path: '/',
  });
  req.sessionId = hashToken(token);
}

/** A new session for `userId` and its cookie (always a new random token). */
export async function createSession(req: Request, res: Response, userId: string, opts: NewSessionOptions = {}): Promise<boolean> {
  const token = newToken();
  const expires = sessionExpiry();
  const insert = (q: Queryable) =>
    q.query(
      `INSERT INTO sessions (id, user_id, expires_at, verified_at, verified_by)
       VALUES ($1, $2, $3, CASE WHEN $4::text IS NULL THEN NULL ELSE now() END, $4::text)`,
      [hashToken(token), userId, expires, opts.confirmedWith ?? null],
    );
  if (opts.whilePasswordIs === undefined && !opts.whileIdentity) await insert(db);
  else {
    const created = await db.tx(async (q) => {
      // FOR SHARE holds the account row until the session is in: a password
      // change (social/me.ts) or a provider's disconnection (DELETE
      // /auth/identities, FOR UPDATE) either waits for it and then signs it
      // out, or came first and this sign-in fails.
      const row = await q.one<{ password_hash: string | null }>('SELECT password_hash FROM users WHERE id = $1 FOR SHARE', [userId]);
      if (!row) return false;
      if (opts.whilePasswordIs !== undefined && row.password_hash !== opts.whilePasswordIs) return false;
      if (opts.whileIdentity) {
        const { provider, subject } = opts.whileIdentity;
        const still = await q.one('SELECT 1 FROM user_identities WHERE user_id = $1 AND provider = $2 AND subject = $3', [
          userId,
          provider,
          subject,
        ]);
        if (!still) return false;
      }
      await insert(q);
      return true;
    });
    if (!created) return false;
  }
  setSessionCookie(req, res, token, expires);
  return true;
}

export interface RotateOptions {
  /** Also end every other session of the user (and copies of this one: they share its token). */
  endOthers?: boolean;
  /** This browser just confirmed it's the owner with this. */
  confirmedWith?: VerifiedBy;
  /** Carry this session's "Confirm it's you" over to the new one. */
  keepConfirmation?: boolean;
  /** Only while the account's password hash is still this one (the one just checked); else 409. */
  whilePasswordIs?: string | null;
  /** Only while this provider account is still connected to the user; else 409. */
  whileIdentity?: { provider: OAuthProvider; subject: string };
  /** Changes to make in the same transaction, after those checks (a new password, a removed provider). */
  alsoDo?: (q: Queryable) => Promise<unknown>;
  /**
   * A guest becoming an account: its session may have ended meanwhile (signed
   * out in another tab), and the new account still gets one. Otherwise the
   * session must still exist, or 401: a request that started before its
   * session was ended must not bring it back.
   */
  currentMayBeGone?: boolean;
}

/** Sessions just given a new token (old id → until when): see justRotated. */
const rotatedAway = new Map<string, number>();
const ROTATED_GRACE_MS = 20_000;
let rotatedPrunedAt = 0;

/**
 * A new token for this browser's session of `userId`; the old token stops
 * working. A copy of the cookie (a shared computer, malware, a planted
 * cookie) is the same session, so whatever this browser does next must not
 * be shared with it: run on becoming an account (guest upgrade), on "Confirm
 * it's you", and on password change, disconnecting a provider and "Sign out
 * other devices" (with `endOthers`). The account row is locked meanwhile, so
 * these, password changes, provider removals and sign-ins (createSession
 * while…) happen one at a time. Returns the ended sessions, this one's old id
 * included, whose sockets the caller closes after the response
 * (realtime/io.ts disconnectSessionsAfter): this tab then reloads its session
 * with the new cookie and reconnects.
 */
export async function rotateSession(req: Request, res: Response, userId: string, opts: RotateOptions = {}): Promise<string[]> {
  const token = newToken();
  const newId = hashToken(token);
  const expires = sessionExpiry();
  const old = req.sessionId;
  const ended = await db.tx(async (q) => {
    // NO KEY: still one at a time with each other and with sign-ins (FOR SHARE), without blocking rows that point at the user.
    const account = await q.one<{ password_hash: string | null }>('SELECT password_hash FROM users WHERE id = $1 FOR NO KEY UPDATE', [
      userId,
    ]);
    if (!account) throw unauthorized('No session');
    const current = old
      ? await q.one<{ verified_at: Date | null; verified_by: VerifiedBy | null }>(
          'DELETE FROM sessions WHERE id = $1 AND user_id = $2 RETURNING verified_at, verified_by',
          [old, userId],
        )
      : null;
    if (!current && !opts.currentMayBeGone) {
      // Another tab of this browser got the new token first (two clicks at once): this one can simply retry.
      if (old && (rotatedAway.get(old) ?? 0) > Date.now()) throw conflict('Your session was just renewed in another tab. Try again.');
      throw unauthorized('You were signed out meanwhile. Sign in again.');
    }
    if (opts.whilePasswordIs !== undefined && account.password_hash !== opts.whilePasswordIs) {
      throw conflict('Your password was changed meanwhile. Try again.');
    }
    if (opts.whileIdentity) {
      const { provider, subject } = opts.whileIdentity;
      const still = await q.one('SELECT 1 FROM user_identities WHERE user_id = $1 AND provider = $2 AND subject = $3', [userId, provider, subject]);
      if (!still) throw conflict('That sign-in method was disconnected meanwhile.');
    }
    if (opts.alsoDo) await opts.alsoDo(q);
    const others = opts.endOthers
      ? await q.query<{ id: string }>('DELETE FROM sessions WHERE user_id = $1 RETURNING id', [userId])
      : [];
    const kept = opts.keepConfirmation && !opts.confirmedWith ? current : null;
    await q.query(
      `INSERT INTO sessions (id, user_id, expires_at, verified_at, verified_by)
       VALUES ($1, $2, $3, COALESCE($4::timestamptz, CASE WHEN $5::text IS NULL THEN NULL ELSE now() END), $5::text)`,
      [newId, userId, expires, kept?.verified_at ?? null, opts.confirmedWith ?? kept?.verified_by ?? null],
    );
    // Sign-ins this browser has in progress move along (logout drops them by session).
    if (old) await q.query('UPDATE oauth_flows SET session_id = $2 WHERE session_id = $1', [old, newId]);
    return [...(current && old ? [old] : []), ...others.map((s) => s.id)];
  });
  setSessionCookie(req, res, token, expires);
  if (old) {
    const now = Date.now();
    rotatedAway.set(old, now + ROTATED_GRACE_MS);
    if (rotatedAway.size > 1000 && now - rotatedPrunedAt > 1000) {
      rotatedPrunedAt = now;
      for (const [id, until] of rotatedAway) if (until < now) rotatedAway.delete(id);
    }
  }
  return ended;
}

/**
 * The request carries a session token that was replaced in the last 20 seconds:
 * most likely another tab of the same browser whose request crossed the
 * rotation. GET /api/session answers it with an error (the tab retries with
 * the new cookie) instead of making it a guest, which would sign the browser
 * out.
 */
export function justRotated(req: Request): boolean {
  const token = req.headers.cookie ? parseCookie(req.headers.cookie)[SESSION_COOKIE] : undefined;
  const until = token ? rotatedAway.get(hashToken(token)) : undefined;
  return until !== undefined && until > Date.now();
}

/** Tests. */
export function forgetRotations(): void {
  rotatedAway.clear();
}

/**
 * End this browser's session. Returns its id: the caller closes its sockets
 * (realtime/io.ts disconnectSessions / disconnectSessionsAfter), which would
 * otherwise keep acting for the account (a copied cookie's open socket).
 */
export async function destroySession(req: Request, res: Response): Promise<string | null> {
  const ended = req.sessionId;
  if (req.sessionId) {
    await db.query('DELETE FROM sessions WHERE id = $1', [req.sessionId]);
    // Its sign-ins in progress go with it (a shared computer: the next person can't finish them).
    await db.query('DELETE FROM oauth_flows WHERE session_id = $1', [req.sessionId]);
  }
  res.clearCookie(SESSION_COOKIE, { path: '/' });
  req.user = null;
  req.sessionId = null;
  return ended;
}

/**
 * SQL condition: provider identity `i` may confirm it's the owner at the time
 * `at` (an SQL expression). The one the account was made with may at once; one
 * connected later only after NEW_PROVIDER_HOURS, so a thief who manages to
 * connect their own Google can't use it straight away to reset the password
 * or remove the others.
 */
export const identityCanConfirm = (at: string) =>
  `(i.from_signup OR i.created_at <= ${at} - make_interval(hours => ${NEW_PROVIDER_HOURS}))`;

/**
 * How the session confirmed it's the owner within the last
 * RECENT_SIGN_IN_MINUTES, and for how many seconds that still counts; or
 * null. A provider counts only while it is still connected and could confirm
 * when it did (identityCanConfirm at verified_at).
 */
export async function recentVerification(req: Request): Promise<{ by: VerifiedBy; secondsLeft: number } | null> {
  if (!req.sessionId || !req.user) return null;
  const row = await db.one<{ verified_by: VerifiedBy; seconds_left: number | string }>(
    `SELECT s.verified_by, EXTRACT(EPOCH FROM s.verified_at + make_interval(mins => $3) - now())::float8 AS seconds_left
     FROM sessions s
     WHERE s.id = $1 AND s.user_id = $2 AND s.verified_at > now() - make_interval(mins => $3)
       AND (s.verified_by = 'password' OR EXISTS (
         SELECT 1 FROM user_identities i
         WHERE i.user_id = s.user_id AND i.provider = s.verified_by AND ${identityCanConfirm('s.verified_at')}))`,
    [req.sessionId, req.user.id, RECENT_SIGN_IN_MINUTES],
  );
  if (!row) return null;
  return { by: row.verified_by, secondsLeft: Math.max(0, Math.floor(Number(row.seconds_left))) };
}

/** 403 unless the session recently confirmed it's the owner (with a provider, when `providerOnly`). */
export async function requireRecentVerification(req: Request, opts: { providerOnly?: boolean; message?: string } = {}): Promise<VerifiedBy> {
  const v = await recentVerification(req);
  if (!v || (opts.providerOnly && v.by === 'password')) {
    throw forbidden(opts.message ?? 'For your security, confirm it’s you first: enter your password, or continue with Google or Apple.');
  }
  return v.by;
}

/** Look up the user for a raw Cookie header (used by HTTP and Socket.IO). */
export async function userFromCookieHeader(header: string | undefined): Promise<{ user: UserRow; sessionId: string } | null> {
  if (!header) return null;
  const token = parseCookie(header)[SESSION_COOKIE];
  if (!token) return null;
  const id = hashToken(token);
  const row = await db.one<{ user_id: string; expires_at: Date; last_used_at: Date }>(
    'SELECT user_id, expires_at, last_used_at FROM sessions WHERE id = $1',
    [id],
  );
  if (!row || row.expires_at.getTime() < Date.now()) return null;
  // Touch at most once an hour to avoid a write per request.
  if (Date.now() - row.last_used_at.getTime() > 3600_000) {
    await db.query('UPDATE sessions SET last_used_at = now() WHERE id = $1', [id]);
    await db.query('UPDATE users SET last_seen_at = now() WHERE id = $1', [row.user_id]);
  }
  const user = await findUserById(row.user_id);
  return user ? { user, sessionId: id } : null;
}

/** Express middleware: sets req.user / req.sessionId (null when absent). */
export async function loadUser(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const found = await userFromCookieHeader(req.headers.cookie);
    req.user = found?.user ?? null;
    req.sessionId = found?.sessionId ?? null;
    next();
  } catch (err) {
    next(err);
  }
}

/** Any session user (guests included). */
export function requireUser(req: Request): UserRow {
  if (!req.user) throw unauthorized('No session');
  return req.user;
}

/** A registered (non-guest) user. */
export function requireAccount(req: Request): UserRow {
  const u = requireUser(req);
  if (u.is_guest) throw forbidden('Create an account to do that');
  return u;
}
