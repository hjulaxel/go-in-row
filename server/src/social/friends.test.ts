import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FriendsResponse, GameView, NotificationsResponse, PublicUser, TimeControl } from '@gir/shared';
import { db } from '../db';
import { bus } from '../lib/bus';
import { nextEvent, sleep, startTestServer, type TestClient, type TestServer } from '../testing/harness';
import { createUser } from '../users/repo';
import { MAX_FRIENDS } from './friends';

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

async function friendRows(a: string, b: string): Promise<{ requester_id: string; status: string }[]> {
  return db.query(
    `SELECT requester_id, status FROM friendships
     WHERE (requester_id = $1 AND addressee_id = $2) OR (requester_id = $2 AND addressee_id = $1)`,
    [a, b],
  );
}

describe('friend requests', () => {
  it('sends, notifies, lists and accepts a request', async () => {
    const alice = await account('Alice');
    const bob = await account('Bob');
    const aliceSock = await alice.socket();
    const bobSock = await bob.socket();

    const incomingNote = nextEvent(aliceSock, 'user:notification');
    await bob.post('/api/friends/requests', { username: 'alice' });
    const note = await incomingNote;
    expect(note).toMatchObject({ kind: 'friendRequest', read: false, text: 'Bob wants to be your friend' });
    expect(note.actor).toMatchObject({ id: bob.me.id, username: 'Bob' });

    const aliceView = await alice.get<FriendsResponse>('/api/friends');
    expect(aliceView.friends).toEqual([]);
    expect(aliceView.incoming.map((r) => r.user.username)).toEqual(['Bob']);
    expect(aliceView.outgoing).toEqual([]);
    const bobView = await bob.get<FriendsResponse>('/api/friends');
    expect(bobView.outgoing.map((r) => r.user.username)).toEqual(['Alice']);
    expect(Date.parse(bobView.outgoing[0].at)).not.toBeNaN();

    // Repeating the request is a no-op (no duplicate row, no second notification).
    let extra = 0;
    const countExtra = () => extra++;
    aliceSock.on('user:notification', countExtra);
    await bob.post('/api/friends/requests', { username: 'Alice' });
    await sleep(150);
    aliceSock.off('user:notification', countExtra);
    expect(extra).toBe(0);
    expect(await friendRows(alice.me.id, bob.me.id)).toHaveLength(1);

    const acceptedNote = nextEvent(bobSock, 'user:notification');
    await alice.post(`/api/friends/requests/${bob.me.id}/accept`);
    expect(await acceptedNote).toMatchObject({ kind: 'friendAccepted', text: 'Alice accepted your friend request', actor: { id: alice.me.id } });

    const aliceAfter = await alice.get<FriendsResponse>('/api/friends');
    expect(aliceAfter.incoming).toEqual([]);
    expect(aliceAfter.friends).toHaveLength(1);
    expect(aliceAfter.friends[0]).toMatchObject({ user: { username: 'Bob' }, online: true, playingGameId: null });
    expect(Date.parse(aliceAfter.friends[0].since)).not.toBeNaN();
    const bobAfter = await bob.get<FriendsResponse>('/api/friends');
    expect(bobAfter.outgoing).toEqual([]);
    expect(bobAfter.friends.map((f) => f.user.username)).toEqual(['Alice']);

    // Answering the request marked Alice's friend-request notification as read.
    const aliceNotes = await alice.get<NotificationsResponse>('/api/notifications');
    expect(aliceNotes.items.find((n) => n.kind === 'friendRequest')?.read).toBe(true);

    // Accepting twice (double click) is fine; requesting an existing friend too.
    await alice.post(`/api/friends/requests/${bob.me.id}/accept`);
    await bob.post('/api/friends/requests', { username: 'alice' });
    expect(await friendRows(alice.me.id, bob.me.id)).toEqual([{ requester_id: bob.me.id, status: 'accepted' }]);
    alice.closeSockets();
    bob.closeSockets();
  });

  it('auto-accepts when the other player already asked you', async () => {
    const carol = await account('Carol');
    const dave = await account('Dave');
    const carolSock = await carol.socket();
    await carol.post('/api/friends/requests', { username: 'dave' });

    const accepted = nextEvent(carolSock, 'user:notification', 5000, (n) => n.kind === 'friendAccepted');
    await dave.post('/api/friends/requests', { username: '@carol' });
    expect(await accepted).toMatchObject({ actor: { id: dave.me.id } });

    expect((await dave.get<FriendsResponse>('/api/friends')).friends.map((f) => f.user.username)).toEqual(['Carol']);
    expect((await carol.get<FriendsResponse>('/api/friends')).friends.map((f) => f.user.username)).toEqual(['Dave']);
    expect(await friendRows(carol.me.id, dave.me.id)).toHaveLength(1);
    carol.closeSockets();
  });

  it('crossing requests sent at the same time end as one friendship', async () => {
    const x = await account('CrossX');
    const y = await account('CrossY');
    await Promise.all([x.post('/api/friends/requests', { username: 'CrossY' }), y.post('/api/friends/requests', { username: 'CrossX' })]);
    expect(await friendRows(x.me.id, y.me.id)).toEqual([expect.objectContaining({ status: 'accepted' })]);
  });

  it('declines a request', async () => {
    const erin = await account('Erin');
    const frank = await account('Frank');
    await erin.post('/api/friends/requests', { username: 'frank' });
    await frank.post(`/api/friends/requests/${erin.me.id}/decline`);
    expect(await frank.get<FriendsResponse>('/api/friends')).toEqual({ friends: [], incoming: [], outgoing: [] });
    expect(await erin.get<FriendsResponse>('/api/friends')).toEqual({ friends: [], incoming: [], outgoing: [] });
    // Declining again is harmless; accepting a declined request is not possible.
    await frank.post(`/api/friends/requests/${erin.me.id}/decline`);
    const res = await frank.request<{ error: string }>('POST', `/api/friends/requests/${erin.me.id}/accept`);
    expect(res.status).toBe(404);
    expect(res.data.error).toMatch(/no longer exists/);
    const frankNotes = await frank.get<NotificationsResponse>('/api/notifications');
    expect(frankNotes.unread).toBe(0);
  });

  it('cancels my request and retracts its notification', async () => {
    const gina = await account('Gina');
    const hank = await account('Hank');
    await gina.post('/api/friends/requests', { username: 'hank' });
    expect((await hank.get<NotificationsResponse>('/api/notifications')).unread).toBe(1);
    await gina.del(`/api/friends/requests/${hank.me.id}`);
    expect((await hank.get<FriendsResponse>('/api/friends')).incoming).toEqual([]);
    expect((await gina.get<FriendsResponse>('/api/friends')).outgoing).toEqual([]);
    expect(await hank.get<NotificationsResponse>('/api/notifications')).toEqual({ items: [], unread: 0 });
    // Cancelling twice is harmless.
    await gina.del(`/api/friends/requests/${hank.me.id}`);
  });

  it('re-sending a request replaces the earlier notification instead of piling up', async () => {
    const ivy = await account('Ivy');
    const jack = await account('Jack');
    await ivy.post('/api/friends/requests', { username: 'jack' });
    await jack.post('/api/notifications/read');
    await ivy.del(`/api/friends/requests/${jack.me.id}`);
    await ivy.post('/api/friends/requests', { username: 'jack' });
    const notes = await jack.get<NotificationsResponse>('/api/notifications');
    expect(notes.items.filter((n) => n.kind === 'friendRequest')).toHaveLength(1);
    expect(notes.unread).toBe(1);
  });

  it('unfriends from either side', async () => {
    const kim = await account('Kim');
    const lou = await account('Lou');
    await kim.post('/api/friends/requests', { username: 'lou' });
    await lou.post(`/api/friends/requests/${kim.me.id}/accept`);
    await lou.del(`/api/friends/${kim.me.id}`);
    expect((await kim.get<FriendsResponse>('/api/friends')).friends).toEqual([]);
    expect((await lou.get<FriendsResponse>('/api/friends')).friends).toEqual([]);
    await kim.del(`/api/friends/${lou.me.id}`);
    expect(await friendRows(kim.me.id, lou.me.id)).toEqual([]);
  });

  it('cannot cancel or unfriend through the wrong endpoint', async () => {
    const mia = await account('Mia');
    const ned = await account('Ned');
    await mia.post('/api/friends/requests', { username: 'ned' });
    // A pending request is not a friendship…
    await mia.del(`/api/friends/${ned.me.id}`);
    expect(await friendRows(mia.me.id, ned.me.id)).toHaveLength(1);
    // …and the addressee cannot "cancel" someone else's request.
    await ned.del(`/api/friends/requests/${mia.me.id}`);
    expect(await friendRows(mia.me.id, ned.me.id)).toHaveLength(1);
    // The requester cannot accept their own request.
    expect((await mia.request('POST', `/api/friends/requests/${ned.me.id}/accept`)).status).toBe(404);
  });
});

