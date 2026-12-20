/**
 * Built-in Go-in-Row AI — shared by the server (house bots and "play the
 * computer", run in a worker thread) and the browser (analysis board, run in
 * a Web Worker). Pure TypeScript: no Node or DOM APIs.
 *
 * PUBLIC API — keep these signatures stable; server/src/bots and
 * client/src/features/analysis depend on them.
 *
 *   analyze(pos, { timeMs, multiPv })   full-strength analysis with scored candidates
 *   chooseMove(pos, level, { timeMs })  a move at strength 1 (beginner) … 8 (strongest)
 *   suggestedThinkTime(level, clock…)   how long a bot should think
 *
 * Internals: board.ts (fast mutable board), patterns.ts (line shapes and
 * values), search.ts (alpha-beta), random.ts. See docs/BOTS.md.
 */
import { isLegal, legalMoves, type Position } from '../engine';
import { FastBoard } from './board';
import { gaussian, now, type Rng } from './random';
import { MATE_BOUND, Searcher, WIN_SCORE, type SearchConfig, type SearchReport } from './search';

export { WIN_SCORE, MATE_BOUND } from './search';
export { seededRandom } from './random';

export interface SearchOptions {
  /** Soft time budget in ms (default 1000). */
  timeMs?: number;
  /** Hard depth cap (plies). */
  maxDepth?: number;
  /** Source of randomness in [0,1) — pass a seeded RNG for reproducible tests. */
  random?: () => number;
  /** How many candidate moves get an exact score (analyze: default 3). */
  multiPv?: number;
  /**
   * Polled regularly during the search; return true to stop early. The best
   * result found so far is returned (used for aborts from a worker's
   * shared flag, or to stop browser analysis).
   */
  shouldStop?: () => boolean;
}

export interface AnalysisResult {
  /** Best move index for the side to move, or null if there is no legal move. */
  best: number | null;
  /**
   * Evaluation from the side-to-move's point of view. Roughly: 100 = a clear
   * edge, ±WIN_SCORE (minus distance) = forced win/loss found.
   */
  score: number;
  /** Principal variation, starting with `best`. */
  pv: number[];
  /** Deepest fully searched depth. */
  depth: number;
  nodes: number;
  /** Top candidate moves with scores (side-to-move POV), best first. */
  candidates: { move: number; score: number; pv?: number[] }[];
  /** Wall time spent, ms. */
  timeMs?: number;
}

/** Strength levels for bots: 1 = beginner … 8 = strongest. */
export const MIN_LEVEL = 1;
export const MAX_LEVEL = 8;

/* ------------------------------------------------------------------ */
/* Strength levels                                                     */
/* ------------------------------------------------------------------ */

interface LevelProfile {
  /** Deepest iteration. */
  maxDepth: number;
  /** Share of the caller's time budget actually used. */
  timeShare: number;
  quiescence: boolean;
  qMaxPly: number;
  /** σ of the Gaussian noise added to root scores before choosing. */
  noise: number;
  /** Chance to overlook a win in one. */
  missWin: number;
  /** Chance to overlook a forced defence against a four. */
  missBlock: number;
  /** Root moves that get exact scores (the noisy choice picks among them). */
  multiPv: number;
  rootWidth: number;
  widths: readonly number[];
}

const FULL_WIDTHS = [0, 10, 12, 12, 14, 14, 16] as const;

const PROFILES: readonly LevelProfile[] = [
  { maxDepth: 1, timeShare: 0.2, quiescence: false, qMaxPly: 0, noise: 240, missWin: 0.1, missBlock: 0.3, multiPv: 10, rootWidth: 14, widths: [0, 8] },
  { maxDepth: 2, timeShare: 0.25, quiescence: false, qMaxPly: 0, noise: 150, missWin: 0.04, missBlock: 0.14, multiPv: 8, rootWidth: 16, widths: [0, 8] },
  { maxDepth: 2, timeShare: 0.35, quiescence: true, qMaxPly: 4, noise: 95, missWin: 0, missBlock: 0.06, multiPv: 7, rootWidth: 18, widths: [0, 9] },
  { maxDepth: 3, timeShare: 0.45, quiescence: true, qMaxPly: 6, noise: 60, missWin: 0, missBlock: 0.02, multiPv: 6, rootWidth: 20, widths: [0, 9, 10] },
  { maxDepth: 4, timeShare: 0.55, quiescence: true, qMaxPly: 8, noise: 36, missWin: 0, missBlock: 0, multiPv: 5, rootWidth: 24, widths: [0, 10, 11, 12] },
  { maxDepth: 6, timeShare: 0.7, quiescence: true, qMaxPly: 10, noise: 20, missWin: 0, missBlock: 0, multiPv: 4, rootWidth: 28, widths: FULL_WIDTHS },
  { maxDepth: 9, timeShare: 0.85, quiescence: true, qMaxPly: 12, noise: 9, missWin: 0, missBlock: 0, multiPv: 3, rootWidth: 30, widths: FULL_WIDTHS },
  { maxDepth: 60, timeShare: 1, quiescence: true, qMaxPly: 14, noise: 0, missWin: 0, missBlock: 0, multiPv: 1, rootWidth: 32, widths: FULL_WIDTHS },
];

