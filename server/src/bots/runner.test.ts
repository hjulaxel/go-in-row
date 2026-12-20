/**
 * Unit tests for the bot runner with a fake games service: moves, one think
 * per position, aborts, fallbacks, offers, claims, chat and the sweep.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fromCoord, legalMoves, positionAfter, type Ack, type GameAction, type GameSummary, type GameView, type PublicUser } from '@gir/shared';
import type { BotBrain, MoveRequest } from './brain';
import type { HouseBot } from './roster';
import { BotRunner, DEFAULT_RUNNER_TIMING, fallbackMove, positionKey, remainingClockMs, retryDelayMs, type RunnerGames, type RunnerTiming } from './runner';

const FAST: RunnerTiming = { ...DEFAULT_RUNNER_TIMING, paceScale: 0, sweepIntervalMs: 3_600_000, greetChance: 0, farewellChance: 0 };

const user = (id: string, isBot: boolean): PublicUser => ({ id, username: id, rating: 1500, provisional: false, isBot, isGuest: false, isFounder: false, avatarUrl: null });

function bot(id: string, level = 3): HouseBot {
  return { id, username: id, level, description: '', brain: 'test', pacing: 'steady', greetings: ['Good luck!'], farewells: ['Good game!'], retired: false };
}

function makeView(blackId: string, whiteId: string, bots: Set<string>, over: Partial<GameView> = {}): GameView {
  const moves = over.moves ?? [];
  return {
    id: 'g1',
    status: 'active',
    rated: false,
    timeControl: { kind: 'unlimited' },
    source: 'computer',
    black: { user: user(blackId, bots.has(blackId)), rating: 1500, ratingDiff: null },
    white: { user: user(whiteId, bots.has(whiteId)), rating: 1500, ratingDiff: null },
    moves,
    moveTimes: moves.map(() => 1000),
    toMove: moves.length % 2 === 0 ? 'black' : 'white',
    clock: null,
    deadline: null,
    firstMoveDeadline: null,
    winner: null,
    endReason: null,
    drawOffer: null,
    takebackOffer: null,
    rematchOffer: null,
    rematchGameId: null,
    connected: { black: true, white: true },
    claimVictory: null,
    createdAt: new Date().toISOString(),
    lastMoveAt: null,
    endedAt: null,
    serverNow: Date.now(),
    ...over,
  };
}

/** In-memory stand-in for games/service: applies moves/actions and feeds updates back to the runner. */
class FakeGames implements RunnerGames {
  views = new Map<string, GameView>();
  submitted: { gameId: string; userId: string; move: string; ply: number }[] = [];
  actions: { gameId: string; userId: string; action: GameAction }[] = [];
  chats: { gameId: string; userId: string; text: string }[] = [];
  runner: BotRunner | null = null;

  put(view: GameView): GameView {
    this.views.set(view.id, structuredClone(view));
    return view;
  }

  update(gameId: string, patch: Partial<GameView>): GameView {
    const next = { ...this.views.get(gameId)!, ...patch };
    next.toMove = next.moves.length % 2 === 0 ? 'black' : 'white';
    this.views.set(gameId, next);
    this.runner?.handleGame(structuredClone(next));
    return next;
  }

  async getGameView(gameId: string): Promise<GameView | null> {
    const v = this.views.get(gameId);
    return v ? structuredClone(v) : null;
  }

  async submitMove(gameId: string, userId: string, move: string, ply: number): Promise<Ack> {
    const v = this.views.get(gameId);
    if (!v || v.status !== 'active') return { ok: false, error: 'Game over' };
    if (ply !== v.moves.length) return { ok: false, error: 'Out of sync — refresh' };
    const mover = v.toMove === 'black' ? v.black.user.id : v.white.user.id;
    if (mover !== userId) return { ok: false, error: 'Not your turn.' };
    this.submitted.push({ gameId, userId, move, ply });
    this.update(gameId, { moves: [...v.moves, move], moveTimes: [...v.moveTimes, 500], drawOffer: null, takebackOffer: null });
    return { ok: true };
  }

