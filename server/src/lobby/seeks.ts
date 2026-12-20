/**
 * Lobby seeks ("I want to play a 5+3 game").
 *
 * - Real-time and unlimited seeks live in memory: one per user (a new seek
 *   replaces the old one). They disappear when their owner goes offline or
 *   starts a live game (see lobby/index.ts).
 * - Correspondence seeks are stored in `correspondence_seeks` (max 3 per
 *   user) and mirrored in memory, so snapshots never hit the database for
 *   the list itself. This process is the only writer of that table.
 *
 * Accepting a seek is race-safe: the seek is claimed synchronously before
 * any await, so of two simultaneous accepts the first wins and the second
 * gets "Seek no longer available".
 */
import { normalizeTimeControl, type ColorChoice, type CreateSeekRequest, type PublicUser, type Seek, type TimeControl } from '@gir/shared';
import { BOT_CORRESPONDENCE_LIMIT_MESSAGE, botCorrespondenceLimitReached } from '../bots/routes';
import { db } from '../db';
import { createGame, currentLiveGameId, reserveForLiveGame } from '../games/service';
import { newId } from '../lib/ids';
import { UserError } from '../lib/http';
import { findUserById, toPublicUser, type UserRow } from '../users/repo';
import { isLiveTimeControl, parseColorChoice, seatPlayers } from './pairing';

export const MAX_CORRESPONDENCE_SEEKS_PER_USER = 3;
/** Seek creations allowed per user per minute (anti-spam). */
const CREATE_LIMIT_PER_MINUTE = 12;

export interface SeekRecord {
  id: string;
  ownerId: string;
  /** Owner as of creation; snapshots refresh it (ratings / guest upgrades). */
  owner: PublicUser;
  timeControl: TimeControl;
  rated: boolean;
  color: ColorChoice;
  /** A house bot may accept if nobody else does for a while. */
  allowBots: boolean;
  /** Epoch ms. */
  createdAt: number;
  correspondence: boolean;
}

interface CorrespondenceSeekRow {
  id: string;
  user_id: string;
  tc_days: number;
  rated: boolean;
  color: string;
  created_at: Date;
}

const live = new Map<string, SeekRecord>();
const liveByOwner = new Map<string, string>();
const correspondence = new Map<string, SeekRecord>();
/** Seeks currently being accepted (claimed, game not created yet). */
const claimed = new Set<string>();
const createLog = new Map<string, number[]>();
/** Correspondence seeks being inserted, per user (keeps the per-user limit race-free). */
const creatingCorrespondence = new Map<string, number>();
let changed: () => void = () => {};

/** Load stored correspondence seeks and set the change callback. */
export async function initSeeks(onChange: () => void): Promise<void> {
  resetSeeks();
  changed = onChange;
  const rows = await db.query<CorrespondenceSeekRow & UserRow & { allow_bots: boolean }>(
    `SELECT s.id, s.user_id, s.tc_days, s.rated, s.color, s.allow_bots, s.created_at,
            u.username, u.rating, u.rating_rd, u.is_guest, u.is_bot, u.is_founder, u.avatar_id
       FROM correspondence_seeks s JOIN users u ON u.id = s.user_id
      ORDER BY s.created_at`,
  );
  for (const r of rows) {
    const color = parseColorChoice(r.color) ?? 'random';
    correspondence.set(r.id, {
      id: r.id,
      ownerId: r.user_id,
      owner: toPublicUser({ ...r, id: r.user_id }),
      timeControl: { kind: 'correspondence', daysPerMove: r.tc_days },
      rated: r.rated,
      color,
      allowBots: r.allow_bots,
      createdAt: r.created_at.getTime(),
      correspondence: true,
    });
  }
}

/** Forget everything (tests / shutdown). */
export function resetSeeks(): void {
  live.clear();
  liveByOwner.clear();
  correspondence.clear();
  claimed.clear();
  createLog.clear();
  creatingCorrespondence.clear();
  changed = () => {};
}

export function toSeek(rec: SeekRecord, owner: PublicUser = rec.owner): Seek {
  return {
    id: rec.id,
    user: owner,
    timeControl: rec.timeControl,
    rated: rec.rated,
    color: rec.color,
    createdAt: new Date(rec.createdAt).toISOString(),
  };
}

/** All open seeks (unsorted copies). */
export function listSeekRecords(): { live: SeekRecord[]; correspondence: SeekRecord[] } {
  return { live: [...live.values()], correspondence: [...correspondence.values()] };
}

