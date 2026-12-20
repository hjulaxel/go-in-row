/**
 * Friends: requests, answers, the friends list and the relation between two
 * players.
 *
 * Storage: one `friendships` row per pair (requester → addressee, status
 * pending | accepted). Every change to a pair runs in a transaction that holds
 * an advisory lock on the pair, so crossing requests ("they asked me while I
 * asked them") and double clicks cannot leave duplicate rows. Reads still
 * tolerate a legacy duplicate (accepted wins).
 *
 * Friends are registered humans only: no guests (anonymous), no bots, never
 * yourself. Every endpoint that answers or withdraws something is idempotent
 * so a double click or a retry after a network blip just returns { ok }.
 */
import { Router } from 'express';
import type { FriendEntry, FriendRequestEntry, FriendsResponse, FriendshipState } from '@gir/shared';
import { requireAccount } from '../auth/session';
import { db, type Queryable } from '../db';
import { badRequest, HttpError, notFound, route, str } from '../lib/http';
import { markReadFromActor, notify, retractUnread } from '../notifications/service';
import { findUserById, findUserByUsername, toPublicUser, type UserRow } from '../users/repo';
import { RateLimiter } from './rateLimit';
import { isUserOnline, liveGameIdOf } from './status';
import { userIdParam } from './validation';

export const MAX_FRIENDS = 200;
/** Unanswered requests one player may have out at a time. */
export const MAX_PENDING_OUTGOING = 100;

/** Friend requests sent per player per window (anti-spam). */
const requestLimiter = new RateLimiter(30, 10 * 60_000);

interface FriendshipRow {
  requester_id: string;
  addressee_id: string;
  status: 'pending' | 'accepted';
  created_at: Date;
  accepted_at: Date | null;
}

/** The rows of one pair, seen from `meId`. */
interface PairRelation {
  accepted?: FriendshipRow;
  /** My pending request to them. */
  outgoing?: FriendshipRow;
  /** Their pending request to me. */
  incoming?: FriendshipRow;
}

function relationOf(rows: FriendshipRow[], meId: string): PairRelation {
  const rel: PairRelation = {};
  for (const row of rows) {
    if (row.status === 'accepted') rel.accepted = row;
    else if (row.requester_id === meId) rel.outgoing = row;
    else rel.incoming = row;
  }
  return rel;
}

function stateOf(rel: PairRelation): FriendshipState {
  if (rel.accepted) return 'friends';
  if (rel.incoming) return 'requestReceived';
  if (rel.outgoing) return 'requestSent';
  return 'none';
}

async function pairRows(q: Queryable, a: string, b: string): Promise<FriendshipRow[]> {
  return q.query<FriendshipRow>(
    `SELECT * FROM friendships
     WHERE (requester_id = $1 AND addressee_id = $2) OR (requester_id = $2 AND addressee_id = $1)`,
    [a, b],
  );
}

/** Serialize changes to one pair for the rest of the transaction, then read its rows. */
async function lockPair(q: Queryable, a: string, b: string): Promise<FriendshipRow[]> {
  const key = a < b ? `${a}:${b}` : `${b}:${a}`;
  await q.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`friendship:${key}`]);
  return pairRows(q, a, b);
}

async function friendCount(q: Queryable, userId: string): Promise<number> {
  const row = await q.one<{ n: number }>(
    `SELECT COUNT(*)::int AS n FROM friendships WHERE status = 'accepted' AND (requester_id = $1 OR addressee_id = $1)`,
    [userId],
  );
  return row?.n ?? 0;
}

/** Both players must have room for one more friend. */
async function assertRoomForFriendship(q: Queryable, me: UserRow, other: UserRow): Promise<void> {
  if ((await friendCount(q, me.id)) >= MAX_FRIENDS) {
    throw badRequest(`You can have at most ${MAX_FRIENDS} friends. Remove someone first.`);
  }
  if ((await friendCount(q, other.id)) >= MAX_FRIENDS) {
    throw badRequest(`${other.username} already has the maximum number of friends.`);
  }
}

async function acceptIncoming(q: Queryable, rel: PairRelation): Promise<void> {
  const incoming = rel.incoming!;
  await q.query(
    `UPDATE friendships SET status = 'accepted', accepted_at = now()
     WHERE requester_id = $1 AND addressee_id = $2 AND status = 'pending'`,
    [incoming.requester_id, incoming.addressee_id],
  );
  if (rel.outgoing) {
    await q.query('DELETE FROM friendships WHERE requester_id = $1 AND addressee_id = $2', [
      rel.outgoing.requester_id,
      rel.outgoing.addressee_id,
    ]);
  }
}

