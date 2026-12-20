/**
 * Challenge integration tests: direct challenges (notifications and
 * 'user:challenge' events, accept/decline/cancel, permissions), open links
 * (guests), challenging a house bot, expiry and races.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppNotification, Challenge, ChallengesResponse, CreateChallengeRequest, GameStartPayload } from '@gir/shared';
import { db } from '../db';
import { getGameView } from '../games/service';
import { nextEvent, startTestServer, type TestClient, type TestServer, type TestSocket } from '../testing/harness';
import { expireDueChallenges, nextChallengeExpiryAt, scheduleChallengeExpiry } from './service';

let srv: TestServer;
beforeAll(async () => {
  srv = await startTestServer();
});
afterAll(async () => {
  await srv.close();
});

interface Browser {
  client: TestClient;
  socket: TestSocket;
  id: string;
  name: string;
}

let counter = 0;
async function player(registered = true): Promise<Browser> {
  const client = await srv.client();
  if (registered) await client.register(`ch${++counter}${Math.random().toString(36).slice(2, 6)}`);
  const socket = await client.socket();
  return { client, socket, id: client.me.id, name: client.me.username };
}

const BLITZ = { kind: 'realtime', initial: 300, increment: 3 } as const;
const challenge = (from: Browser, body: Partial<CreateChallengeRequest>) =>
  from.client.request<Challenge & { error?: string }>('POST', '/api/challenges', { timeControl: BLITZ, rated: false, color: 'random', ...body });

const challengeEvent = (p: Browser, pred: (c: Challenge) => boolean = () => true) =>
  nextEvent(p.socket, 'user:challenge', 4000, pred) as Promise<Challenge>;

describe('direct challenges', () => {
  it('notifies the recipient, lists it and starts the game on accept', async () => {
    const alice = await player();
    const bob = await player();
    const incoming = challengeEvent(bob);
    const notified = nextEvent(bob.socket, 'user:notification', 4000) as Promise<AppNotification>;
    const created = await challenge(alice, { to: bob.name, rated: true, color: 'black' });
    expect(created.status).toBe(200);
    const ch = created.data;
    expect(ch).toMatchObject({ status: 'pending', rated: true, color: 'black', timeControl: BLITZ, gameId: null });
    expect(ch.from.id).toBe(alice.id);
    expect(ch.to?.id).toBe(bob.id);
    expect(Date.parse(ch.expiresAt!) - Date.now()).toBeGreaterThan(14 * 60_000);
    expect((await incoming).id).toBe(ch.id);
    const n = await notified;
    expect(n).toMatchObject({ kind: 'challenge', challengeId: ch.id });
    expect(n.text).toBe(`${alice.name} challenges you to a rated 5+3 blitz game`);

    const bobList = await bob.client.get<ChallengesResponse>('/api/challenges');
    expect(bobList.incoming.map((c) => c.id)).toContain(ch.id);
    const aliceList = await alice.client.get<ChallengesResponse>('/api/challenges');
    expect(aliceList.outgoing.map((c) => c.id)).toContain(ch.id);

    const aliceSees = challengeEvent(alice, (c) => c.id === ch.id && c.status === 'accepted');
    const starts = Promise.all([nextEvent(alice.socket, 'user:gameStart'), nextEvent(bob.socket, 'user:gameStart')]);
    const { gameId } = await bob.client.post<{ gameId: string }>(`/api/challenges/${ch.id}/accept`);
    expect((await aliceSees).gameId).toBe(gameId);
    const [start] = (await starts) as GameStartPayload[];
    expect(start).toMatchObject({ gameId, source: 'challenge' });
    const game = (await getGameView(gameId))!;
    expect(game.black.user.id).toBe(alice.id);
    expect(game.rated).toBe(true);

    expect((await bob.client.request('POST', `/api/challenges/${ch.id}/accept`)).status).toBe(409);
    expect((await bob.client.get<ChallengesResponse>('/api/challenges')).incoming.map((c) => c.id)).not.toContain(ch.id);
  });

  it('requires accounts on both sides and a real recipient', async () => {
    const guest = await player(false);
    const alice = await player();
    const bob = await player();
    expect((await challenge(guest, { to: bob.name })).status).toBe(403);
    expect((await challenge(alice, { to: guest.name })).status).toBe(404);
    expect((await challenge(alice, { to: 'nobody-here' })).status).toBe(404);
    expect((await challenge(alice, { to: alice.name })).status).toBe(400);
    expect((await challenge(alice, { to: bob.name, timeControl: { kind: 'realtime', initial: 1, increment: 0 } as never })).status).toBe(400);
  });

  it('lets only the recipient accept or decline, and notifies the sender on decline', async () => {
    const alice = await player();
    const bob = await player();
    const eve = await player();
    const ch = (await challenge(alice, { to: bob.name, timeControl: { kind: 'correspondence', daysPerMove: 2 } })).data;
    expect(Date.parse(ch.expiresAt!) - Date.now()).toBeGreaterThan(6 * 86_400_000);
    expect((await eve.client.request('POST', `/api/challenges/${ch.id}/accept`)).status).toBe(403);
    expect((await eve.client.request('GET', `/api/challenges/${ch.id}`)).status).toBe(404);
    expect((await alice.client.request('POST', `/api/challenges/${ch.id}/decline`)).status).toBe(403);

    const declined = challengeEvent(alice, (c) => c.id === ch.id);
    const notice = nextEvent(alice.socket, 'user:notification', 4000, (n) => n.kind === 'challengeDeclined') as Promise<AppNotification>;
    await bob.client.post(`/api/challenges/${ch.id}/decline`);
    expect((await declined).status).toBe('declined');
    expect((await notice).text).toBe(`${bob.name} declined your challenge`);
    const res = await bob.client.request<{ error: string }>('POST', `/api/challenges/${ch.id}/accept`);
    expect(res).toEqual({ status: 409, data: { error: 'This challenge was declined.' } });
  });

  it('lets the sender cancel; a new challenge to the same player replaces the old one', async () => {
    const alice = await player();
    const bob = await player();
    const first = (await challenge(alice, { to: bob.name })).data;
    const replaced = challengeEvent(bob, (c) => c.id === first.id && c.status === 'canceled');
    const second = (await challenge(alice, { to: bob.name, timeControl: { kind: 'unlimited' } })).data;
    await replaced;
    expect((await bob.client.request('POST', `/api/challenges/${second.id}/cancel`)).status).toBe(403);
    const canceled = challengeEvent(bob, (c) => c.id === second.id && c.status === 'canceled');
    await alice.client.post(`/api/challenges/${second.id}/cancel`);
    await canceled;
    expect((await alice.client.get<Challenge>(`/api/challenges/${second.id}`)).status).toBe('canceled');
    expect((await bob.client.get<ChallengesResponse>('/api/challenges')).incoming).toHaveLength(0);
  });

  it('refuses a real-time challenge when the sender is busy or offline', async () => {
    const alice = await player();
    const bob = await player();
    const ch = (await challenge(alice, { to: bob.name })).data;
    alice.client.closeSockets();
    await new Promise((r) => setTimeout(r, 4600));
    const res = await bob.client.request<{ error: string }>('POST', `/api/challenges/${ch.id}/accept`);
    expect(res.status).toBe(409);
    expect(res.data.error).toBe(`${alice.name} is not online right now.`);
  }, 15_000);
});

describe('open challenge links', () => {
  it('lets a guest invite anyone with the link to a casual game', async () => {
    const host = await player(false);
    const friend = await player(false);
    expect((await challenge(host, { rated: true })).status).toBe(403);
    expect((await challenge(host, { timeControl: { kind: 'correspondence', daysPerMove: 1 } })).status).toBe(403);
    const ch = (await challenge(host, { color: 'white' })).data;
    expect(ch.to).toBeNull();
    expect(Date.parse(ch.expiresAt!) - Date.now()).toBeGreaterThan(23 * 3600_000);
    expect((await host.client.request('POST', `/api/challenges/${ch.id}/accept`)).status).toBe(400);
    expect((await friend.client.request('POST', `/api/challenges/${ch.id}/decline`)).status).toBe(400);

    const view = await friend.client.get<Challenge>(`/api/challenges/${ch.id}`);
    expect(view.status).toBe('pending');
    const hostSees = challengeEvent(host, (c) => c.id === ch.id && c.status === 'accepted');
    const friendSees = challengeEvent(friend, (c) => c.id === ch.id && c.status === 'accepted');
    const { gameId } = await friend.client.post<{ gameId: string }>(`/api/challenges/${ch.id}/accept`);
    await Promise.all([hostSees, friendSees]);
    const game = (await getGameView(gameId))!;
    expect(game.white.user.id).toBe(host.id);
    expect(game.black.user.id).toBe(friend.id);
    expect(game.source).toBe('challenge');
  });

  it('needs an account to accept a rated link', async () => {
    const host = await player();
    const guest = await player(false);
    const ch = (await challenge(host, { rated: true })).data;
    const res = await guest.client.request<{ error: string }>('POST', `/api/challenges/${ch.id}/accept`);
    expect(res).toEqual({ status: 403, data: { error: 'Create an account to play rated games.' } });
  });

  it('lets only one of two simultaneous accepts win', async () => {
    const host = await player();
    const a = await player();
    const b = await player();
    const ch = (await challenge(host, {})).data;
    const [ra, rb] = await Promise.all([
      a.client.request('POST', `/api/challenges/${ch.id}/accept`),
      b.client.request('POST', `/api/challenges/${ch.id}/accept`),
    ]);
    expect([ra.status, rb.status].sort()).toEqual([200, 409]);
  });
});

describe('challenging the computer', () => {
  it('starts a game with the bot at once', async () => {
    const alice = await player();
    const started = nextEvent(alice.socket, 'user:gameStart') as Promise<GameStartPayload>;
    const res = await challenge(alice, { to: 'Pebble', timeControl: { kind: 'unlimited' }, color: 'black' });
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({ status: 'accepted' });
    expect(res.data.to?.isBot).toBe(true);
    const start = await started;
    expect(start).toMatchObject({ gameId: res.data.gameId, source: 'computer' });
    expect(start.opponent.username).toBe('Pebble');
  });

  it('works for guests too (casual only)', async () => {
    const guest = await player(false);
    expect((await challenge(guest, { to: 'Moss', rated: true })).status).toBe(403);
    const res = await challenge(guest, { to: 'moss', timeControl: { kind: 'unlimited' } });
    expect(res.status).toBe(200);
    expect(res.data.status).toBe('accepted');
    const game = (await getGameView(res.data.gameId!))!;
    expect(game.rated).toBe(false);
    expect([game.black.user.username, game.white.user.username]).toContain('Moss');
  });
});

describe('expiry', () => {
  it('expires overdue challenges lazily and in the sweep', async () => {
    const alice = await player();
    const bob = await player();
    const lazy = (await challenge(alice, { to: bob.name })).data;
    const other = await player();
    const sweptToo = (await challenge(alice, { to: other.name })).data;
    await db.query(`UPDATE challenges SET expires_at = now() - interval '1 second' WHERE id = ANY($1::text[])`, [[lazy.id, sweptToo.id]]);

    const expiredEvent = challengeEvent(bob, (c) => c.id === lazy.id);
    const res = await bob.client.request<{ error: string }>('POST', `/api/challenges/${lazy.id}/accept`);
    expect(res).toEqual({ status: 409, data: { error: 'This challenge has expired.' } });
    expect((await expiredEvent).status).toBe('expired');

    const sweepEvent = challengeEvent(other, (c) => c.id === sweptToo.id);
    expect(await expireDueChallenges()).toBe(1);
    expect((await sweepEvent).status).toBe('expired');
    expect((await alice.client.get<ChallengesResponse>('/api/challenges')).outgoing).toHaveLength(0);
  });

  it('expires a challenge on time with one timer, without polling the database', async () => {
    const alice = await player();
    const bob = await player();
    const ch = (await challenge(alice, { to: bob.name })).data;
    // The timer is armed for the earliest pending expiry (≤ this one's).
    expect(nextChallengeExpiryAt()).toBeLessThanOrEqual(Date.parse(ch.expiresAt!));

    await db.query(`UPDATE challenges SET expires_at = now() + interval '200 milliseconds' WHERE id = $1`, [ch.id]);
    scheduleChallengeExpiry(Date.now() + 200);
    const expired = await challengeEvent(alice, (c) => c.id === ch.id);
    expect(expired.status).toBe('expired');
  });
});
