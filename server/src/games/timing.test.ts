/**
 * Real-time timing: first-move aborts, flags, claiming victory over an
 * absent opponent. Waits are shrunk through the gameSettings test seam.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { sleep, startTestServer, type TestServer } from '../testing/harness';
import { countLiveGames, getGameView, listLiveGames, performAction, submitMove } from './service';
import { gameSettings, resetGameSettings } from './settings';
import { act, BLITZ, move, newGame, playOut, RAPID, registeredPlayer, stateWhere, watch } from './testkit';

let srv: TestServer;
beforeAll(async () => {
  srv = await startTestServer();
});
afterAll(async () => {
  await srv.close();
});
afterEach(() => resetGameSettings());

describe('first-move deadline', () => {
  it('aborts the game when Black does not make a first move in time', async () => {
    gameSettings.firstMoveMs = 300;
    const alice = await registeredPlayer(srv);
    const bob = await registeredPlayer(srv);
    const game = await newGame(alice, bob);
    expect(game.firstMoveDeadline! - Date.now()).toBeLessThanOrEqual(300);
    await watch(bob, game.id);
    const aborted = await stateWhere(bob.socket, game.id, (g) => g.status !== 'active', 3000);
    expect(aborted).toMatchObject({ status: 'aborted', endReason: 'aborted', winner: null });
    expect(await move(alice, game.id, 'G7', 0)).toEqual({ ok: false, error: 'The game is over.' });
  });

  it('gives White its own first-move window after Black moved', async () => {
    gameSettings.firstMoveMs = 400;
    const alice = await registeredPlayer(srv);
    const bob = await registeredPlayer(srv);
    const game = await newGame(alice, bob);
    await watch(alice, game.id);
    await sleep(250);
    await playOut(alice, bob, game.id, ['G7']);
    const v = (await getGameView(game.id))!;
    expect(v.firstMoveDeadline! - Date.now()).toBeGreaterThan(250); // re-armed from Black's move
    const aborted = await stateWhere(alice.socket, game.id, (g) => g.status !== 'active', 3000);
    expect(aborted.status).toBe('aborted');
    expect(aborted.moves).toEqual(['G7']);
  });

  it('does not abort once both players moved', async () => {
    gameSettings.firstMoveMs = 200;
    const alice = await registeredPlayer(srv);
    const bob = await registeredPlayer(srv);
    const game = await newGame(alice, bob, { timeControl: RAPID });
    await playOut(alice, bob, game.id, ['G7', 'H8']);
    await sleep(400);
    expect((await getGameView(game.id))!.status).toBe('active');
    await performAction(game.id, alice.id, 'resign');
  });
});

describe('clocks', () => {
  it('flags the side to move when its clock runs out', async () => {
    const alice = await registeredPlayer(srv);
    const bob = await registeredPlayer(srv);
    const game = await newGame(alice, bob, { timeControl: { kind: 'realtime', initial: 1, increment: 0 }, rated: true });
    await watch(bob, game.id);
    await playOut(alice, bob, game.id, ['G7', 'H8']);
    const started = Date.now();
    const flagged = await stateWhere(bob.socket, game.id, (g) => g.status !== 'active', 4000);
    expect(Date.now() - started).toBeGreaterThanOrEqual(900);
    expect(flagged).toMatchObject({ status: 'finished', winner: 'white', endReason: 'timeout' });
    expect(flagged.clock).toMatchObject({ black: 0, running: null });
    expect(flagged.white.ratingDiff).toBeGreaterThan(0);
  });

  it('deducts thinking time and adds the increment (Fischer)', async () => {
    const alice = await registeredPlayer(srv);
    const bob = await registeredPlayer(srv);
    const game = await newGame(alice, bob, { timeControl: { kind: 'realtime', initial: 60, increment: 2 } });
    await playOut(alice, bob, game.id, ['G7', 'H8']);
    await sleep(300);
    await playOut(alice, bob, game.id, ['G6'], 2);
    const v = (await getGameView(game.id))!;
    // 60 s − ~0.3 s + 2 s
    expect(v.clock!.black).toBeGreaterThan(61_500);
    expect(v.clock!.black).toBeLessThan(61_750);
    expect(v.clock!.white).toBe(60_000);
    expect(v.clock!.running).toBe('white');
    expect(v.moveTimes[2]).toBeGreaterThanOrEqual(290);
    await performAction(game.id, bob.id, 'resign');
  });
});

describe('leaving the game', () => {
  it('lets the remaining player claim victory after the opponent left', async () => {
    gameSettings.claimGraceBlitzMs = 300;
    const alice = await registeredPlayer(srv);
    const bob = await registeredPlayer(srv);
    const game = await newGame(alice, bob, { timeControl: BLITZ });
    await watch(alice, game.id);
    const bobIn = stateWhere(alice.socket, game.id, (g) => g.connected.white);
    await watch(bob, game.id);
    await bobIn;
    await playOut(alice, bob, game.id, ['G7', 'H8']);

    const left = stateWhere(alice.socket, game.id, (g) => !g.connected.white);
    bob.socket.disconnect();
    const view = await left;
    expect(view.claimVictory).toMatchObject({ color: 'black' });
    expect(view.claimVictory!.at - Date.now()).toBeLessThanOrEqual(300);

    const early = await act(alice, game.id, 'claimVictory');
    expect(early.ok).toBe(false);
    expect(early.ok ? '' : early.error).toMatch(/claim victory in \d+ seconds/);

    await sleep(350);
    expect(await submitMove(game.id, bob.id, 'A1', 2)).toEqual({ ok: false, error: 'Not your turn.' });
    expect((await act(alice, game.id, 'claimVictory')).ok).toBe(true);
    const final = (await getGameView(game.id))!;
    expect(final).toMatchObject({ status: 'finished', winner: 'black', endReason: 'abandoned', claimVictory: null });
  });

  it('withdraws the claim when the player comes back, and aborts if fewer than two moves', async () => {
    gameSettings.claimGraceSlowMs = 200;
    const alice = await registeredPlayer(srv);
    const bob = await registeredPlayer(srv);
    const game = await newGame(alice, bob, { timeControl: RAPID });
    await watch(alice, game.id);
    await watch(bob, game.id);
    await playOut(alice, bob, game.id, ['G7']);

    const left = stateWhere(alice.socket, game.id, (g) => g.claimVictory !== null);
    bob.socket.emit('game:unwatch', { gameId: game.id }); // no ack for unwatch
    await left;
    const back = stateWhere(alice.socket, game.id, (g) => g.claimVictory === null && g.connected.white);
    await watch(bob, game.id);
    await back;
    expect((await act(alice, game.id, 'claimVictory')).ok).toBe(false);

    const gone = stateWhere(alice.socket, game.id, (g) => g.claimVictory !== null);
    bob.socket.disconnect();
    await gone;
    await sleep(250);
    expect((await act(alice, game.id, 'claimVictory')).ok).toBe(true);
    expect((await getGameView(game.id))!).toMatchObject({ status: 'aborted', endReason: 'aborted' });
  });

  it('lets the remaining player claim an unlimited game too (abandoned computer games must not last for days)', async () => {
    gameSettings.claimGraceUnlimitedMs = 250;
    const alice = await registeredPlayer(srv);
    const bob = await registeredPlayer(srv);
    const game = await newGame(alice, bob, { timeControl: { kind: 'unlimited' } });
    await watch(alice, game.id);
    await watch(bob, game.id);
    await playOut(alice, bob, game.id, ['G7', 'H8']);

    const left = stateWhere(alice.socket, game.id, (g) => g.claimVictory !== null);
    bob.socket.disconnect();
    expect((await left).claimVictory).toMatchObject({ color: 'black' });
    await sleep(300);
    expect((await act(alice, game.id, 'claimVictory')).ok).toBe(true);
    expect((await getGameView(game.id))!).toMatchObject({ status: 'finished', winner: 'black', endReason: 'abandoned' });
  });

  it('stops listing an unlimited game once every player has left it', async () => {
    gameSettings.claimGraceUnlimitedMs = 150;
    const alice = await registeredPlayer(srv);
    const bob = await registeredPlayer(srv);
    const game = await newGame(alice, bob, { timeControl: { kind: 'unlimited' } });
    await watch(alice, game.id);
    await watch(bob, game.id);
    await playOut(alice, bob, game.id, ['G7', 'H8']);
    const before = countLiveGames();
    expect(listLiveGames(200).some((g) => g.id === game.id)).toBe(true);

    alice.socket.disconnect();
    bob.socket.disconnect();
    await sleep(250);
    expect(listLiveGames(200).some((g) => g.id === game.id)).toBe(false);
    expect(countLiveGames()).toBe(before - 1);
    // Still active: whoever comes back first can claim it.
    expect((await getGameView(game.id))!.status).toBe('active');
  });

  it('never offers a claim in correspondence games', async () => {
    gameSettings.claimGraceSlowMs = 1;
    const alice = await registeredPlayer(srv);
    const bob = await registeredPlayer(srv);
    const game = await newGame(alice, bob, { timeControl: { kind: 'correspondence', daysPerMove: 2 } });
    await watch(alice, game.id);
    await sleep(20);
    expect((await getGameView(game.id))!.claimVictory).toBeNull();
    expect((await act(alice, game.id, 'claimVictory')).ok).toBe(false);
  });
});
