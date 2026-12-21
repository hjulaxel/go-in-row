/**
 * Unit tests for the lobby keeper with a fake lobby and games service and a
 * controllable clock: lobby filling, churn, making room for humans, bots
 * accepting waiting seeks, showcase games and the idle pause.
 */
import { describe, expect, it } from 'vitest';
import type { CreateSeekRequest, GameSummary, GameView, PublicUser } from '@gir/shared';
import type { CreateGameOptions } from '../games/service';
import type { SeekRecord } from '../lobby/seeks';
import { DEFAULT_KEEPER_TIMING, LobbyKeeper, type KeeperGames, type KeeperLobby, type KeeperTiming } from './keeper';
import { botStartingRating, type HouseBot, type Rivalry } from './roster';

/** Small deterministic PRNG (mulberry32). */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const NAMES = ['Pebble', 'Moss', 'Heron', 'Juniper', 'Basalt', 'Kestrel', 'Obsidian', 'Tengen'];
const BOTS: HouseBot[] = NAMES.map((name, i) => ({
  id: `bot-${name}`,
  username: name,
  level: i + 1,
  description: '',
  brain: 'builtin',
  pacing: 'steady',
  greetings: [],
  farewells: [],
  retired: false,
}));
const botUser = (b: HouseBot): PublicUser => ({ id: b.id, username: b.username, rating: botStartingRating(b.level), provisional: false, isBot: true, isGuest: false, isFounder: false, avatarUrl: null });

class FakeGames implements KeeperGames {
  live = new Map<string, CreateGameOptions>();
  created: (CreateGameOptions & { id: string })[] = [];
  onStart: (opts: CreateGameOptions) => void = () => undefined;
  private n = 0;

  async createGame(opts: CreateGameOptions): Promise<GameView> {
    const id = `game${++this.n}`;
    if (opts.timeControl.kind !== 'correspondence') this.live.set(id, opts);
    this.created.push({ ...opts, id });
    this.onStart(opts);
    return { id, status: 'active', source: opts.source } as GameView;
  }
  currentLiveGameId(userId: string): string | null {
    for (const [id, g] of this.live) if (g.blackId === userId || g.whiteId === userId) return id;
    return null;
  }
  listLiveGames(): GameSummary[] {
    return [...this.live].map(([id, g]) => ({ id, source: g.source }) as GameSummary);
  }
  end(id: string): GameView {
    const g = this.live.get(id)!;
    this.live.delete(id);
    return { id, status: 'finished', source: g.source } as GameView;
  }
}

class FakeLobby implements KeeperLobby {
  seeks = new Map<string, SeekRecord>();
  private n = 0;
  constructor(
    private readonly users: Map<string, PublicUser>,
    private readonly games: FakeGames,
    private readonly clock: () => number,
  ) {
    // Like lobby/index.ts: starting a live game withdraws both players' real-time seeks.
    games.onStart = (opts) => {
      if (opts.timeControl.kind === 'correspondence') return;
      for (const [id, s] of this.seeks) if (!s.correspondence && (s.ownerId === opts.blackId || s.ownerId === opts.whiteId)) this.seeks.delete(id);
    };
  }

  listSeekRecords() {
    const all = [...this.seeks.values()];
    return { live: all.filter((s) => !s.correspondence), correspondence: all.filter((s) => s.correspondence) };
  }
  add(ownerId: string, req: CreateSeekRequest, createdAt = this.clock()): SeekRecord {
    const correspondence = req.timeControl.kind === 'correspondence';
    if (!correspondence) for (const [id, s] of this.seeks) if (!s.correspondence && s.ownerId === ownerId) this.seeks.delete(id);
    const rec: SeekRecord = { id: `seek${++this.n}`, ownerId, owner: this.users.get(ownerId)!, ...req, createdAt, correspondence };
    this.seeks.set(rec.id, rec);
    return rec;
  }
  async createSeek(userId: string, req: CreateSeekRequest): Promise<SeekRecord> {
    return this.add(userId, req);
  }
  async cancelSeek(_userId: string, seekId: string): Promise<boolean> {
    return this.seeks.delete(seekId);
  }
  async acceptSeek(userId: string, seekId: string): Promise<{ gameId: string }> {
    const s = this.seeks.get(seekId);
    if (!s) throw new Error('Seek no longer available.');
    this.seeks.delete(seekId);
    const game = await this.games.createGame({ blackId: s.ownerId, whiteId: userId, timeControl: s.timeControl, rated: s.rated, source: 'lobby' });
    return { gameId: game.id };
  }
}

