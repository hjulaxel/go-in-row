/**
 * Lobby integration tests over real sockets: seek validation and guest/rated
 * rules, one real-time seek per user, correspondence limits, accepting
 * (colours, double-accept race, busy players), seek removal on disconnect and
 * on game start, snapshots and counters.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ack, CreateSeekRequest, GameStartPayload, LobbyCounts, LobbySnapshot } from '@gir/shared';
import { db } from '../db';
import { getGameView } from '../games/service';
import { nextEvent, sleep, startTestServer, type TestClient, type TestServer, type TestSocket } from '../testing/harness';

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
}

let counter = 0;
async function player(registered = true): Promise<Browser> {
  const client = await srv.client();
  if (registered) await client.register(`lob${++counter}${Math.random().toString(36).slice(2, 6)}`);
  const socket = await client.socket();
  return { client, socket, id: client.me.id };
}

const BLITZ: CreateSeekRequest = { timeControl: { kind: 'realtime', initial: 300, increment: 3 }, rated: false, color: 'random', allowBots: false };
const CORR: CreateSeekRequest = { timeControl: { kind: 'correspondence', daysPerMove: 3 }, rated: true, color: 'random', allowBots: false };

const seek = (p: Browser, req: unknown): Promise<Ack<{ seekId: string }>> => p.client.emit(p.socket, 'seek:create', req);
const accept = (p: Browser, seekId: string): Promise<Ack<{ gameId: string }>> => p.client.emit(p.socket, 'seek:accept', { seekId });
const cancel = (p: Browser, seekId: string): Promise<Ack> => p.client.emit(p.socket, 'seek:cancel', { seekId });
const lobby = (p: Browser) => p.client.get<LobbySnapshot>('/api/lobby');

function seekId(ack: Ack<{ seekId: string }>): string {
  if (!ack.ok) throw new Error(ack.error);
  return ack.seekId;
}

describe('creating seeks', () => {
  it('validates input with friendly errors', async () => {
    const p = await player();
    expect(await seek(p, { ...BLITZ, timeControl: { kind: 'realtime', initial: 7, increment: 3 } })).toEqual({ ok: false, error: 'Pick a valid time control.' });
    expect(await seek(p, { ...BLITZ, color: 'purple' })).toEqual({ ok: false, error: 'Pick black, white or random.' });
    expect(await seek(p, null)).toEqual({ ok: false, error: 'Invalid seek.' });
  });

  it('lets guests seek casual live games only', async () => {
    const guest = await player(false);
    expect(await seek(guest, { ...BLITZ, rated: true })).toEqual({ ok: false, error: 'Create an account to play rated games.' });
    expect(await seek(guest, { ...CORR, rated: false })).toEqual({ ok: false, error: 'Create an account to play correspondence games.' });
    const id = seekId(await seek(guest, BLITZ));
    const snap = await lobby(guest);
    const mine = snap.seeks.find((s) => s.id === id)!;
    expect(mine.user).toMatchObject({ id: guest.id, isGuest: true });
    expect(mine).toMatchObject({ rated: false, color: 'random', timeControl: BLITZ.timeControl });
    await cancel(guest, id);
  });

  it('keeps one real-time seek per user (a new one replaces the old)', async () => {
    const p = await player();
    const first = seekId(await seek(p, BLITZ));
    const second = seekId(await seek(p, { ...BLITZ, timeControl: { kind: 'unlimited' } }));
    const snap = await lobby(p);
    const mine = snap.seeks.filter((s) => s.user.id === p.id);
    expect(mine.map((s) => s.id)).toEqual([second]);
    expect(first).not.toBe(second);
    await cancel(p, second);
  });

  it('stores correspondence seeks, at most three per user', async () => {
    const p = await player();
    const ids = [seekId(await seek(p, CORR)), seekId(await seek(p, CORR)), seekId(await seek(p, { ...CORR, color: 'black' }))];
    expect(await seek(p, CORR)).toEqual({ ok: false, error: 'You can have at most 3 correspondence seeks open.' });
    const rows = await db.query<{ id: string }>('SELECT id FROM correspondence_seeks WHERE user_id = $1', [p.id]);
    expect(rows.map((r) => r.id).sort()).toEqual([...ids].sort());
    const snap = await lobby(p);
    expect(snap.correspondence.filter((s) => s.user.id === p.id)).toHaveLength(3);
    for (const id of ids) expect(await cancel(p, id)).toEqual({ ok: true });
    expect(await db.query('SELECT id FROM correspondence_seeks WHERE user_id = $1', [p.id])).toHaveLength(0);
  });

  it('only lets the owner cancel, and cancelling twice is harmless', async () => {
    const owner = await player();
    const other = await player();
    const id = seekId(await seek(owner, BLITZ));
    expect(await cancel(other, id)).toEqual({ ok: false, error: 'That is not your seek.' });
    expect(await cancel(owner, id)).toEqual({ ok: true });
    expect(await cancel(owner, id)).toEqual({ ok: true });
    expect((await lobby(owner)).seeks.some((s) => s.id === id)).toBe(false);
  });
});

describe('accepting seeks', () => {
  it('creates the game with the creator’s colour and tells both players', async () => {
    const creator = await player();
    const acceptor = await player();
    const id = seekId(await seek(creator, { ...BLITZ, rated: true, color: 'white' }));
    const starts = Promise.all([nextEvent(creator.socket, 'user:gameStart'), nextEvent(acceptor.socket, 'user:gameStart')]);
    const ack = await accept(acceptor, id);
    expect(ack.ok).toBe(true);
    const gameId = ack.ok ? ack.gameId : '';
    const [a, b] = (await starts) as GameStartPayload[];
    expect(a.gameId).toBe(gameId);
    expect(b.opponent.id).toBe(creator.id);
    const game = (await getGameView(gameId))!;
    expect(game).toMatchObject({ rated: true, source: 'lobby', timeControl: BLITZ.timeControl });
    expect(game.white.user.id).toBe(creator.id);
    expect(game.black.user.id).toBe(acceptor.id);
    expect((await lobby(creator)).seeks.some((s) => s.id === id)).toBe(false);
  });

  it('refuses your own seek, rated seeks for guests and players already in a live game', async () => {
    const owner = await player();
    const ratedId = seekId(await seek(owner, { ...BLITZ, rated: true }));
    expect(await accept(owner, ratedId)).toEqual({ ok: false, error: 'You cannot accept your own seek.' });
    const guest = await player(false);
    expect(await accept(guest, ratedId)).toEqual({ ok: false, error: 'Create an account to play rated games.' });

    // A busy player (in a live game) cannot take another live seek…
    const x = await player();
    const y = await player();
    const xs = seekId(await seek(x, BLITZ));
    expect((await accept(y, xs)).ok).toBe(true);
    expect(await accept(y, ratedId)).toEqual({ ok: false, error: 'Finish your current game first.' });
    // …nor create one.
    expect(await seek(y, BLITZ)).toEqual({ ok: false, error: 'Finish your current game first.' });
    await cancel(owner, ratedId);
  });

  it('lets exactly one of two simultaneous accepts win', async () => {
    const owner = await player();
    const a = await player();
    const b = await player();
    const id = seekId(await seek(owner, BLITZ));
    const [ra, rb] = await Promise.all([accept(a, id), accept(b, id)]);
    const results = [ra, rb];
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok)).toEqual({ ok: false, error: 'Seek no longer available.' });
    expect(await accept(b, 'nope')).toEqual({ ok: false, error: 'Seek no longer available.' });
  });

  it('never seats one player in two live games when accepts cross', async () => {
    // A accepts C's seek at the very moment B accepts A's seek.
    const a = await player();
    const b = await player();
    const c = await player();
    const seekOfA = seekId(await seek(a, BLITZ));
    const seekOfC = seekId(await seek(c, BLITZ));
    const [byA, byB] = await Promise.all([accept(a, seekOfC), accept(b, seekOfA)]);
    expect([byA, byB].filter((r) => r.ok)).toHaveLength(1);
    const mine = await a.client.get<{ games: { timeControl: { kind: string } }[] }>('/api/me/games');
    expect(mine.games.filter((g) => g.timeControl.kind !== 'correspondence')).toHaveLength(1);
  });

  it('accepting withdraws the acceptor’s own real-time seek', async () => {
    const owner = await player();
    const acceptor = await player();
    const own = seekId(await seek(acceptor, { ...BLITZ, timeControl: { kind: 'unlimited' } }));
    const target = seekId(await seek(owner, BLITZ));
    expect((await accept(acceptor, target)).ok).toBe(true);
    const snap = await lobby(owner);
    expect(snap.seeks.some((s) => s.id === own)).toBe(false);
  });

  it('starts correspondence games from stored seeks', async () => {
    const owner = await player();
    const acceptor = await player();
    const id = seekId(await seek(owner, { ...CORR, color: 'black' }));
    const guest = await player(false);
    expect(await accept(guest, id)).toEqual({ ok: false, error: 'Create an account to play rated games.' });
    const ack = await accept(acceptor, id);
    expect(ack.ok).toBe(true);
    const game = (await getGameView(ack.ok ? ack.gameId : ''))!;
    expect(game.timeControl).toEqual(CORR.timeControl);
    expect(game.black.user.id).toBe(owner.id);
    expect(await db.query('SELECT id FROM correspondence_seeks WHERE id = $1', [id])).toHaveLength(0);
  });
});

describe('seek lifetime', () => {
  it('removes a real-time seek when its owner goes offline', async () => {
    const p = await player();
    const watcher = await player();
    const id = seekId(await seek(p, BLITZ));
    const corr = seekId(await seek(p, CORR));
    p.client.closeSockets();
    await sleep(4600); // presence grace period
    const snap = await lobby(watcher);
    expect(snap.seeks.some((s) => s.id === id)).toBe(false);
    // Correspondence seeks stay while their owner is away.
    expect(snap.correspondence.some((s) => s.id === corr)).toBe(true);
  }, 15_000);
});

describe('snapshots and counters', () => {
  it('sends a snapshot on subscribe and broadcasts changes (throttled)', async () => {
    const watcher = await player(false);
    const first = nextEvent(watcher.socket, 'lobby:snapshot');
    watcher.socket.emit('lobby:subscribe');
    const snap = (await first) as LobbySnapshot;
    expect(snap).toHaveProperty('seeks');
    expect(snap).toHaveProperty('correspondence');
    expect(snap).toHaveProperty('liveGames');
    expect(snap.counts.online).toBeGreaterThanOrEqual(1); // me (house bots are off here: see counts.test.ts)

    const received: LobbySnapshot[] = [];
    watcher.socket.on('lobby:snapshot', (s) => received.push(s));
    const seekers = await Promise.all([player(), player(), player(), player()]);
    const ids = await Promise.all(seekers.map(async (p) => seekId(await seek(p, BLITZ))));
    await sleep(1300);
    expect(received.length).toBeGreaterThanOrEqual(1);
    expect(received.length).toBeLessThanOrEqual(3);
    const last = received[received.length - 1];
    for (const id of ids) expect(last.seeks.some((s) => s.id === id)).toBe(true);

    watcher.socket.emit('lobby:unsubscribe');
    await sleep(50);
    const before = received.length;
    for (const [i, p] of seekers.entries()) await cancel(p, ids[i]);
    await sleep(800);
    expect(received.length).toBe(before);
  });

  it('lists human seeks before bot seeks, newest first', async () => {
    const a = await player();
    const b = await player();
    const first = seekId(await seek(a, BLITZ));
    await sleep(5);
    const second = seekId(await seek(b, BLITZ));
    const snap = await lobby(a);
    const order = snap.seeks.map((s) => s.id);
    expect(order.indexOf(second)).toBeLessThan(order.indexOf(first));
    await cancel(a, first);
    await cancel(b, second);
  });

  it('broadcasts the counters when they change and shows live games', async () => {
    const first = await player(false);
    // Another visitor arrives: everyone gets the new online count within a few seconds.
    const update = nextEvent(first.socket, 'counts', 5000) as Promise<LobbyCounts>;
    const second = await player(false);
    const counts = await update;
    expect(counts.online).toBeGreaterThanOrEqual(2);
    expect(counts.games).toBeGreaterThanOrEqual(1);

    const snap = await second.client.get<LobbySnapshot>('/api/lobby');
    expect(snap.liveGames.length).toBeGreaterThanOrEqual(1);
    expect(snap.liveGames.length).toBeLessThanOrEqual(8);
    expect(snap.liveGames.every((g) => g.status === 'active' && g.timeControl.kind !== 'correspondence')).toBe(true);
  });
});
