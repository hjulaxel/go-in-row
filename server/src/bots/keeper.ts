/**
 * The lobby keeper makes a small server feel alive (only with house bots on):
 *
 *  - keeps 2–4 real-time bot seeks open (1 when humans already have ≥ 3
 *    seeks; at least one casual so guests can play), each withdrawn after
 *    3–10 minutes and replaced by another bot;
 *  - keeps 1–2 rated correspondence bot seeks (1–3 days per move);
 *  - runs 2 bot-vs-bot showcase games to watch (casual 5+3 or 10+5),
 *    restarting one 20–60 s after it ends; rivals (roster.ts) meet each
 *    other first until they have played their agreed number of games;
 *  - lets an idle bot of similar rating accept a human seek that allows bots
 *    once it has waited 30–60 s (correspondence: 2–10 minutes).
 *
 * Once no human has been online for `idleAfterMs` the keeper rests: no new
 * showcase games and no seek churn (each new seek reads the database), so an
 * empty server goes quiet and Railway can put it to sleep. The next human to
 * connect nudges it awake. Waiting human seeks are still accepted.
 *
 * A bot that is playing a live game never holds a lobby seek (the lobby
 * withdraws seeks when a live game starts; the keeper only picks idle bots).
 * All delays live in KeeperTiming so tests can shrink them.
 */
import { REALTIME_PRESETS, type CreateSeekRequest, type GameSummary, type GameView, type TimeControl } from '@gir/shared';
import type { CreateGameOptions } from '../games/service';
import type { SeekRecord } from '../lobby/seeks';
import type { HouseBot, Rivalry } from './roster';

export interface KeeperLobby {
  listSeekRecords(): { live: SeekRecord[]; correspondence: SeekRecord[] };
  createSeek(userId: string, input: CreateSeekRequest): Promise<SeekRecord>;
  cancelSeek(userId: string, seekId: string): Promise<boolean>;
  acceptSeek(userId: string, seekId: string): Promise<{ gameId: string }>;
}

export interface KeeperGames {
  createGame(opts: CreateGameOptions): Promise<GameView>;
  currentLiveGameId(userId: string): string | null;
  listLiveGames(limit?: number): GameSummary[];
}

export interface KeeperDeps {
  lobby: KeeperLobby;
  games: KeeperGames;
  /** Active (non-retired) house bots. */
  bots(): HouseBot[];
  /** Pairs that prefer to play each other for a number of showcase games. */
  rivalries?(): Rivalry[];
  /** Showcase games two bots have played (or are playing) against each other. */
  countShowcaseGames?(aId: string, bId: string): Promise<number>;
  /** Current ratings of the given users. */
  ratings(userIds: string[]): Promise<Map<string, number>>;
  /** Number of humans (guests included) online right now. */
  humansOnline(): number;
  now?: () => number;
  random?: () => number;
}

type Range = readonly [number, number];

export interface KeeperTiming {
  tickMs: number;
  liveSeekTarget: Range;
  liveSeekLifetimeMs: Range;
  correspondenceSeekTarget: Range;
  correspondenceSeekLifetimeMs: Range;
  showcaseGames: number;
  showcaseRestartMs: Range;
  acceptLiveSeekAfterMs: Range;
  acceptCorrespondenceSeekAfterMs: Range;
  /** No new showcase games and no seek churn once no human has been online for this long. */
  idleAfterMs: number;
}

export const DEFAULT_KEEPER_TIMING: KeeperTiming = {
  tickMs: 10_000,
  liveSeekTarget: [2, 4],
  liveSeekLifetimeMs: [3 * 60_000, 10 * 60_000],
  correspondenceSeekTarget: [1, 2],
  correspondenceSeekLifetimeMs: [2 * 3600_000, 8 * 3600_000],
  showcaseGames: 2,
  showcaseRestartMs: [20_000, 60_000],
  acceptLiveSeekAfterMs: [30_000, 60_000],
  acceptCorrespondenceSeekAfterMs: [2 * 60_000, 10 * 60_000],
  idleAfterMs: 15 * 60_000,
};

/** Share of real-time bot seeks that are rated (at least one stays casual for guests). */
const RATED_SEEK_SHARE = 0.5;
/** Humans seeking at least this many games → bots keep a single seek open. */
const BUSY_LOBBY_HUMAN_SEEKS = 3;
/** New players' ratings say little: pair them with a gentler bot. */
const PROVISIONAL_TARGET_RATING = 1300;

