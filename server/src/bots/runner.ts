/**
 * The bot runner plays the house bots' turns in every game they are in.
 *
 * It reacts to game updates (bus events, plus a periodic sweep that also
 * resumes games after a restart) and, whenever a bot is to move, schedules
 * exactly one "think" per (game, position): the brain searches within a time
 * budget while a human-like pacing delay runs alongside; the move is
 * submitted when both are done. Any change to the game (a move, a takeback,
 * the end) aborts the pending think.
 *
 * Bots also answer offers (draws only in very long games, takebacks in
 * casual games, most rematches), claim victory when a human abandons, and
 * occasionally say "Good luck" / "Good game".
 *
 * All dependencies are injected so the runner can be tested without a server.
 */
import {
  isLegal,
  legalMoves,
  opposite,
  replay,
  toCoord,
  winningPoints,
  type Ack,
  type Color,
  type GameAction,
  type GameSummary,
  type GameView,
  type Position,
} from '@gir/shared';
import { suggestedThinkTime } from '@gir/shared/ai';
import type { BotBrain, MoveRequest } from './brain';
import { PACING_MULTIPLIER, type HouseBot } from './roster';

/** The slice of the games service the runner uses. */
export interface RunnerGames {
  getGameView(gameId: string): Promise<GameView | null>;
  submitMove(gameId: string, userId: string, move: string, ply: number): Promise<Ack>;
  performAction(gameId: string, userId: string, action: GameAction): Promise<Ack<{ gameId?: string }>>;
  postChat(gameId: string, userId: string, text: string): Promise<Ack>;
  listActiveGamesForUser(userId: string): Promise<GameSummary[]>;
}

export interface RunnerDeps {
  games: RunnerGames;
  /** Any house bot (retired ones too) by user id. */
  getBot(userId: string): HouseBot | undefined;
  /** Every house bot, retired ones included (for the sweep). */
  listBots(): HouseBot[];
  getBrain(id: string): BotBrain | undefined;
  now?: () => number;
  random?: () => number;
}

type Range = readonly [number, number];

export interface RunnerTiming {
  /** Multiplies every human-like delay (pacing, offer replies, chat, claims). 0 = instant (tests). */
  paceScale: number;
  /** Real-time pacing before scaling by time control / opening / clock. */
  realtimePaceMs: Range;
  unlimitedPaceMs: Range;
  correspondencePaceMs: Range;
  offerReplyMs: Range;
  rematchReplyMs: Range;
  /** Wait after a claim-victory becomes available before claiming it. */
  claimDelayMs: Range;
  chatDelayMs: Range;
  /** Think-time cap in bot-vs-bot showcase games (keeps CPU use low). */
  showcaseThinkMs: number;
  /** Extra pacing factor for showcase games, so spectators can follow them. */
  showcasePaceScale: number;
  /** How often active bot games are re-checked (restarts, missed events). */
  sweepIntervalMs: number;
  /** Bots accept a draw offer only from this many moves on. */
  drawAcceptPly: number;
  rematchAcceptChance: number;
  greetChance: number;
  farewellChance: number;
  /** How long state of a finished game is kept (rematch offers). */
  endedStateTtlMs: number;
}

export const DEFAULT_RUNNER_TIMING: RunnerTiming = {
  paceScale: 1,
  realtimePaceMs: [400, 3000],
  unlimitedPaceMs: [300, 1500],
  correspondencePaceMs: [2 * 60_000, 6 * 60_000],
  offerReplyMs: [600, 1800],
  rematchReplyMs: [2000, 5000],
  claimDelayMs: [3000, 6000],
  chatDelayMs: [800, 2500],
  showcaseThinkMs: 300,
  showcasePaceScale: 1.5,
  sweepIntervalMs: 30_000,
  drawAcceptPly: 140,
  rematchAcceptChance: 0.75,
  greetChance: 0.35,
  farewellChance: 0.6,
  endedStateTtlMs: 10 * 60_000,
};

