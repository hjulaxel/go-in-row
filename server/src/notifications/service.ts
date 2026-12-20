/**
 * Notifications — OWNED BY THE ACCOUNTS & SOCIAL AGENT.
 *
 * Other modules call notify(); it stores the notification and pushes
 * 'user:notification' to the user's sockets. Keep notify()'s signature stable.
 *
 * Only registered humans get notifications: guests and bots are skipped
 * silently. Each user keeps at most NOTIFICATIONS_KEPT rows (oldest pruned),
 * and repeated notifications that would only add noise are collapsed:
 *  - 'yourTurn' replaces the previous unread 'yourTurn' for the same game;
 *  - 'gameOver' removes the unread 'yourTurn' for that game (it is stale);
 *  - 'friendRequest' replaces earlier friend requests from the same player.
 *
 * notify() never throws: a failed notification is logged and must not break
 * the game move / challenge / friend request that triggered it.
 */
import type { AppNotification, NotificationKind, NotificationsResponse, PublicUser } from '@gir/shared';
import { db, type Queryable } from '../db';
import { newId } from '../lib/ids';
import { emitToUser } from '../realtime/io';
import { toPublicUser } from '../users/repo';

export interface NotifyInput {
  kind: NotificationKind;
  /** Ready-to-display sentence. */
  text: string;
  actorId?: string | null;
  gameId?: string | null;
  challengeId?: string | null;
}

/** How many notifications GET /api/notifications returns. */
export const NOTIFICATIONS_PAGE_SIZE = 30;
/** How many notifications are kept per user. */
export const NOTIFICATIONS_KEPT = 100;
/** Longest stored sentence; longer texts are cut with an ellipsis. */
const TEXT_MAX_LENGTH = 300;

/** Every kind, as a record so a kind added to the shared type must be listed here too. */
const KINDS: Record<NotificationKind, true> = {
  friendRequest: true,
  friendAccepted: true,
  challenge: true,
  challengeDeclined: true,
  gameStarted: true,
  yourTurn: true,
  gameOver: true,
};

interface NotificationRow {
  id: string;
  user_id: string;
  kind: NotificationKind;
  actor_id: string | null;
  game_id: string | null;
  challenge_id: string | null;
  body: string;
  read: boolean;
  created_at: Date;
}

/** A notification row joined with its actor's public columns (null when there is no actor). */
interface NotificationWithActorRow extends NotificationRow {
  actor_username: string | null;
  actor_rating: number | null;
  actor_rating_rd: number | null;
  actor_is_guest: boolean | null;
  actor_is_bot: boolean | null;
  actor_is_founder: boolean | null;
  actor_avatar_id: string | null;
}

function toAppNotification(row: NotificationRow, actor: PublicUser | null): AppNotification {
  return {
    id: row.id,
    kind: row.kind,
    read: row.read,
    createdAt: row.created_at.toISOString(),
    actor,
    gameId: row.game_id,
    challengeId: row.challenge_id,
    text: row.body,
  };
}

function actorFromRow(row: NotificationWithActorRow): PublicUser | null {
  if (!row.actor_id || row.actor_username === null) return null;
  return toPublicUser({
    id: row.actor_id,
    username: row.actor_username,
    rating: row.actor_rating ?? 1500,
    rating_rd: row.actor_rating_rd ?? 350,
    is_guest: row.actor_is_guest ?? false,
    is_bot: row.actor_is_bot ?? false,
    is_founder: row.actor_is_founder ?? false,
    avatar_id: row.actor_avatar_id ?? null,
  });
}

function cleanText(text: string): string {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim();
  return flat.length > TEXT_MAX_LENGTH ? `${flat.slice(0, TEXT_MAX_LENGTH - 1)}…` : flat;
}

/** Remove notifications that a new one of the same subject makes redundant. */
async function collapseStale(q: Queryable, userId: string, input: NotifyInput): Promise<void> {
  if ((input.kind === 'yourTurn' || input.kind === 'gameOver') && input.gameId) {
    await q.query(`DELETE FROM notifications WHERE user_id = $1 AND kind = 'yourTurn' AND game_id = $2 AND NOT read`, [
      userId,
      input.gameId,
    ]);
  }
  if (input.kind === 'friendRequest' && input.actorId) {
    await q.query(`DELETE FROM notifications WHERE user_id = $1 AND kind = 'friendRequest' AND actor_id = $2`, [
      userId,
      input.actorId,
    ]);
  }
}