export function getSeekRecord(seekId: string): SeekRecord | undefined {
  return live.get(seekId) ?? correspondence.get(seekId);
}

function checkCreateRate(userId: string): void {
  const now = Date.now();
  const recent = (createLog.get(userId) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= CREATE_LIMIT_PER_MINUTE) throw new UserError('You are creating seeks too quickly. Wait a moment and try again.');
  recent.push(now);
  createLog.set(userId, recent);
  if (createLog.size > 10_000) {
    for (const [id, times] of createLog) if (times.every((t) => now - t >= 60_000)) createLog.delete(id);
  }
}

/** Validate an untrusted CreateSeekRequest. */
export function parseSeekRequest(input: unknown): CreateSeekRequest {
  if (!input || typeof input !== 'object') throw new UserError('Invalid seek.');
  const o = input as Record<string, unknown>;
  const timeControl = normalizeTimeControl(o.timeControl);
  if (!timeControl) throw new UserError('Pick a valid time control.');
  const color = parseColorChoice(o.color);
  if (!color) throw new UserError('Pick black, white or random.');
  if (o.rated !== undefined && typeof o.rated !== 'boolean') throw new UserError('Invalid seek.');
  return { timeControl, rated: o.rated === true, color, allowBots: o.allowBots === true };
}

async function loadUser(userId: string): Promise<UserRow> {
  const user = await findUserById(userId);
  if (!user) throw new UserError('Your session has expired. Reload the page.');
  return user;
}

function removeLive(seekId: string): SeekRecord | undefined {
  const rec = live.get(seekId);
  if (!rec) return undefined;
  live.delete(seekId);
  if (liveByOwner.get(rec.ownerId) === seekId) liveByOwner.delete(rec.ownerId);
  return rec;
}

function insertLive(rec: SeekRecord): void {
  const previous = liveByOwner.get(rec.ownerId);
  if (previous) removeLive(previous);
  live.set(rec.id, rec);
  liveByOwner.set(rec.ownerId, rec.id);
}

/** Create a seek for `userId` (a human via the socket, or a house bot via the keeper). */
export async function createSeek(userId: string, input: unknown): Promise<SeekRecord> {
  const req = parseSeekRequest(input);
  const user = await loadUser(userId);
  if (user.is_guest) {
    if (req.timeControl.kind === 'correspondence') throw new UserError('Create an account to play correspondence games.');
    if (req.rated) throw new UserError('Create an account to play rated games.');
  }
  if (!user.is_bot) checkCreateRate(userId);

  const base = {
    ownerId: user.id,
    owner: toPublicUser(user),
    timeControl: req.timeControl,
    rated: req.rated,
    color: req.color,
    allowBots: req.allowBots && !user.is_bot,
  };

  if (isLiveTimeControl(req.timeControl)) {
    if (!user.is_bot && currentLiveGameId(user.id)) throw new UserError('Finish your current game first.');
    const rec: SeekRecord = { ...base, id: newId(8), createdAt: Date.now(), correspondence: false };
    insertLive(rec);
    changed();
    return rec;
  }

  const inFlight = creatingCorrespondence.get(user.id) ?? 0;
  const mine = [...correspondence.values()].filter((s) => s.ownerId === user.id).length + inFlight;
  if (mine >= MAX_CORRESPONDENCE_SEEKS_PER_USER) {
    throw new UserError(`You can have at most ${MAX_CORRESPONDENCE_SEEKS_PER_USER} correspondence seeks open.`);
  }
  const days = req.timeControl.kind === 'correspondence' ? req.timeControl.daysPerMove : 1;
  creatingCorrespondence.set(user.id, inFlight + 1);
  try {
    const row = await db.one<{ id: string; created_at: Date }>(
      'INSERT INTO correspondence_seeks (id, user_id, tc_days, rated, color, allow_bots) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, created_at',
      [newId(8), user.id, days, req.rated, req.color, base.allowBots],
    );
    const rec: SeekRecord = { ...base, id: row!.id, createdAt: row!.created_at.getTime(), correspondence: true };
    correspondence.set(rec.id, rec);
    changed();
    return rec;
  } finally {
    const left = (creatingCorrespondence.get(user.id) ?? 1) - 1;
    if (left > 0) creatingCorrespondence.set(user.id, left);
    else creatingCorrespondence.delete(user.id);
  }
}

/**
 * Withdraw a seek. Idempotent: cancelling a seek that is already gone
 * succeeds (returns false). Only the owner may cancel.
 */
