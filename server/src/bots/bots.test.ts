/**
 * Integration tests for computer opponents (house bots off, fast pacing):
 * the seeded roster, GET /api/bots, play-the-computer games in which the bot
 * answers moves over real sockets, and the input rules.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fromCoord, isLegal, positionAfter, type Ack, type BotInfo, type GameStartPayload, type GameView } from '@gir/shared';
import { db } from '../db';
import { nextEvent, startTestServer, testUsername, type TestClient, type TestServer, type TestSocket } from '../testing/harness';
import { configureBots } from '.';
import { botStartingRating, HOUSE_BOT_PROFILES, listHouseBots, seedRoster } from './roster';
import { BOT_CORRESPONDENCE_LIMIT_MESSAGE, MAX_CORRESPONDENCE_GAMES_VS_BOTS } from './routes';

let srv: TestServer;
beforeAll(async () => {
  configureBots({ runner: { paceScale: 0, greetChance: 0, farewellChance: 0 } });
  srv = await startTestServer();
});
afterAll(async () => {
  await srv.close();
  configureBots({});
});

interface Browser {
  client: TestClient;
  socket: TestSocket;
  id: string;
}

async function player(registered = true): Promise<Browser> {
  const client = await srv.client();
  if (registered) await client.register(testUsername('hb'));
  const socket = await client.socket();
  return { client, socket, id: client.me.id };
}

const play = (p: Browser, bot: string, body: unknown) => p.client.request<{ gameId?: string; error?: string }>('POST', `/api/bots/${bot}/play`, body);

describe('roster', () => {
  it('lists all house bots, weakest first, with established ratings', async () => {
    const p = await player(false);
    const bots = await p.client.get<BotInfo[]>('/api/bots');
    const expected = [...HOUSE_BOT_PROFILES].sort((a, b) => a.level - b.level || a.name.localeCompare(b.name));
    expect(bots.map((b) => b.user.username)).toEqual(expected.map((b) => b.name));
    expect(bots.map((b) => b.level)).toEqual(expected.map((b) => b.level));
    for (const b of bots) {
      expect(b.user).toMatchObject({ isBot: true, isGuest: false, provisional: false, rating: botStartingRating(b.level) });
      expect(b.description.length).toBeGreaterThan(10);
      expect(b.busy).toBe(false);
    }
  });

  it('never recreates or renames bots on restart', async () => {
    const before = listHouseBots().map((b) => b.id);
    await db.query(`UPDATE users SET rating = 1234 WHERE username_lower = 'moss'`);
    await seedRoster();
    expect(listHouseBots().map((b) => b.id)).toEqual(before);
    const rows = await db.query<{ n: number }>('SELECT COUNT(*)::int AS n FROM users WHERE is_bot');
    expect(rows[0].n).toBe(HOUSE_BOT_PROFILES.length);
    const moss = await db.one<{ rating: number }>(`SELECT rating FROM users WHERE username_lower = 'moss'`);
    expect(moss!.rating).toBe(1234);
  });
});

describe('playing the computer', () => {
  it('starts a game and the bot answers every move', async () => {
    const p = await player(false);
    const started = nextEvent(p.socket, 'user:gameStart') as Promise<GameStartPayload>;
    const res = await play(p, 'pebble', { timeControl: { kind: 'unlimited' }, color: 'black', rated: false });
    expect(res.status).toBe(200);
    const gameId = res.data.gameId!;
    expect((await started).opponent.username).toBe('Pebble');

    const watched: Ack<{ game: GameView }> = await p.client.emit(p.socket, 'game:watch', { gameId });
    expect(watched.ok && watched.game.black.user.id).toBe(p.id);

    // Play three moves on free points; each one gets an answer from the bot.
    const candidates = ['G7', 'F6', 'E5', 'D4', 'C3', 'B2', 'A1', 'N13', 'M12', 'L11'];
    let moves: string[] = [];
    for (let i = 0; i < 3; i++) {
      const pos = positionAfter(moves);
      const move = candidates.find((c) => isLegal(pos, fromCoord(c)!))!;
      const reply = nextEvent(p.socket, 'game:state', 5000, (g) => g.id === gameId && g.moves.length === moves.length + 2) as Promise<GameView>;
      const ack: Ack = await p.client.emit(p.socket, 'game:move', { gameId, move, ply: moves.length });
      expect(ack).toEqual({ ok: true });
      const view = await reply;
      expect(view.toMove).toBe('black');
      expect(view.status).toBe('active');
      moves = view.moves;
    }
  });

  it('plays white when asked and opens the game itself (real-time clock)', async () => {
    const p = await player();
    const res = await play(p, 'Tengen', { timeControl: { kind: 'realtime', initial: 180, increment: 2 }, color: 'white', rated: true });
    expect(res.status).toBe(200);
    const gameId = res.data.gameId!;
    const opened = nextEvent(p.socket, 'game:state', 5000, (g) => g.id === gameId && g.moves.length === 1) as Promise<GameView>;
    await p.client.emit(p.socket, 'game:watch', { gameId });
    const view = await opened;
    expect(view.rated).toBe(true);
    expect(view.white.user.id).toBe(p.id);
    const bots = await p.client.get<BotInfo[]>('/api/bots');
    expect(bots.find((b) => b.user.username === 'Tengen')!.busy).toBe(true);
    // One live game at a time.
    expect((await play(p, 'moss', { timeControl: { kind: 'unlimited' }, color: 'random', rated: false })).status).toBe(409);
    await p.client.emit(p.socket, 'game:action', { gameId, action: 'abort' });
  });

  it('keeps guests to casual games and validates input', async () => {
    const guest = await player(false);
    expect(await play(guest, 'moss', { timeControl: { kind: 'unlimited' }, color: 'random', rated: true })).toEqual({
      status: 403,
      data: { error: 'Create an account to play rated games.' },
    });
    expect((await play(guest, 'moss', { timeControl: { kind: 'correspondence', daysPerMove: 3 }, color: 'random', rated: false })).status).toBe(403);
    expect((await play(guest, 'moss', { timeControl: { kind: 'realtime', initial: 5, increment: 0 }, color: 'random' })).status).toBe(400);
    expect((await play(guest, 'moss', { timeControl: { kind: 'unlimited' }, color: 'green' })).status).toBe(400);
    expect((await play(guest, 'nobody', { timeControl: { kind: 'unlimited' }, color: 'random' })).status).toBe(404);
  });

  it('plays correspondence games against registered players', async () => {
    const p = await player();
    const res = await play(p, 'heron', { timeControl: { kind: 'correspondence', daysPerMove: 2 }, color: 'black', rated: true });
    expect(res.status).toBe(200);
    const view = await p.client.get<GameView>(`/api/games/${res.data.gameId}`);
    expect(view).toMatchObject({ rated: true, source: 'computer', timeControl: { kind: 'correspondence', daysPerMove: 2 } });
  });

  it('caps correspondence games against the computer, by either route', async () => {
    const p = await player();
    const corr = { timeControl: { kind: 'correspondence', daysPerMove: 3 }, color: 'white', rated: false };
    for (let i = 0; i < MAX_CORRESPONDENCE_GAMES_VS_BOTS; i++) expect((await play(p, i % 2 ? 'moss' : 'pebble', corr)).status).toBe(200);
    expect(await play(p, 'basalt', corr)).toEqual({ status: 409, data: { error: BOT_CORRESPONDENCE_LIMIT_MESSAGE } });
    const viaChallenge = await p.client.request('POST', '/api/challenges', { ...corr, to: 'Basalt' });
    expect(viaChallenge.status).toBe(409);
    // Live games are not affected.
    expect((await play(p, 'basalt', { timeControl: { kind: 'unlimited' }, color: 'black', rated: false })).status).toBe(200);
  });

  it('never starts two live computer games at once for one player', async () => {
    const p = await player();
    const body = { timeControl: { kind: 'unlimited' }, color: 'black', rated: false };
    const results = await Promise.all([play(p, 'moss', body), play(p, 'kestrel', body), play(p, 'tengen', body)]);
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(2);
  });
});