/** Keep this much clock in reserve when sizing delays and searches. */
const CLOCK_SAFETY_MS = 1500;
/** Move at least this long before a first-move deadline. */
const FIRST_MOVE_MARGIN_MS = 4000;
/**
 * A refused move is retried with exponential backoff (500 ms, 1 s, 2 s, …)
 * capped at this delay, for as long as the position stays the same: a
 * database outage of any length must not freeze a bot for good.
 */
const MAX_RETRY_DELAY_MS = 30_000;
/** Log a warning from this many failed attempts at the same position on. */
const WARN_AFTER_ATTEMPTS = 3;

interface Think {
  key: string;
  controller: AbortController;
}

interface GameState {
  think: Think | null;
  /** Position key of the last move this runner played (never play it twice). */
  playedKey: string | null;
  failedKey: string | null;
  failures: number;
  /** No new attempt at `failedKey` before this time (epoch ms); a retry is scheduled for it. */
  retryAt: number;
  /** Pending one-shot tasks by tag (offer replies, chat, claims, retries). */
  timers: Map<string, NodeJS.Timeout>;
  /** Tags already handled. */
  done: Set<string>;
  ended: boolean;
  rematchRound: number;
  rematchDecision: boolean | null;
  cleanup: NodeJS.Timeout | null;
}

/**
 * Identifies a turn within a game: ply, last move and its move time (so the
 * same move replayed after a takeback is a new turn).
 */
export function positionKey(view: Pick<GameView, 'moves' | 'moveTimes'>): string {
  const last = view.moves.length - 1;
  return `${view.moves.length}:${view.moves[last] ?? ''}:${view.moveTimes[last] ?? ''}`;
}

const plyOfKey = (key: string) => Number(key.slice(0, key.indexOf(':')));

/** Backoff before the n-th retry of a refused move (n ≥ 1): 500 ms, 1 s, 2 s, … up to 30 s. */
export function retryDelayMs(failures: number): number {
  return Math.min(MAX_RETRY_DELAY_MS, 500 * 2 ** Math.max(0, Math.min(16, failures - 1)));
}

/** Remaining clock of `color` at `now` (null for games without a clock). */
export function remainingClockMs(view: Pick<GameView, 'clock'>, color: Color, now: number): number | null {
  const clock = view.clock;
  if (!clock) return null;
  const base = clock[color];
  return clock.running === color ? Math.max(0, base - Math.max(0, now - clock.at)) : base;
}

const pick = <T>(items: readonly T[], random: () => number): T => items[Math.min(items.length - 1, Math.floor(random() * items.length))];
const inRange = (range: Range, random: () => number) => range[0] + (range[1] - range[0]) * random();

function nearStones(pos: Position, idx: number, distance: number): boolean {
  const { size, board } = pos;
  const x0 = idx % size;
  const y0 = (idx - x0) / size;
  for (let dy = -distance; dy <= distance; dy++) {
    for (let dx = -distance; dx <= distance; dx++) {
      const x = x0 + dx;
      const y = y0 + dy;
      if ((dx || dy) && x >= 0 && y >= 0 && x < size && y < size && board[y * size + x] !== 0) return true;
    }
  }
  return false;
}

/**
 * A cheap but sensible move for when the brain fails or times out: win if
 * possible, block an immediate five, else a legal move near the stones.
 * Null only when there is no legal move at all.
 */
export function fallbackMove(pos: Position, random: () => number = Math.random): number | null {
  const win = winningPoints(pos, pos.toMove).filter((i) => isLegal(pos, i));
  if (win.length) return win[0];
  const block = winningPoints(pos, opposite(pos.toMove)).filter((i) => isLegal(pos, i));
  if (block.length) return pick(block, random);
  const legal = legalMoves(pos);
  if (!legal.length) return null;
  const near = legal.filter((i) => nearStones(pos, i, 2));
  if (near.length) return pick(near, random);
  const center = (pos.size * pos.size - 1) / 2;
  return legal.includes(center) ? center : pick(legal, random);
}

