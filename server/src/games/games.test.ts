/**
 * Integration tests: game lifecycle over real sockets against an in-memory
 * server (moves, rules, offers, rematch, chat, ratings, REST endpoints).
 * Timing-dependent behaviour lives in timing.test.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fromCoord, ILLEGAL_MESSAGES, positionAfter, type GameStartPayload, type GameSummary, type GameView, type MyGamesResponse, type Paged } from '@gir/shared';
import { db } from '../db';
import { nextEvent, startTestServer, type TestServer } from '../testing/harness';
import { countActiveGames, createGame, currentLiveGameId, getChat, getGameView, listLiveGames, performAction, postChat, submitMove } from './service';
import {
  act,
  arrives,
  BLITZ,
  botUser,
  chat,
  FIVE_FOR_BLACK,
  guestPlayer,
  move,
  newGame,
  playOut,
  RAPID,
  registeredPlayer,
  stateWhere,
  watch,
} from './testkit';

let srv: TestServer;
beforeAll(async () => {
  srv = await startTestServer();
});
afterAll(async () => {
  await srv.close();
});

describe('creating games', () => {
  it('starts a game, notifies both players and exposes the view', async () => {
    const alice = await registeredPlayer(srv);
    const bob = await registeredPlayer(srv);
    const aliceStart = nextEvent(alice.socket, 'user:gameStart');
    const bobStart = nextEvent(bob.socket, 'user:gameStart');
    const view = await newGame(alice, bob, { rated: true });

    const [a, b] = (await Promise.all([aliceStart, bobStart])) as GameStartPayload[];
    expect(a).toMatchObject({ gameId: view.id, source: 'lobby', timeControl: BLITZ });
    expect(a.opponent.id).toBe(bob.id);
    expect(b.opponent.id).toBe(alice.id);

    expect(view).toMatchObject({ status: 'active', rated: true, toMove: 'black', moves: [], moveTimes: [] });
    expect(view.black.user.username).toBe(alice.username);
    expect(view.black.rating).toBe(1500);
    expect(view.clock).toMatchObject({ black: 180_000, white: 180_000, running: null });
    expect(view.firstMoveDeadline).toBeGreaterThan(Date.now() + 25_000);
    expect(view.deadline).toBeNull();
    expect(view.connected).toEqual({ black: false, white: false });
    expect(Math.abs(view.serverNow - Date.now())).toBeLessThan(1000);

    const rest = await alice.client.get<GameView>(`/api/games/${view.id}`);
    expect(rest.id).toBe(view.id);
    expect((await alice.client.request('GET', '/api/games/nope1234')).status).toBe(404);
    expect(countActiveGames()).toBeGreaterThan(0);
    expect(currentLiveGameId(alice.id)).toBe(view.id);
  });

  it('downgrades rated games with a guest to casual and refuses bad input', async () => {
    const guest = await guestPlayer(srv);
    const alice = await registeredPlayer(srv);
    const casual = await newGame(guest, alice, { rated: true });
    expect(casual.rated).toBe(false);
    expect(casual.black.user.isGuest).toBe(true);

    await expect(newGame(alice, alice)).rejects.toThrow(/yourself/);
    await expect(newGame(alice, { id: 'missing-user' })).rejects.toThrow(/not found/);
    await expect(newGame(guest, alice, { timeControl: { kind: 'correspondence', daysPerMove: 3 } })).rejects.toThrow(/account/);
    await expect(newGame(alice, guest, { timeControl: { kind: 'realtime', initial: -5, increment: 0 } })).rejects.toThrow(/time control/);
  });

  it('treats bots as always connected and keeps bot-vs-bot games casual', async () => {
    const alice = await registeredPlayer(srv);
    const bot = await botUser();
    const bot2 = await botUser();
    const vsBot = await newGame(alice, bot, { rated: true, source: 'computer', timeControl: { kind: 'unlimited' } });
    expect(vsBot.rated).toBe(true);
    expect(vsBot.connected).toEqual({ black: false, white: true });
    expect(vsBot.clock).toBeNull();

    const house = await newGame(bot, bot2, { rated: true, source: 'house' });
    expect(house.rated).toBe(false);
    expect(house.connected).toEqual({ black: true, white: true });
    expect(listLiveGames(50).some((g) => g.id === house.id)).toBe(true);
  });
});

describe('playing', () => {
  it('plays a full game to five in a row over sockets', async () => {
    const alice = await registeredPlayer(srv);
    const bob = await registeredPlayer(srv);
    const carol = await registeredPlayer(srv); // spectator
    const game = await newGame(alice, bob);

    const aw = await watch(alice, game.id);
    expect(aw.ok && aw.game.connected.black).toBe(true);
    const bobJoined = stateWhere(alice.socket, game.id, (g) => g.connected.white);
    await watch(bob, game.id);
    await bobJoined;
    const sw = await watch(carol, game.id);
    expect(sw.ok && sw.chat).toEqual([]);

    // Clocks only start once both players moved.
    await playOut(alice, bob, game.id, FIVE_FOR_BLACK.slice(0, 1));
    let v = (await getGameView(game.id))!;
    expect(v.clock!.running).toBeNull();
    expect(v.firstMoveDeadline).not.toBeNull();
    await playOut(alice, bob, game.id, FIVE_FOR_BLACK.slice(1, 2), 1);
    v = (await getGameView(game.id))!;
    expect(v.clock!.running).toBe('black');
    expect(v.firstMoveDeadline).toBeNull();
    expect(v.clock!.black).toBe(180_000);

    const ended = stateWhere(carol.socket, game.id, (g) => g.status !== 'active');
    await playOut(alice, bob, game.id, FIVE_FOR_BLACK.slice(2), 2);
    const final = await ended;
    expect(final).toMatchObject({ status: 'finished', winner: 'black', endReason: 'five', moves: FIVE_FOR_BLACK });
    expect(final.moveTimes).toHaveLength(FIVE_FOR_BLACK.length);
    expect(final.clock!.running).toBeNull();
    // Increment was added for Black's timed moves.
    expect(final.clock!.black).toBeGreaterThan(180_000);

    const stats = await db.one<{ games_played: number; wins: number; losses: number }>(
      'SELECT games_played, wins, losses FROM users WHERE id = $1',
      [alice.id],
    );
    expect(stats).toEqual({ games_played: 1, wins: 1, losses: 0 });
    const casual = await db.one<{ rating: number }>('SELECT rating FROM users WHERE id = $1', [alice.id]);
    expect(casual!.rating).toBe(1500); // casual: no rating change
    expect(currentLiveGameId(alice.id)).toBeNull();

    expect((await move(bob, game.id, 'A1', 9)).ok).toBe(false);
  });

  it('rejects illegal, out-of-turn, out-of-sync and foreign moves', async () => {
    const alice = await registeredPlayer(srv);
    const bob = await registeredPlayer(srv);
    const carol = await registeredPlayer(srv);
    const game = await newGame(alice, bob);

    expect(await move(bob, game.id, 'G7', 0)).toEqual({ ok: false, error: 'Not your turn.' });
    expect(await move(carol, game.id, 'G7', 0)).toEqual({ ok: false, error: 'You are not playing in this game.' });
    expect(await move(alice, game.id, 'Z99', 0)).toEqual({ ok: false, error: ILLEGAL_MESSAGES.offBoard });
    expect(await move(alice, game.id, 'G7', 3)).toEqual({ ok: false, error: 'Out of sync — refresh' });
    expect(await move(alice, 'doesNotExist', 'G7', 0)).toEqual({ ok: false, error: 'Game not found.' });
    expect((await alice.client.emit(alice.socket, 'game:move', { gameId: game.id, move: 7, ply: 0 })).ok).toBe(false);

    expect((await move(alice, game.id, 'g7', 0)).ok).toBe(true); // case-insensitive, stored canonical
    expect(await move(bob, game.id, 'G7', 1)).toEqual({ ok: false, error: ILLEGAL_MESSAGES.occupied });
    // A double submit of the same move is refused as stale.
    expect(await move(alice, game.id, 'H7', 0)).toEqual({ ok: false, error: 'Out of sync — refresh' });
    const v = (await getGameView(game.id))!;
    expect(v.moves).toEqual(['G7']);
  });

  it('serialises concurrent submits: only one of two simultaneous moves is played', async () => {
    const alice = await registeredPlayer(srv);
    const bob = await registeredPlayer(srv);
    const game = await newGame(alice, bob);
    const results = await Promise.all([submitMove(game.id, alice.id, 'A1', 0), submitMove(game.id, alice.id, 'B1', 0)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect((await getGameView(game.id))!.moves).toHaveLength(1);
  });

  it('captures stones and enforces ko', async () => {
    const alice = await registeredPlayer(srv);
    const bob = await registeredPlayer(srv);
    const game = await newGame(alice, bob);
    // Black surrounds White's D6 and captures it with E6, creating a ko at D6.
    await playOut(alice, bob, game.id, ['D7', 'E7', 'C6', 'D6', 'D5', 'F6', 'A13', 'E5', 'E6']);
    expect(await move(bob, game.id, 'D6', 9)).toEqual({ ok: false, error: ILLEGAL_MESSAGES.ko });
    // After a move elsewhere White may retake, capturing E6.
    await playOut(alice, bob, game.id, ['A12', 'A11', 'D6'], 9);
    const v = (await getGameView(game.id))!;
    expect(v.moves.slice(-1)).toEqual(['D6']);
    expect(v.status).toBe('active');
    const pos = positionAfter(v.moves);
    expect(pos.board[fromCoord('E6')!]).toBe(0);
    expect(pos.captures).toEqual({ black: 1, white: 1 });
    // White's recapture is itself a ko: Black may not take back at E6 at once.
    expect(await move(alice, game.id, 'E6', 12)).toEqual({ ok: false, error: ILLEGAL_MESSAGES.ko });
    expect(await move(alice, game.id, 'D6', 12)).toEqual({ ok: false, error: ILLEGAL_MESSAGES.occupied });
  });
});

describe('resign and abort', () => {
  it('aborts before both players moved, refuses abort afterwards, and resigns', async () => {
    const alice = await registeredPlayer(srv);
    const bob = await registeredPlayer(srv);
    const g1 = await newGame(alice, bob);
    expect((await act(bob, g1.id, 'abort')).ok).toBe(true);
    let v = (await getGameView(g1.id))!;
    expect(v).toMatchObject({ status: 'aborted', winner: null, endReason: 'aborted' });
    expect(await act(bob, g1.id, 'resign')).toEqual({ ok: false, error: 'The game is over.' });

    const g2 = await newGame(alice, bob);
    await playOut(alice, bob, g2.id, ['G7']);
    expect((await act(alice, g2.id, 'resign')).ok).toBe(true); // resign before both moved = abort
    expect((await getGameView(g2.id))!.status).toBe('aborted');

    const g3 = await newGame(alice, bob);
    await playOut(alice, bob, g3.id, ['G7', 'H8']);
    expect((await act(alice, g3.id, 'abort')).ok).toBe(false);
    expect((await act(alice, g3.id, 'resign')).ok).toBe(true);
    v = (await getGameView(g3.id))!;
    expect(v).toMatchObject({ status: 'finished', winner: 'white', endReason: 'resign' });

    const stats = await db.one<{ games_played: number; losses: number }>('SELECT games_played, losses FROM users WHERE id = $1', [alice.id]);
    expect(stats).toEqual({ games_played: 1, losses: 1 }); // aborted games don't count
  });

  it('validates actions', async () => {
    const alice = await registeredPlayer(srv);
    const bob = await registeredPlayer(srv);
    const carol = await registeredPlayer(srv);
    const g = await newGame(alice, bob);
    expect(await act(carol, g.id, 'resign')).toEqual({ ok: false, error: 'You are not playing in this game.' });
    expect(await act(alice, g.id, 'explode')).toEqual({ ok: false, error: 'Unknown action.' });
    expect(await act(alice, g.id, 'rematchOffer')).toEqual({ ok: false, error: 'The game is still in progress.' });
    expect((await act(alice, g.id, 'claimVictory')).ok).toBe(false);
  });
});

describe('offers', () => {
  it('handles draw offers: decline, cleared by a move, mutual offers, accept', async () => {
    const alice = await registeredPlayer(srv);
    const bob = await registeredPlayer(srv);
    const game = await newGame(alice, bob);
    await watch(alice, game.id);
    await watch(bob, game.id);
    expect((await act(alice, game.id, 'drawOffer')).ok).toBe(false); // nobody moved yet
    await playOut(alice, bob, game.id, ['G7', 'H8']);

    const chatLine = nextEvent(bob.socket, 'game:chat');
    const offered = stateWhere(bob.socket, game.id, (g) => g.drawOffer === 'black');
    expect((await act(alice, game.id, 'drawOffer')).ok).toBe(true);
    await offered;
    expect(await chatLine).toMatchObject({ user: null, text: 'Black offers a draw' });
    expect(await act(alice, game.id, 'drawAccept')).toEqual({ ok: false, error: 'There is no draw offer to accept.' });
    expect((await act(bob, game.id, 'drawDecline')).ok).toBe(true);
    expect((await getGameView(game.id))!.drawOffer).toBeNull();

    // The offerer's own move keeps the offer; the opponent's move clears it.
    expect((await act(alice, game.id, 'drawOffer')).ok).toBe(true);
    await playOut(alice, bob, game.id, ['G6'], 2);
    expect((await getGameView(game.id))!.drawOffer).toBe('black');
    await playOut(alice, bob, game.id, ['H9'], 3);
    expect((await getGameView(game.id))!.drawOffer).toBeNull();

    // Mutual offers make a draw.
    expect((await act(bob, game.id, 'drawOffer')).ok).toBe(true);
    expect((await act(alice, game.id, 'drawOffer')).ok).toBe(true);
    const v = (await getGameView(game.id))!;
    expect(v).toMatchObject({ status: 'finished', winner: null, endReason: 'agreement' });

    const messages = await getChat(game.id, alice.id);
    expect(messages.map((m) => m.text)).toEqual(['Black offers a draw', 'White declines the draw', 'Black offers a draw', 'White offers a draw']);
  });

  it('limits offer-withdraw loops so they cannot flood the chat', async () => {
    const alice = await registeredPlayer(srv);
    const bob = await registeredPlayer(srv);
    const game = await newGame(alice, bob);
    await playOut(alice, bob, game.id, ['G7', 'H8']);
    for (let i = 0; i < 2; i++) {
      expect((await act(alice, game.id, 'drawOffer')).ok).toBe(true);
      expect((await act(alice, game.id, 'drawDecline')).ok).toBe(true); // withdraw
      expect((await act(alice, game.id, 'takebackOffer')).ok).toBe(true);
      expect((await act(alice, game.id, 'takebackDecline')).ok).toBe(true);
    }
    expect(await act(alice, game.id, 'drawOffer')).toEqual({ ok: false, error: 'You have already offered a draw in this position.' });
    expect(await act(alice, game.id, 'takebackOffer')).toEqual({ ok: false, error: 'You have already asked for a takeback in this position.' });
    expect((await getChat(game.id, bob.id)).filter((m) => m.user === null)).toHaveLength(4);
    // A new position brings a new allowance; the opponent has their own.
    expect((await act(bob, game.id, 'drawOffer')).ok).toBe(true);
    await playOut(alice, bob, game.id, ['G6'], 2);
    expect((await act(alice, game.id, 'takebackOffer')).ok).toBe(true);

    // After the game: a few rematch offers, not an endless stream.
    expect((await act(bob, game.id, 'resign')).ok).toBe(true);
    for (let i = 0; i < 3; i++) {
      expect((await act(alice, game.id, 'rematchOffer')).ok).toBe(true);
      expect((await act(alice, game.id, 'rematchDecline')).ok).toBe(true);
    }
    expect(await act(alice, game.id, 'rematchOffer')).toEqual({ ok: false, error: 'You have already offered a rematch.' });
  });

  it('accepts a draw offer explicitly', async () => {
    const alice = await registeredPlayer(srv);
    const bob = await registeredPlayer(srv);
    const game = await newGame(alice, bob);
    await playOut(alice, bob, game.id, ['G7', 'H8', 'G6']);
    await act(bob, game.id, 'drawOffer');
    expect((await act(alice, game.id, 'drawAccept')).ok).toBe(true);
    expect((await getGameView(game.id))!).toMatchObject({ status: 'finished', endReason: 'agreement' });
    const draws = await db.one<{ draws: number }>('SELECT draws FROM users WHERE id = $1', [bob.id]);
    expect(draws!.draws).toBe(1);
  });

  it('takes back one ply when the proposer moved last, two when the opponent replied', async () => {
    const alice = await registeredPlayer(srv);
    const bob = await registeredPlayer(srv);
    const game = await newGame(alice, bob, { timeControl: RAPID });
    await watch(alice, game.id);
    expect(await act(bob, game.id, 'takebackOffer')).toEqual({ ok: false, error: 'You have no move to take back.' });
    await playOut(alice, bob, game.id, ['G7', 'H8', 'G6']);

    // Case 1: Black proposes right after their own move → undo G6 only.
    expect((await act(alice, game.id, 'takebackOffer')).ok).toBe(true);
    expect((await getGameView(game.id))!.takebackOffer).toBe('black');
    expect(await act(bob, game.id, 'takebackOffer')).toEqual({ ok: false, error: 'Your opponent is already asking for a takeback.' });
    expect((await act(bob, game.id, 'takebackAccept')).ok).toBe(true);
    let v = (await getGameView(game.id))!;
    expect(v.moves).toEqual(['G7', 'H8']);
    expect(v.moveTimes).toHaveLength(2);
    expect(v.toMove).toBe('black');
    expect(v.takebackOffer).toBeNull();
    expect(v.clock!.running).toBe('black');

    // Case 2: Black plays, White replies, then Black proposes → undo both.
    await playOut(alice, bob, game.id, ['F6', 'J9'], 2);
    await act(alice, game.id, 'takebackOffer');
    await act(bob, game.id, 'takebackAccept');
    v = (await getGameView(game.id))!;
    expect(v.moves).toEqual(['G7', 'H8']);
    expect(v.toMove).toBe('black');

    // Decline, and a move clears a pending proposal.
    await playOut(alice, bob, game.id, ['F5'], 2);
    await act(alice, game.id, 'takebackOffer');
    expect((await act(bob, game.id, 'takebackDecline')).ok).toBe(true);
    expect((await getGameView(game.id))!.takebackOffer).toBeNull();
    await act(alice, game.id, 'takebackOffer');
    await playOut(alice, bob, game.id, ['K10'], 3);
    expect((await getGameView(game.id))!.takebackOffer).toBeNull();

    // Taking back to fewer than two moves stops the clock and re-arms the first-move deadline.
    const short = await newGame(alice, bob, { timeControl: RAPID });
    await playOut(alice, bob, short.id, ['G7', 'H8']);
    await act(bob, short.id, 'takebackOffer');
    await act(alice, short.id, 'takebackAccept');
    v = (await getGameView(short.id))!;
    expect(v.moves).toEqual(['G7']);
    expect(v.clock!.running).toBeNull();
    expect(v.firstMoveDeadline).not.toBeNull();
    expect((await act(alice, short.id, 'abort')).ok).toBe(true);

    const texts = (await getChat(game.id, bob.id)).map((m) => m.text);
    expect(texts).toContain('Black proposes a takeback');
    expect(texts).toContain('White accepts the takeback');
    expect(texts).toContain('White declines the takeback');
  });

  it('creates a rematch with colors swapped', async () => {
    const alice = await registeredPlayer(srv);
    const bob = await registeredPlayer(srv);
    const game = await newGame(alice, bob, { rated: true, timeControl: RAPID });
    await watch(alice, game.id);
    await watch(bob, game.id);
    await playOut(alice, bob, game.id, ['G7', 'H8']);
    await act(bob, game.id, 'resign');

    expect(await act(alice, game.id, 'rematchAccept')).toEqual({ ok: false, error: 'There is no rematch offer to accept.' });
    const offered = stateWhere(alice.socket, game.id, (g) => g.rematchOffer === 'white');
    expect((await act(bob, game.id, 'rematchOffer')).ok).toBe(true);
    await offered;

    const aliceStart = nextEvent(alice.socket, 'user:gameStart');
    const accepted = await act(alice, game.id, 'rematchAccept');
    expect(accepted.ok).toBe(true);
    const newId = accepted.ok ? accepted.gameId! : '';
    expect((await aliceStart).gameId).toBe(newId);

    const next = (await getGameView(newId))!;
    expect(next).toMatchObject({ source: 'rematch', rated: true, timeControl: RAPID, status: 'active' });
    expect(next.black.user.id).toBe(bob.id);
    expect(next.white.user.id).toBe(alice.id);
    const old = (await getGameView(game.id))!;
    expect(old.rematchGameId).toBe(newId);
    expect(old.rematchOffer).toBeNull();
    // A second accept (double click) returns the same game instead of a new one.
    const again = await act(bob, game.id, 'rematchAccept');
    expect(again).toEqual({ ok: true, gameId: newId });
    expect(await act(bob, game.id, 'rematchOffer')).toEqual({ ok: false, error: 'A rematch has already been created.' });
  });

  it('declines a rematch and turns mutual rematch offers into a rematch', async () => {
    const alice = await registeredPlayer(srv);
    const bob = await registeredPlayer(srv);
    const g = await newGame(alice, bob);
    await act(alice, g.id, 'abort');
    await act(alice, g.id, 'rematchOffer');
    expect((await act(bob, g.id, 'rematchDecline')).ok).toBe(true);
    expect((await getGameView(g.id))!.rematchOffer).toBeNull();
    expect((await getChat(g.id, alice.id)).map((m) => m.text)).toEqual(['Black offers a rematch', 'White declines the rematch']);

    await act(alice, g.id, 'rematchOffer');
    const r = await act(bob, g.id, 'rematchOffer');
    expect(r.ok && r.gameId).toBeTruthy();
  });
});

describe('chat', () => {
  it('delivers chat to the players only', async () => {
    const alice = await registeredPlayer(srv);
    const bob = await registeredPlayer(srv);
    const carol = await registeredPlayer(srv);
    const game = await newGame(alice, bob);
    await watch(alice, game.id);
    await watch(bob, game.id);
    await watch(carol, game.id);

    const toBob = nextEvent(bob.socket, 'game:chat');
    const toCarol = arrives(carol.socket, 'game:chat', 400);
    expect(await chat(alice, game.id, '  good luck!\n ')).toEqual({ ok: true });
    expect(await toBob).toMatchObject({ gameId: game.id, text: 'good luck!', user: { id: alice.id } });
    expect(await toCarol).toBe(false);

    expect(await chat(carol, game.id, 'hi')).toEqual({ ok: false, error: 'Only the players can chat in this game.' });
    expect(await chat(alice, game.id, '   ')).toEqual({ ok: false, error: 'Message is empty.' });
    expect((await chat(alice, game.id, 'x'.repeat(281))).ok).toBe(false);

    const carolView = await watch(carol, game.id);
    expect(carolView.ok && carolView.chat).toEqual([]);
    const bobView = await watch(bob, game.id);
    expect(bobView.ok && bobView.chat.map((m) => m.text)).toEqual(['good luck!']);
    expect(await getChat(game.id, null)).toEqual([]);
  });

  it('censors rude words before delivering and storing a message', async () => {
    const alice = await registeredPlayer(srv);
    const bob = await registeredPlayer(srv);
    const game = await newGame(alice, bob);
    await watch(bob, game.id);
    const toBob = nextEvent(bob.socket, 'game:chat');
    expect(await chat(alice, game.id, 'fuck this, din fitta')).toEqual({ ok: true });
    expect(await toBob).toMatchObject({ text: '**** this, din *****' });
    expect((await getChat(game.id, bob.id)).map((m) => m.text)).toEqual(['**** this, din *****']);
  });

  it('rate-limits chat and keeps it open after the game', async () => {
    const alice = await registeredPlayer(srv);
    const bob = await registeredPlayer(srv);
    const game = await newGame(alice, bob);
    for (let i = 0; i < 5; i++) expect((await postChat(game.id, alice.id, `m${i}`)).ok).toBe(true);
    expect(await postChat(game.id, alice.id, 'too many')).toEqual({ ok: false, error: 'You are sending messages too quickly. Wait a moment.' });
    expect((await postChat(game.id, bob.id, 'gg')).ok).toBe(true);
    await performAction(game.id, bob.id, 'abort');
    expect((await postChat(game.id, bob.id, 'rematch?')).ok).toBe(true);
  });
});

describe('ratings', () => {
  it('updates Glicko-2 ratings, diffs and history for rated games', async () => {
    const alice = await registeredPlayer(srv);
    const bob = await registeredPlayer(srv);
    const game = await newGame(alice, bob, { rated: true });
    await watch(alice, game.id);
    const ended = stateWhere(alice.socket, game.id, (g) => g.status === 'finished');
    await playOut(alice, bob, game.id, FIVE_FOR_BLACK);
    const final = await ended;

    expect(final.black.ratingDiff).toBeGreaterThan(0);
    expect(final.white.ratingDiff).toBeLessThan(0);
    expect(final.black.rating).toBe(1500); // pre-game snapshot
    expect(final.black.user.rating).toBe(1500 + final.black.ratingDiff!);
    expect(final.white.user.rating).toBe(1500 + final.white.ratingDiff!);

    const users = await db.query<{ id: string; rating: number; rating_rd: number; wins: number; losses: number }>(
      'SELECT id, rating, rating_rd, wins, losses FROM users WHERE id = ANY($1::text[])',
      [[alice.id, bob.id]],
    );
    const a = users.find((u) => u.id === alice.id)!;
    const b = users.find((u) => u.id === bob.id)!;
    expect(a.rating).toBeGreaterThan(1500);
    expect(b.rating).toBeLessThan(1500);
    expect(a.rating_rd).toBeLessThan(350);
    expect([a.wins, b.losses]).toEqual([1, 1]);

    const history = await db.query<{ user_id: string; rating: number }>('SELECT user_id, rating FROM rating_history WHERE game_id = $1', [game.id]);
    expect(history).toHaveLength(2);
    expect(history.find((h) => h.user_id === alice.id)!.rating).toBe(Math.round(a.rating));

    const row = await db.one<{ black_rating_diff: number; white_rating_diff: number }>(
      'SELECT black_rating_diff, white_rating_diff FROM games WHERE id = $1',
      [game.id],
    );
    expect(row).toEqual({ black_rating_diff: final.black.ratingDiff, white_rating_diff: final.white.ratingDiff });

    // A new game snapshots the new ratings.
    const next = await newGame(bob, alice, { rated: true });
    expect(next.white.rating).toBe(Math.round(a.rating));
  });

  it('does not rate aborted games', async () => {
    const alice = await registeredPlayer(srv);
    const bob = await registeredPlayer(srv);
    const game = await newGame(alice, bob, { rated: true });
    await performAction(game.id, alice.id, 'abort');
    const v = (await getGameView(game.id))!;
    expect(v.black.ratingDiff).toBeNull();
    expect((await db.query('SELECT 1 FROM rating_history WHERE game_id = $1', [game.id])).length).toBe(0);
  });
});

describe('REST', () => {
  it('exports the game record as a text download', async () => {
    const alice = await registeredPlayer(srv);
    const bob = await registeredPlayer(srv);
    const game = await newGame(alice, bob, { rated: true });
    await playOut(alice, bob, game.id, FIVE_FOR_BLACK);
    const res = await fetch(`${srv.url}/api/games/${game.id}/record`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/^text\/plain/);
    expect(res.headers.get('content-disposition')).toContain(`gir-${game.id}.txt`);
    const text = await res.text();
    expect(text).toContain('[Event "Rated Blitz game"]');
    expect(text).toContain(`[Site "/game/${game.id}"]`);
    expect(text).toContain(`[Black "${alice.username}"]`);
    expect(text).toContain(`[White "${bob.username}"]`);
    expect(text).toContain('[BlackRating "1500"]');
    expect(text).toContain('[TimeControl "180+2"]');
    expect(text).toContain('[Result "B+F"]');
    expect(text).toContain('[Termination "Five in a row"]');
    expect(text).toMatch(/\[Date "\d{4}\.\d{2}\.\d{2}"\]/);
    expect(text).toContain('1. G7 G8 2. H7 H8 3. J7 J8 4. K7 K8 5. L7 B+F');
    expect((await fetch(`${srv.url}/api/games/unknown1/record`)).status).toBe(404);
  });

  it('lists my active games, my turn first', async () => {
    const alice = await registeredPlayer(srv);
    const bob = await registeredPlayer(srv);
    const carol = await registeredPlayer(srv);
    const theirTurn = await newGame(alice, bob, { timeControl: { kind: 'correspondence', daysPerMove: 3 } });
    await submitMove(theirTurn.id, alice.id, 'G7', 0);
    const myTurnLater = await newGame(alice, carol, { timeControl: { kind: 'correspondence', daysPerMove: 7 } });
    const myTurnSoon = await newGame(alice, carol, { timeControl: { kind: 'correspondence', daysPerMove: 1 } });
    const finished = await newGame(alice, bob);
    await performAction(finished.id, alice.id, 'abort');

    const mine = await alice.client.get<MyGamesResponse>('/api/me/games');
    expect(mine.games.map((g) => g.id)).toEqual([myTurnSoon.id, myTurnLater.id, theirTurn.id]);
    expect(mine.games[0].deadline).not.toBeNull();
    const noSession = await fetch(`${srv.url}/api/me/games`);
    expect(noSession.status).toBe(401);
  });

  it('pages and filters a user’s finished games', async () => {
    const alice = await registeredPlayer(srv);
    const bob = await registeredPlayer(srv);
    for (let i = 0; i < 21; i++) {
      const g = await newGame(alice, bob);
      await performAction(g.id, alice.id, 'abort');
    }
    const won = await newGame(alice, bob);
    await playOut(alice, bob, won.id, FIVE_FOR_BLACK);
    await newGame(alice, bob); // active: not listed

    const page0 = await bob.client.get<Paged<GameSummary>>(`/api/users/${alice.username}/games`);
    expect(page0.items).toHaveLength(20);
    expect(page0).toMatchObject({ page: 0, hasMore: true });
    expect(page0.items[0].id).toBe(won.id); // newest first
    expect(page0.items[0]).toMatchObject({ status: 'finished', winner: 'black', moves: FIVE_FOR_BLACK });
    const page1 = await bob.client.get<Paged<GameSummary>>(`/api/users/${alice.username}/games?page=1`);
    expect(page1.items).toHaveLength(2);
    expect(page1.hasMore).toBe(false);

    const wins = await bob.client.get<Paged<GameSummary>>(`/api/users/${alice.username}/games?filter=wins`);
    expect(wins.items.map((g) => g.id)).toEqual([won.id]);
    const bobLosses = await bob.client.get<Paged<GameSummary>>(`/api/users/${bob.username}/games?filter=losses`);
    expect(bobLosses.items.map((g) => g.id)).toEqual([won.id]);
    expect((await bob.client.get<Paged<GameSummary>>(`/api/users/${alice.username}/games?filter=draws`)).items).toEqual([]);
    expect((await bob.client.get<Paged<GameSummary>>(`/api/users/${alice.username}/games?filter=rated`)).items).toEqual([]);

    expect((await bob.client.request('GET', `/api/users/${alice.username}/games?filter=bogus`)).status).toBe(400);
    expect((await bob.client.request('GET', `/api/users/${alice.username}/games?page=-1`)).status).toBe(400);
    expect((await bob.client.request('GET', '/api/users/nobody-here/games')).status).toBe(404);
  });

  it('lists live games for the lobby, most recent first, without correspondence', async () => {
    const alice = await registeredPlayer(srv);
    const bob = await registeredPlayer(srv);
    const corr = await newGame(alice, bob, { timeControl: { kind: 'correspondence', daysPerMove: 2 } });
    const older = await newGame(alice, bob);
    const newer = await createGame({ blackId: bob.id, whiteId: alice.id, timeControl: { kind: 'unlimited' }, rated: false, source: 'challenge' });
    await submitMove(older.id, alice.id, 'G7', 0);
    const ids = listLiveGames(100).map((g) => g.id);
    expect(ids).not.toContain(corr.id);
    expect(ids.indexOf(older.id)).toBeLessThan(ids.indexOf(newer.id));
    expect(listLiveGames(1)).toHaveLength(1);
  });
});