/** Real-time presets weighted towards blitz/rapid (initial seconds → weight). */
const PRESET_WEIGHTS: Record<number, number> = { 180: 3, 300: 4, 600: 3, 900: 2, 1800: 1 };
const SHOWCASE_TIME_CONTROLS: readonly TimeControl[] = [
  { kind: 'realtime', initial: 300, increment: 3 },
  { kind: 'realtime', initial: 600, increment: 5 },
];
const CORRESPONDENCE_DAYS = [1, 2, 3];

function shuffle<T>(items: T[], random: () => number): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

export class LobbyKeeper {
  private timer: NodeJS.Timeout | null = null;
  private nudgeTimer: NodeJS.Timeout | null = null;
  private ticking = false;
  /** Set by stop(); tick() may also be called directly (tests) without start(). */
  private stopped = false;
  private readonly now: () => number;
  private readonly random: () => number;

  /** When each bot seek will be withdrawn. */
  private readonly seekExpiry = new Map<string, number>();
  /** When a bot may accept each human seek that allows bots. */
  private readonly acceptAt = new Map<string, number>();
  private liveTarget: number;
  private correspondenceTarget: number;
  private readonly showcase = new Set<string>();
  private showcaseRecovered = false;
  private nextShowcaseAt = 0;
  private lastHumanAt: number;
  /** Rivalries with games left to play; reloaded when a showcase game starts or ends. */
  private openRivalries: (Rivalry & { played: number })[] = [];
  private rivalriesStale = true;

  constructor(
    private readonly deps: KeeperDeps,
    private readonly timing: KeeperTiming = DEFAULT_KEEPER_TIMING,
  ) {
    this.now = deps.now ?? Date.now;
    this.random = deps.random ?? Math.random;
    this.liveTarget = this.rollInt(timing.liveSeekTarget);
    this.correspondenceTarget = this.rollInt(timing.correspondenceSeekTarget);
    // Right after a deploy people reconnect: count boot as "humans around".
    this.lastHumanAt = this.now();
  }

  start(): void {
    this.stopped = false;
    this.timer = setInterval(() => void this.tick(), this.timing.tickMs);
    this.timer.unref();
    this.nudge(0);
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    if (this.nudgeTimer) clearTimeout(this.nudgeTimer);
    this.timer = null;
    this.nudgeTimer = null;
  }

  /** Run a tick soon (a human came online, a showcase ended…). */
  nudge(delayMs = 1000): void {
    if (this.stopped || this.nudgeTimer) return;
    this.nudgeTimer = setTimeout(() => {
      this.nudgeTimer = null;
      void this.tick();
    }, delayMs);
    this.nudgeTimer.unref();
  }

  /** Bus 'game:ended': schedule a replacement for a finished showcase game. */
  onGameEnded(view: GameView): void {
    if (view.source !== 'house' && !this.showcase.has(view.id)) return;
    this.showcase.delete(view.id);
    this.rivalriesStale = true; // an aborted game does not count
    this.nextShowcaseAt = Math.max(this.nextShowcaseAt, this.now() + this.roll(this.timing.showcaseRestartMs));
  }

  /** Ids of the showcase games the keeper is running. */
  showcaseGameIds(): string[] {
    return [...this.showcase];
  }

  /** One maintenance pass. Never runs concurrently with itself. */
  async tick(): Promise<void> {
    if (this.stopped || this.ticking) return;
    this.ticking = true;
    try {
      const now = this.now();
      if (this.deps.humansOnline() > 0) this.lastHumanAt = now;
      const { live, correspondence } = this.deps.lobby.listSeekRecords();
      this.forgetExpiries([...live, ...correspondence]);
      await this.step('accept waiting seeks', () => this.acceptWaitingSeeks(now));
      const resting = now - this.lastHumanAt > this.timing.idleAfterMs;
      if (!resting) {
        await this.step('rivalries', () => this.loadRivalries());
        await this.step('live seeks', () => this.maintainLiveSeeks(now));
        await this.step('correspondence seeks', () => this.maintainCorrespondenceSeeks(now));
      }
      await this.step('showcase games', () => this.maintainShowcases(now, resting));
    } finally {
      this.ticking = false;
    }
  }

  private async step(name: string, fn: () => Promise<void>): Promise<void> {
    if (this.stopped) return;
    try {
      await fn();
    } catch (err) {
      console.error(`[keeper] ${name} failed`, err);
    }
  }

