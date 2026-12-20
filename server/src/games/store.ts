/**
 * Game persistence: the `games`, `game_chat` and `rating_history` tables plus
 * the per-user counters and ratings updated when a game ends. Pure SQL; the
 * service decides when to call what.
 */
import type { Color, GameSummary } from '@gir/shared';
import { db, type Queryable } from '../db';
import { newId } from '../lib/ids';
import { publicUsersById } from '../users/repo';
import { rateGame, type Glicko } from './rating';
import { buildSummary, outcomeFor, stateFromRow, stateToParams, type GameRow, type GameState, type Players } from './state';

const UPDATE_GAME_SQL = `UPDATE games SET
  status = $2, moves = $3, move_times = $4, clock_black_ms = $5, clock_white_ms = $6,
  move_deadline = $7, winner = $8, end_reason = $9, draw_offer = $10, takeback_offer = $11,
  rematch_offer = $12, rematch_id = $13, last_move_at = $14, ended_at = $15,
  black_rating_diff = $16, white_rating_diff = $17
WHERE id = $1`;

export async function insertGame(s: GameState, q: Queryable = db): Promise<void> {
  const tc = s.timeControl;
  await q.query(
    `INSERT INTO games (id, status, rated, source, tc_kind, tc_initial, tc_increment, tc_days,
       black_id, white_id, black_rating, white_rating, moves, move_times, clock_black_ms, clock_white_ms,
       move_deadline, rematch_of, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, '[]'::jsonb, '[]'::jsonb, $13, $14, $15, $16, $17)`,
    [
      s.id,
      s.status,
      s.rated,
      s.source,
      tc.kind,
      tc.kind === 'realtime' ? tc.initial : null,
      tc.kind === 'realtime' ? tc.increment : null,
      tc.kind === 'correspondence' ? tc.daysPerMove : null,
      s.blackId,
      s.whiteId,
      s.blackRating,
      s.whiteRating,
      s.clock ? Math.round(s.clock.black) : null,
      s.clock ? Math.round(s.clock.white) : null,
      s.deadline !== null ? new Date(s.deadline) : null,
      s.rematchOf,
      new Date(s.createdAt),
    ],
  );
}

/** Write every mutable column of a game (write-through after each change). */
export async function saveGame(s: GameState, q: Queryable = db): Promise<void> {
  await q.query(UPDATE_GAME_SQL, stateToParams(s));
}

export async function loadGameRow(id: string, q: Queryable = db): Promise<GameRow | null> {
  return q.one<GameRow>('SELECT * FROM games WHERE id = $1', [id]);
}

export async function loadActiveRows(): Promise<GameRow[]> {
  return db.query<GameRow>(`SELECT * FROM games WHERE status = 'active' ORDER BY created_at`);
}

export async function loadPlayers(blackId: string, whiteId: string, q: Queryable = db): Promise<Players | null> {
  const users = await publicUsersById([blackId, whiteId], q);
  const black = users.get(blackId);
  const white = users.get(whiteId);
  return black && white ? { black, white } : null;
}

interface RatingUserRow {
  id: string;
  rating: number;
  rating_rd: number;
  rating_vol: number;
}

/**
 * Persist a game that just ended, in one transaction: the game row, and for
 * finished (not aborted) games both players' counters; for rated games also
 * Glicko-2 ratings, the rating diffs on the game and rating_history rows.
 * Fills `s.blackRatingDiff` / `s.whiteRatingDiff`.
 */