function clampLevel(level: number): number {
  if (!Number.isFinite(level)) return MAX_LEVEL;
  return Math.min(MAX_LEVEL, Math.max(MIN_LEVEL, Math.round(level)));
}

function makeConfig(profile: LevelProfile, opts: SearchOptions, timeMs: number, multiPv: number, stopOnSingle: boolean): SearchConfig {
  const start = now();
  const budget = Math.max(1, timeMs);
  return {
    maxDepth: Math.max(1, Math.min(profile.maxDepth, opts.maxDepth ?? Infinity)),
    deadline: start + budget,
    // A new iteration usually costs more than all previous ones together.
    softDeadline: start + budget * 0.45,
    shouldStop: opts.shouldStop,
    quiescence: profile.quiescence,
    qMaxPly: profile.qMaxPly,
    multiPv,
    widths: profile.widths,
    stopOnSingle,
  };
}

/* ------------------------------------------------------------------ */
/* Public API                                                          */
/* ------------------------------------------------------------------ */

/** Result for a finished game (no move to make). */
function terminalResult(pos: Position): AnalysisResult {
  const lost = pos.outcome?.winner != null;
  return { best: null, score: lost ? -WIN_SCORE : 0, pv: [], depth: 0, nodes: 0, candidates: [], timeMs: 0 };
}

/** The engine's ultimate safety net: any legal move, nearest the action first. */
function fallbackMove(pos: Position): number | null {
  const moves = legalMoves(pos);
  if (!moves.length) return null;
  const size = pos.size;
  const last = pos.lastMove ?? Math.floor((size * size) / 2);
  const lx = last % size;
  const ly = Math.floor(last / size);
  let best = moves[0];
  let bestD = Infinity;
  for (const m of moves) {
    const d = Math.max(Math.abs((m % size) - lx), Math.abs(Math.floor(m / size) - ly));
    if (d < bestD) {
      bestD = d;
      best = m;
    }
  }
  return best;
}

/** Full analysis of a position (used by the analysis board). */
export function analyze(pos: Position, opts: SearchOptions = {}): AnalysisResult {
  const started = now();
  if (pos.outcome) return terminalResult(pos);
  const board = FastBoard.fromPosition(pos);
  const profile = PROFILES[MAX_LEVEL - 1];
  const multiPv = Math.max(1, Math.min(10, Math.floor(opts.multiPv ?? 3)));
  const searcher = new Searcher(board, makeConfig(profile, opts, opts.timeMs ?? 1000, multiPv, false));
  const root = searcher.rootMoves(Math.max(profile.rootWidth, multiPv));
  if (root.kind === 'none') {
    return { best: null, score: 0, pv: [], depth: 0, nodes: 0, candidates: [], timeMs: now() - started };
  }
  if (root.kind === 'win') {
    const m = root.moves[0];
    return { best: m, score: WIN_SCORE - 1, pv: [m], depth: 1, nodes: 1, candidates: [{ move: m, score: WIN_SCORE - 1, pv: [m] }], timeMs: now() - started };
  }
  const report = searcher.run(root.moves);
  const result = toAnalysis(report, multiPv);
  if (result.best === null || !isLegal(pos, result.best)) {
    const m = fallbackMove(pos);
    return { best: m, score: 0, pv: m === null ? [] : [m], depth: 0, nodes: report.nodes, candidates: [], timeMs: now() - started };
  }
  result.timeMs = now() - started;
  return result;
}

function toAnalysis(report: SearchReport, multiPv: number): AnalysisResult {
  const lines = report.lines;
  if (!lines.length) return { best: null, score: 0, pv: [], depth: report.depth, nodes: report.nodes, candidates: [] };
  const top = lines[0];
  const candidates = lines
    .filter((l) => l.exact)
    .slice(0, multiPv)
    .map((l) => ({ move: l.move, score: l.score, pv: l.pv }));
  if (!candidates.length) candidates.push({ move: top.move, score: top.score, pv: top.pv });
  return { best: top.move, score: top.score, pv: top.pv, depth: report.depth, nodes: report.nodes, candidates };
}