  /* ---------------- bots accepting human seeks ---------------- */

  private async acceptWaitingSeeks(now: number): Promise<void> {
    const { live, correspondence } = this.deps.lobby.listSeekRecords();
    const open = new Set([...live, ...correspondence].map((s) => s.id));
    for (const id of this.acceptAt.keys()) if (!open.has(id)) this.acceptAt.delete(id);

    const due: SeekRecord[] = [];
    for (const s of [...live, ...correspondence]) {
      if (s.owner.isBot || !s.allowBots) continue;
      let at = this.acceptAt.get(s.id);
      if (at === undefined) {
        const wait = s.correspondence ? this.timing.acceptCorrespondenceSeekAfterMs : this.timing.acceptLiveSeekAfterMs;
        at = s.createdAt + this.roll(wait);
        this.acceptAt.set(s.id, at);
      }
      if (now >= at) due.push(s);
    }
    if (!due.length) return;
    due.sort((a, b) => a.createdAt - b.createdAt);

    const bots = this.deps.bots();
    const ratings = await this.deps.ratings(bots.map((b) => b.id));
    for (const seek of due) {
      if (this.stopped) return;
      const target = seek.owner.provisional ? Math.min(seek.owner.rating, PROVISIONAL_TARGET_RATING) : seek.owner.rating;
      const candidates = bots.filter(
        (b) => b.id !== seek.ownerId && (seek.correspondence || this.deps.games.currentLiveGameId(b.id) === null) && ratings.has(b.id),
      );
      if (!candidates.length) continue;
      shuffle(candidates, this.random); // random tie-break
      candidates.sort((a, b) => Math.abs(ratings.get(a.id)! - target) - Math.abs(ratings.get(b.id)! - target));
      const bot = candidates[0];
      try {
        await this.deps.lobby.acceptSeek(bot.id, seek.id);
        this.acceptAt.delete(seek.id);
      } catch (err) {
        // Taken meanwhile, or the owner is busy: look again later (correspondence: minutes later).
        this.acceptAt.set(seek.id, now + (seek.correspondence ? this.roll(this.timing.acceptCorrespondenceSeekAfterMs) : this.timing.tickMs));
        if (!(err instanceof Error) || !/no longer available/i.test(err.message)) {
          console.warn(`[keeper] ${bot.username} could not accept seek ${seek.id}: ${(err as Error).message}`);
        }
      }
    }
  }

  /* ---------------- real-time bot seeks ---------------- */

  private async maintainLiveSeeks(now: number): Promise<void> {
    const { live } = this.deps.lobby.listSeekRecords();
    const botSeeks = live.filter((s) => s.owner.isBot);
    const humanSeeks = live.length - botSeeks.length;

    const justWithdrawn = new Set<string>();
    let open = 0;
    for (const s of botSeeks) {
      const expiry = this.expiryOf(s, this.timing.liveSeekLifetimeMs);
      if (now >= expiry || this.deps.games.currentLiveGameId(s.ownerId) !== null) {
        await this.withdraw(s);
        justWithdrawn.add(s.ownerId);
        this.liveTarget = this.rollInt(this.timing.liveSeekTarget);
      } else {
        open++;
      }
    }

    const target = humanSeeks >= BUSY_LOBBY_HUMAN_SEEKS ? 1 : this.liveTarget;
    if (open > target) {
      // Humans arrived or the target shrank: withdraw the oldest bot seek (one per tick, so it looks natural).
      const oldest = botSeeks.filter((s) => !justWithdrawn.has(s.ownerId)).sort((a, b) => a.createdAt - b.createdAt)[0];
      if (oldest) await this.withdraw(oldest);
      return;
    }

    const seeking = new Set(botSeeks.filter((s) => !justWithdrawn.has(s.ownerId)).map((s) => s.ownerId));
    const staying = botSeeks.filter((s) => !justWithdrawn.has(s.ownerId));
    const usedPresets = new Set(staying.map((s) => tcKey(s.timeControl)));
    let hasCasual = staying.some((s) => !s.rated);
    const free = this.deps.bots().filter((b) => !seeking.has(b.id) && this.deps.games.currentLiveGameId(b.id) === null);
    // Prefer a different bot than the one that just left (churn); fall back to it rather than leave the lobby empty.
    const idle = [
      ...shuffle(free.filter((b) => justWithdrawn.has(b.id)), this.random),
      ...shuffle(free.filter((b) => !justWithdrawn.has(b.id)), this.random),
    ];
    // Bots are taken from the end: rivals come last, they are about to play each other.
    const rivals = this.rivalIds();
    idle.sort((a, b) => Number(rivals.has(b.id)) - Number(rivals.has(a.id)));
    while (open < target && idle.length && !this.stopped) {
      const bot = idle.pop()!;
      const timeControl = this.pickPreset(usedPresets);
      usedPresets.add(tcKey(timeControl));
      // Guests can only play casual games: keep at least one casual bot seek open.
      const rated = hasCasual ? this.random() < RATED_SEEK_SHARE : false;
      const rec = await this.deps.lobby.createSeek(bot.id, { timeControl, rated, color: this.pickColor(), allowBots: false });
      hasCasual ||= !rated;
      this.seekExpiry.set(rec.id, now + this.roll(this.timing.liveSeekLifetimeMs));
      open++;
    }
  }

