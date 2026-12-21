import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { LeaderboardEntry, PublicUser, UserProfile } from '@gir/shared';
import { db } from '../db';
import { bus } from '../lib/bus';
import { startTestServer, sleep, TestClient, type TestServer } from '../testing/harness';
import { createUser } from '../users/repo';
import { RATING_HISTORY_LIMIT } from './players';

let srv: TestServer;
beforeAll(async () => {
  srv = await startTestServer();
});
afterAll(async () => {
  await srv.close();
});

async function account(username: string): Promise<TestClient> {
  const c = await srv.client();
  await c.register(username);
  return c;
}

async function setStats(userId: string, fields: { rating?: number; rd?: number; games?: number; wins?: number }): Promise<void> {
  await db.query(
    `UPDATE users SET rating = COALESCE($2, rating), rating_rd = COALESCE($3, rating_rd),
       games_played = COALESCE($4, games_played), wins = COALESCE($5, wins) WHERE id = $1`,
    [userId, fields.rating ?? null, fields.rd ?? null, fields.games ?? null, fields.wins ?? null],
  );
}

async function addRatingPoint(userId: string, rating: number, at: Date): Promise<void> {
  await db.query('INSERT INTO rating_history (user_id, rating, created_at) VALUES ($1, $2, $3)', [userId, rating, at]);
}

describe('GET /api/users?search=', () => {
  it('prefix-matches registered players and bots, exact match first, then most active', async () => {
    const sam = await account('Sam');
    const samuel = await account('Samuel');
    const samantha = await account('samantha');
    const bot = await createUser({ username: 'SamBot', isBot: true, botLevel: 3 });
    await setStats(sam.me.id, { games: 1 });
    await setStats(samuel.me.id, { games: 50 });
    await setStats(samantha.me.id, { games: 20 });
    await setStats(bot.id, { games: 5 });

    const viewer = await srv.client();
    const results = await viewer.get<PublicUser[]>('/api/users?search=SAM');
    expect(results.map((u) => u.username)).toEqual(['Sam', 'Samuel', 'samantha', 'SamBot']);
    expect(results.find((u) => u.username === 'SamBot')?.isBot).toBe(true);
    expect(results[0]).toEqual({ id: sam.me.id, username: 'Sam', rating: 1500, provisional: true, isBot: false, isGuest: false, isFounder: false, avatarUrl: null });

    expect((await viewer.get<PublicUser[]>('/api/users?search=@samu')).map((u) => u.username)).toEqual(['Samuel']);
  });

  it('never returns guests and caps the result size', async () => {
    const guest = await srv.client();
    const res = await guest.get<PublicUser[]>(`/api/users?search=${guest.me.username}`);
    expect(res).toEqual([]);
    expect(await guest.get<PublicUser[]>('/api/users?search=guest')).toEqual([]);

    for (let i = 0; i < 12; i++) await createUser({ username: `many${i}` });
    expect(await guest.get<PublicUser[]>('/api/users?search=many')).toHaveLength(10);
  });

  it('treats empty and impossible terms as no match, and wildcards literally', async () => {
    const c = await srv.client();
    expect(await c.get('/api/users')).toEqual([]);
    expect(await c.get('/api/users?search=')).toEqual([]);
    expect(await c.get('/api/users?search=%25')).toEqual([]);
    expect(await c.get('/api/users?search=_')).toEqual([]);
    expect((await c.request('GET', '/api/users?search=a&search=b')).status).toBe(400);
  });

  it('works without a session', async () => {
    const anon = new TestClient(srv.url);
    expect((await anon.get<PublicUser[]>('/api/users?search=samuel')).map((u) => u.username)).toEqual(['Samuel']);
  });
});

