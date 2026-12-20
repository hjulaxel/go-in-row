/**
 * Cookie sessions. The cookie holds a random token; the database stores only
 * its SHA-256. Every visitor gets a user row (a guest until they register),
 * created by GET /api/session.
 */
import { createHash } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { parseCookie } from 'cookie';
import { config } from '../config';
import { db } from '../db';
import { newToken } from '../lib/ids';
import { forbidden, unauthorized } from '../lib/http';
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

export async function createSession(res: Response, userId: string): Promise<void> {
  const token = newToken();
  const expires = new Date(Date.now() + config.sessionDays * 86400_000);
  await db.query('INSERT INTO sessions (id, user_id, expires_at) VALUES ($1, $2, $3)', [hashToken(token), userId, expires]);
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProduction,
    expires,
    path: '/',
  });
}

export async function destroySession(req: Request, res: Response): Promise<void> {
  if (req.sessionId) await db.query('DELETE FROM sessions WHERE id = $1', [req.sessionId]);
  res.clearCookie(SESSION_COOKIE, { path: '/' });
  req.user = null;
  req.sessionId = null;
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