export async function saveEndedGame(s: GameState): Promise<void> {
  await db.tx(async (q) => {
    if (s.status === 'finished') {
      // Lock in id order so two games ending at once can't deadlock.
      const rows = await q.query<RatingUserRow>(
        'SELECT id, rating, rating_rd, rating_vol FROM users WHERE id = ANY($1::text[]) ORDER BY id FOR UPDATE',
        [[s.blackId, s.whiteId]],
      );
      const byId = new Map(rows.map((r) => [r.id, r]));
      const black = byId.get(s.blackId);
      const white = byId.get(s.whiteId);
      if (!black || !white) throw new Error(`game ${s.id}: player rows missing`);

      for (const color of ['black', 'white'] as Color[]) {
        const result = outcomeFor(s, color);
        await q.query(
          `UPDATE users SET games_played = games_played + 1,
             wins = wins + $2, losses = losses + $3, draws = draws + $4 WHERE id = $1`,
          [color === 'black' ? s.blackId : s.whiteId, result === 'win' ? 1 : 0, result === 'loss' ? 1 : 0, result === 'draw' ? 1 : 0],
        );
      }

      if (s.rated) {
        const glicko = (r: RatingUserRow): Glicko => ({ rating: r.rating, rd: r.rating_rd, vol: r.rating_vol });
        const blackScore = s.winner === 'black' ? 1 : s.winner === 'white' ? 0 : 0.5;
        const next = rateGame(glicko(black), glicko(white), blackScore);
        s.blackRatingDiff = Math.round(next.black.rating) - Math.round(black.rating);
        s.whiteRatingDiff = Math.round(next.white.rating) - Math.round(white.rating);
        for (const [row, g] of [
          [black, next.black],
          [white, next.white],
        ] as const) {
          await q.query('UPDATE users SET rating = $2, rating_rd = $3, rating_vol = $4 WHERE id = $1', [row.id, g.rating, g.rd, g.vol]);
          await q.query('INSERT INTO rating_history (user_id, game_id, rating, created_at) VALUES ($1, $2, $3, $4)', [
            row.id,
            s.id,
            Math.round(g.rating),
            new Date(s.endedAt ?? Date.now()),
          ]);
        }
      }
    }
    await saveGame(s, q);
  });
}

/* ------------------------------------------------------------------ */
/* Chat                                                                */
/* ------------------------------------------------------------------ */

export interface ChatRow {
  id: string;
  game_id: string;
  user_id: string | null;
  body: string;
  created_at: Date;
}

/** Most recent chat lines kept per game view. */
export const CHAT_HISTORY_LIMIT = 200;

export async function insertChat(gameId: string, userId: string | null, body: string): Promise<ChatRow> {
  const row = await db.one<ChatRow>(
    'INSERT INTO game_chat (id, game_id, user_id, body) VALUES ($1, $2, $3, $4) RETURNING *',
    [newId(12), gameId, userId, body],
  );
  return row!;
}

export async function listChat(gameId: string): Promise<ChatRow[]> {
  const rows = await db.query<ChatRow>(
    `SELECT * FROM (SELECT * FROM game_chat WHERE game_id = $1 ORDER BY created_at DESC, id DESC LIMIT $2) t
     ORDER BY created_at, id`,
    [gameId, CHAT_HISTORY_LIMIT],
  );
  return rows;
}

/* ------------------------------------------------------------------ */
/* Game history of a user                                              */
/* ------------------------------------------------------------------ */

export type HistoryFilter = 'all' | 'rated' | 'wins' | 'losses' | 'draws';
export const HISTORY_FILTERS: readonly HistoryFilter[] = ['all', 'rated', 'wins', 'losses', 'draws'];
export const HISTORY_PAGE_SIZE = 20;

const FILTER_SQL: Record<HistoryFilter, string> = {
  all: `status IN ('finished', 'aborted')`,
  rated: `status = 'finished' AND rated`,
  wins: `status = 'finished' AND ((black_id = $1 AND winner = 'black') OR (white_id = $1 AND winner = 'white'))`,
  losses: `status = 'finished' AND ((black_id = $1 AND winner = 'white') OR (white_id = $1 AND winner = 'black'))`,
  draws: `status = 'finished' AND winner IS NULL`,
};

/** Ended games of a user, newest first, one page (plus whether more exist). */
export async function listUserGames(userId: string, filter: HistoryFilter, page: number): Promise<{ items: GameSummary[]; hasMore: boolean }> {
  const rows = await db.query<GameRow>(
    `SELECT * FROM games WHERE (black_id = $1 OR white_id = $1) AND ${FILTER_SQL[filter]}
     ORDER BY created_at DESC, id DESC LIMIT $2 OFFSET $3`,
    [userId, HISTORY_PAGE_SIZE + 1, page * HISTORY_PAGE_SIZE],
  );
  const hasMore = rows.length > HISTORY_PAGE_SIZE;
  const pageRows = rows.slice(0, HISTORY_PAGE_SIZE);
  const users = await publicUsersById(pageRows.flatMap((r) => [r.black_id, r.white_id]));
  const now = Date.now();
  const items: GameSummary[] = [];
  for (const r of pageRows) {
    const black = users.get(r.black_id);
    const white = users.get(r.white_id);
    if (black && white) items.push(buildSummary(stateFromRow(r, now), { black, white }));
  }
  return { items, hasMore };
}