describe('GET /api/users/:username', () => {
  it('returns stats, bio, presence and a placeholder rating point for new players', async () => {
    const zoe = await account('Zoe');
    await setStats(zoe.me.id, { games: 7, wins: 4 });
    await db.query('UPDATE users SET losses = 2, draws = 1, bio = $2 WHERE id = $1', [zoe.me.id, 'Hi there']);

    const viewer = await srv.client();
    const profile = await viewer.get<UserProfile>('/api/users/ZOE');
    expect(profile.user.username).toBe('Zoe');
    expect(profile.bio).toBe('Hi there');
    expect(profile.stats).toEqual({ games: 7, wins: 4, losses: 2, draws: 1 });
    expect(profile.online).toBe(false);
    expect(profile.playingGameId).toBe(null);
    expect(profile.friendship).toBe('none');
    expect(profile.ratingHistory).toEqual([{ at: profile.createdAt, rating: 1500 }]);
    expect(Date.parse(profile.lastSeenAt)).not.toBeNaN();

    // Online while a socket is open.
    await zoe.socket();
    await sleep(50);
    expect((await viewer.get<UserProfile>('/api/users/zoe')).online).toBe(true);
    zoe.closeSockets();
  });

  it('returns the rating history oldest first, capped to the most recent points', async () => {
    const yan = await account('Yan');
    const start = Date.UTC(2026, 0, 1);
    const total = RATING_HISTORY_LIMIT + 5;
    const values: string[] = [];
    const params: unknown[] = [yan.me.id];
    for (let i = 0; i < total; i++) {
      params.push(1500 + i, new Date(start + i * 60_000));
      values.push(`($1, $${params.length - 1}, $${params.length})`);
    }
    await db.query(`INSERT INTO rating_history (user_id, rating, created_at) VALUES ${values.join(',')}`, params);

    const profile = await yan.get<UserProfile>('/api/users/yan');
    expect(profile.friendship).toBe('self');
    expect(profile.ratingHistory).toHaveLength(RATING_HISTORY_LIMIT);
    expect(profile.ratingHistory[0].rating).toBe(1505);
    expect(profile.ratingHistory.at(-1)!.rating).toBe(1500 + total - 1);
    const times = profile.ratingHistory.map((p) => Date.parse(p.at));
    expect([...times].sort((a, b) => a - b)).toEqual(times);
  });

  it('marks founders, and only founders, wherever the player is shown', async () => {
    const founder = await account('Foundling');
    const other = await account('Follower');
    expect(founder.me.isFounder).toBe(false);
    await db.query('UPDATE users SET is_founder = TRUE WHERE id = $1', [founder.me.id]);

    const viewer = await srv.client();
    expect((await viewer.get<UserProfile>('/api/users/foundling')).user.isFounder).toBe(true);
    expect((await viewer.get<UserProfile>('/api/users/follower')).user.isFounder).toBe(false);
    const found = await viewer.get<PublicUser[]>('/api/users?search=fo');
    expect(Object.fromEntries(found.map((u) => [u.username, u.isFounder]))).toMatchObject({ Foundling: true, Follower: false });
    expect((await founder.get<{ user: PublicUser }>('/api/session')).user.isFounder).toBe(true);
    expect((await other.get<{ user: PublicUser }>('/api/session')).user.isFounder).toBe(false);
  });

  it('shows house bots as always online', async () => {
    await createUser({ username: 'ProfileBot', isBot: true, botLevel: 5, rating: 1800 });
    const profile = await (await srv.client()).get<UserProfile>('/api/users/profilebot');
    expect(profile.user.isBot).toBe(true);
    expect(profile.user.rating).toBe(1800);
    expect(profile.online).toBe(true);
    expect(profile.friendship).toBe('none');
  });

  it('reports the friendship as seen by the viewer', async () => {
    const ann = await account('AnnProfile');
    const ben = await account('BenProfile');
    expect((await ann.get<UserProfile>('/api/users/benprofile')).friendship).toBe('none');
    await ann.post('/api/friends/requests', { username: 'BenProfile' });
    expect((await ann.get<UserProfile>('/api/users/benprofile')).friendship).toBe('requestSent');
    expect((await ben.get<UserProfile>('/api/users/annprofile')).friendship).toBe('requestReceived');
    await ben.post(`/api/friends/requests/${ann.me.id}/accept`);
    expect((await ann.get<UserProfile>('/api/users/benprofile')).friendship).toBe('friends');
    expect((await ben.get<UserProfile>('/api/users/annprofile')).friendship).toBe('friends');
    // Guests and anonymous visitors see no relation.
    expect((await (await srv.client()).get<UserProfile>('/api/users/annprofile')).friendship).toBe('none');
    expect((await new TestClient(srv.url).get<UserProfile>('/api/users/annprofile')).friendship).toBe('none');
  });

  it('404s guests and unknown names', async () => {
    const guest = await srv.client();
    const viewer = await srv.client();
    expect((await viewer.request('GET', `/api/users/${guest.me.username}`)).status).toBe(404);
    expect((await guest.request('GET', `/api/users/${guest.me.username}`)).status).toBe(404);
    expect((await viewer.request('GET', '/api/users/nobody-here')).status).toBe(404);
    expect((await viewer.request('GET', `/api/users/${'x'.repeat(100)}`)).status).toBe(404);
  });
});