export class BotRunner {
  private readonly states = new Map<string, GameState>();
  private sweepTimer: NodeJS.Timeout | null = null;
  private sweeping = false;
  private stopped = true;
  private readonly now: () => number;
  private readonly random: () => number;

  constructor(
    private readonly deps: RunnerDeps,
    private readonly timing: RunnerTiming = DEFAULT_RUNNER_TIMING,
  ) {
    this.now = deps.now ?? Date.now;
    this.random = deps.random ?? Math.random;
  }

  start(): void {
    this.stopped = false;
    this.sweepTimer = setInterval(() => void this.sweep(), this.timing.sweepIntervalMs);
    this.sweepTimer.unref();
    // Resume games restored at boot (bots to move, pending offers).
    setTimeout(() => void this.sweep(), 0).unref();
  }

  /** Abort every pending think and timer. */
  stop(): void {
    this.stopped = true;
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    this.sweepTimer = null;
    for (const st of this.states.values()) this.dispose(st);
    this.states.clear();
  }

  /** Number of thinks in flight (tests / diagnostics). */
  pendingThinks(): number {
    let n = 0;
    for (const st of this.states.values()) if (st.think) n++;
    return n;
  }

  /** A new game was created: maybe greet, then play. */
  onStarted(view: GameView): void {
    if (this.stopped) return;
    const humanSide = this.humanVsBot(view);
    if (humanSide && view.status === 'active' && view.moves.length === 0 && this.random() < this.timing.greetChance) {
      const { bot } = humanSide;
      this.once(this.stateOf(view.id), 'greet', this.humanDelay(this.timing.chatDelayMs), () => this.chat(view.id, bot, bot.greetings));
    }
    this.handleGame(view);
  }

  /** React to the current state of a game (idempotent). */
  handleGame(view: GameView): void {
    if (this.stopped) return;
    const black = this.deps.getBot(view.black.user.id);
    const white = this.deps.getBot(view.white.user.id);
    if (!black && !white) return;
    const st = this.stateOf(view.id);

    if (view.status !== 'active') {
      this.handleEnded(view, st);
      return;
    }

    if (black) this.handleOffers(view, st, 'black', black, !white);
    if (white) this.handleOffers(view, st, 'white', white, !black);

    // A takeback went behind the last move we played or failed: forget them.
    if (st.playedKey !== null && view.moves.length < plyOfKey(st.playedKey)) st.playedKey = null;
    if (st.failedKey !== null && view.moves.length < plyOfKey(st.failedKey)) st.failedKey = null;

    const mover = view.toMove === 'black' ? black : white;
    const key = positionKey(view);
    if (!mover) {
      this.cancelThink(st);
      return;
    }
    if (st.think?.key === key || st.playedKey === key) return;
    if (st.failedKey === key && this.now() < st.retryAt) return; // backing off; a retry is scheduled
    this.cancelThink(st);
    const controller = new AbortController();
    const think: Think = { key, controller };
    st.think = think;
    this.playTurn(view, st, mover, think)
      .catch((err) => console.error(`[bots] ${mover.username} failed to play in ${view.id}`, err))
      .finally(() => {
        if (st.think === think) st.think = null;
      });
  }

  /* ---------------- playing moves ---------------- */