/* ------------------------------------------------------------------ */
/* Service                                                             */
/* ------------------------------------------------------------------ */

/** How `viewer` relates to `target` (for profiles). Guests and anonymous viewers have no friends. */
export async function friendshipState(viewer: UserRow | null, target: UserRow): Promise<FriendshipState> {
  if (viewer && viewer.id === target.id) return 'self';
  if (!viewer || viewer.is_guest || viewer.is_bot || target.is_guest || target.is_bot) return 'none';
  return stateOf(relationOf(await pairRows(db, viewer.id, target.id), viewer.id));
}

/** Ids of everyone `userId` is friends with. */
export async function acceptedFriendIds(userId: string): Promise<string[]> {
  const rows = await db.query<{ friend_id: string }>(
    `SELECT CASE WHEN requester_id = $1 THEN addressee_id ELSE requester_id END AS friend_id
     FROM friendships WHERE status = 'accepted' AND (requester_id = $1 OR addressee_id = $1)`,
    [userId],
  );
  return [...new Set(rows.map((r) => r.friend_id))];
}

export type FriendRequestOutcome = 'requested' | 'alreadyRequested' | 'accepted' | 'alreadyFriends';

/**
 * Send a friend request to `username`. If they already asked me, this accepts
 * their request instead; repeating a request is a no-op.
 */
export async function sendFriendRequest(me: UserRow, username: string): Promise<FriendRequestOutcome> {
  const target = await findUserByUsername(username);
  if (!target || target.is_guest) throw notFound(`No player named "${username}".`);
  if (target.id === me.id) throw badRequest("You can't add yourself as a friend.");
  if (target.is_bot) throw badRequest("Bots can't be added as friends.");
  if (requestLimiter.isLimited(me.id)) throw new HttpError(429, 'You sent a lot of friend requests. Try again in a few minutes.');

  const outcome = await db.tx(async (q): Promise<FriendRequestOutcome> => {
    const rel = relationOf(await lockPair(q, me.id, target.id), me.id);
    if (rel.accepted) return 'alreadyFriends';
    if (rel.incoming) {
      await assertRoomForFriendship(q, me, target);
      await acceptIncoming(q, rel);
      return 'accepted';
    }
    if (rel.outgoing) return 'alreadyRequested';
    if ((await friendCount(q, me.id)) >= MAX_FRIENDS) {
      throw badRequest(`You can have at most ${MAX_FRIENDS} friends. Remove someone first.`);
    }
    const pending = await q.one<{ n: number }>(
      `SELECT COUNT(*)::int AS n FROM friendships WHERE requester_id = $1 AND status = 'pending'`,
      [me.id],
    );
    if ((pending?.n ?? 0) >= MAX_PENDING_OUTGOING) {
      throw badRequest('You have too many unanswered friend requests. Cancel some before sending more.');
    }
    await q.query(`INSERT INTO friendships (requester_id, addressee_id, status) VALUES ($1, $2, 'pending')`, [me.id, target.id]);
    return 'requested';
  });

  if (outcome === 'requested') {
    requestLimiter.hit(me.id);
    await notify(target.id, { kind: 'friendRequest', text: `${me.username} wants to be your friend`, actorId: me.id });
  } else if (outcome === 'accepted') {
    await markReadFromActor(me.id, 'friendRequest', target.id);
    await notify(target.id, { kind: 'friendAccepted', text: `${me.username} accepted your friend request`, actorId: me.id });
  }
  return outcome;
}

/** Accept the pending request `requesterId` sent me. Accepting twice is a no-op. */
export async function acceptFriendRequest(me: UserRow, requesterId: string): Promise<void> {
  const accepted = await db.tx(async (q) => {
    const rel = relationOf(await lockPair(q, me.id, requesterId), me.id);
    if (rel.accepted) return false;
    if (!rel.incoming) throw notFound('That friend request no longer exists.');
    const requester = await findUserById(requesterId, q);
    if (!requester) throw notFound('That friend request no longer exists.');
    await assertRoomForFriendship(q, me, requester);
    await acceptIncoming(q, rel);
    return true;
  });
  await markReadFromActor(me.id, 'friendRequest', requesterId);
  if (accepted) {
    await notify(requesterId, { kind: 'friendAccepted', text: `${me.username} accepted your friend request`, actorId: me.id });
  }
}

/** Decline the pending request `requesterId` sent me (no-op if there is none). */
export async function declineFriendRequest(me: UserRow, requesterId: string): Promise<void> {
  await db.tx(async (q) => {
    await lockPair(q, me.id, requesterId);
    await q.query(`DELETE FROM friendships WHERE requester_id = $1 AND addressee_id = $2 AND status = 'pending'`, [requesterId, me.id]);
  });
  await markReadFromActor(me.id, 'friendRequest', requesterId);
}

