/**
 * Write-through persistence and restore after a restart: every change is in
 * the database, and active games come back with their clocks, offers and
 * deadlines intact (a running clock resumes where it was persisted).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '../db';
import { sleep, startTestServer, type TestServer } from '../testing/harness';
import { restoreActiveGames, startSweeper } from './core';
import { stopGames } from './index';
import { countActiveGames, getGameView, listLiveGames, performAction, submitMove } from './service';
import type { GameRow } from './state';
import { newGame, playOut, RAPID, registeredPlayer } from './testkit';

let srv: TestServer;
beforeAll(async () => {
  srv = await startTestServer();
});
afterAll(async () => {
  await srv.close();
});

/** Simulate a process restart: forget everything in memory, then boot the engine again from the DB. */
async function restart(): Promise<void> {
  stopGames();
  expect(countActiveGames()).toBe(0);
  await restoreActiveGames();
  startSweeper();
}

describe('persistence', () => {
  it('writes every change through to the games table', async () => {
    const alice = await registeredPlayer(srv);
    const bob = await registeredPlayer(srv);
    const game = await newGame(alice, bob, { timeControl: RAPID });
    await playOut(alice, bob, game.id, ['G7', 'H8', 'G6']);
    await performAction(game.id, alice.id, 'drawOffer');
    const row = await db.one<GameRow>('SELECT * FROM games WHERE id = $1', [game.id]);
    expect(row).toMatchObject({ status: 'active', moves: ['G7', 'H8', 'G6'], draw_offer: 'black', clock_black_ms: expect.any(Number) });
    expect(row!.move_times).toHaveLength(3);
    expect(row!.last_move_at).toBeInstanceOf(Date);
    await performAction(game.id, bob.id, 'resign');
  });

  it('restores active games after a restart with clocks, offers and deadlines', async () => {
    const alice = await registeredPlayer(srv);
    const bob = await registeredPlayer(srv);
    const live = await newGame(alice, bob, { timeControl: RAPID });
    await playOut(alice, bob, live.id, ['G7', 'H8']);
    await sleep(200);
    await playOut(alice, bob, live.id, ['G6'], 2); // Black's clock: 600 − 0.2 + 5 s
    await performAction(live.id, bob.id, 'drawOffer');
    const before = (await getGameView(live.id))!;

    const corr = await newGame(alice, bob, { timeControl: { kind: 'correspondence', daysPerMove: 5 } });
    await submitMove(corr.id, alice.id, 'K10', 0);
    const corrBefore = (await getGameView(corr.id))!;
    const pending = await newGame(alice, bob, { timeControl: RAPID }); // no moves yet

    await sleep(300); // "downtime": White's running clock must not lose this
    await restart();

    const after = (await getGameView(live.id))!;
    expect(after).toMatchObject({ status: 'active', moves: before.moves, moveTimes: before.moveTimes, drawOffer: 'white', toMove: 'white' });
    expect(after.clock!.running).toBe('white');
    expect(after.clock!.black).toBe(before.clock!.black);
    expect(after.clock!.white).toBe(before.clock!.white); // resumes from the persisted value
    expect(after.clock!.at).toBeGreaterThan(before.clock!.at + 250);
    expect(after.black.user.id).toBe(alice.id);

    const corrAfter = (await getGameView(corr.id))!;
    expect(corrAfter.deadline).toBe(corrBefore.deadline);
    expect(corrAfter.firstMoveDeadline).toBe(Date.parse(corrBefore.deadline!));

    const pendingAfter = (await getGameView(pending.id))!;
    expect(pendingAfter.firstMoveDeadline! - Date.now()).toBeGreaterThan(25_000); // fresh first-move grace

    expect(listLiveGames(100).map((g) => g.id)).toEqual(expect.arrayContaining([live.id, pending.id]));

    // Restored games are fully playable.
    expect((await submitMove(live.id, bob.id, 'H9', 3)).ok).toBe(true);
    expect((await getGameView(live.id))!.drawOffer).toBe('white'); // the mover's own offer stands
    expect((await submitMove(corr.id, bob.id, 'L11', 1)).ok).toBe(true);
    await performAction(live.id, alice.id, 'resign');
    await performAction(corr.id, alice.id, 'resign');
    await performAction(pending.id, alice.id, 'abort');
  });

  it('finishes a restored game whose deadline passed during the downtime', async () => {
    const alice = await registeredPlayer(srv);
    const bob = await registeredPlayer(srv);
    const game = await newGame(alice, bob, { timeControl: { kind: 'correspondence', daysPerMove: 2 } });
    await playOut(alice, bob, game.id, ['G7', 'H8']);
    await db.query(`UPDATE games SET move_deadline = now() - interval '1 minute' WHERE id = $1`, [game.id]);
    await restart();
    expect((await getGameView(game.id))!).toMatchObject({ status: 'finished', winner: 'white', endReason: 'timeout' });
  });

  it('aborts a stored game whose moves no longer replay', async () => {
    const alice = await registeredPlayer(srv);
    const bob = await registeredPlayer(srv);
    const game = await newGame(alice, bob, { timeControl: RAPID });
    await db.query(`UPDATE games SET moves = $2 WHERE id = $1`, [game.id, JSON.stringify(['G7', 'G7'])]);
    await restart();
    expect((await getGameView(game.id))!.status).toBe('aborted');
  });
});
