import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '../db';
import { sleep, startTestServer, type TestServer } from '../testing/harness';
import { createUser } from '../users/repo';
import { GUEST_RETENTION_DAYS, runHousekeeping } from './housekeeping';

let srv: TestServer;
beforeAll(async () => {
  srv = await startTestServer();
});
afterAll(async () => {
  await srv.close();
});

const exists = async (userId: string) => !!(await db.one('SELECT 1 FROM users WHERE id = $1', [userId]));

async function age(userId: string, days: number): Promise<void> {
  await db.query(`UPDATE users SET last_seen_at = now() - make_interval(days => $2) WHERE id = $1`, [userId, days]);
}

describe('housekeeping', () => {
  it('removes expired sessions and stale guests without games, keeping everyone else', async () => {
    const staleGuest = await srv.client();
    const guestWithGame = await srv.client();
    const recentGuest = await srv.client();
    const onlineGuest = await srv.client();
    const oldAccount = await srv.client();
    await oldAccount.register('OldTimer');
    const opponent = await createUser({ username: 'Opponent' });

    for (const c of [staleGuest, guestWithGame, onlineGuest, oldAccount]) await age(c.me.id, GUEST_RETENTION_DAYS + 1);
    await age(recentGuest.me.id, GUEST_RETENTION_DAYS - 1);

    // A game keeps a guest forever; other rows referencing the stale guest cascade away.
    await db.query(
      `INSERT INTO games (id, status, rated, source, tc_kind, black_id, white_id, black_rating, white_rating)
       VALUES ('hkgame01', 'finished', FALSE, 'lobby', 'unlimited', $1, $2, 1500, 1500)`,
      [guestWithGame.me.id, opponent.id],
    );
    await db.query(
      `INSERT INTO challenges (id, from_id, tc_kind, rated, color, status, expires_at)
       VALUES ('hkchal01', $1, 'unlimited', FALSE, 'random', 'pending', now() + interval '1 day')`,
      [staleGuest.me.id],
    );
    await db.query(`INSERT INTO correspondence_seeks (id, user_id, tc_days, rated, color) VALUES ('hkseek01', $1, 3, FALSE, 'random')`, [
      staleGuest.me.id,
    ]);
    await db.query(
      `INSERT INTO notifications (id, user_id, kind, actor_id, body) VALUES ('hknote01', $1, 'gameStarted', $2, 'x')`,
      [opponent.id, staleGuest.me.id],
    );

    // A socket keeps a guest that has not made an HTTP request in a long time.
    await onlineGuest.socket();
    await sleep(150); // let the connect's last-seen update land first
    await age(onlineGuest.me.id, GUEST_RETENTION_DAYS + 1);

    // An expired session of the account.
    await db.query(`INSERT INTO sessions (id, user_id, expires_at) VALUES ('expired-session', $1, now() - interval '1 minute')`, [
      oldAccount.me.id,
    ]);

    const result = await runHousekeeping();
    expect(result.sessions).toBeGreaterThanOrEqual(1);
    expect(result.guests).toBe(1);

    expect(await exists(staleGuest.me.id)).toBe(false);
    expect(await exists(guestWithGame.me.id)).toBe(true);
    expect(await exists(recentGuest.me.id)).toBe(true);
    expect(await exists(onlineGuest.me.id)).toBe(true);
    expect(await exists(oldAccount.me.id)).toBe(true);
    expect(await db.one(`SELECT 1 FROM sessions WHERE id = 'expired-session'`)).toBe(null);
    expect(await db.one(`SELECT 1 FROM challenges WHERE id = 'hkchal01'`)).toBe(null);
    expect(await db.one(`SELECT 1 FROM correspondence_seeks WHERE id = 'hkseek01'`)).toBe(null);
    // Notifications the guest caused for others survive, without the actor.
    expect(await db.one(`SELECT actor_id FROM notifications WHERE id = 'hknote01'`)).toEqual({ actor_id: null });

    // The deleted guest's browser simply gets a new guest next time.
    const staleId = staleGuest.me.id;
    const fresh = await staleGuest.session();
    expect(fresh.isGuest).toBe(true);
    expect(fresh.id).not.toBe(staleId);

    // Running again finds nothing to do.
    expect(await runHousekeeping()).toEqual({ sessions: 0, guests: 0 });
    onlineGuest.closeSockets();
  });
});