export async function cancelSeek(userId: string, seekId: unknown): Promise<boolean> {
  if (typeof seekId !== 'string') throw new UserError('Invalid seek.');
  const rec = getSeekRecord(seekId);
  if (!rec || claimed.has(seekId)) return false;
  if (rec.ownerId !== userId) throw new UserError('That is not your seek.');
  if (rec.correspondence) {
    correspondence.delete(seekId);
    await db.query('DELETE FROM correspondence_seeks WHERE id = $1', [seekId]);
  } else {
    removeLive(seekId);
  }
  changed();
  return true;
}

/** Drop a user's real-time/unlimited seek (went offline / started a live game). */
export function removeLiveSeeksOf(userId: string): boolean {
  const id = liveByOwner.get(userId);
  if (!id || claimed.has(id)) return false;
  removeLive(id);
  changed();
  return true;
}

/**
 * Accept a seek as `userId`: creates the game (source 'lobby') and removes
 * the seek plus the acceptor's own real-time seek.
 */
export async function acceptSeek(userId: string, seekId: unknown): Promise<{ gameId: string }> {
  if (typeof seekId !== 'string') throw new UserError('Invalid seek.');
  const unavailable = () => new UserError('Seek no longer available.');
  const first = getSeekRecord(seekId);
  if (!first || claimed.has(seekId)) throw unavailable();
  if (first.ownerId === userId) throw new UserError('You cannot accept your own seek.');

  const acceptor = await loadUser(userId);
  if (first.rated && acceptor.is_guest) throw new UserError('Create an account to play rated games.');
  if (first.correspondence && acceptor.is_guest) throw new UserError('Create an account to play correspondence games.');
  if (!first.correspondence) {
    if (!acceptor.is_bot && currentLiveGameId(acceptor.id)) throw new UserError('Finish your current game first.');
    if (currentLiveGameId(first.ownerId)) throw unavailable();
  } else if (acceptor.is_bot !== first.owner.isBot) {
    // A human against a house bot: bounded number of such correspondence games.
    const humanId = acceptor.is_bot ? first.ownerId : acceptor.id;
    if (await botCorrespondenceLimitReached(humanId)) {
      throw new UserError(acceptor.is_bot ? 'That player has enough correspondence games against the computer.' : BOT_CORRESPONDENCE_LIMIT_MESSAGE);
    }
  }

  // Claim synchronously (no await since the lookup) so concurrent accepts can't both win,
  // and reserve both humans so neither can be seated in another live game meanwhile.
  const rec = getSeekRecord(seekId);
  if (!rec || claimed.has(seekId)) throw unavailable();
  const release = rec.correspondence
    ? () => undefined
    : reserveForLiveGame([
        ...(acceptor.is_bot ? [] : [{ userId: acceptor.id, busy: () => new UserError('Finish your current game first.') }]),
        ...(rec.owner.isBot ? [] : [{ userId: rec.ownerId, busy: unavailable }]),
      ]);
  claimed.add(seekId);
  try {
    if (rec.correspondence) {
      const deleted = await db.one('DELETE FROM correspondence_seeks WHERE id = $1 RETURNING id', [seekId]);
      correspondence.delete(seekId);
      if (!deleted) {
        changed();
        throw unavailable();
      }
    } else {
      removeLive(seekId);
    }

    const seating = seatPlayers(rec.ownerId, rec.color, acceptor.id);
    let gameId: string;
    try {
      const game = await createGame({ ...seating, timeControl: rec.timeControl, rated: rec.rated, source: 'lobby' });
      gameId = game.id;
    } catch (err) {
      await restoreSeek(rec);
      changed();
      throw err;
    }

    const own = liveByOwner.get(acceptor.id);
    if (own) removeLive(own);
    changed();
    return { gameId };
  } finally {
    claimed.delete(seekId);
    release();
  }
}

/** Put a claimed seek back after the game could not be created. */
async function restoreSeek(rec: SeekRecord): Promise<void> {
  if (!rec.correspondence) {
    if (!liveByOwner.has(rec.ownerId)) insertLive(rec);
    return;
  }
  try {
    await db.query(
      'INSERT INTO correspondence_seeks (id, user_id, tc_days, rated, color, allow_bots, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (id) DO NOTHING',
      [rec.id, rec.ownerId, rec.timeControl.kind === 'correspondence' ? rec.timeControl.daysPerMove : 1, rec.rated, rec.color, rec.allowBots, new Date(rec.createdAt)],
    );
    correspondence.set(rec.id, rec);
  } catch (err) {
    console.error('[lobby] could not restore correspondence seek', rec.id, err);
  }
}