  async performAction(gameId: string, userId: string, action: GameAction): Promise<Ack<{ gameId?: string }>> {
    this.actions.push({ gameId, userId, action });
    const v = this.views.get(gameId)!;
    if (action === 'drawDecline') this.update(gameId, { drawOffer: null });
    if (action === 'drawAccept') this.update(gameId, { status: 'finished', endReason: 'agreement', drawOffer: null });
    if (action === 'takebackDecline') this.update(gameId, { takebackOffer: null });
    if (action === 'takebackAccept') this.update(gameId, { takebackOffer: null, moves: v.moves.slice(0, -1), moveTimes: v.moveTimes.slice(0, -1) });
    if (action === 'claimVictory') this.update(gameId, { status: 'finished', endReason: 'abandoned', claimVictory: null });
    if (action === 'rematchAccept') {
      this.update(gameId, { rematchOffer: null, rematchGameId: 'g2' });
      return { ok: true, gameId: 'g2' };
    }
    if (action === 'rematchDecline') this.update(gameId, { rematchOffer: null });
    if (action === 'resign') this.update(gameId, { status: 'finished', endReason: 'resign' });
    return { ok: true };
  }

  async postChat(gameId: string, userId: string, text: string): Promise<Ack> {
    this.chats.push({ gameId, userId, text });
    return { ok: true };
  }

  async listActiveGamesForUser(userId: string): Promise<GameSummary[]> {
    return [...this.views.values()]
      .filter((v) => v.status === 'active' && (v.black.user.id === userId || v.white.user.id === userId))
      .map((v) => ({ ...v }) as unknown as GameSummary);
  }
}

/** A brain that plays the first legal move next to the last stone (or the centre). */
function simpleBrain(overrides: Partial<BotBrain> = {}): BotBrain & { calls: MoveRequest[] } {
  const calls: MoveRequest[] = [];
  return {
    id: 'test',
    calls,
    async chooseMove(req) {
      calls.push(req);
      return fallbackMove(req.position, () => 0);
    },
    ...overrides,
  };
}

async function waitFor(cond: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeoutMs) throw new Error('waitFor timed out');
    await new Promise((r) => setTimeout(r, 5));
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let current: BotRunner | null = null;
afterEach(() => {
  current?.stop();
  current = null;
});

function setup(opts: { bots: HouseBot[]; brain?: BotBrain; timing?: Partial<RunnerTiming>; random?: () => number; now?: () => number }) {
  const games = new FakeGames();
  const brain = opts.brain ?? simpleBrain();
  const byId = new Map(opts.bots.map((b) => [b.id, b]));
  const runner = new BotRunner(
    {
      games,
      getBot: (id) => byId.get(id),
      listBots: () => opts.bots,
      getBrain: (id) => (id === brain.id ? brain : undefined),
      random: opts.random,
      now: opts.now,
    },
    { ...FAST, ...opts.timing },
  );
  games.runner = runner;
  runner.start();
  current = runner;
  return { games, runner, brain };
}

