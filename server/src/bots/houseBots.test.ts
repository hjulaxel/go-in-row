/**
 * Integration test with house bots on (all delays shrunk): the keeper fills
 * the lobby with bot seeks, runs bot-vs-bot showcase games that actually get
 * played, and a bot accepts a human seek that allows bots.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ack, BotInfo, GameStartPayload, GameView, LobbySnapshot } from '@gir/shared';
import { getGameView } from '../games/service';
import { gameSettings, resetGameSettings } from '../games/settings';
import { nextEvent, sleep, startTestServer, type TestServer } from '../testing/harness';
import { botInternals, configureBots } from '.';
import { countShowcaseGames } from './roster';

let srv: TestServer;
beforeAll(async () => {
  configureBots({
    runner: { paceScale: 0.02, showcaseThinkMs: 40, greetChance: 0, farewellChance: 0 },
    keeper: { tickMs: 100, acceptLiveSeekAfterMs: [400, 600], showcaseRestartMs: [100, 200] },
  });
  srv = await startTestServer({ houseBots: true });
});
afterAll(async () => {
  await srv.close();
  configureBots({});
  resetGameSettings();
});

async function waitForLobby(client: { get<T>(p: string): Promise<T> }, pred: (s: LobbySnapshot) => boolean, timeoutMs = 5000): Promise<LobbySnapshot> {
  const start = Date.now();
  for (;;) {
    const snap = await client.get<LobbySnapshot>('/api/lobby');
    if (pred(snap)) return snap;
    if (Date.now() - start > timeoutMs) throw new Error(`lobby condition not met: ${JSON.stringify({ seeks: snap.seeks.length, games: snap.liveGames.length })}`);
    await sleep(100);
  }
}

describe('house bots', () => {
  it('fill the lobby with seeks and showcase games', async () => {
    const visitor = await srv.client();
    await visitor.socket();
    const snap = await waitForLobby(visitor, (s) => s.liveGames.filter((g) => g.source === 'house').length === 2 && s.seeks.length >= 2);
    const botSeeks = snap.seeks.filter((s) => s.user.isBot);
    expect(botSeeks.length).toBeGreaterThanOrEqual(2);
    expect(botSeeks.length).toBeLessThanOrEqual(4);
    expect(snap.correspondence.filter((s) => s.user.isBot).length).toBeGreaterThanOrEqual(1);
    const showcase = snap.liveGames.filter((g) => g.source === 'house');
    for (const g of showcase) {
      expect(g.rated).toBe(true);
      expect(g.black.user.isBot && g.white.user.isBot).toBe(true);
    }
    // The rivals of roster.ts meet each other first.
    const pairs = showcase.map((g) => [g.black.user.username, g.white.user.username].sort().join(' – ')).sort();
    expect(pairs).toEqual(['Goirator – Tengen', 'Goirator-mini – Obsidian']);
    expect(await countShowcaseGames(showcase[0].black.user.id, showcase[0].white.user.id)).toBeGreaterThanOrEqual(1);
    // A bot never seeks while it plays a live game.
    const playing = new Set(showcase.flatMap((g) => [g.black.user.id, g.white.user.id]));
    for (const s of botSeeks) expect(playing.has(s.user.id)).toBe(false);
    expect(snap.counts.online).toBeGreaterThanOrEqual(9);
    expect(snap.counts.games).toBeGreaterThanOrEqual(2);
  });

  it('actually play the showcase games', async () => {
    const visitor = await srv.client();
    const socket = await visitor.socket();
    const snap = await waitForLobby(visitor, (s) => s.liveGames.some((g) => g.source === 'house'));
    const game = snap.liveGames.find((g) => g.source === 'house')!;
    const watched: Ack<{ game: GameView }> = await visitor.emit(socket, 'game:watch', { gameId: game.id });
    expect(watched.ok).toBe(true);
    const start = watched.ok ? watched.game.moves.length : 0;
    const later = (await nextEvent(socket, 'game:state', 8000, (g) => g.id === game.id && (g.moves.length >= start + 4 || g.status !== 'active'))) as GameView;
    expect(later.moves.length > start || later.status !== 'active').toBe(true);
    expect(botInternals().keeper).not.toBeNull();
  });

  it('let a bot of similar strength accept a waiting seek that allows bots', async () => {
    const human = await srv.client();
    await human.register('waiting_player');
    const socket = await human.socket();
    const started = nextEvent(socket, 'user:gameStart', 6000) as Promise<GameStartPayload>;
    const ack: Ack<{ seekId: string }> = await human.emit(socket, 'seek:create', {
      timeControl: { kind: 'realtime', initial: 600, increment: 5 },
      rated: false,
      color: 'black',
      allowBots: true,
    });
    expect(ack.ok).toBe(true);
    const start = await started;
    expect(start.opponent.isBot).toBe(true);
    expect(start.source).toBe('lobby');

    // The bot plays its moves: answer our first move.
    const reply = nextEvent(socket, 'game:state', 5000, (g) => g.id === start.gameId && g.moves.length === 2) as Promise<GameView>;
    await human.emit(socket, 'game:watch', { gameId: start.gameId });
    const moved: Ack = await human.emit(socket, 'game:move', { gameId: start.gameId, move: 'G7', ply: 0 });
    expect(moved.ok).toBe(true);
    expect((await reply).toMove).toBe('black');
    await human.emit(socket, 'game:action', { gameId: start.gameId, action: 'resign' });
  });

  it('end an unlimited computer game the human walked away from, so the bot is free again', async () => {
    gameSettings.claimGraceUnlimitedMs = 200;
    const human = await srv.client();
    const socket = await human.socket();
    const { gameId } = await human.post<{ gameId: string }>('/api/bots/Moss/play', { timeControl: { kind: 'unlimited' }, color: 'black', rated: false });
    await human.emit(socket, 'game:watch', { gameId });
    const reply = nextEvent(socket, 'game:state', 5000, (g) => g.id === gameId && g.moves.length === 2);
    expect(((await human.emit(socket, 'game:move', { gameId, move: 'G7', ply: 0 })) as Ack).ok).toBe(true);
    await reply;
    expect((await human.get<BotInfo[]>('/api/bots')).find((b) => b.user.username === 'Moss')?.busy).toBe(true);

    human.closeSockets(); // closes the tab
    const start = Date.now();
    let view = await getGameView(gameId);
    while (view?.status === 'active' && Date.now() - start < 5000) {
      await sleep(50);
      view = await getGameView(gameId);
    }
    // The bot claimed the win; the game no longer keeps it busy.
    expect(view).toMatchObject({ status: 'finished', winner: 'white', endReason: 'abandoned' });
  });
});