  private async playTurn(view: GameView, st: GameState, bot: HouseBot, think: Think): Promise<void> {
    const { signal } = think.controller;
    const { positions, error } = replay(view.moves);
    if (error) {
      console.error(`[bots] cannot replay game ${view.id} at ply ${error.ply}`);
      return;
    }
    const position = positions[positions.length - 1];
    if (position.outcome) return;

    const color = view.toMove;
    const started = this.now();
    const remaining = remainingClockMs(view, color, started);
    const pace = this.paceDelay(view, bot, remaining, started);
    const budget = this.thinkBudget(view, bot, remaining, started);
    const hardLimit = this.hardLimit(view, budget, remaining, started);

    let move = await this.askBrain(bot, view, position, color, remaining, budget, hardLimit, signal);
    if (signal.aborted) return;
    if (move === undefined || (move !== null && !isLegal(position, move))) move = fallbackMove(position, this.random);

    const waited = this.now() - started;
    if (pace > waited && !(await this.sleep(pace - waited, signal))) return;
    if (signal.aborted || this.stopped) return;

    // A move would silently decline pending offers: answer them first. If an
    // answer changes the game (draw agreed, takeback), this think is aborted.
    const latest = await this.deps.games.getGameView(view.id).catch(() => null);
    if (signal.aborted || this.stopped) return;
    if (latest && latest.status === 'active' && positionKey(latest) === think.key) {
      const opponentIsHuman = !this.deps.getBot(color === 'black' ? view.white.user.id : view.black.user.id);
      if (latest.drawOffer === opposite(color)) await this.replyToDraw(view.id, bot, color);
      if (latest.takebackOffer === opposite(color)) await this.replyToTakeback(view.id, bot, color, opponentIsHuman);
      if (signal.aborted || this.stopped) return;
    }

    if (move === null) {
      await this.resignOrAbort(view.id, bot);
      st.playedKey = think.key;
      return;
    }

    let ack: Ack;
    try {
      ack = await this.deps.games.submitMove(view.id, bot.id, toCoord(move, position.size), view.moves.length);
    } catch (err) {
      console.error(`[bots] submitMove failed for ${bot.username} in ${view.id}`, err);
      ack = { ok: false, error: 'Server error' };
    }
    if (ack.ok) {
      st.playedKey = think.key;
      st.failures = 0;
      st.failedKey = null;
      return;
    }
    if (signal.aborted) return; // the game moved on meanwhile; the new state is handled already
    st.failures = st.failedKey === think.key ? st.failures + 1 : 1;
    st.failedKey = think.key;
    // Re-read the game and try again later (e.g. the database is restarting).
    const delay = retryDelayMs(st.failures);
    st.retryAt = this.now() + delay;
    if (st.failures === WARN_AFTER_ATTEMPTS || (st.failures > WARN_AFTER_ATTEMPTS && st.failures % 10 === 0)) {
      console.warn(`[bots] ${bot.username} could not move in ${view.id} (${st.failures} attempts, retrying in ${Math.round(delay / 1000)} s): ${ack.error}`);
    }
    this.once(st, `retry:${think.key}:${st.failures}`, delay, async () => {
      st.retryAt = 0; // timers may fire a millisecond early
      const fresh = await this.deps.games.getGameView(view.id);
      if (fresh) this.handleGame(fresh);
    });
  }

  /** Ask the brain for a move. undefined = failed / timed out (use the fallback). */
  private async askBrain(
    bot: HouseBot,
    view: GameView,
    position: Position,
    color: Color,
    remainingMs: number | null,
    timeBudgetMs: number,
    hardLimitMs: number,
    signal: AbortSignal,
  ): Promise<number | null | undefined> {
    const brain = this.deps.getBrain(bot.brain) ?? this.deps.getBrain('builtin');
    if (!brain) return undefined;
    const inner = new AbortController();
    const onAbort = () => inner.abort();
    signal.addEventListener('abort', onAbort, { once: true });
    let timer: NodeJS.Timeout | undefined;
    const req: MoveRequest = {
      gameId: view.id,
      moves: view.moves.slice(),
      position,
      color,
      level: bot.level,
      timeControl: view.timeControl,
      remainingMs,
      timeBudgetMs,
    };
    try {
      const timeout = new Promise<'timeout'>((resolve) => {
        timer = setTimeout(() => resolve('timeout'), hardLimitMs);
      });
      const result = await Promise.race([brain.chooseMove(req, inner.signal), timeout]);
      if (result === 'timeout') {
        if (!signal.aborted) console.warn(`[bots] brain '${brain.id}' timed out after ${hardLimitMs} ms in ${view.id}`);
        return undefined;
      }
      return result;
    } catch (err) {
      if (!signal.aborted) console.warn(`[bots] brain '${brain.id}' failed in ${view.id}`, err);
      return undefined;
    } finally {
      if (timer) clearTimeout(timer);
      inner.abort();
      signal.removeEventListener('abort', onAbort);
    }
  }