describe('friend request validation and permissions', () => {
  it('rejects yourself, bots, guests and unknown players', async () => {
    const olga = await account('Olga');
    await createUser({ username: 'FriendlyBot', isBot: true, botLevel: 2 });
    const guest = await srv.client();

    const self = await olga.request<{ error: string }>('POST', '/api/friends/requests', { username: 'olga' });
    expect(self.status).toBe(400);
    expect(self.data.error).toMatch(/yourself/);
    const bot = await olga.request<{ error: string }>('POST', '/api/friends/requests', { username: 'FriendlyBot' });
    expect(bot.status).toBe(400);
    expect(bot.data.error).toMatch(/Bots/);
    expect((await olga.request('POST', '/api/friends/requests', { username: guest.me.username })).status).toBe(404);
    expect((await olga.request('POST', '/api/friends/requests', { username: 'no-such-player' })).status).toBe(404);
    expect((await olga.request('POST', '/api/friends/requests', {})).status).toBe(400);
    expect((await olga.request('POST', '/api/friends/requests', { username: '  ' })).status).toBe(400);
    expect((await olga.request('POST', '/api/friends/requests', { username: 42 })).status).toBe(400);
    expect((await olga.request('POST', '/api/friends/requests/bad%20id/accept')).status).toBe(404);
  });

  it('requires an account for every friends endpoint', async () => {
    const guest = await srv.client();
    const target = await account('Pia');
    const calls: [string, string, unknown?][] = [
      ['GET', '/api/friends'],
      ['POST', '/api/friends/requests', { username: 'pia' }],
      ['POST', `/api/friends/requests/${target.me.id}/accept`],
      ['POST', `/api/friends/requests/${target.me.id}/decline`],
      ['DELETE', `/api/friends/requests/${target.me.id}`],
      ['DELETE', `/api/friends/${target.me.id}`],
    ];
    for (const [method, path, body] of calls) {
      const res = await guest.request<{ error: string }>(method, path, body);
      expect(res.status, `${method} ${path}`).toBe(403);
      expect(res.data.error).toMatch(/account/i);
    }
  });

  it(`stops at ${MAX_FRIENDS} friends`, async () => {
    const popular = await account('Popular');
    const newcomer = await account('Newcomer');
    const ids: string[] = [];
    for (let i = 0; i < MAX_FRIENDS; i++) ids.push((await createUser({ username: `pal${i}` })).id);
    await db.query(
      `INSERT INTO friendships (requester_id, addressee_id, status, accepted_at)
       SELECT $1, unnest($2::text[]), 'accepted', now()`,
      [popular.me.id, ids],
    );
    const res = await popular.request<{ error: string }>('POST', '/api/friends/requests', { username: 'Newcomer' });
    expect(res.status).toBe(400);
    expect(res.data.error).toMatch(/at most 200 friends/);

    // Someone else's request can be sent, but not accepted while Popular is full.
    await newcomer.post('/api/friends/requests', { username: 'popular' });
    const accept = await popular.request('POST', `/api/friends/requests/${newcomer.me.id}/accept`);
    expect(accept.status).toBe(400);
    const full = await newcomer.request<{ error: string }>('POST', '/api/friends/requests', { username: 'popular' });
    expect(full.status).toBe(200); // already requested → idempotent

    const list = await popular.get<FriendsResponse>('/api/friends');
    expect(list.friends).toHaveLength(MAX_FRIENDS);
    expect(list.incoming.map((r) => r.user.username)).toEqual(['Newcomer']);
  });
});

