/**
 * Periodic cleanup: expired sessions and abandoned guest accounts.
 *
 * Every visitor gets a guest user row, so without cleanup the users table
 * would grow with one-off visitors. A guest is removed once it has not been
 * seen for GUEST_RETENTION_DAYS, is not connected right now, and has no
 * games (games keep their players forever). Rows that reference the guest —
 * sessions, notifications, friendships, challenges, seeks, rating history —
 * are removed by ON DELETE CASCADE.
 *
 * Runs once shortly after boot, then hourly. Timers are unref'd so they never
 * keep the process alive.
 */
import { db } from '../db';
import { onlineUserIds } from '../realtime/io';

export const GUEST_RETENTION_DAYS = 14;
const BOOT_DELAY_MS = 60_000;
const INTERVAL_MS = 3600_000;
const BATCH_SIZE = 500;
const MAX_BATCHES_PER_RUN = 20;

let bootTimer: NodeJS.Timeout | null = null;
let interval: NodeJS.Timeout | null = null;
let running = false;

export interface HousekeepingResult {
  sessions: number;
  guests: number;
}

const CANDIDATES_SQL = `
  SELECT c.id FROM users c
  WHERE c.is_guest AND c.last_seen_at < now() - make_interval(days => $1)
    AND NOT (c.id = ANY($2::text[]))
    AND NOT EXISTS (SELECT 1 FROM games g WHERE g.black_id = c.id)
    AND NOT EXISTS (SELECT 1 FROM games g WHERE g.white_id = c.id)
  ORDER BY c.last_seen_at ASC
  LIMIT $3`;

/**
 * Delete one batch of stale guests. If the bulk delete fails (a table added
 * later references users without ON DELETE CASCADE), fall back to deleting
 * one by one so a single blocked guest can't stall the whole cleanup.
 * Returns [deleted, candidates].
 */
async function deleteGuestBatch(online: string[]): Promise<[number, number]> {
  try {
    const rows = await db.query<{ id: string }>(`DELETE FROM users WHERE id IN (${CANDIDATES_SQL}) RETURNING id`, [
      GUEST_RETENTION_DAYS,
      online,
      BATCH_SIZE,
    ]);
    return [rows.length, rows.length];
  } catch (err) {
    console.warn('[social] bulk guest cleanup failed, deleting one by one:', (err as Error).message);
  }
  const candidates = await db.query<{ id: string }>(CANDIDATES_SQL, [GUEST_RETENTION_DAYS, online, BATCH_SIZE]);
  let deleted = 0;
  for (const { id } of candidates) {
    try {
      deleted += (await db.query('DELETE FROM users WHERE id = $1 AND is_guest RETURNING id', [id])).length;
    } catch {
      // Still referenced somewhere; it stays until that reference is gone.
    }
  }
  return [deleted, candidates.length];
}

/** One cleanup pass. Exported for tests. */
export async function runHousekeeping(): Promise<HousekeepingResult> {
  const sessions = (await db.query('DELETE FROM sessions WHERE expires_at < now() RETURNING id')).length;
  // Google/Apple sign-ins never finished (auth/oauth/routes.ts).
  await db.query('DELETE FROM oauth_flows WHERE expires_at < now()');
  // Links in e-mails nobody clicked (auth/email).
  await db.query('DELETE FROM email_tokens WHERE expires_at < now()');
  const online = onlineUserIds();
  let guests = 0;
  for (let batch = 0; batch < MAX_BATCHES_PER_RUN; batch++) {
    const [deleted, candidates] = await deleteGuestBatch(online);
    guests += deleted;
    // Stop when this was the last batch, or nothing could be deleted (avoid spinning on blocked rows).
    if (candidates < BATCH_SIZE || deleted === 0) break;
  }
  return { sessions, guests };
}

async function tick(): Promise<void> {
  if (running) return;
  running = true;
  try {
    const result = await runHousekeeping();
    if (result.sessions || result.guests) {
      console.log(`[social] housekeeping: removed ${result.sessions} expired sessions, ${result.guests} stale guests`);
    }
  } catch (err) {
    console.error('[social] housekeeping failed', err);
  } finally {
    running = false;
  }
}

export function startHousekeeping(): void {
  stopHousekeeping();
  bootTimer = setTimeout(() => {
    bootTimer = null;
    void tick();
  }, BOOT_DELAY_MS);
  bootTimer.unref();
  interval = setInterval(() => void tick(), INTERVAL_MS);
  interval.unref();
}

export function stopHousekeeping(): void {
  if (bootTimer) clearTimeout(bootTimer);
  if (interval) clearInterval(interval);
  bootTimer = null;
  interval = null;
}
