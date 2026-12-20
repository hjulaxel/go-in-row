/**
 * Correspondence and unlimited games: deadlines decided by the sweeper, and
 * the notifications sent to players (notify() is mocked to observe calls).
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { sleep, startTestServer, type TestServer } from '../testing/harness';
import { notify } from '../notifications/service';
import { sweepDeadlines } from './core';
import { getGameView, performAction, submitMove } from './service';
import { gameSettings, resetGameSettings } from './settings';
import { botUser, newGame, playOut, registeredPlayer } from './testkit';

vi.mock('../notifications/service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../notifications/service')>()),
  notify: vi.fn(async () => undefined),
}));
const notifyMock = vi.mocked(notify);

let srv: TestServer;
beforeAll(async () => {
  srv = await startTestServer();
});
afterAll(async () => {
  await srv.close();
});
beforeEach(() => notifyMock.mockClear());
afterEach(() => resetGameSettings());

const CORR = { kind: 'correspondence', daysPerMove: 3 } as const;
const callsFor = (userId: string, kind?: string) =>
  notifyMock.mock.calls.filter(([uid, input]) => uid === userId && (!kind || input.kind === kind)).map(([, input]) => input);

describe('correspondence games', () => {
  it('sets a move deadline per move and notifies about starts and turns', async () => {
    const alice = await registeredPlayer(srv);
    const bob = await registeredPlayer(srv);
    const game = await newGame(alice, bob, { timeControl: CORR, rated: true });
    const deadline = Date.parse(game.deadline!);
    expect(deadline - Date.now()).toBeGreaterThan(3 * 86_400_000 - 5000);
    expect(game.firstMoveDeadline).toBe(deadline);
    expect(game.clock).toBeNull();

    expect(callsFor(alice.id, 'gameStarted')).toEqual([
      expect.objectContaining({ gameId: game.id, actorId: bob.id, text: `Correspondence game against ${bob.username} started (3 days per move)` }),
    ]);
    expect(callsFor(bob.id, 'gameStarted')).toHaveLength(1);

    await sleep(20);
    await playOut(alice, bob, game.id, ['G7']);
    const v = (await getGameView(game.id))!;
    expect(Date.parse(v.deadline!)).toBeGreaterThan(deadline);
    expect(callsFor(bob.id, 'yourTurn')).toEqual([
      expect.objectContaining({ kind: 'yourTurn', gameId: game.id, actorId: alice.id, text: `Your turn against ${alice.username}` }),
    ]);
    expect(callsFor(alice.id, 'yourTurn')).toHaveLength(0);

    await playOut(alice, bob, game.id, ['H8'], 1);
    expect(v.firstMoveDeadline).not.toBeNull();
    expect((await getGameView(game.id))!.firstMoveDeadline).toBeNull();

    await performAction(game.id, bob.id, 'resign');
    expect(callsFor(alice.id, 'gameOver')[0].text).toBe(`You won against ${bob.username} by resignation`);
    expect(callsFor(bob.id, 'gameOver')[0].text).toBe(`You lost to ${alice.username} by resignation`);
  });

  it('decides a missed deadline: loss on time after both moved, abort before', async () => {
    gameSettings.correspondenceDayMs = 150;
    const alice = await registeredPlayer(srv);
    const bob = await registeredPlayer(srv);
    const unplayed = await newGame(alice, bob, { timeControl: { kind: 'correspondence', daysPerMove: 1 } });
    const started = await newGame(alice, bob, { timeControl: { kind: 'correspondence', daysPerMove: 1 }, rated: true });
    await playOut(alice, bob, started.id, ['G7', 'H8']);

    await sweepDeadlines(); // nothing due yet
    expect((await getGameView(started.id))!.status).toBe('active');

    await sleep(200);
    await sweepDeadlines();
    expect((await getGameView(unplayed.id))!).toMatchObject({ status: 'aborted', endReason: 'aborted' });
    const lost = (await getGameView(started.id))!;
    expect(lost).toMatchObject({ status: 'finished', winner: 'white', endReason: 'timeout', deadline: null });
    expect(lost.black.ratingDiff).toBeLessThan(0);

    expect(callsFor(alice.id, 'gameOver').map((n) => n.text)).toEqual(
      expect.arrayContaining([`Your game against ${bob.username} was aborted`, `You lost to ${bob.username} on time`]),
    );
    expect(callsFor(bob.id, 'gameOver').map((n) => n.text)).toContain(`You won against ${alice.username} on time`);
  });

  it('refuses a move made after the deadline even before the sweeper ran', async () => {
    gameSettings.correspondenceDayMs = 120;
    const alice = await registeredPlayer(srv);
    const bob = await registeredPlayer(srv);
    const game = await newGame(alice, bob, { timeControl: { kind: 'correspondence', daysPerMove: 1 } });
    await playOut(alice, bob, game.id, ['G7', 'H8']);
    await sleep(160);
    expect(await submitMove(game.id, alice.id, 'G6', 2)).toEqual({ ok: false, error: 'Your time ran out.' });
    expect((await getGameView(game.id))!).toMatchObject({ status: 'finished', winner: 'white', endReason: 'timeout' });

    const unplayed = await newGame(alice, bob, { timeControl: { kind: 'correspondence', daysPerMove: 1 } });
    await sleep(160);
    expect(await submitMove(unplayed.id, alice.id, 'G7', 0)).toEqual({ ok: false, error: 'Too late: the game was aborted.' });
    expect(await performAction(unplayed.id, bob.id, 'abort')).toEqual({ ok: false, error: 'The game is over.' });
  });

  it('does not notify bots', async () => {
    const alice = await registeredPlayer(srv);
    const bot = await botUser();
    const game = await newGame(alice, bot, { timeControl: CORR });
    expect(callsFor(bot.id)).toHaveLength(0);
    expect(callsFor(alice.id, 'gameStarted')).toHaveLength(1);
    await submitMove(game.id, alice.id, 'G7', 0);
    expect(callsFor(bot.id)).toHaveLength(0);
    await performAction(game.id, alice.id, 'abort');
  });

  it('keeps notifications out of real-time games', async () => {
    const alice = await registeredPlayer(srv);
    const bob = await registeredPlayer(srv);
    const game = await newGame(alice, bob);
    await playOut(alice, bob, game.id, ['G7', 'H8']);
    await performAction(game.id, alice.id, 'resign');
    expect(notifyMock).not.toHaveBeenCalled();
  });
});

describe('unlimited games', () => {
  it('decides a game idle for too long against the side to move', async () => {
    gameSettings.unlimitedIdleMs = 400;
    const alice = await registeredPlayer(srv);
    const bob = await registeredPlayer(srv);
    const idle = await newGame(alice, bob, { timeControl: { kind: 'unlimited' } });
    const fresh = await newGame(alice, bob, { timeControl: { kind: 'unlimited' } });
    await playOut(alice, bob, idle.id, ['G7', 'H8', 'G6']);
    expect(idle.deadline).toBeNull();
    expect(idle.firstMoveDeadline).toBeNull();

    await sleep(200);
    await playOut(alice, bob, fresh.id, ['G7']); // activity keeps it alive
    await sleep(250);
    await sweepDeadlines();
    expect((await getGameView(idle.id))!).toMatchObject({ status: 'finished', winner: 'black', endReason: 'timeout' });
    expect((await getGameView(fresh.id))!.status).toBe('active');
    await sleep(300);
    await sweepDeadlines();
    expect((await getGameView(fresh.id))!).toMatchObject({ status: 'aborted' }); // fewer than two moves
  });
});
