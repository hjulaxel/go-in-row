/**
 * Challenges: a direct invitation to one player, or an open link anyone can
 * accept ("play with a friend").
 *
 * Rules
 *  - Direct challenges need an account on both sides. Challenging a house
 *    bot is the same as "play with the computer": the game starts at once and
 *    the challenge is stored as already accepted.
 *  - Open links: guests may create them (casual, real-time/unlimited only).
 *    Rated games need two registered players, so a rated link can only be
 *    accepted by a registered player. Correspondence needs accounts.
 *  - Expiry: real-time/unlimited 15 minutes (open links 24 hours),
 *    correspondence 7 days. Expired challenges are marked lazily when read
 *    and by a periodic sweep.
 *  - Every status change is pushed as 'user:challenge' to the sender and the
 *    recipient and emitted on the bus as 'challenge:changed'.
 */
import {
  normalizeTimeControl,
  type Challenge,
  type ChallengesResponse,
  type ChallengeStatus,
  type ColorChoice,
  type PublicUser,
  type TimeControl,
} from '@gir/shared';
import { startComputerGame } from '../bots/routes';
import { findHouseBotByUsername } from '../bots/roster';
import { db, type Queryable } from '../db';
import { createGame, reserveForLiveGame } from '../games/service';
import { bus } from '../lib/bus';
import { badRequest, conflict, forbidden, HttpError, notFound } from '../lib/http';
import { newId } from '../lib/ids';
import { notify } from '../notifications/service';
import { emitToUser, isOnline } from '../realtime/io';
import { findUserByUsername, publicUsersById, type UserRow } from '../users/repo';
import { describeGame, isLiveTimeControl, parseColorChoice, seatPlayers } from '../lobby/pairing';

const MINUTE = 60_000;
export const CHALLENGE_EXPIRY_MS = {
  live: 15 * MINUTE,
  openLive: 24 * 60 * MINUTE,
  correspondence: 7 * 24 * 60 * MINUTE,
} as const;
/** Pending challenges a player may have out at once. */
export const MAX_PENDING_OUTGOING = 10;
/** Challenges (each one may notify someone) a player may send per window. */
const CREATE_LIMIT = { count: 15, windowMs: 5 * MINUTE };

const createLog = new Map<string, number[]>();

function checkCreateRate(userId: string): void {
  const now = Date.now();
  const recent = (createLog.get(userId) ?? []).filter((t) => now - t < CREATE_LIMIT.windowMs);
  if (recent.length >= CREATE_LIMIT.count) throw new HttpError(429, 'You are sending challenges too quickly. Try again in a few minutes.');
  recent.push(now);
  createLog.set(userId, recent);
  if (createLog.size > 10_000) {
    for (const [id, times] of createLog) if (times.every((t) => now - t >= CREATE_LIMIT.windowMs)) createLog.delete(id);
  }
}

/** Forget rate-limit history (tests / restart). */
export function resetChallengeLimits(): void {
  createLog.clear();
}

export interface ChallengeRow {
  id: string;
  from_id: string;
  to_id: string | null;
  tc_kind: string;
  tc_initial: number | null;
  tc_increment: number | null;
  tc_days: number | null;
  rated: boolean;
  color: string;
  status: ChallengeStatus;
  game_id: string | null;
  created_at: Date;
  expires_at: Date;
}

export function timeControlOfRow(row: Pick<ChallengeRow, 'tc_kind' | 'tc_initial' | 'tc_increment' | 'tc_days'>): TimeControl {
  if (row.tc_kind === 'correspondence') return { kind: 'correspondence', daysPerMove: row.tc_days ?? 1 };
  if (row.tc_kind === 'unlimited') return { kind: 'unlimited' };
  return { kind: 'realtime', initial: row.tc_initial ?? 0, increment: row.tc_increment ?? 0 };
}

function tcColumns(tc: TimeControl): [string, number | null, number | null, number | null] {
  if (tc.kind === 'realtime') return [tc.kind, tc.initial, tc.increment, null];
  if (tc.kind === 'correspondence') return [tc.kind, null, null, tc.daysPerMove];
  return [tc.kind, null, null, null];
}