/* ------------------------------------------------------------------ */
/* Presence                                                            */
/* ------------------------------------------------------------------ */

function fakeGame(id: string, black: PublicUser, white: PublicUser, timeControl: TimeControl, status: GameView['status']): GameView {
  const now = new Date().toISOString();
  const player = (user: PublicUser) => ({ user, rating: user.rating, ratingDiff: null });
  return {
    id,
    status,
    rated: false,
    timeControl,
    source: 'lobby',
    black: player(black),
    white: player(white),
    moves: [],
    moveTimes: [],
    toMove: 'black',
    clock: null,
    deadline: null,
    firstMoveDeadline: null,
    winner: null,
    endReason: status === 'aborted' ? 'aborted' : null,
    drawOffer: null,
    takebackOffer: null,
    rematchOffer: null,
    rematchGameId: null,
    connected: { black: false, white: false },
    claimVictory: null,
    createdAt: now,
    lastMoveAt: null,
    endedAt: status === 'active' ? null : now,
    serverNow: Date.now(),
  };
}

describe('friend presence', () => {
  let quinn: TestClient;
  let rosa: TestClient;
  let stranger: TestClient;

  beforeAll(async () => {
    quinn = await account('Quinn');
    rosa = await account('Rosa');
    stranger = await account('Stranger');
    await quinn.post('/api/friends/requests', { username: 'rosa' });
    await rosa.post(`/api/friends/requests/${quinn.me.id}/accept`);
  });

  it('tells online friends when a friend connects and disconnects', async () => {
    const quinnSock = await quinn.socket();
    const strangerSock = await stranger.socket();
    let strangerHeard = 0;
    strangerSock.on('friends:presence', () => strangerHeard++);

    const online = nextEvent(quinnSock, 'friends:presence', 5000, (p) => p.userId === rosa.me.id);
    await rosa.socket();
    expect(await online).toEqual({ userId: rosa.me.id, online: true, playingGameId: null });

    // Offline after the reconnect grace period.
    const offline = nextEvent(quinnSock, 'friends:presence', 10_000, (p) => p.userId === rosa.me.id);
    rosa.closeSockets();
    expect(await offline).toEqual({ userId: rosa.me.id, online: false, playingGameId: null });
    expect(strangerHeard).toBe(0);
  });

  it('tells friends when a live game starts and ends, ignoring correspondence', async () => {
    const quinnSock = await quinn.socket();
    await rosa.socket();
    await sleep(100);
    const bot = await createUser({ username: 'PresenceBot', isBot: true, botLevel: 1 });
    const botUser = { id: bot.id, username: bot.username, rating: 1500, provisional: true, isBot: true, isGuest: false, isFounder: false, avatarUrl: null };
    const rosaUser: PublicUser = { id: rosa.me.id, username: 'Rosa', rating: 1500, provisional: true, isBot: false, isGuest: false, isFounder: false, avatarUrl: null };
    const blitz: TimeControl = { kind: 'realtime', initial: 180, increment: 2 };

    const started = nextEvent(quinnSock, 'friends:presence', 5000, (p) => p.userId === rosa.me.id);
    bus.emit('game:started', fakeGame('presgame1', rosaUser, botUser, blitz, 'active'));
    expect(await started).toEqual({ userId: rosa.me.id, online: true, playingGameId: 'presgame1' });

    const ended = nextEvent(quinnSock, 'friends:presence', 5000, (p) => p.userId === rosa.me.id);
    bus.emit('game:ended', fakeGame('presgame1', rosaUser, botUser, blitz, 'finished'));
    expect(await ended).toEqual({ userId: rosa.me.id, online: true, playingGameId: null });

    let heard = 0;
    const count = (p: { userId: string }) => {
      if (p.userId === rosa.me.id) heard++;
    };
    quinnSock.on('friends:presence', count);
    bus.emit('game:started', fakeGame('presgame2', rosaUser, botUser, { kind: 'correspondence', daysPerMove: 3 }, 'active'));
    await sleep(200);
    quinnSock.off('friends:presence', count);
    expect(heard).toBe(0);
    quinn.closeSockets();
    rosa.closeSockets();
  });

  it('shows online friends first in the friends list', async () => {
    const tess = await account('Tess');
    const abe = await account('Abe');
    for (const friend of [tess, abe]) {
      await quinn.post('/api/friends/requests', { username: friend.me.username });
      await friend.post(`/api/friends/requests/${quinn.me.id}/accept`);
    }
    await tess.socket();
    await sleep(50);
    const list = await quinn.get<FriendsResponse>('/api/friends');
    const entries = list.friends.filter((f) => f.user.id === tess.me.id || f.user.id === abe.me.id);
    // Alphabetically Abe comes first, but online friends are listed before offline ones.
    expect(entries.map((f) => [f.user.username, f.online])).toEqual([
      ['Tess', true],
      ['Abe', false],
    ]);
    tess.closeSockets();
  });
});