async function deliver(userId: string, input: NotifyInput): Promise<void> {
  if (!Object.prototype.hasOwnProperty.call(KINDS, input.kind)) throw new Error(`unknown notification kind "${String(input.kind)}"`);
  const target = await db.one<{ is_guest: boolean; is_bot: boolean }>('SELECT is_guest, is_bot FROM users WHERE id = $1', [userId]);
  if (!target || target.is_guest || target.is_bot) return;

  const text = cleanText(input.text);
  const row = await db.tx(async (q) => {
    await collapseStale(q, userId, input);
    const inserted = await q.one<NotificationRow>(
      `INSERT INTO notifications (id, user_id, kind, actor_id, game_id, challenge_id, body)
       VALUES ($1, $2, $3, (SELECT id FROM users WHERE id = $4), $5, $6, $7)
       RETURNING *`,
      [newId(), userId, input.kind, input.actorId ?? null, input.gameId ?? null, input.challengeId ?? null, text],
    );
    await q.query(
      `DELETE FROM notifications WHERE user_id = $1 AND id IN (
         SELECT id FROM notifications WHERE user_id = $1
         ORDER BY created_at DESC, id DESC OFFSET $2)`,
      [userId, NOTIFICATIONS_KEPT],
    );
    return inserted!;
  });

  let actor: PublicUser | null = null;
  if (row.actor_id) {
    const found = await db.one<NotificationWithActorRow>(
      `SELECT id AS actor_id, username AS actor_username, rating AS actor_rating, rating_rd AS actor_rating_rd,
              is_guest AS actor_is_guest, is_bot AS actor_is_bot, is_founder AS actor_is_founder,
              avatar_id AS actor_avatar_id
       FROM users WHERE id = $1`,
      [row.actor_id],
    );
    actor = found ? actorFromRow(found) : null;
  }
  emitToUser(userId, 'user:notification', toAppNotification(row, actor));
}

/**
 * Store a notification for `userId` and push it to their open tabs.
 * Guests and bots are skipped. Never throws (failures are logged).
 */
export async function notify(userId: string, input: NotifyInput): Promise<void> {
  try {
    await deliver(userId, input);
  } catch (err) {
    console.error(`[notifications] could not deliver ${input?.kind} to ${userId}`, err);
  }
}

/** The latest notifications of a user (newest first) and their unread count. */
export async function listNotifications(userId: string, limit = NOTIFICATIONS_PAGE_SIZE): Promise<NotificationsResponse> {
  const rows = await db.query<NotificationWithActorRow>(
    `SELECT n.*, a.username AS actor_username, a.rating AS actor_rating, a.rating_rd AS actor_rating_rd,
            a.is_guest AS actor_is_guest, a.is_bot AS actor_is_bot, a.is_founder AS actor_is_founder,
            a.avatar_id AS actor_avatar_id
     FROM notifications n
     LEFT JOIN users a ON a.id = n.actor_id
     WHERE n.user_id = $1
     ORDER BY n.created_at DESC, n.id DESC
     LIMIT $2`,
    [userId, limit],
  );
  const unread = await db.one<{ n: number }>('SELECT COUNT(*)::int AS n FROM notifications WHERE user_id = $1 AND NOT read', [userId]);
  return { items: rows.map((r) => toAppNotification(r, actorFromRow(r))), unread: unread?.n ?? 0 };
}

/** Mark the given notifications (or all when `ids` is omitted) of a user as read. */
export async function markNotificationsRead(userId: string, ids?: string[]): Promise<void> {
  if (ids === undefined) {
    await db.query('UPDATE notifications SET read = TRUE WHERE user_id = $1 AND NOT read', [userId]);
    return;
  }
  if (!ids.length) return;
  await db.query('UPDATE notifications SET read = TRUE WHERE user_id = $1 AND NOT read AND id = ANY($2::text[])', [userId, ids]);
}

/** Mark a user's notifications of `kind` caused by `actorId` as read (e.g. an answered friend request). */
export async function markReadFromActor(userId: string, kind: NotificationKind, actorId: string, q: Queryable = db): Promise<void> {
  await q.query('UPDATE notifications SET read = TRUE WHERE user_id = $1 AND kind = $2 AND actor_id = $3 AND NOT read', [
    userId,
    kind,
    actorId,
  ]);
}

/** Delete the unread notifications of `kind` that `actorId` caused for `userId` (e.g. a canceled friend request). */
export async function retractUnread(userId: string, kind: NotificationKind, actorId: string, q: Queryable = db): Promise<void> {
  await q.query('DELETE FROM notifications WHERE user_id = $1 AND kind = $2 AND actor_id = $3 AND NOT read', [userId, kind, actorId]);
}

/** Mark unread 'yourTurn' notifications of a game as read for a player who has just moved there. */
export async function clearYourTurn(userId: string, gameId: string): Promise<void> {
  await db.query(`UPDATE notifications SET read = TRUE WHERE user_id = $1 AND kind = 'yourTurn' AND game_id = $2 AND NOT read`, [
    userId,
    gameId,
  ]);
}