function expiryFor(tc: TimeControl, open: boolean): number {
  if (tc.kind === 'correspondence') return CHALLENGE_EXPIRY_MS.correspondence;
  return open ? CHALLENGE_EXPIRY_MS.openLive : CHALLENGE_EXPIRY_MS.live;
}

const STATUS_MESSAGES: Record<Exclude<ChallengeStatus, 'pending'>, string> = {
  accepted: 'This challenge was already accepted.',
  declined: 'This challenge was declined.',
  canceled: 'This challenge was canceled.',
  expired: 'This challenge has expired.',
};

const unknownUser = (id: string): PublicUser => ({ id, username: 'Unknown', rating: 1500, provisional: true, isBot: false, isGuest: true, isFounder: false, avatarUrl: null });

/** Map rows to wire challenges (one users query for the whole batch). */
async function toChallenges(rows: ChallengeRow[], q: Queryable = db): Promise<Challenge[]> {
  const ids = rows.flatMap((r) => (r.to_id ? [r.from_id, r.to_id] : [r.from_id]));
  const users = await publicUsersById(ids, q);
  return rows.map((r) => ({
    id: r.id,
    from: users.get(r.from_id) ?? unknownUser(r.from_id),
    to: r.to_id ? (users.get(r.to_id) ?? unknownUser(r.to_id)) : null,
    timeControl: timeControlOfRow(r),
    rated: r.rated,
    color: parseColorChoice(r.color) ?? 'random',
    status: r.status,
    gameId: r.game_id,
    createdAt: r.created_at.toISOString(),
    expiresAt: r.expires_at.toISOString(),
  }));
}

async function toChallenge(row: ChallengeRow): Promise<Challenge> {
  return (await toChallenges([row]))[0];
}

/**
 * Push a challenge to both parties and onto the bus. `alsoTo` = the player
 * who accepted an open link (open challenges have no recipient).
 */
function publish(ch: Challenge, alsoTo?: string): void {
  emitToUser(ch.from.id, 'user:challenge', ch);
  if (ch.to && !ch.to.isBot) emitToUser(ch.to.id, 'user:challenge', ch);
  if (alsoTo && alsoTo !== ch.from.id && alsoTo !== ch.to?.id) emitToUser(alsoTo, 'user:challenge', ch);
  bus.emit('challenge:changed', ch);
}

async function publishRows(rows: ChallengeRow[]): Promise<void> {
  if (!rows.length) return;
  for (const ch of await toChallenges(rows)) publish(ch);
}

async function safeNotify(userId: string, input: Parameters<typeof notify>[1]): Promise<void> {
  try {
    await notify(userId, input);
  } catch (err) {
    console.error('[challenges] notify failed', err);
  }
}

/* ------------------------------------------------------------------ */
/* Expiry                                                              */
/* ------------------------------------------------------------------ */

/*
 * One timer armed for the earliest pending expiry instead of a periodic
 * sweep: an idle server must not touch the database (Railway only puts a
 * service to sleep after minutes without outbound traffic). Reads expire
 * overdue challenges lazily anyway; the timer pushes 'expired' to the
 * sender on time.
 */
/** setTimeout's maximum delay; longer waits are re-armed when they fire. */
const MAX_TIMEOUT_MS = 2_147_483_000;
const EXPIRY_RETRY_MS = 60_000;
let expiryTimer: NodeJS.Timeout | null = null;
let expiryDueAt = Infinity;
let expiryActive = false;

/** Make sure the expiry timer fires by `at` (epoch ms). */
export function scheduleChallengeExpiry(at: number): void {
  if (!expiryActive || !Number.isFinite(at)) return;
  if (expiryTimer && at >= expiryDueAt) return;
  if (expiryTimer) clearTimeout(expiryTimer);
  expiryDueAt = at;
  expiryTimer = setTimeout(() => void runExpiry(), Math.min(MAX_TIMEOUT_MS, Math.max(0, at - Date.now())));
  expiryTimer.unref();
}

/** Arm the timer for the earliest pending challenge in the database (if any). */
async function armFromDb(): Promise<void> {
  const row = await db.one<{ at: Date | null }>(`SELECT min(expires_at) AS at FROM challenges WHERE status = 'pending'`);
  if (row?.at) scheduleChallengeExpiry(row.at.getTime());
}