  /** Human-like delay before a move appears. */
  paceDelay(view: GameView, bot: HouseBot, remaining: number | null, now: number): number {
    const tc = view.timeControl;
    let ms: number;
    if (tc.kind === 'correspondence') {
      ms = inRange(this.timing.correspondencePaceMs, this.random);
    } else if (tc.kind === 'unlimited') {
      ms = inRange(this.timing.unlimitedPaceMs, this.random);
    } else {
      // Faster in quick games and in the opening; skewed towards quick moves.
      const perSideSeconds = tc.initial + 40 * tc.increment;
      const speedScale = Math.min(1.25, Math.max(0.35, perSideSeconds / 600));
      const openingScale = view.moves.length < 6 ? 0.45 : 1;
      const r = this.random();
      const [lo, hi] = this.timing.realtimePaceMs;
      ms = (lo + (hi - lo) * r ** 1.5) * speedScale * openingScale;
      if (view.source === 'house') ms *= this.timing.showcasePaceScale;
      if (remaining !== null) {
        ms = Math.min(ms, remaining / 40 + tc.increment * 300);
        if (remaining < 20_000) ms = Math.min(ms, 300);
      }
    }
    ms *= (PACING_MULTIPLIER[bot.pacing] ?? 1) * this.timing.paceScale;
    if (view.firstMoveDeadline !== null) ms = Math.min(ms, view.firstMoveDeadline - now - FIRST_MOVE_MARGIN_MS);
    return Math.max(0, ms);
  }

  /** Soft search budget handed to the brain. */
  thinkBudget(view: GameView, bot: HouseBot, remaining: number | null, now: number): number {
    const incrementMs = view.timeControl.kind === 'realtime' ? view.timeControl.increment * 1000 : 0;
    let ms = suggestedThinkTime(bot.level, remaining, incrementMs);
    if (view.source === 'house') ms = Math.min(ms, this.timing.showcaseThinkMs);
    if (remaining !== null) ms = Math.min(ms, Math.max(50, (remaining - CLOCK_SAFETY_MS) / 20));
    if (view.firstMoveDeadline !== null) ms = Math.min(ms, view.firstMoveDeadline - now - FIRST_MOVE_MARGIN_MS);
    return Math.max(50, Math.round(ms));
  }

  /** After this the search is abandoned and the fallback move is played. */
  private hardLimit(view: GameView, budget: number, remaining: number | null, now: number): number {
    let ms = budget * 2 + 1000;
    if (remaining !== null) ms = Math.min(ms, remaining - CLOCK_SAFETY_MS);
    if (view.firstMoveDeadline !== null) ms = Math.min(ms, view.firstMoveDeadline - now - FIRST_MOVE_MARGIN_MS / 2);
    return Math.max(100, ms);
  }

  private async resignOrAbort(gameId: string, bot: HouseBot): Promise<void> {
    if (await this.act(gameId, bot, 'resign')) return;
    await this.act(gameId, bot, 'abort');
  }

  /* ---------------- offers ---------------- */

  private handleOffers(view: GameView, st: GameState, color: Color, bot: HouseBot, opponentIsHuman: boolean): void {
    const opp = opposite(color);
    const ply = view.moves.length;

    if (view.drawOffer === opp) {
      this.once(st, `draw:${ply}`, this.humanDelay(this.timing.offerReplyMs), () => this.replyToDraw(view.id, bot, color));
    }

    if (view.takebackOffer === opp) {
      this.once(st, `takeback:${ply}`, this.humanDelay(this.timing.offerReplyMs), () =>
        this.replyToTakeback(view.id, bot, color, opponentIsHuman),
      );
    }

    // Only humans leave games (bots count as always connected).
    const claim = view.claimVictory;
    if (claim && claim.color === color && opponentIsHuman) {
      const delay = Math.max(0, claim.at - this.now()) + this.humanDelay(this.timing.claimDelayMs);
      this.once(st, `claim:${claim.at}`, delay, async () => {
        const fresh = await this.deps.games.getGameView(view.id);
        if (!fresh || fresh.status !== 'active' || fresh.claimVictory?.color !== color) return;
        await this.act(view.id, bot, 'claimVictory');
      });
    }
  }

