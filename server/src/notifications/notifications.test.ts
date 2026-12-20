import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { GameView, NotificationsResponse } from '@gir/shared';
import { db } from '../db';
import { bus } from '../lib/bus';
import { nextEvent, sleep, startTestServer, TestClient, type TestServer } from '../testing/harness';
import { createUser } from '../users/repo';
import { NOTIFICATIONS_KEPT, NOTIFICATIONS_PAGE_SIZE, notify } from './service';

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

const countFor = async (userId: string) =>
  (await db.one<{ n: number }>('SELECT COUNT(*)::int AS n FROM notifications WHERE user_id = $1', [userId]))!.n;

describe('notify()', () => {
  it('stores the notification and pushes it with its actor', async () => {
    const amy = await account('Amy');
    const bo = await account('Bob');
    const sock = await amy.socket();
    const pushed = nextEvent(sock, 'user:notification');
    await notify(amy.me.id, { kind: 'challenge', text: 'Bob challenges you', actorId: bo.me.id, challengeId: 'ch1' });
    const n = await pushed;
    expect(n).toMatchObject({
      kind: 'challenge',
      read: false,
      text: 'Bob challenges you',
      challengeId: 'ch1',
      gameId: null,
      actor: { id: bo.me.id, username: 'Bob', isBot: false, isGuest: false },
    });
    expect(Date.parse(n.createdAt)).not.toBeNaN();

    const list = await amy.get<NotificationsResponse>('/api/notifications');
    expect(list.unread).toBe(1);
    expect(list.items).toEqual([n]);
    amy.closeSockets();
  });

  it('supports notifications without an actor and tolerates unknown actor ids', async () => {
    const cy = await account('Cyd');
    await notify(cy.me.id, { kind: 'gameOver', text: 'You won on time', gameId: 'g1' });
    await notify(cy.me.id, { kind: 'gameStarted', text: 'Game on', actorId: 'deleted-user', gameId: 'g2' });
    const list = await cy.get<NotificationsResponse>('/api/notifications');
    expect(list.items.map((i) => [i.kind, i.actor])).toEqual([
      ['gameStarted', null],
      ['gameOver', null],
    ]);
  });

  it('skips guests, bots and unknown users silently', async () => {
    const guest = await srv.client();
    const bot = await createUser({ username: 'QuietBot', isBot: true, botLevel: 1 });
    await notify(guest.me.id, { kind: 'gameStarted', text: 'x' });
    await notify(bot.id, { kind: 'gameStarted', text: 'x' });
    await notify('no-such-user', { kind: 'gameStarted', text: 'x' });
    expect(await countFor(guest.me.id)).toBe(0);
    expect(await countFor(bot.id)).toBe(0);
  });

  it('never throws, even for bad input', async () => {
    const dee = await account('Dee');
    await expect(notify(dee.me.id, { kind: 'bogus' as never, text: 'x' })).resolves.toBeUndefined();
    expect(await countFor(dee.me.id)).toBe(0);
  });

  it('keeps only the latest unread "your turn" per game', async () => {
    const eve = await account('Eve');
    await notify(eve.me.id, { kind: 'yourTurn', text: 'Your turn (1)', gameId: 'gA' });
    await notify(eve.me.id, { kind: 'yourTurn', text: 'Your turn (2)', gameId: 'gA' });
    await notify(eve.me.id, { kind: 'yourTurn', text: 'Your turn', gameId: 'gB' });
    let list = await eve.get<NotificationsResponse>('/api/notifications');
    expect(list.items.map((i) => i.text)).toEqual(['Your turn', 'Your turn (2)']);
    expect(list.unread).toBe(2);

    // A read one stays in the history; a new one is added next to it.
    await eve.post('/api/notifications/read');
    await notify(eve.me.id, { kind: 'yourTurn', text: 'Your turn (3)', gameId: 'gA' });
    list = await eve.get<NotificationsResponse>('/api/notifications');
    expect(list.items.map((i) => [i.text, i.read])).toEqual([
      ['Your turn (3)', false],
      ['Your turn', true],
      ['Your turn (2)', true],
    ]);

    // The game ending makes the unread reminder obsolete.
    await notify(eve.me.id, { kind: 'gameOver', text: 'You lost', gameId: 'gA' });
    list = await eve.get<NotificationsResponse>('/api/notifications');
    expect(list.items.map((i) => i.text)).toEqual(['You lost', 'Your turn', 'Your turn (2)']);
  });

  it(`prunes to the newest ${NOTIFICATIONS_KEPT} per user`, async () => {
    const fay = await account('Fay');
    for (let i = 0; i < NOTIFICATIONS_KEPT + 5; i++) {
      await notify(fay.me.id, { kind: 'gameStarted', text: `Game ${i}`, gameId: `g${i}` });
    }
    expect(await countFor(fay.me.id)).toBe(NOTIFICATIONS_KEPT);
    const list = await fay.get<NotificationsResponse>('/api/notifications');
    expect(list.items).toHaveLength(NOTIFICATIONS_PAGE_SIZE);
    expect(list.items[0].text).toBe(`Game ${NOTIFICATIONS_KEPT + 4}`);
    expect(list.unread).toBe(NOTIFICATIONS_KEPT);
    const oldest = await db.one<{ body: string }>(
      'SELECT body FROM notifications WHERE user_id = $1 ORDER BY created_at ASC, id ASC LIMIT 1',
      [fay.me.id],
    );
    expect(oldest!.body).toBe('Game 5');
  });

  it('normalizes and caps the text', async () => {
    const gus = await account('Gus');
    await notify(gus.me.id, { kind: 'gameStarted', text: `  hello\n  world ${'x'.repeat(400)}` });
    const [item] = (await gus.get<NotificationsResponse>('/api/notifications')).items;
    expect(item.text.startsWith('hello world x')).toBe(true);
    expect(item.text.length).toBe(300);
    expect(item.text.endsWith('…')).toBe(true);
  });
});