async function runExpiry(): Promise<void> {
  expiryTimer = null;
  expiryDueAt = Infinity;
  if (!expiryActive) return;
  try {
    await expireDueChallenges();
    await armFromDb();
  } catch (err) {
    console.error('[challenges] expiry failed', err);
    scheduleChallengeExpiry(Date.now() + EXPIRY_RETRY_MS);
  }
}

/** Start expiring challenges on time (boot). */
export async function startChallengeExpiry(): Promise<void> {
  stopChallengeExpiry();
  expiryActive = true;
  await armFromDb();
}

export function stopChallengeExpiry(): void {
  expiryActive = false;
  if (expiryTimer) clearTimeout(expiryTimer);
  expiryTimer = null;
  expiryDueAt = Infinity;
}

/** When the expiry timer will fire next (epoch ms; Infinity = not armed). Tests. */
export function nextChallengeExpiryAt(): number {
  return expiryTimer ? expiryDueAt : Infinity;
}

/** Mark every overdue pending challenge as expired; returns how many. */
export async function expireDueChallenges(): Promise<number> {
  const rows = await db.query<ChallengeRow>(
    `UPDATE challenges SET status = 'expired' WHERE status = 'pending' AND expires_at <= now() RETURNING *`,
  );
  await publishRows(rows);
  return rows.length;
}

/** Expire overdue challenges that involve `userId` (lazy expiry on read). */
async function expireDueFor(userId: string): Promise<void> {
  const rows = await db.query<ChallengeRow>(
    `UPDATE challenges SET status = 'expired'
      WHERE status = 'pending' AND expires_at <= now() AND (from_id = $1 OR to_id = $1) RETURNING *`,
    [userId],
  );
  await publishRows(rows);
}

/** Load one challenge, expiring it first if it is overdue. */
async function loadChallenge(id: string): Promise<ChallengeRow | null> {
  if (typeof id !== 'string' || id.length > 40) return null;
  const expired = await db.one<ChallengeRow>(
    `UPDATE challenges SET status = 'expired' WHERE id = $1 AND status = 'pending' AND expires_at <= now() RETURNING *`,
    [id],
  );
  if (expired) {
    await publishRows([expired]);
    return expired;
  }
  return db.one<ChallengeRow>('SELECT * FROM challenges WHERE id = $1', [id]);
}

/* ------------------------------------------------------------------ */
/* Create                                                              */
/* ------------------------------------------------------------------ */

interface ParsedChallengeRequest {
  to: string | null;
  timeControl: TimeControl;
  rated: boolean;
  color: ColorChoice;
}

export function parseChallengeRequest(body: unknown): ParsedChallengeRequest {
  if (!body || typeof body !== 'object') throw badRequest('Invalid challenge.');
  const o = body as Record<string, unknown>;
  let to: string | null = null;
  if (o.to !== undefined && o.to !== null && o.to !== '') {
    if (typeof o.to !== 'string' || o.to.length > 40) throw badRequest('Invalid player name.');
    to = o.to.trim().replace(/^@/, '');
  }
  const timeControl = normalizeTimeControl(o.timeControl);
  if (!timeControl) throw badRequest('Pick a valid time control.');
  if (o.rated !== undefined && typeof o.rated !== 'boolean') throw badRequest('Invalid challenge.');
  const color = parseColorChoice(o.color);
  if (!color) throw badRequest('Pick black, white or random.');
  return { to, timeControl, rated: o.rated === true, color };
}

async function insertChallenge(
  q: Queryable,
  from: UserRow,
  toId: string | null,
  req: ParsedChallengeRequest,
  status: ChallengeStatus,
  gameId: string | null,
): Promise<ChallengeRow> {
  const [kind, initial, increment, days] = tcColumns(req.timeControl);
  const expires = new Date(Date.now() + expiryFor(req.timeControl, toId === null));
  const row = await q.one<ChallengeRow>(
    `INSERT INTO challenges (id, from_id, to_id, tc_kind, tc_initial, tc_increment, tc_days, rated, color, status, game_id, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING *`,
    [newId(8), from.id, toId, kind, initial, increment, days, req.rated, req.color, status, gameId, expires],
  );
  if (status === 'pending') scheduleChallengeExpiry(row!.expires_at.getTime());
  return row!;
}

