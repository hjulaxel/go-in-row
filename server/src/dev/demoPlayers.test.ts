import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { positionAfter, type LeaderboardEntry } from '@gir/shared';
import { validateNewUsername } from '../auth/validation';
import { db } from '../db';
import { startTestServer, type TestServer } from '../testing/harness';
import { DEMO_NAMES, isLocalDatabase, removeDemoPlayers, seedDemoPlayers } from './demoPlayers';

let srv: TestServer;
beforeAll(async () => {
  srv = await startTestServer();
});
afterAll(async () => {
  await srv.close();
});

describe('demo players', () => {
  it('has 100 distinct names a member could register', () => {
    expect(new Set(DEMO_NAMES.map((n) => n.toLowerCase())).size).toBe(100);
    for (const n of DEMO_NAMES) expect(() => validateNewUsername(n), n).not.toThrow();
  });

  it('adds 100 members with a few legal games each, at most two days a week, and removes them again', async () => {
    const now = Date.now();
    await seedDemoPlayers(db, { now, moveTimeMs: 2 });
    // Running it again replaces the set instead of adding to it.
    await seedDemoPlayers(db, { now, moveTimeMs: 2 });

    const board = (await (await srv.client()).get<LeaderboardEntry[]>('/api/leaderboard')).filter((e) => e.user.id.startsWith('demo-'));
    expect(board).toHaveLength(100);
    for (const e of board) {
      expect(e.user).toMatchObject({ isBot: false, isGuest: false });
      expect(e.online).toBe(false);
      expect(e.games).toBeGreaterThanOrEqual(2);
      expect(e.games).toBeLessThanOrEqual(6);
    }

    const games = await db.query<{ black_id: string; white_id: string; moves: string[]; end_reason: string; winner: string | null; created_at: Date; ended_at: Date }>(
      `SELECT * FROM games WHERE id LIKE 'demo-%'`,
    );
    const perWeek = new Map<string, number>();
    for (const g of games) {
      expect(g.ended_at.getTime()).toBeLessThan(now);
      const outcome = positionAfter(g.moves).outcome; // throws on an illegal move
      if (g.end_reason === 'five') expect(outcome?.winner).toBe(g.winner);
      const week = Math.floor((now - g.created_at.getTime()) / (7 * 86_400_000));
      for (const id of [g.black_id, g.white_id]) perWeek.set(`${id}/${week}`, (perWeek.get(`${id}/${week}`) ?? 0) + 1);
    }
    expect(Math.max(...perWeek.values())).toBeLessThanOrEqual(2);

    expect(await removeDemoPlayers(db)).toBe(100);
    expect(await db.query(`SELECT id FROM games WHERE id LIKE 'demo-%'`)).toHaveLength(0);
  }, 120_000);

  it('refuses databases that are not on this machine', () => {
    expect(isLocalDatabase('', false)).toBe(true);
    expect(isLocalDatabase('postgres://u:p@localhost:5432/gir', false)).toBe(true);
    expect(isLocalDatabase('postgres://u:p@db.example.com/gir', false)).toBe(false);
    expect(isLocalDatabase('', true)).toBe(false);
  });
});
