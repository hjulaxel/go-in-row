/**
 * Player directory: profiles, user search and the leaderboard.
 *
 *   GET /api/users?search=al     → PublicUser[]        (≤10, registered + bots)
 *   GET /api/users/:username     → UserProfile         (guests are anonymous: 404)
 *   GET /api/leaderboard         → LeaderboardEntry[]  (every member with a finished game)
 */
import { Router } from 'express';
import type { LeaderboardEntry, PublicUser, RatingPoint, UserProfile } from '@gir/shared';
import { db } from '../db';
import { notFound, route } from '../lib/http';
import { findUserByUsername, PUBLIC_USER_COLUMNS, toPublicUser, type UserRow } from '../users/repo';
import { friendshipState } from './friends';
import { isUserOnline, liveGameIdOf } from './status';
import { normalizeSearchTerm } from './validation';

export const SEARCH_LIMIT = 10;
/** Finished games (rated or casual) a member needs to be listed. */
export const LEADERBOARD_MIN_GAMES = 1;
/** Most recent rating points sent with a profile. */
export const RATING_HISTORY_LIMIT = 500;

/** Rating points oldest → newest; a single point at sign-up when there are none, so charts always render. */
async function ratingHistory(user: UserRow): Promise<RatingPoint[]> {
  const rows = await db.query<{ rating: number; created_at: Date }>(
    `SELECT rating, created_at FROM (
       SELECT rating, created_at FROM rating_history WHERE user_id = $1
       ORDER BY created_at DESC LIMIT $2
     ) recent ORDER BY created_at ASC`,
    [user.id, RATING_HISTORY_LIMIT],
  );
  if (!rows.length) return [{ at: user.created_at.toISOString(), rating: Math.round(user.rating) }];
  const points = rows.map((r) => ({ at: r.created_at.toISOString(), rating: Math.round(r.rating) }));
  if (rows.length < RATING_HISTORY_LIMIT) {
    // The whole history fits: start the chart at sign-up with the rating the
    // player had before their first rated game, so one game draws a line.
    const first = await db.one<{ rating: number }>(
      `SELECT CASE WHEN g.black_id = $1 THEN g.black_rating ELSE g.white_rating END AS rating
         FROM rating_history rh JOIN games g ON g.id = rh.game_id
        WHERE rh.user_id = $1
        ORDER BY rh.created_at ASC LIMIT 1`,
      [user.id],
    );
    if (first) points.unshift({ at: user.created_at.toISOString(), rating: Math.round(first.rating) });
  }
  return points;
}

/** Full profile of `target` as seen by `viewer` (null = anonymous request). */
export async function buildProfile(target: UserRow, viewer: UserRow | null): Promise<UserProfile> {
  const history = await ratingHistory(target);
  const friendship = await friendshipState(viewer, target);
  const online = isUserOnline(target);
  return {
    user: toPublicUser(target),
    bio: target.bio,
    createdAt: target.created_at.toISOString(),
    lastSeenAt: (online ? new Date() : target.last_seen_at).toISOString(),
    online,
    playingGameId: liveGameIdOf(target.id),
    stats: { games: target.games_played, wins: target.wins, losses: target.losses, draws: target.draws },
    ratingHistory: history,
    friendship,
  };
}

/** Registered players and bots whose name starts with `term`: exact match first, then the most active. */
export async function searchUsers(term: string): Promise<PublicUser[]> {
  const rows = await db.query<UserRow>(
    `SELECT ${PUBLIC_USER_COLUMNS} FROM users
     WHERE NOT is_guest AND starts_with(username_lower, $1)
     ORDER BY (username_lower = $1) DESC, games_played DESC, username_lower ASC
     LIMIT $2`,
    [term, SEARCH_LIMIT],
  );
  return rows.map(toPublicUser);
}

/**
 * Every member with at least LEADERBOARD_MIN_GAMES finished game, plus the
 * house bots. Players with a rated game are ranked by rating; those who only
 * played casual games follow, unranked, the most active first.
 */
export async function leaderboard(): Promise<LeaderboardEntry[]> {
  const rows = await db.query<UserRow & { ranked: boolean }>(
    `SELECT * FROM (
       SELECT ${PUBLIC_USER_COLUMNS}, username_lower, games_played, (
         is_bot
         OR EXISTS (SELECT 1 FROM rating_history rh WHERE rh.user_id = u.id)
         OR EXISTS (SELECT 1 FROM games g WHERE g.black_id = u.id AND g.rated AND g.status = 'finished')
         OR EXISTS (SELECT 1 FROM games g WHERE g.white_id = u.id AND g.rated AND g.status = 'finished')
       ) AS ranked
       FROM users u
       WHERE NOT is_guest AND (is_bot OR games_played >= $1)
     ) members
     ORDER BY ranked DESC, CASE WHEN ranked THEN rating END DESC, games_played DESC, username_lower ASC`,
    [LEADERBOARD_MIN_GAMES],
  );
  return rows.map((row, i) => ({ rank: row.ranked ? i + 1 : null, user: toPublicUser(row), games: row.games_played, online: isUserOnline(row) }));
}

export function playersRouter(): Router {
  const r = Router();

  r.get(
    '/users',
    route(async (req): Promise<PublicUser[]> => {
      const term = normalizeSearchTerm(req.query.search);
      return term ? searchUsers(term) : [];
    }),
  );

  r.get(
    '/users/:username',
    route(async (req): Promise<UserProfile> => {
      const raw = req.params.username ?? '';
      const target = raw.length <= 40 ? await findUserByUsername(raw.replace(/^@/, '')) : null;
      if (!target || target.is_guest) throw notFound('No such player.');
      return buildProfile(target, req.user);
    }),
  );

  r.get(
    '/leaderboard',
    route(async (): Promise<LeaderboardEntry[]> => leaderboard()),
  );

  return r;
}
