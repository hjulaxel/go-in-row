/** User persistence + mapping to wire types. Shared by every module. */
import { DEFAULT_PREFERENCES, isBoardTheme, PROVISIONAL_RD, type Me, type Preferences, type PublicUser } from '@gir/shared';
import { db, type Queryable } from '../db';
import { newId } from '../lib/ids';

export interface UserRow {
  id: string;
  username: string;
  username_lower: string;
  password_hash: string | null;
  is_guest: boolean;
  is_bot: boolean;
  /** One of the first players: shown with an OG badge after the name. */
  is_founder: boolean;
  rating: number;
  rating_rd: number;
  rating_vol: number;
  games_played: number;
  wins: number;
  losses: number;
  draws: number;
  bio: string;
  preferences: Partial<Preferences>;
  bot_level: number | null;
  /** Current profile picture (avatars.id), null = generated avatar. */
  avatar_id: string | null;
  created_at: Date;
  last_seen_at: Date;
}

/** Column list for SELECTs that feed toPublicUser (avoid leaking password_hash by accident). */
export const PUBLIC_USER_COLUMNS = 'id, username, rating, rating_rd, is_guest, is_bot, is_founder, avatar_id';

/** Where a profile picture is served (GET /api/avatars/:id, social/avatars.ts). */
export const avatarUrl = (avatarId: string | null): string | null => (avatarId ? `/api/avatars/${avatarId}` : null);

export function toPublicUser(
  u: Pick<UserRow, 'id' | 'username' | 'rating' | 'rating_rd' | 'is_guest' | 'is_bot' | 'is_founder' | 'avatar_id'>,
): PublicUser {
  return {
    id: u.id,
    username: u.username,
    rating: Math.round(u.rating),
    provisional: u.rating_rd > PROVISIONAL_RD,
    isBot: u.is_bot,
    isGuest: u.is_guest,
    isFounder: u.is_founder,
    avatarUrl: avatarUrl(u.avatar_id),
  };
}

export function toMe(u: UserRow): Me {
  const preferences = { ...DEFAULT_PREFERENCES, ...(u.preferences ?? {}) };
  // A board theme that was retired (slate, green) falls back to the default.
  if (!isBoardTheme(preferences.boardTheme)) preferences.boardTheme = DEFAULT_PREFERENCES.boardTheme;
  return {
    ...toPublicUser(u),
    preferences,
    createdAt: u.created_at.toISOString(),
  };
}

export async function findUserById(id: string, q: Queryable = db): Promise<UserRow | null> {
  return q.one<UserRow>('SELECT * FROM users WHERE id = $1', [id]);
}

export async function findUserByUsername(username: string, q: Queryable = db): Promise<UserRow | null> {
  return q.one<UserRow>('SELECT * FROM users WHERE username_lower = $1', [username.toLowerCase()]);
}

/** Many users by id, as PublicUser, keyed by id. */
export async function publicUsersById(ids: string[], q: Queryable = db): Promise<Map<string, PublicUser>> {
  const unique = [...new Set(ids)];
  const map = new Map<string, PublicUser>();
  if (!unique.length) return map;
  const rows = await q.query<UserRow>(`SELECT ${PUBLIC_USER_COLUMNS} FROM users WHERE id = ANY($1::text[])`, [unique]);
  for (const r of rows) map.set(r.id, toPublicUser(r));
  return map;
}

export async function createUser(
  opts: { username: string; passwordHash?: string | null; isGuest?: boolean; isBot?: boolean; rating?: number; ratingRd?: number; botLevel?: number | null },
  q: Queryable = db,
): Promise<UserRow> {
  const row = await q.one<UserRow>(
    `INSERT INTO users (id, username, username_lower, password_hash, is_guest, is_bot, rating, rating_rd, bot_level)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
    [
      newId(10),
      opts.username,
      opts.username.toLowerCase(),
      opts.passwordHash ?? null,
      opts.isGuest ?? false,
      opts.isBot ?? false,
      opts.rating ?? 1500,
      opts.ratingRd ?? 350,
      opts.botLevel ?? null,
    ],
  );
  return row!;
}

/** True for a Postgres unique-constraint violation (e.g. a username taken a moment ago). */
export function isUniqueViolation(err: unknown): boolean {
  return !!err && typeof err === 'object' && (err as { code?: unknown }).code === '23505';
}

/** Create an anonymous guest with a unique "guest-1234" style name. */
export async function createGuestUser(q: Queryable = db): Promise<UserRow> {
  for (let attempt = 0; attempt < 20; attempt++) {
    const digits = attempt < 10 ? 4 : 6;
    const n = Math.floor(Math.random() * 10 ** digits)
      .toString()
      .padStart(digits, '0');
    const name = `guest-${n}`;
    const row = await q.one<UserRow>(
      `INSERT INTO users (id, username, username_lower, is_guest) VALUES ($1, $2, $2, TRUE)
       ON CONFLICT (username_lower) DO NOTHING RETURNING *`,
      [newId(10), name],
    );
    if (row) return row; // otherwise the name is taken (possibly a moment ago): try another
  }
  throw new Error('Could not allocate a guest name');
}

export async function touchLastSeen(userId: string): Promise<void> {
  await db.query('UPDATE users SET last_seen_at = now() WHERE id = $1', [userId]);
}