describe('GET /api/notifications and POST /api/notifications/read', () => {
  it('marks selected or all notifications as read', async () => {
    const hal = await account('Hal');
    for (const text of ['one', 'two', 'three']) await notify(hal.me.id, { kind: 'gameStarted', text });
    let list = await hal.get<NotificationsResponse>('/api/notifications');
    expect(list.items.map((i) => i.text)).toEqual(['three', 'two', 'one']);
    expect(list.unread).toBe(3);

    await hal.post('/api/notifications/read', { ids: [list.items[0].id, list.items[0].id] });
    list = await hal.get<NotificationsResponse>('/api/notifications');
    expect(list.unread).toBe(2);
    expect(list.items.map((i) => i.read)).toEqual([true, false, false]);

    await hal.post('/api/notifications/read', { ids: [] });
    expect((await hal.get<NotificationsResponse>('/api/notifications')).unread).toBe(2);

    await hal.post('/api/notifications/read', {});
    list = await hal.get<NotificationsResponse>('/api/notifications');
    expect(list.unread).toBe(0);
    expect(list.items.every((i) => i.read)).toBe(true);
  });

  it("cannot touch another player's notifications", async () => {
    const ike = await account('Ike');
    const jo = await account('Joy');
    await notify(ike.me.id, { kind: 'gameStarted', text: 'mine' });
    const [item] = (await ike.get<NotificationsResponse>('/api/notifications')).items;
    await jo.post('/api/notifications/read', { ids: [item.id] });
    await jo.post('/api/notifications/read');
    expect((await ike.get<NotificationsResponse>('/api/notifications')).unread).toBe(1);
  });

  it('validates ids', async () => {
    const kai = await account('Kai');
    for (const ids of ['abc', [1], [''], ['x'.repeat(65)], Array.from({ length: 201 }, (_, i) => `id${i}`)]) {
      expect((await kai.request('POST', '/api/notifications/read', { ids })).status).toBe(400);
    }
  });

  it('gives guests an empty list and requires a session', async () => {
    const guest = await srv.client();
    expect(await guest.get('/api/notifications')).toEqual({ items: [], unread: 0 });
    expect((await guest.request('POST', '/api/notifications/read', {})).status).toBe(200);
    const anon = new TestClient(srv.url);
    expect((await anon.request('GET', '/api/notifications')).status).toBe(401);
    expect((await anon.request('POST', '/api/notifications/read', {})).status).toBe(401);
  });
});

describe('your-turn cleanup', () => {
  it('marks the reminder read once the player has moved in that correspondence game', async () => {
    const lia = await account('Lia');
    const max = await account('Max');
    await notify(lia.me.id, { kind: 'yourTurn', text: 'Your turn against Max', gameId: 'corr1', actorId: max.me.id });
    const user = (c: TestClient) => ({ id: c.me.id, username: c.me.username, rating: 1500, provisional: true, isBot: false, isGuest: false });
    const view = {
      id: 'corr1',
      status: 'active',
      timeControl: { kind: 'correspondence', daysPerMove: 2 },
      black: { user: user(lia), rating: 1500, ratingDiff: null },
      white: { user: user(max), rating: 1500, ratingDiff: null },
      moves: ['G7'],
      toMove: 'white',
    } as unknown as GameView;
    bus.emit('game:updated', view);
    await sleep(150);
    expect((await lia.get<NotificationsResponse>('/api/notifications')).unread).toBe(0);
  });
});
