/**
 * Profile pictures:
 *
 *   PUT    /api/me/avatar   image bytes (PNG, JPEG or WebP) → SessionResponse  (account)
 *   DELETE /api/me/avatar                                   → SessionResponse  (account)
 *   GET    /api/avatars/:id                                 → the picture      (anyone)
 *
 * Pictures are optional: without one, the client draws an avatar generated
 * from the username. The client crops and shrinks a picture to
 * AVATAR_UPLOAD_SIZE square before sending it; the server trusts none of
 * that and checks the bytes themselves (imageInfo): the type, at most
 * AVATAR_MAX_BYTES and AVATAR_MAX_DIMENSION pixels a side. Every upload gets
 * a new id, so a picture's URL never changes content and is cached forever.
 * Pictures are served from the database with their checked type and
 * `nosniff`, never as anything a browser would run.
 */
import express, { Router, type RequestHandler } from 'express';
import { AVATAR_MAX_BYTES, AVATAR_MAX_DIMENSION, type SessionResponse } from '@gir/shared';
import { requireAccount } from '../auth/session';
import { db } from '../db';
import { badRequest, forbidden, HttpError, notFound, route } from '../lib/http';
import { newId } from '../lib/ids';
import { toMe, type UserRow } from '../users/repo';
import { imageInfo } from './imageInfo';
import { RateLimiter } from './rateLimit';

const AVATAR_ID_LENGTH = 16;
const AVATAR_ID_RE = /^[0-9A-Za-z]{16}$/;

/** Picture changes (uploads and removals) per account per hour. */
const changes = new RateLimiter(20, 60 * 60_000);

const parseImage = express.raw({ type: ['image/png', 'image/jpeg', 'image/webp'], limit: AVATAR_MAX_BYTES });
const readImage: RequestHandler = (req, res, next) =>
  parseImage(req, res, (err?: unknown) => {
    const tooLarge = !!err && typeof err === 'object' && (err as { type?: string }).type === 'entity.too.large';
    next(tooLarge ? new HttpError(413, `The picture is too big (at most ${AVATAR_MAX_BYTES / 1024} KB).`) : err);
  });

function account(req: Parameters<typeof requireAccount>[0]): UserRow {
  const user = requireAccount(req);
  if (user.is_bot) throw forbidden('Bots keep their generated avatar.');
  if (changes.isLimited(user.id)) throw new HttpError(429, 'You changed your picture a lot just now. Try again later.');
  changes.hit(user.id);
  return user;
}

export function avatarsRouter(): Router {
  const r = Router();

  r.put(
    '/me/avatar',
    readImage,
    route(async (req): Promise<SessionResponse> => {
      const user = account(req);
      const bytes: unknown = req.body;
      if (!Buffer.isBuffer(bytes) || bytes.length === 0) throw badRequest('Send the picture as a PNG, JPEG or WebP image.');
      const info = imageInfo(bytes);
      if (!info) throw badRequest('That file is not a PNG, JPEG or WebP image.');
      if (info.width > AVATAR_MAX_DIMENSION || info.height > AVATAR_MAX_DIMENSION) {
        throw badRequest(`The picture is too large (at most ${AVATAR_MAX_DIMENSION}×${AVATAR_MAX_DIMENSION} pixels).`);
      }
      const id = newId(AVATAR_ID_LENGTH);
      const updated = await db.tx(async (q) => {
        await q.query('INSERT INTO avatars (id, user_id, mime, data) VALUES ($1, $2, $3, $4)', [id, user.id, info.mime, bytes]);
        const row = await q.one<UserRow>('UPDATE users SET avatar_id = $2 WHERE id = $1 RETURNING *', [user.id, id]);
        await q.query('DELETE FROM avatars WHERE user_id = $1 AND id <> $2', [user.id, id]);
        return row;
      });
      if (!updated) throw badRequest('Your session has ended. Reload the page.');
      req.user = updated;
      return { user: toMe(updated) };
    }),
  );

  r.delete(
    '/me/avatar',
    route(async (req): Promise<SessionResponse> => {
      const user = account(req);
      const updated = await db.tx(async (q) => {
        const row = await q.one<UserRow>('UPDATE users SET avatar_id = NULL WHERE id = $1 RETURNING *', [user.id]);
        await q.query('DELETE FROM avatars WHERE user_id = $1', [user.id]);
        return row;
      });
      if (!updated) throw badRequest('Your session has ended. Reload the page.');
      req.user = updated;
      return { user: toMe(updated) };
    }),
  );

  r.get(
    '/avatars/:id',
    route(async (req, res) => {
      const id = String(req.params.id);
      if (!AVATAR_ID_RE.test(id)) throw notFound('No such picture');
      const row = await db.one<{ mime: string; data: Uint8Array }>('SELECT mime, data FROM avatars WHERE id = $1', [id]);
      if (!row) throw notFound('No such picture');
      res.setHeader('Content-Type', row.mime);
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      // Shown as an image only: never a document that could run anything.
      res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
      res.setHeader('Content-Disposition', 'inline; filename="avatar"');
      res.end(Buffer.from(row.data));
    }),
  );

  return r;
}

/** Reset in-memory state (tests / shutdown). */
export function resetAvatarLimits(): void {
  changes.clear();
}
