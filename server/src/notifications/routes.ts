/**
 * Notification REST routes (mounted by registerSocial):
 *   GET  /api/notifications       → NotificationsResponse (latest 30 + unread count)
 *   POST /api/notifications/read  { ids?: string[] } → { ok }   (omit ids = mark all)
 *
 * Guests never receive notifications, so they simply get an empty list.
 */
import { Router } from 'express';
import type { NotificationsResponse } from '@gir/shared';
import { requireUser } from '../auth/session';
import { badRequest, route } from '../lib/http';
import { listNotifications, markNotificationsRead } from './service';

const MAX_IDS = 200;

/** `ids` from the body of POST /notifications/read: undefined = all. */
export function parseReadIds(body: unknown): string[] | undefined {
  const ids = body && typeof body === 'object' ? (body as { ids?: unknown }).ids : undefined;
  if (ids === undefined || ids === null) return undefined;
  if (!Array.isArray(ids)) throw badRequest('ids must be a list of notification ids.');
  if (ids.length > MAX_IDS) throw badRequest(`At most ${MAX_IDS} ids at a time.`);
  for (const id of ids) {
    if (typeof id !== 'string' || !id || id.length > 64) throw badRequest('ids must be a list of notification ids.');
  }
  return [...new Set(ids as string[])];
}

export function notificationsRouter(): Router {
  const r = Router();

  r.get(
    '/notifications',
    route(async (req): Promise<NotificationsResponse> => {
      const user = requireUser(req);
      if (user.is_guest || user.is_bot) return { items: [], unread: 0 };
      return listNotifications(user.id);
    }),
  );

  r.post(
    '/notifications/read',
    route(async (req) => {
      const user = requireUser(req);
      const ids = parseReadIds(req.body);
      if (!user.is_guest) await markNotificationsRead(user.id, ids);
      return { ok: true };
    }),
  );

  return r;
}