  /* ---------------- correspondence bot seeks ---------------- */

  private async maintainCorrespondenceSeeks(now: number): Promise<void> {
    const { correspondence } = this.deps.lobby.listSeekRecords();
    const botSeeks = correspondence.filter((s) => s.owner.isBot);
    const humanSeeks = correspondence.length - botSeeks.length;

    let open = 0;
    const holders = new Set<string>();
    for (const s of botSeeks) {
      if (now >= this.expiryOf(s, this.timing.correspondenceSeekLifetimeMs)) {
        await this.withdraw(s);
        this.correspondenceTarget = this.rollInt(this.timing.correspondenceSeekTarget);
      } else {
        open++;
        holders.add(s.ownerId);
      }
    }
    const target = humanSeeks >= BUSY_LOBBY_HUMAN_SEEKS ? 1 : this.correspondenceTarget;
    const free = shuffle(
      this.deps.bots().filter((b) => !holders.has(b.id)),
      this.random,
    );
    while (open < target && free.length && !this.stopped) {
      const bot = free.pop()!;
      const rec = await this.deps.lobby.createSeek(bot.id, {
        timeControl: { kind: 'correspondence', daysPerMove: CORRESPONDENCE_DAYS[Math.floor(this.random() * CORRESPONDENCE_DAYS.length)] },
        rated: true,
        color: this.pickColor(),
        allowBots: false,
      });
      this.seekExpiry.set(rec.id, now + this.roll(this.timing.correspondenceSeekLifetimeMs));
      open++;
    }
  }

  /* ---------------- showcase games ---------------- */

  private async maintainShowcases(now: number, resting: boolean): Promise<void> {
    const liveGames = this.deps.games.listLiveGames(200);
    const active = new Set(liveGames.map((g) => g.id));
    if (!this.showcaseRecovered) {
      // After a restart, adopt showcase games that are still running.
      for (const g of liveGames) if (g.source === 'house') this.showcase.add(g.id);
      this.showcaseRecovered = true;
    }
    for (const id of this.showcase) if (!active.has(id)) this.showcase.delete(id);

    if (now < this.nextShowcaseAt || resting) return;
    const missing = this.timing.showcaseGames - this.showcase.size;
    for (let i = 0; i < missing && !this.stopped; i++) {
      await this.loadRivalries();
      const rivalry = this.pickRivalry();
      const pair = rivalry?.bots ?? (await this.pickShowcasePair());
      if (!pair) return;
      const [a, b] = pair;
      // Rivals take turns with black, so the first-move advantage evens out.
      const aIsBlack = rivalry ? rivalry.played % 2 === 0 : this.random() < 0.5;
      const black = aIsBlack ? a : b;
      const white = black === a ? b : a;
      const game = await this.deps.games.createGame({
        blackId: black.id,
        whiteId: white.id,
        timeControl: SHOWCASE_TIME_CONTROLS[Math.floor(this.random() * SHOWCASE_TIME_CONTROLS.length)],
        rated: true,
        source: 'house',
      });
      this.rivalriesStale = true;
      if (game.status === 'active') this.showcase.add(game.id);
    }
  }

  /** Refresh which rivals still have games to play against each other. */
  private async loadRivalries(): Promise<void> {
    const { rivalries, countShowcaseGames } = this.deps;
    if (!this.rivalriesStale || !rivalries || !countShowcaseGames) return;
    const open: (Rivalry & { played: number })[] = [];
    for (const r of rivalries()) {
      const played = await countShowcaseGames(r.bots[0].id, r.bots[1].id);
      if (played < r.games) open.push({ ...r, played });
    }
    this.openRivalries = open;
    this.rivalriesStale = false;
  }