describe('playing moves', () => {
  it('answers a human move with a legal move at the right ply', async () => {
    const pebble = bot('pebble');
    const { games, runner, brain } = setup({ bots: [pebble] });
    const view = games.put(makeView('human', 'pebble', new Set(['pebble']), { moves: ['G7'] }));
    runner.handleGame(view);
    await waitFor(() => games.submitted.length === 1);
    const played = games.submitted[0];
    expect(played).toMatchObject({ gameId: 'g1', userId: 'pebble', ply: 1 });
    expect(legalMoves(positionAfter(['G7']))).toContain(fromCoord(played.move));
    expect((brain as ReturnType<typeof simpleBrain>).calls[0]).toMatchObject({ color: 'white', level: 3, moves: ['G7'], remainingMs: null });
  });

  it('thinks once per position however many updates arrive', async () => {
    const brain = simpleBrain();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    brain.chooseMove = async (req) => {
      brain.calls.push(req);
      await gate;
      return fallbackMove(req.position, () => 0);
    };
    const { games, runner } = setup({ bots: [bot('moss')], brain });
    const view = games.put(makeView('moss', 'human', new Set(['moss'])));
    runner.handleGame(view);
    runner.handleGame({ ...view, connected: { black: true, white: false } });
    runner.handleGame(view);
    expect(runner.pendingThinks()).toBe(1);
    release();
    await waitFor(() => games.submitted.length === 1);
    await sleep(20);
    expect(brain.calls).toHaveLength(1);
    expect(games.submitted).toHaveLength(1);
  });

  it('aborts the think when the game moves on, and never submits a stale move', async () => {
    let seenSignal: AbortSignal | null = null;
    const brain = simpleBrain({
      async chooseMove(req, signal) {
        seenSignal = signal;
        await sleep(80);
        return fallbackMove(req.position, () => 0);
      },
    });
    const { games, runner } = setup({ bots: [bot('heron')], brain });
    games.put(makeView('human', 'heron', new Set(['heron']), { moves: ['G7'] }));
    runner.handleGame((await games.getGameView('g1'))!);
    await sleep(10);
    games.update('g1', { status: 'finished', endReason: 'resign' });
    expect(seenSignal!.aborted).toBe(true);
    await sleep(120);
    expect(games.submitted).toHaveLength(0);
    expect(runner.pendingThinks()).toBe(0);
  });

  it('plays both sides of a bot-vs-bot game', async () => {
    const { games, runner } = setup({ bots: [bot('a', 2), bot('b', 5)] });
    const view = games.put(makeView('a', 'b', new Set(['a', 'b']), { source: 'house' }));
    runner.onStarted(view);
    await waitFor(() => games.submitted.length >= 6);
    runner.stop();
    const users = games.submitted.slice(0, 6).map((m) => m.userId);
    expect(users).toEqual(['a', 'b', 'a', 'b', 'a', 'b']);
    expect(games.submitted.slice(0, 6).map((m) => m.ply)).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('falls back to a sensible move when the brain throws (takes the win)', async () => {
    const brain = simpleBrain({
      async chooseMove() {
        throw new Error('engine crashed');
      },
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { games, runner } = setup({ bots: [bot('basalt')], brain });
    // Black (bot) has four in a row on row 7: G7 H7 J7 K7 → L7 or F7 wins.
    const moves = ['G7', 'G9', 'H7', 'H9', 'J7', 'J9', 'K7', 'A1'];
    runner.handleGame(games.put(makeView('basalt', 'human', new Set(['basalt']), { moves })));
    await waitFor(() => games.submitted.length === 1);
    expect(['F7', 'L7']).toContain(games.submitted[0].move);
    warn.mockRestore();
  });

  it('falls back when the brain hangs past the hard limit (low clock)', async () => {
    const brain = simpleBrain({
      chooseMove: () => new Promise<number | null>(() => undefined),
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { games, runner } = setup({ bots: [bot('kestrel', 6)], brain });
    const now = Date.now();
    const view = makeView('human', 'kestrel', new Set(['kestrel']), {
      moves: ['G7'],
      timeControl: { kind: 'realtime', initial: 180, increment: 0 },
      clock: { black: 170_000, white: 2_000, running: 'white', at: now },
    });
    runner.handleGame(games.put(view));
    const started = Date.now();
    await waitFor(() => games.submitted.length === 1, 3000);
    expect(Date.now() - started).toBeLessThan(1500);
    warn.mockRestore();
  });

  it('plays again after a takeback even if the human repeats the same move', async () => {
    const { games, runner } = setup({ bots: [bot('moss', 2)] });
    games.put(makeView('human', 'moss', new Set(['moss']), { moves: ['G7'], moveTimes: [1000] }));
    runner.handleGame((await games.getGameView('g1'))!);
    await waitFor(() => games.submitted.length === 1);
    // The human takes back both plies and plays G7 again.
    games.update('g1', { moves: [], moveTimes: [] });
    games.update('g1', { moves: ['G7'], moveTimes: [2500] });
    await waitFor(() => games.submitted.length === 2);
    expect(games.submitted[1]).toMatchObject({ userId: 'moss', ply: 1 });
  });

  it('resigns when the brain returns null', async () => {
    const brain = simpleBrain({ chooseMove: async () => null });
    const { games, runner } = setup({ bots: [bot('obsidian', 7)], brain });
    runner.handleGame(games.put(makeView('human', 'obsidian', new Set(['obsidian']), { moves: ['G7', 'H8', 'J9'] })));
    await waitFor(() => games.actions.length === 1);
    expect(games.actions[0]).toMatchObject({ userId: 'obsidian', action: 'resign' });
    expect(games.submitted).toHaveLength(0);
  });

  it('keeps retrying a refused move with backoff and moves once the server recovers', async () => {
    let now = 1_000_000;
    const { games, runner, brain } = setup({ bots: [bot('pebble')], now: () => now });
    let failing = true;
    let attempts = 0;
    const realSubmit = games.submitMove.bind(games);
    games.submitMove = async (...args) => {
      attempts++;
      return failing ? { ok: false, error: 'Server error' } : realSubmit(...args);
    };
    runner.handleGame(games.put(makeView('human', 'pebble', new Set(['pebble']), { moves: ['G7'] })));
    await waitFor(() => attempts === 3, 5000); // retries after 500 ms and 1 s
    // While backing off, updates (bus events, the sweep) don't start another attempt.
    const thinks = (brain as ReturnType<typeof simpleBrain>).calls.length;
    runner.handleGame((await games.getGameView('g1'))!);
    await runner.sweep();
    await sleep(20);
    expect(attempts).toBe(3);
    expect((brain as ReturnType<typeof simpleBrain>).calls.length).toBe(thinks);

    // The database is back: once the backoff has passed, the sweep plays the move.
    failing = false;
    now += retryDelayMs(3);
    await runner.sweep();
    await waitFor(() => games.submitted.length === 1);
    expect(games.submitted[0]).toMatchObject({ userId: 'pebble', ply: 1 });
  });

  it('backs off exponentially up to 30 s between attempts', () => {
    expect([1, 2, 3, 4, 6, 7, 50].map(retryDelayMs)).toEqual([500, 1000, 2000, 4000, 16_000, 30_000, 30_000]);
  });

  it('resumes games found by the sweep (e.g. after a restart)', async () => {
    const { games, runner } = setup({ bots: [bot('juniper', 4)] });
    games.put(makeView('juniper', 'human', new Set(['juniper'])));
    await runner.sweep();
    await waitFor(() => games.submitted.length === 1);
    expect(games.submitted[0]).toMatchObject({ userId: 'juniper', ply: 0 });
  });
});

describe('offers and courtesy', () => {
  it('declines early draw offers and accepts them in very long games', async () => {
    const { games, runner } = setup({ bots: [bot('moss')], timing: { drawAcceptPly: 4 } });
    // Human (black) offers a draw while the bot is to move at ply 1.
    runner.handleGame(games.put(makeView('human', 'moss', new Set(['moss']), { moves: ['G7'], drawOffer: 'black' })));
    await waitFor(() => games.actions.some((a) => a.action === 'drawDecline'));

    games.put(makeView('human', 'moss', new Set(['moss']), { id: 'g1', moves: ['G7', 'H8', 'J9', 'K10', 'L11'], drawOffer: 'black' }));
    runner.handleGame((await games.getGameView('g1'))!);
    await waitFor(() => games.actions.some((a) => a.action === 'drawAccept'));
  });

  it('accepts takebacks in casual games and declines them in rated games', async () => {
    const { games, runner } = setup({ bots: [bot('pebble', 1)] });
    // Bot is black and just replied; the human (white) asks to take back.
    runner.handleGame(games.put(makeView('pebble', 'human', new Set(['pebble']), { moves: ['G7', 'H8', 'J9'], takebackOffer: 'white' })));
    await waitFor(() => games.actions.some((a) => a.action === 'takebackAccept'));

    games.put(makeView('pebble', 'human', new Set(['pebble']), { id: 'g1', rated: true, moves: ['G7', 'H8', 'J9', 'K10', 'L11'], takebackOffer: 'white' }));
    runner.handleGame((await games.getGameView('g1'))!);
    await waitFor(() => games.actions.some((a) => a.action === 'takebackDecline'));
  });

  it('claims victory after the human left and the claim became available', async () => {
    const { games, runner } = setup({ bots: [bot('tengen', 8)], timing: { paceScale: 1, claimDelayMs: [20, 30], realtimePaceMs: [0, 0] } });
    const now = Date.now();
    const view = makeView('tengen', 'human', new Set(['tengen']), {
      moves: ['G7', 'H8', 'J9', 'K10'],
      timeControl: { kind: 'realtime', initial: 300, increment: 3 },
      clock: { black: 290_000, white: 290_000, running: 'black', at: now },
      connected: { black: true, white: false },
      claimVictory: { color: 'black', at: now + 50 },
    });
    runner.handleGame(games.put(view));
    await sleep(40);
    expect(games.actions.some((a) => a.action === 'claimVictory')).toBe(false);
    await waitFor(() => games.actions.some((a) => a.action === 'claimVictory'));
  });

  it('answers rematch offers (accept with the configured chance)', async () => {
    const { games, runner } = setup({ bots: [bot('kestrel', 6)], random: () => 0.1 });
    const ended = makeView('human', 'kestrel', new Set(['kestrel']), {
      status: 'finished',
      winner: 'black',
      endReason: 'resign',
      moves: ['G7', 'H8'],
      endedAt: new Date().toISOString(),
      rematchOffer: 'black',
    });
    runner.handleGame(games.put(ended));
    await waitFor(() => games.actions.some((a) => a.action === 'rematchAccept'));

    const decliner = setup({ bots: [bot('kestrel', 6)], random: () => 0.9 });
    decliner.runner.handleGame(decliner.games.put({ ...ended }));
    await waitFor(() => decliner.games.actions.some((a) => a.action === 'rematchDecline'));
  });

  it('greets at the start and says good game at the end of games against humans', async () => {
    const { games, runner } = setup({ bots: [bot('juniper', 4)], timing: { greetChance: 1, farewellChance: 1 } });
    const view = games.put(makeView('human', 'juniper', new Set(['juniper'])));
    runner.onStarted(view);
    await waitFor(() => games.chats.length === 1);
    expect(games.chats[0]).toMatchObject({ userId: 'juniper', text: 'Good luck!' });
    games.update('g1', { status: 'finished', winner: 'black', endReason: 'resign', endedAt: new Date().toISOString() });
    await waitFor(() => games.chats.length === 2);
    expect(games.chats[1].text).toBe('Good game!');
  });

  it('stays silent in bot-vs-bot games', async () => {
    const { games, runner } = setup({ bots: [bot('a'), bot('b')], timing: { greetChance: 1, farewellChance: 1 } });
    const view = games.put(makeView('a', 'b', new Set(['a', 'b']), { source: 'house', status: 'finished', endedAt: new Date().toISOString() }));
    runner.onStarted({ ...view, status: 'active' });
    runner.handleGame(view);
    await sleep(30);
    expect(games.chats).toHaveLength(0);
  });
});

describe('timing', () => {
  const runnerFor = (timing: Partial<RunnerTiming> = {}) =>
    new BotRunner({ games: new FakeGames(), getBot: () => undefined, listBots: () => [], getBrain: () => undefined, random: () => 0.99 }, { ...DEFAULT_RUNNER_TIMING, ...timing });

  it('moves before the first-move deadline', () => {
    const r = runnerFor();
    const now = Date.now();
    const view = makeView('x', 'y', new Set(), {
      timeControl: { kind: 'realtime', initial: 1800, increment: 20 },
      clock: { black: 1_800_000, white: 1_800_000, running: null, at: now },
      moves: ['G7', 'H8', 'J9', 'K10', 'L11', 'M12', 'N13'],
      firstMoveDeadline: now + 5000,
    });
    expect(r.paceDelay(view, bot('y'), 1_800_000, now)).toBeLessThanOrEqual(1000);
    expect(r.thinkBudget(view, bot('y'), 1_800_000, now)).toBeLessThanOrEqual(1000);
  });

  it('plays fast when low on time and caps showcase thinking', () => {
    const r = runnerFor();
    const now = Date.now();
    const low = makeView('x', 'y', new Set(), {
      timeControl: { kind: 'realtime', initial: 300, increment: 0 },
      clock: { black: 100_000, white: 8_000, running: 'white', at: now },
      moves: Array.from({ length: 41 }, (_, i) => ['A1', 'B2', 'C3', 'D4', 'E5', 'F6', 'G7'][i % 7]),
    });
    expect(r.paceDelay(low, bot('y'), 8_000, now)).toBeLessThanOrEqual(300);
    expect(r.thinkBudget(low, bot('y', 8), 8_000, now)).toBeLessThanOrEqual(400);
    const house = makeView('x', 'y', new Set(), { source: 'house', timeControl: { kind: 'realtime', initial: 600, increment: 5 } });
    expect(r.thinkBudget(house, bot('y', 8), 600_000, now)).toBeLessThanOrEqual(DEFAULT_RUNNER_TIMING.showcaseThinkMs);
  });

  it('paces correspondence moves in minutes and scales with paceScale', () => {
    const now = Date.now();
    const view = makeView('x', 'y', new Set(), { timeControl: { kind: 'correspondence', daysPerMove: 2 } });
    const pace = runnerFor().paceDelay(view, bot('y'), null, now);
    expect(pace).toBeGreaterThanOrEqual(DEFAULT_RUNNER_TIMING.correspondencePaceMs[0]);
    expect(runnerFor({ paceScale: 0 }).paceDelay(view, bot('y'), null, now)).toBe(0);
  });

  it('reads the running clock', () => {
    const now = 1_000_000;
    const view = { clock: { black: 60_000, white: 50_000, running: 'white' as const, at: now - 10_000 } };
    expect(remainingClockMs(view, 'white', now)).toBe(40_000);
    expect(remainingClockMs(view, 'black', now)).toBe(60_000);
    expect(remainingClockMs({ clock: null }, 'black', now)).toBeNull();
    expect(positionKey({ moves: ['G7', 'H8'], moveTimes: [900, 1200] })).toBe('2:H8:1200');
  });
});

describe('fallbackMove', () => {
  it('blocks an open five of the opponent', () => {
    // White threatens G9..K9 + L9/F9; black to move must block.
    const pos = positionAfter(['A1', 'G9', 'A3', 'H9', 'A5', 'J9', 'C7', 'K9']);
    expect([fromCoord('F9'), fromCoord('L9')]).toContain(fallbackMove(pos, () => 0));
  });

  it('opens in the centre on an empty board', () => {
    const pos = positionAfter([]);
    expect(fallbackMove(pos)).toBe((13 * 13 - 1) / 2);
  });
});