/** Withdraw my pending request to `addresseeId` (no-op if there is none). */
export async function cancelFriendRequest(me: UserRow, addresseeId: string): Promise<void> {
  const removed = await db.tx(async (q) => {
    await lockPair(q, me.id, addresseeId);
    const rows = await q.query(
      `DELETE FROM friendships WHERE requester_id = $1 AND addressee_id = $2 AND status = 'pending' RETURNING requester_id`,
      [me.id, addresseeId],
    );
    return rows.length > 0;
  });
  // Don't leave them a notification about a request that no longer exists.
  if (removed) await retractUnread(addresseeId, 'friendRequest', me.id);
}

/** End a friendship (no-op if we are not friends). */
export async function removeFriend(me: UserRow, friendId: string): Promise<void> {
  await db.tx(async (q) => {
    await lockPair(q, me.id, friendId);
    await q.query(
      `DELETE FROM friendships WHERE status = 'accepted'
       AND ((requester_id = $1 AND addressee_id = $2) OR (requester_id = $2 AND addressee_id = $1))`,
      [me.id, friendId],
    );
  });
}

interface FriendListRow extends FriendshipRow {
  id: string;
  username: string;
  rating: number;
  rating_rd: number;
  is_guest: boolean;
  is_bot: boolean;
  is_founder: boolean;
  avatar_id: string | null;
}

/** My friends (online first, then by name) and pending requests both ways (newest first). */
export async function listFriends(me: UserRow): Promise<FriendsResponse> {
  const rows = await db.query<FriendListRow>(
    `SELECT f.*, u.id, u.username, u.rating, u.rating_rd, u.is_guest, u.is_bot, u.is_founder, u.avatar_id
     FROM friendships f
     JOIN users u ON u.id = CASE WHEN f.requester_id = $1 THEN f.addressee_id ELSE f.requester_id END
     WHERE f.requester_id = $1 OR f.addressee_id = $1
     ORDER BY f.created_at DESC`,
    [me.id],
  );

  const accepted = new Set(rows.filter((r) => r.status === 'accepted').map((r) => r.id));
  const friends: FriendEntry[] = [];
  const incoming: FriendRequestEntry[] = [];
  const outgoing: FriendRequestEntry[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (row.status === 'accepted') {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      const online = isUserOnline(row);
      friends.push({
        user: toPublicUser(row),
        online,
        playingGameId: liveGameIdOf(row.id),
        since: (row.accepted_at ?? row.created_at).toISOString(),
      });
    } else if (!accepted.has(row.id)) {
      const entry = { user: toPublicUser(row), at: row.created_at.toISOString() };
      if (row.requester_id === me.id) outgoing.push(entry);
      else incoming.push(entry);
    }
  }
  friends.sort(
    (a, b) =>
      Number(b.online) - Number(a.online) || a.user.username.localeCompare(b.user.username, 'en', { sensitivity: 'base' }),
  );
  return { friends, incoming, outgoing };
}

/* ------------------------------------------------------------------ */
/* Routes                                                              */
/* ------------------------------------------------------------------ */

export function friendsRouter(): Router {
  const r = Router();

  r.get(
    '/friends',
    route(async (req): Promise<FriendsResponse> => listFriends(requireAccount(req))),
  );

  r.post(
    '/friends/requests',
    route(async (req) => {
      const me = requireAccount(req);
      const username = str(req.body, 'username', { max: 40 }).trim().replace(/^@/, '');
      if (!username) throw badRequest('Enter a username.');
      await sendFriendRequest(me, username);
      return { ok: true };
    }),
  );

  r.post(
    '/friends/requests/:userId/accept',
    route(async (req) => {
      await acceptFriendRequest(requireAccount(req), userIdParam(req.params.userId));
      return { ok: true };
    }),
  );

  r.post(
    '/friends/requests/:userId/decline',
    route(async (req) => {
      await declineFriendRequest(requireAccount(req), userIdParam(req.params.userId));
      return { ok: true };
    }),
  );

  r.delete(
    '/friends/requests/:userId',
    route(async (req) => {
      await cancelFriendRequest(requireAccount(req), userIdParam(req.params.userId));
      return { ok: true };
    }),
  );

  r.delete(
    '/friends/:userId',
    route(async (req) => {
      await removeFriend(requireAccount(req), userIdParam(req.params.userId));
      return { ok: true };
    }),
  );

  return r;
}

/** Reset in-memory state (tests / shutdown). */
export function resetFriendLimits(): void {
  requestLimiter.clear();
}