function setup(opts: { seed?: number; humansOnline?: () => number; timing?: Partial<KeeperTiming>; rivalries?: Rivalry[] } = {}) {
  let now = 1_000_000;
  const clock = () => now;
  const users = new Map<string, PublicUser>(BOTS.map((b) => [b.id, botUser(b)]));
  const games = new FakeGames();
  const lobby = new FakeLobby(users, games, clock);
  const keeper = new LobbyKeeper(
    {
      lobby,
      games,
      bots: () => BOTS,
      rivalries: () => opts.rivalries ?? [],
      countShowcaseGames: async (a, b) =>
        games.created.filter((g) => g.source === 'house' && [g.blackId, g.whiteId].includes(a) && [g.blackId, g.whiteId].includes(b)).length,
      ratings: async (ids) => new Map(ids.map((id) => [id, users.get(id)!.rating])),
      humansOnline: opts.humansOnline ?? (() => 1),
      now: clock,
      random: seeded(opts.seed ?? 7),
    },
    { ...DEFAULT_KEEPER_TIMING, ...opts.timing },
  );
  const addHuman = (id: string, rating: number, provisional = false) => {
    users.set(id, { id, username: id, rating, provisional, isBot: false, isGuest: false, isFounder: false, avatarUrl: null });
    return id;
  };
  return {
    keeper,
    lobby,
    games,
    users,
    addHuman,
    advance: (ms: number) => {
      now += ms;
    },
    now: clock,
  };
}

const botSeeks = (lobby: FakeLobby, kind: 'live' | 'correspondence') => lobby.listSeekRecords()[kind].filter((s) => s.owner.isBot);
const MIN = 60_000;