  /** Draws are accepted only in very long games. Re-reads the game first. */
  private async replyToDraw(gameId: string, bot: HouseBot, color: Color): Promise<void> {
    const fresh = await this.deps.games.getGameView(gameId);
    if (!fresh || fresh.status !== 'active' || fresh.drawOffer !== opposite(color)) return;
    await this.act(gameId, bot, fresh.moves.length >= this.timing.drawAcceptPly ? 'drawAccept' : 'drawDecline');
  }

  /** Takebacks are granted to humans in casual games only. Re-reads the game first. */
  private async replyToTakeback(gameId: string, bot: HouseBot, color: Color, opponentIsHuman: boolean): Promise<void> {
    const fresh = await this.deps.games.getGameView(gameId);
    if (!fresh || fresh.status !== 'active' || fresh.takebackOffer !== opposite(color)) return;
    await this.act(gameId, bot, opponentIsHuman && !fresh.rated ? 'takebackAccept' : 'takebackDecline');
  }

  /* ---------------- game end ---------------- */

  private handleEnded(view: GameView, st: GameState): void {
    this.cancelThink(st);
    for (const [tag, timer] of st.timers) {
      if (!tag.startsWith('farewell') && !tag.startsWith('rematch')) {
        clearTimeout(timer);
        st.timers.delete(tag);
      }
    }
    const humanSide = this.humanVsBot(view);

    if (!st.ended) {
      st.ended = true;
      for (const id of [view.black.user.id, view.white.user.id]) {
        const bot = this.deps.getBot(id);
        const brain = bot && (this.deps.getBrain(bot.brain) ?? this.deps.getBrain('builtin'));
        try {
          brain?.forgetGame?.(view.id);
        } catch (err) {
          console.warn('[bots] forgetGame failed', err);
        }
      }
      const endedAt = view.endedAt ? Date.parse(view.endedAt) : this.now();
      const fresh = this.now() - endedAt < 60_000;
      if (humanSide && fresh && view.status === 'finished' && this.random() < this.timing.farewellChance) {
        const { bot } = humanSide;
        this.once(st, 'farewell', this.humanDelay(this.timing.chatDelayMs), () => this.chat(view.id, bot, bot.farewells));
      }
      st.cleanup = setTimeout(() => {
        this.dispose(st);
        this.states.delete(view.id);
      }, this.timing.endedStateTtlMs);
      st.cleanup.unref();
    }

    if (!humanSide || view.rematchGameId) return;
    const { bot, humanColor } = humanSide;
    const tag = `rematch:${st.rematchRound}`;
    if (view.rematchOffer !== humanColor) {
      // The previous offer was answered or withdrawn; a new one gets a new answer.
      if (st.done.has(tag)) st.rematchRound++;
      return;
    }
    this.once(st, tag, this.humanDelay(this.timing.rematchReplyMs), async () => {
      const fresh = await this.deps.games.getGameView(view.id);
      if (!fresh || fresh.rematchOffer !== humanColor || fresh.rematchGameId) return;
      if (st.rematchDecision === null) st.rematchDecision = this.random() < this.timing.rematchAcceptChance;
      await this.act(view.id, bot, st.rematchDecision ? 'rematchAccept' : 'rematchDecline');
    });
  }

  /* ---------------- sweep ---------------- */

