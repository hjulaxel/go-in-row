/**
 * The lobby counters ("N players online", "N games in play") agree with what
 * the lobby and /watch can show: correspondence games are not "in play", and
 * with HOUSE_BOTS off a bot only counts as online while it plays.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ack, LobbySnapshot } from '@gir/shared';
import { startTestServer, type TestServer } from '../testing/harness';
import { currentCounts } from './broadcast';

let srv: TestServer;
beforeAll(async () => {
  srv = await startTestServer({ houseBots: false });
});
afterAll(async () => {
  await srv.close();
});

describe('lobby counters', () => {
  it('count only listed games, and house bots only while they play when house bots are off', async () => {
    const base = currentCounts();
    expect(base).toEqual({ online: 0, games: 0 });

    const erin = await srv.client();
    await erin.register('erin_counts');
    const erinSocket = await erin.socket();
    const frank = await srv.client();
    await frank.register('frank_counts');
    const frankSocket = await frank.socket();

    // A correspondence game is not "in play" on /watch, so it is not counted.
    const seek: Ack<{ seekId: string }> = await erin.emit(erinSocket, 'seek:create', {
      timeControl: { kind: 'correspondence', daysPerMove: 1 },
      rated: false,
      color: 'random',
      allowBots: false,
    });
    if (!seek.ok) throw new Error(seek.error);
    const accepted: Ack<{ gameId: string }> = await frank.emit(frankSocket, 'seek:accept', { seekId: seek.seekId });
    expect(accepted.ok).toBe(true);
    expect(currentCounts()).toEqual({ online: 2, games: 0 });
    const snap = await erin.get<LobbySnapshot>('/api/lobby');
    expect(snap.liveGames).toEqual([]);
    expect(snap.counts).toEqual({ online: 2, games: 0 });

    // A computer game is in play, and its bot is online while it plays.
    const guest = await srv.client();
    await guest.socket();
    await guest.post('/api/bots/Pebble/play', { timeControl: { kind: 'unlimited' }, color: 'black', rated: false });
    expect(currentCounts()).toEqual({ online: 4, games: 1 });
  });
});