  /** Bots with rivalry games left. */
  private rivalIds(): Set<string> {
    return new Set(this.openRivalries.flatMap((r) => r.bots.map((b) => b.id)));
  }

  /** The open rivalry with the fewest games so far whose two bots are both idle. */
  private pickRivalry(): (Rivalry & { played: number }) | null {
    const ready = this.openRivalries.filter((r) => r.bots.every((b) => this.deps.games.currentLiveGameId(b.id) === null));
    return ready.sort((a, b) => a.played - b.played)[0] ?? null;
  }

  /** Two idle bots of similar current rating so showcase self-play calibrates Elos naturally. */
  private async pickShowcasePair(): Promise<[HouseBot, HouseBot] | null> {
    const { live } = this.deps.lobby.listSeekRecords();
    const seeking = new Set(live.filter((s) => s.owner.isBot).map((s) => s.ownerId));
    const available = this.deps.bots().filter((b) => this.deps.games.currentLiveGameId(b.id) === null);
    // Keep a rival whose opponent is busy free for their next game, if enough others are idle.
    const rivals = this.rivalIds();
    const others = available.filter((b) => !rivals.has(b.id));
    const idle = others.length >= 2 ? others : available;
    // Prefer bots that are not advertising a seek; fall back to any idle bot.
    const preferred = idle.filter((b) => !seeking.has(b.id));
    const pool = shuffle(preferred.length >= 2 ? preferred : idle, this.random);
    if (pool.length < 2) return null;
    const first = pool[0]!;
    const rest = pool.slice(1);
    const ratings = await this.deps.ratings(pool.map((b) => b.id));
    const r0 = ratings.get(first.id);
    if (r0 !== undefined) {
      const close = rest.filter((b) => {
        const rb = ratings.get(b.id);
        return rb !== undefined && Math.abs(rb - r0) <= 350;
      });
      if (close.length) return [first, close[0]!];
    }
    const closeByLevel = rest.filter((b) => Math.abs(b.level - first.level) <= 2);
    return [first, closeByLevel[0] ?? rest[0]!];
  }

  /* ---------------- helpers ---------------- */

  private async withdraw(seek: SeekRecord): Promise<void> {
    this.seekExpiry.delete(seek.id);
    try {
      await this.deps.lobby.cancelSeek(seek.ownerId, seek.id);
    } catch (err) {
      console.warn(`[keeper] could not withdraw seek ${seek.id}`, err);
    }
  }

  private expiryOf(seek: SeekRecord, lifetime: Range): number {
    let expiry = this.seekExpiry.get(seek.id);
    if (expiry === undefined) {
      expiry = seek.createdAt + this.roll(lifetime);
      this.seekExpiry.set(seek.id, expiry);
    }
    return expiry;
  }

  private forgetExpiries(open: SeekRecord[]): void {
    const ids = new Set(open.map((s) => s.id));
    for (const id of this.seekExpiry.keys()) if (!ids.has(id)) this.seekExpiry.delete(id);
  }

  private pickPreset(used: Set<string>): TimeControl {
    const all = REALTIME_PRESETS.map((p) => ({ kind: 'realtime' as const, initial: p.initial, increment: p.increment }));
    const fresh = all.filter((tc) => !used.has(tcKey(tc)));
    const pool = fresh.length ? fresh : all;
    const weights = pool.map((tc) => PRESET_WEIGHTS[tc.initial] ?? 1);
    let r = this.random() * weights.reduce((a, b) => a + b, 0);
    for (let i = 0; i < pool.length; i++) {
      r -= weights[i];
      if (r < 0) return pool[i];
    }
    return pool[pool.length - 1];
  }

  private pickColor(): CreateSeekRequest['color'] {
    const r = this.random();
    return r < 0.8 ? 'random' : r < 0.9 ? 'black' : 'white';
  }

  private roll(range: Range): number {
    return range[0] + (range[1] - range[0]) * this.random();
  }

  private rollInt(range: Range): number {
    return Math.floor(range[0] + (range[1] - range[0] + 1) * this.random());
  }
}

function tcKey(tc: TimeControl): string {
  if (tc.kind === 'realtime') return `${tc.initial}+${tc.increment}`;
  return tc.kind === 'correspondence' ? `c${tc.daysPerMove}` : 'u';
}