describe('GET /api/leaderboard', () => {
  it('ranks rated members and bots by rating, then lists casual-only members, skipping guests and members with one game', async () => {
    // Fresh names so other tests' players (no rating history) don't interfere.
    const top = await account('LbTop');
    const mid = await account('LbMid');
    const unrated = await account('LbUnrated');
    const bot = await createUser({ username: 'LbBot', isBot: true, botLevel: 4, rating: 1650, ratingRd: 60 });
    await setStats(top.me.id, { rating: 1720.4, rd: 80, games: 12 });
    await setStats(mid.me.id, { rating: 1600, rd: 150, games: 3 });
    await setStats(unrated.me.id, { rating: 2000, games: 4 });
    await addRatingPoint(top.me.id, 1720, new Date());
    await addRatingPoint(mid.me.id, 1600, new Date());

    // A rated finished game also qualifies.
    const viaGame = await account('LbViaGame');
    await setStats(viaGame.me.id, { rating: 1550, games: 2 });
    await db.query(
      `INSERT INTO games (id, status, rated, source, tc_kind, tc_initial, tc_increment, black_id, white_id, black_rating, white_rating)
       VALUES ('lbgame01', 'finished', TRUE, 'lobby', 'realtime', 300, 3, $1, $2, 1500, 1650)`,
      [viaGame.me.id, bot.id],
    );

    // Equal ratings: more games first.
    const tieA = await account('LbTieA');
    const tieB = await account('LbTieB');
    await setStats(tieA.me.id, { rating: 1400, games: 2 });
    await setStats(tieB.me.id, { rating: 1400, games: 9 });
    await addRatingPoint(tieA.me.id, 1400, new Date());
    await addRatingPoint(tieB.me.id, 1400, new Date());

    // One game isn't enough, rated or not.
    const once = await account('LbOnce');
    await setStats(once.me.id, { rating: 1650, games: 1 });
    await addRatingPoint(once.me.id, 1650, new Date());

    await top.socket();
    await sleep(50);

    const board = await (await srv.client()).get<LeaderboardEntry[]>('/api/leaderboard');
    const names = board.map((e) => e.user.username);
    expect(names.filter((n) => n.startsWith('Lb'))).toEqual(['LbTop', 'LbBot', 'LbMid', 'LbViaGame', 'LbTieB', 'LbTieA', 'LbUnrated']);
    expect(board.every((e) => !e.user.isGuest)).toBe(true);
    const ranked = board.filter((e) => e.rank !== null);
    ranked.forEach((e, i) => expect(e.rank).toBe(i + 1));
    // Casual games only: listed last, without a rank, whatever the rating.
    expect(board.slice(ranked.length).map((e) => e.user.username)).toContain('LbUnrated');
    expect(board.slice(ranked.length).every((e) => e.rank === null)).toBe(true);

    const topEntry = board.find((e) => e.user.username === 'LbTop')!;
    expect(topEntry).toMatchObject({ games: 12, online: true, user: { rating: 1720, provisional: false } });
    expect(board.find((e) => e.user.username === 'LbMid')).toMatchObject({ online: false, user: { provisional: true } });
    expect(board.find((e) => e.user.username === 'LbBot')).toMatchObject({ online: true, user: { isBot: true } });
    top.closeSockets();
  });
});

describe('presence-driven last seen', () => {
  it('updates last_seen_at when a player connects', async () => {
    const lee = await account('LastSeenLee');
    await db.query(`UPDATE users SET last_seen_at = now() - interval '3 days' WHERE id = $1`, [lee.me.id]);
    const before = await db.one<{ last_seen_at: Date }>('SELECT last_seen_at FROM users WHERE id = $1', [lee.me.id]);
    const updated = new Promise<void>((resolve) => {
      const off = bus.on('presence:changed', (p) => {
        if (p.userId === lee.me.id) {
          off();
          resolve();
        }
      });
    });
    await lee.socket();
    await updated;
    await sleep(100);
    const after = await db.one<{ last_seen_at: Date }>('SELECT last_seen_at FROM users WHERE id = $1', [lee.me.id]);
    expect(after!.last_seen_at.getTime()).toBeGreaterThan(before!.last_seen_at.getTime() + 86400_000);
    lee.closeSockets();
  });
});