/** POST /api/challenges */
export async function createChallenge(sender: UserRow, body: unknown): Promise<Challenge> {
  const req = parseChallengeRequest(body);
  const label = describeGame(req.timeControl, req.rated);

  const bot = req.to ? findHouseBotByUsername(req.to) : undefined;
  if (bot) {
    // Challenging a house bot = playing the computer (guests too): the game
    // starts immediately and the challenge is stored as accepted.
    const game = await startComputerGame(sender, bot, { timeControl: req.timeControl, color: req.color, rated: req.rated });
    const row = await insertChallenge(db, sender, bot.id, req, 'accepted', game.id);
    const ch = await toChallenge(row);
    publish(ch);
    return ch;
  }

  if (sender.is_guest) {
    if (req.to) throw forbidden('Create an account to challenge other players.');
    if (req.rated) throw forbidden('Create an account to play rated games.');
    if (req.timeControl.kind === 'correspondence') throw forbidden('Create an account to play correspondence games.');
  }
  checkCreateRate(sender.id);

  await expireDueFor(sender.id);
  const pending = await db.one<{ n: number }>(`SELECT COUNT(*)::int AS n FROM challenges WHERE from_id = $1 AND status = 'pending'`, [sender.id]);
  if ((pending?.n ?? 0) >= MAX_PENDING_OUTGOING) {
    throw new HttpError(429, 'You have too many open challenges. Cancel some first.');
  }

  if (!req.to) {
    const row = await insertChallenge(db, sender, null, req, 'pending', null);
    const ch = await toChallenge(row);
    publish(ch);
    return ch;
  }

  const recipient = await findUserByUsername(req.to);
  if (!recipient || recipient.is_guest) throw notFound('No player with that name.');
  if (recipient.is_bot) throw badRequest('That computer player is not available.');
  if (recipient.id === sender.id) throw badRequest('You cannot challenge yourself.');

  // One pending challenge per pair: a new one replaces the previous.
  const replaced = await db.query<ChallengeRow>(
    `UPDATE challenges SET status = 'canceled' WHERE from_id = $1 AND to_id = $2 AND status = 'pending' RETURNING *`,
    [sender.id, recipient.id],
  );
  await publishRows(replaced);

  const row = await insertChallenge(db, sender, recipient.id, req, 'pending', null);
  const ch = await toChallenge(row);
  publish(ch);
  await safeNotify(recipient.id, {
    kind: 'challenge',
    text: `${sender.username} challenges you to a ${label}`,
    actorId: sender.id,
    challengeId: ch.id,
  });
  return ch;
}

/* ------------------------------------------------------------------ */
/* Accept / decline / cancel                                           */
/* ------------------------------------------------------------------ */

function assertPending(row: ChallengeRow): void {
  if (row.status !== 'pending') throw conflict(STATUS_MESSAGES[row.status]);
}

/** POST /api/challenges/:id/accept */
export async function acceptChallenge(user: UserRow, id: string): Promise<{ gameId: string }> {
  const row = await loadChallenge(id);
  if (!row) throw notFound('Challenge not found.');
  assertPending(row);
  if (row.to_id) {
    if (row.to_id !== user.id) throw forbidden('This challenge is for someone else.');
  } else if (row.from_id === user.id) {
    throw badRequest('This is your own challenge. Send the link to a friend.');
  }
  const tc = timeControlOfRow(row);
  if (row.rated && user.is_guest) throw forbidden('Create an account to play rated games.');
  if (tc.kind === 'correspondence' && user.is_guest) throw forbidden('Create an account to play correspondence games.');

  const senders = await publicUsersById([row.from_id]);
  const senderName = senders.get(row.from_id)?.username ?? 'Your opponent';
  // Live games: both players must be free, and stay reserved until the game exists.
  const release = isLiveTimeControl(tc)
    ? reserveForLiveGame([
        { userId: user.id, busy: () => conflict('Finish your current game first.') },
        { userId: row.from_id, busy: () => conflict(`${senderName} is playing another game right now. Try again in a moment.`) },
      ])
    : () => undefined;
  try {
    if (tc.kind === 'realtime' && !isOnline(row.from_id)) throw conflict(`${senderName} is not online right now.`);

    // Atomic claim: only one request can move the row out of 'pending'.
    const claimed = await db.one<ChallengeRow>(
      `UPDATE challenges SET status = 'accepted' WHERE id = $1 AND status = 'pending' AND expires_at > now() RETURNING *`,
      [row.id],
    );
    if (!claimed) {
      const now = await loadChallenge(row.id);
      throw conflict(now && now.status !== 'pending' ? STATUS_MESSAGES[now.status] : 'This challenge is no longer available.');
    }

    let gameId: string;
    try {
      const seating = seatPlayers(row.from_id, parseColorChoice(row.color) ?? 'random', user.id);
      const game = await createGame({ ...seating, timeControl: tc, rated: row.rated, source: 'challenge' });
      gameId = game.id;
    } catch (err) {
      await db.query(`UPDATE challenges SET status = 'pending' WHERE id = $1 AND status = 'accepted' AND game_id IS NULL`, [row.id]);
      throw err;
    }
    const done = await db.one<ChallengeRow>('UPDATE challenges SET game_id = $2 WHERE id = $1 RETURNING *', [row.id, gameId]);
    if (done) publish(await toChallenge(done), user.id);
    return { gameId };
  } finally {
    release();
  }
}