/**
 * Pick a move at a given strength level. Lower levels play plausible but
 * beatable moves (shallower search, noisy choices, the occasional missed
 * block); level 8 plays its best within the time budget.
 */
export function chooseMove(pos: Position, level: number, opts: SearchOptions = {}): number | null {
  if (pos.outcome) return null;
  const move = pickMove(pos, clampLevel(level), opts);
  if (move !== null && isLegal(pos, move)) return move;
  return fallbackMove(pos);
}

function pickMove(pos: Position, level: number, opts: SearchOptions): number | null {
  const rng: Rng = opts.random ?? Math.random;
  const profile = PROFILES[level - 1];
  const board = FastBoard.fromPosition(pos);
  const timeMs = (opts.timeMs ?? 1000) * profile.timeShare;
  const searcher = new Searcher(board, makeConfig(profile, opts, timeMs, profile.multiPv, true));
  const root = searcher.rootMoves(profile.rootWidth);
  if (root.kind === 'none') return null;

  if (root.kind === 'win') {
    if (rng() >= profile.missWin) return root.moves[0];
    return plausibleMove(searcher, rng);
  }
  if (root.kind === 'defend' || root.kind === 'lost') {
    if (rng() < profile.missBlock) return plausibleMove(searcher, rng);
    if (root.kind === 'lost' || root.moves.length === 1) return root.moves[0];
  }

  const report = searcher.run(root.moves);
  const exact = report.lines.filter((l) => l.exact);
  if (!exact.length) return report.lines[0]?.move ?? root.moves[0];

  // Forced results are never randomized: take a win, avoid a loss if possible.
  if (exact[0].score >= MATE_BOUND) return exact[0].move;
  const safe = exact.filter((l) => l.score > -MATE_BOUND);
  if (!safe.length) return exact[0].move;

  if (profile.noise === 0) {
    // Full strength: a little variety in the opening among near-equal moves.
    if (pos.ply < 4) {
      const close = safe.filter((l) => l.score >= safe[0].score - 6);
      return close[Math.floor(rng() * close.length)].move;
    }
    return safe[0].move;
  }
  let best = safe[0].move;
  let bestScore = -Infinity;
  for (const l of safe) {
    const s = l.score + profile.noise * gaussian(rng);
    if (s > bestScore) {
      bestScore = s;
      best = l.move;
    }
  }
  return best;
}

/** A natural-looking move that ignores the tactical situation (deliberate mistakes). */
function plausibleMove(searcher: Searcher, rng: Rng): number | null {
  const k = searcher.genCandidates(0, -1, 6);
  const legal: number[] = [];
  for (let i = 0; i < k; i++) {
    const m = searcher.candidateAt(i);
    if (searcher.b.isLegal(m)) legal.push(m);
  }
  if (!legal.length) return null;
  return legal[Math.floor(rng() * legal.length)];
}

/** Suggested think time (ms) for a bot of `level` given its remaining clock. */
export function suggestedThinkTime(level: number, remainingMs: number | null, incrementMs: number): number {
  const L = clampLevel(level);
  const base = [250, 300, 400, 550, 800, 1100, 1600, 2200][L - 1];
  if (remainingMs === null || !Number.isFinite(remainingMs)) return base;
  const remaining = Math.max(0, remainingMs);
  const inc = Math.max(0, incrementMs || 0);
  let t = Math.min(base, remaining / 28 + inc * 0.7);
  if (remaining < 10_000) t = Math.min(t, remaining / 20 + inc * 0.5);
  const floor = Math.min(80, remaining / 10);
  return Math.max(20, Math.round(Math.max(floor, t)));
}

/* ------------------------------------------------------------------ */
/* Score helpers for display                                           */
/* ------------------------------------------------------------------ */

/**
 * For a forced score, the number of moves the winning side still needs
 * (positive: side to move wins, negative: it loses). Null otherwise.
 */
export function forcedWinIn(score: number): number | null {
  if (score >= MATE_BOUND) return Math.ceil((WIN_SCORE - score) / 2);
  if (score <= -MATE_BOUND) return -Math.ceil((WIN_SCORE + score) / 2);
  return null;
}

/** Expected result for the side to move in [0, 1] (0.5 = balanced). */
export function winChance(score: number): number {
  if (score >= MATE_BOUND) return 1;
  if (score <= -MATE_BOUND) return 0;
  return 1 / (1 + Math.exp(-score / 250));
}

/** Short label: "+1.4", "-0.3", "#3" (wins in 3 moves), "#-2" (loses in 2). */
export function formatScore(score: number): string {
  const forced = forcedWinIn(score);
  if (forced !== null) return `#${forced}`;
  const v = score / 100;
  return `${v >= 0 ? '+' : '-'}${Math.abs(v).toFixed(1)}`;
}