describe('lobby keeper', () => {
  it('fills an empty lobby with bot seeks and two showcase games', async () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const { keeper, lobby, games } = setup({ seed });
      await keeper.tick();

      const live = botSeeks(lobby, 'live');
      expect(live.length).toBeGreaterThanOrEqual(2);
      expect(live.length).toBeLessThanOrEqual(4);
      for (const s of live) {
        expect(s.timeControl.kind).toBe('realtime');
        expect(s.allowBots).toBe(false);
      }
      // Guests can always find a casual game.
      expect(live.some((s) => !s.rated)).toBe(true);
      const corr = botSeeks(lobby, 'correspondence');
      expect(corr.length).toBeGreaterThanOrEqual(1);
      expect(corr.length).toBeLessThanOrEqual(2);
      for (const s of corr) {
        expect(s.rated).toBe(true);
        expect(s.timeControl).toMatchObject({ kind: 'correspondence' });
        expect([1, 2, 3]).toContain(s.timeControl.kind === 'correspondence' ? s.timeControl.daysPerMove : 0);
      }

      const showcase = games.created.filter((g) => g.source === 'house');
      expect(showcase).toHaveLength(2);
      const players = showcase.flatMap((g) => [g.blackId, g.whiteId]);
      expect(new Set(players).size).toBe(4);
      for (const g of showcase) {
        expect(g.rated).toBe(true);
        expect(['300+3', '600+5']).toContain(g.timeControl.kind === 'realtime' ? `${g.timeControl.initial}+${g.timeControl.increment}` : '');
      }
      // Nobody plays a showcase game while advertising a real-time seek.
      for (const s of botSeeks(lobby, 'live')) expect(players).not.toContain(s.ownerId);
      expect(new Set(keeper.showcaseGameIds())).toEqual(new Set(showcase.map((g) => g.id)));
    }
  });

  it('withdraws bot seeks after their lifetime and replaces them', async () => {
    const { keeper, lobby, advance } = setup();
    await keeper.tick();
    const before = botSeeks(lobby, 'live').map((s) => s.id);

    advance(5 * 1000);
    await keeper.tick();
    expect(botSeeks(lobby, 'live').map((s) => s.id)).toEqual(before);

    advance(DEFAULT_KEEPER_TIMING.liveSeekLifetimeMs[1]);
    await keeper.tick();
    const after = botSeeks(lobby, 'live');
    expect(after.length).toBeGreaterThanOrEqual(2);
    for (const s of after) expect(before).not.toContain(s.id);
  });

  it('makes room when humans are seeking', async () => {
    const { keeper, lobby, addHuman, advance } = setup({ seed: 3 });
    await keeper.tick();
    for (const name of ['h1', 'h2', 'h3']) {
      lobby.add(addHuman(name, 1500), { timeControl: { kind: 'realtime', initial: 300, increment: 3 }, rated: false, color: 'random', allowBots: false });
    }
    for (let i = 0; i < 5; i++) {
      advance(10_000);
      await keeper.tick();
    }
    expect(botSeeks(lobby, 'live')).toHaveLength(1);
  });

  it('lets the closest-rated idle bot accept a waiting human seek that allows bots', async () => {
    const { keeper, lobby, games, addHuman, advance, now } = setup({ seed: 11 });
    await keeper.tick();
    const human = addHuman('alice', 1610);
    const seek = lobby.add(human, { timeControl: { kind: 'realtime', initial: 600, increment: 5 }, rated: true, color: 'white', allowBots: true }, now());

    advance(25_000);
    await keeper.tick();
    expect(lobby.seeks.has(seek.id)).toBe(true);

    advance(36_000);
    await keeper.tick();
    expect(lobby.seeks.has(seek.id)).toBe(false);
    const game = games.created.find((g) => g.source === 'lobby')!;
    expect(game.blackId).toBe(human);
    const accepter = BOTS.find((b) => b.id === game.whiteId)!;
    // Among bots that were idle, it has the rating closest to 1610.
    const busy = new Set(games.created.filter((g) => g.source === 'house').flatMap((g) => [g.blackId, g.whiteId]));
    const idle = BOTS.filter((b) => !busy.has(b.id));
    const best = Math.min(...idle.map((b) => Math.abs(botStartingRating(b.level) - 1610)));
    expect(Math.abs(botStartingRating(accepter.level) - 1610)).toBe(best);
  });

  it('pairs new (provisional) players with a gentler bot', async () => {
    const { keeper, lobby, games, addHuman, advance, now } = setup({ seed: 5, timing: { showcaseGames: 0 } });
    const guest = addHuman('guest-1234', 1500, true);
    lobby.add(guest, { timeControl: { kind: 'unlimited' }, rated: false, color: 'random', allowBots: true }, now());
    advance(61_000);
    await keeper.tick();
    const game = games.created.find((g) => g.source === 'lobby')!;
    expect(game.whiteId).toBe('bot-Heron'); // 1280: closest to the 1300 target
  });

  it('accepts correspondence seeks that allow bots only after minutes', async () => {
    const { keeper, lobby, games, addHuman, advance, now } = setup({ timing: { showcaseGames: 0 } });
    const human = addHuman('carol', 1400);
    const seek = lobby.add(human, { timeControl: { kind: 'correspondence', daysPerMove: 3 }, rated: true, color: 'random', allowBots: true }, now());
    advance(90_000);
    await keeper.tick();
    expect(lobby.seeks.has(seek.id)).toBe(true);
    advance(10 * MIN);
    await keeper.tick();
    expect(lobby.seeks.has(seek.id)).toBe(false);
    expect(games.created.some((g) => g.source === 'lobby' && g.timeControl.kind === 'correspondence')).toBe(true);
  });

  it('restarts a showcase game some time after one ends', async () => {
    const { keeper, games, advance } = setup();
    await keeper.tick();
    const [first] = keeper.showcaseGameIds();
    keeper.onGameEnded(games.end(first));

    advance(5_000);
    await keeper.tick();
    expect(keeper.showcaseGameIds()).toHaveLength(1);

    advance(DEFAULT_KEEPER_TIMING.showcaseRestartMs[1]);
    await keeper.tick();
    expect(keeper.showcaseGameIds()).toHaveLength(2);
    expect(games.created.filter((g) => g.source === 'house')).toHaveLength(3);
  });

  it('pairs rivals with each other until they have played their games, alternating colours', async () => {
    const [heron, kestrel, obsidian, tengen] = [BOTS[2], BOTS[5], BOTS[6], BOTS[7]];
    const { keeper, games, advance } = setup({
      rivalries: [
        { bots: [kestrel, tengen], games: 4 },
        { bots: [heron, obsidian], games: 4 },
      ],
    });
    for (let round = 0; round < 6; round++) {
      await keeper.tick();
      expect(keeper.showcaseGameIds()).toHaveLength(2);
      for (const id of keeper.showcaseGameIds()) keeper.onGameEnded(games.end(id));
      advance(DEFAULT_KEEPER_TIMING.showcaseRestartMs[1]);
    }
    const first = games.created.slice(0, 8);
    const blacks = (a: HouseBot, b: HouseBot) => first.filter((g) => [g.blackId, g.whiteId].sort().join() === [a.id, b.id].sort().join()).map((g) => g.blackId);
    expect(blacks(kestrel, tengen)).toEqual([kestrel.id, tengen.id, kestrel.id, tengen.id]);
    expect(blacks(heron, obsidian)).toEqual([heron.id, obsidian.id, heron.id, obsidian.id]);
    // Afterwards everybody is paired by rating again (Heron and Obsidian are too far apart).
    for (const g of games.created.slice(8)) expect([g.blackId, g.whiteId].sort()).not.toEqual([heron.id, obsidian.id].sort());
  });

  it('keeps a rival free while its opponent is busy, and shows other bots meanwhile', async () => {
    const [obsidian, tengen] = [BOTS[6], BOTS[7]];
    for (const seed of [1, 2, 3, 4, 5]) {
      const { keeper, games } = setup({ seed, timing: { liveSeekTarget: [2, 2] }, rivalries: [{ bots: [obsidian, tengen], games: 4 }] });
      await games.createGame({ blackId: 'human', whiteId: tengen.id, timeControl: { kind: 'realtime', initial: 300, increment: 3 }, rated: false, source: 'computer' });
      await keeper.tick();
      expect(keeper.showcaseGameIds()).toHaveLength(2);
      expect(games.currentLiveGameId(obsidian.id)).toBeNull();
      games.end('game1');
      keeper.onGameEnded(games.end(keeper.showcaseGameIds()[0]));
      (keeper as unknown as { nextShowcaseAt: number }).nextShowcaseAt = 0;
      await keeper.tick();
      expect(games.created.at(-1)).toMatchObject({ blackId: obsidian.id, whiteId: tengen.id, source: 'house' });
    }
  });

  it('starts no new showcase games while nobody is around', async () => {
    let humans = 0;
    const { keeper, games, advance } = setup({ humansOnline: () => humans });
    await keeper.tick(); // boot counts as "people around"
    for (const id of keeper.showcaseGameIds()) keeper.onGameEnded(games.end(id));

    advance(DEFAULT_KEEPER_TIMING.idleAfterMs + MIN);
    await keeper.tick();
    expect(keeper.showcaseGameIds()).toHaveLength(0);

    humans = 1;
    await keeper.tick();
    expect(keeper.showcaseGameIds()).toHaveLength(2);
  });

  it('stops churning bot seeks while nobody is around, and resumes when someone comes', async () => {
    let humans = 0;
    const { keeper, lobby, advance } = setup({ humansOnline: () => humans });
    await keeper.tick();
    const before = lobby.listSeekRecords();
    expect(botSeeks(lobby, 'live').length).toBeGreaterThanOrEqual(2);
    let created = 0;
    const createSeek = lobby.createSeek.bind(lobby);
    lobby.createSeek = async (...args) => {
      created++;
      return createSeek(...args);
    };

    // Long past every seek's lifetime, but nobody online for a while: leave the lobby alone.
    advance(DEFAULT_KEEPER_TIMING.idleAfterMs + 10 * 3600_000);
    await keeper.tick();
    expect(created).toBe(0);
    expect(lobby.listSeekRecords()).toEqual(before);

    humans = 1;
    await keeper.tick();
    expect(created).toBeGreaterThan(0);
    expect(botSeeks(lobby, 'live').every((s) => !before.live.some((b) => b.id === s.id))).toBe(true);
  });

  it('adopts showcase games that survived a restart', async () => {
    const { keeper, games } = setup();
    await games.createGame({ blackId: BOTS[0].id, whiteId: BOTS[1].id, timeControl: { kind: 'realtime', initial: 300, increment: 3 }, rated: false, source: 'house' });
    await keeper.tick();
    expect(keeper.showcaseGameIds()).toContain('game1');
    expect(games.created.filter((g) => g.source === 'house')).toHaveLength(2);
  });
});