/** POST /api/challenges/:id/decline — recipient only. */
export async function declineChallenge(user: UserRow, id: string): Promise<void> {
  const row = await loadChallenge(id);
  if (!row) throw notFound('Challenge not found.');
  if (!row.to_id) throw badRequest('Open challenges cannot be declined. Just ignore the link.');
  if (row.to_id !== user.id) throw forbidden('This challenge is for someone else.');
  assertPending(row);
  const updated = await db.one<ChallengeRow>(`UPDATE challenges SET status = 'declined' WHERE id = $1 AND status = 'pending' RETURNING *`, [row.id]);
  if (!updated) {
    const now = await loadChallenge(row.id);
    throw conflict(now && now.status !== 'pending' ? STATUS_MESSAGES[now.status] : 'This challenge is no longer available.');
  }
  publish(await toChallenge(updated));
  await safeNotify(row.from_id, {
    kind: 'challengeDeclined',
    text: `${user.username} declined your challenge`,
    actorId: user.id,
    challengeId: row.id,
  });
}

/** POST /api/challenges/:id/cancel — sender only. */
export async function cancelChallenge(user: UserRow, id: string): Promise<void> {
  const row = await loadChallenge(id);
  if (!row) throw notFound('Challenge not found.');
  if (row.from_id !== user.id) throw forbidden('Only the sender can cancel a challenge.');
  assertPending(row);
  const updated = await db.one<ChallengeRow>(`UPDATE challenges SET status = 'canceled' WHERE id = $1 AND status = 'pending' RETURNING *`, [row.id]);
  if (!updated) {
    const now = await loadChallenge(row.id);
    throw conflict(now && now.status !== 'pending' ? STATUS_MESSAGES[now.status] : 'This challenge is no longer available.');
  }
  publish(await toChallenge(updated));
}

/* ------------------------------------------------------------------ */
/* Read                                                                */
/* ------------------------------------------------------------------ */

/** GET /api/challenges — my pending challenges, newest first. */
export async function listMyChallenges(user: UserRow): Promise<ChallengesResponse> {
  await expireDueFor(user.id);
  const rows = await db.query<ChallengeRow>(
    `SELECT * FROM challenges WHERE status = 'pending' AND (to_id = $1 OR from_id = $1) ORDER BY created_at DESC LIMIT 100`,
    [user.id],
  );
  const all = await toChallenges(rows);
  return {
    incoming: all.filter((c) => c.to?.id === user.id),
    outgoing: all.filter((c) => c.from.id === user.id),
  };
}

/**
 * GET /api/challenges/:id — open links are visible to anyone with the link,
 * direct challenges only to the two players.
 */
export async function getChallengeFor(viewer: UserRow | null, id: string): Promise<Challenge> {
  const row = await loadChallenge(id);
  if (!row) throw notFound('Challenge not found.');
  const isParty = viewer !== null && (viewer.id === row.from_id || viewer.id === row.to_id);
  if (row.to_id !== null && !isParty) throw notFound('Challenge not found.');
  return toChallenge(row);
}