  /** Re-check every active bot game (boot recovery, missed events). */
  async sweep(): Promise<void> {
    if (this.stopped || this.sweeping) return;
    this.sweeping = true;
    try {
      const seen = new Set<string>();
      for (const bot of this.deps.listBots()) {
        let games: GameSummary[];
        try {
          games = await this.deps.games.listActiveGamesForUser(bot.id);
        } catch (err) {
          console.error(`[bots] could not list games of ${bot.username}`, err);
          continue;
        }
        for (const g of games) {
          if (seen.has(g.id) || this.stopped) continue;
          seen.add(g.id);
          try {
            const view = await this.deps.games.getGameView(g.id);
            if (view) this.handleGame(view);
          } catch (err) {
            console.error(`[bots] could not load game ${g.id}`, err);
          }
        }
      }
    } finally {
      this.sweeping = false;
    }
  }

  /* ---------------- helpers ---------------- */

  /** If exactly one side is a house bot: that bot and the human's colour. */
  private humanVsBot(view: GameView): { bot: HouseBot; botColor: Color; humanColor: Color } | null {
    const black = this.deps.getBot(view.black.user.id);
    const white = this.deps.getBot(view.white.user.id);
    if (black && !white) return { bot: black, botColor: 'black', humanColor: 'white' };
    if (white && !black) return { bot: white, botColor: 'white', humanColor: 'black' };
    return null;
  }

  private stateOf(gameId: string): GameState {
    let st = this.states.get(gameId);
    if (!st) {
      st = {
        think: null,
        playedKey: null,
        failedKey: null,
        failures: 0,
        retryAt: 0,
        timers: new Map(),
        done: new Set(),
        ended: false,
        rematchRound: 0,
        rematchDecision: null,
        cleanup: null,
      };
      this.states.set(gameId, st);
    }
    return st;
  }

  private cancelThink(st: GameState): void {
    if (st.think) {
      st.think.controller.abort();
      st.think = null;
    }
  }

  private dispose(st: GameState): void {
    this.cancelThink(st);
    for (const t of st.timers.values()) clearTimeout(t);
    st.timers.clear();
    if (st.cleanup) clearTimeout(st.cleanup);
    st.cleanup = null;
  }

  /** Run `fn` once per tag after `delay` ms. */
  private once(st: GameState, tag: string, delay: number, fn: () => Promise<unknown> | unknown): void {
    if (this.stopped || st.done.has(tag) || st.timers.has(tag)) return;
    const timer = setTimeout(() => {
      st.timers.delete(tag);
      st.done.add(tag);
      if (this.stopped) return;
      Promise.resolve()
        .then(fn)
        .catch((err) => console.error(`[bots] task ${tag} failed`, err));
    }, Math.max(0, delay));
    st.timers.set(tag, timer);
  }

  private humanDelay(range: Range): number {
    return inRange(range, this.random) * this.timing.paceScale;
  }

  private async act(gameId: string, bot: HouseBot, action: GameAction): Promise<boolean> {
    try {
      const r = await this.deps.games.performAction(gameId, bot.id, action);
      return r.ok;
    } catch (err) {
      console.error(`[bots] ${bot.username} could not ${action} in ${gameId}`, err);
      return false;
    }
  }

  private async chat(gameId: string, bot: HouseBot, lines: readonly string[]): Promise<void> {
    if (!lines.length) return;
    try {
      await this.deps.games.postChat(gameId, bot.id, pick(lines, this.random));
    } catch (err) {
      console.warn(`[bots] ${bot.username} could not chat in ${gameId}`, err);
    }
  }

  /** Cancellable sleep: resolves false when aborted. */
  private sleep(ms: number, signal: AbortSignal): Promise<boolean> {
    return new Promise((resolve) => {
      if (signal.aborted) {
        resolve(false);
        return;
      }
      const onAbort = () => {
        clearTimeout(timer);
        resolve(false);
      };
      const timer = setTimeout(() => {
        signal.removeEventListener('abort', onAbort);
        resolve(true);
      }, ms);
      signal.addEventListener('abort', onAbort, { once: true });
    });
  }
}
