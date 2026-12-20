/**
 * The AI's search: iterative-deepening negamax alpha-beta with principal
 * variation search, a shared transposition table, killer/history move
 * ordering, threat-aware candidate generation and a VCF-style quiescence
 * (sequences of fours and forced replies).
 *
 * Game-specific rules the search relies on:
 *  - A side that can complete five wins on the spot (five points are always
 *    legal: the suicide exception covers them and ko can never forbid one).
 *  - A side facing a five point must stop it with its move: block the point
 *    or capture a stone of the line. `genDefenses` produces exactly those
 *    moves and verifies each one; none → the position is lost.
 *
 * Scores are from the side to move's point of view. Forced wins and losses
 * are ±(WIN_SCORE − plies to the five), everything else stays far below
 * MATE_BOUND.
 */
import { FastBoard } from './board';
import * as random from './random';

/** Local copy (see the note in board.ts about imported bindings in hot code). */
const now: () => number = random.now;

export const WIN_SCORE = 1_000_000;
/** |score| ≥ MATE_BOUND means a forced win/loss was found. */
export const MATE_BOUND = WIN_SCORE - 10_000;
const INF = WIN_SCORE + 10_000;
/** Deepest ply the search may reach (including extensions and quiescence). */
export const MAX_PLY = 128;

/* ------------------------------------------------------------------ */
/* Evaluation weights                                                  */
/* ------------------------------------------------------------------ */

/**
 * The opponent's decisive threats (open threes, forks) count only partly:
 * the side to move gets to parry them first (×1/16).
 */
const OPP_THREAT_16 = 7;
/** Small bonus for having the move. */
const TEMPO = 12;
/** Per stone captured so far (mild: captured stones are already gone from the lines). */
const CAPTURE_COUNT_VALUE = 6;
/** Per stone of a group in atari. */
const ATARI_STONE_VALUE = 28;

/* ------------------------------------------------------------------ */
/* Transposition table                                                 */
/* ------------------------------------------------------------------ */

const EXACT = 1;
const LOWER = 2;
const UPPER = 3;

const TT_BITS = 19;

/** Fixed-size, always-allocated-once hash table (≈ 7 MB), shared by all searches in a thread. */
class TranspositionTable {
  readonly mask = (1 << TT_BITS) - 1;
  readonly lock = new Int32Array(1 << TT_BITS);
  readonly score = new Int32Array(1 << TT_BITS);
  readonly move = new Int16Array(1 << TT_BITS).fill(-1);
  readonly depth = new Int8Array(1 << TT_BITS);
  readonly flag = new Uint8Array(1 << TT_BITS);
  readonly age = new Uint8Array(1 << TT_BITS);
  generation = 1;

  /** Slot of the entry for this hash, or −1. */
  probe(lo: number, hi: number): number {
    const i = lo & this.mask;
    return this.flag[i] !== 0 && this.lock[i] === hi ? i : -1;
  }

  store(lo: number, hi: number, depth: number, flag: number, score: number, move: number): void {
    const i = lo & this.mask;
    if (this.flag[i] !== 0 && this.age[i] === this.generation) {
      // Same search: keep deeper entries of other positions; always refresh our own.
      if (this.lock[i] !== hi && this.depth[i] > depth) return;
      if (this.lock[i] === hi && this.depth[i] > depth && flag !== EXACT) return;
    }
    this.lock[i] = hi;
    this.score[i] = score;
    this.move[i] = move;
    this.depth[i] = depth > 127 ? 127 : depth;
    this.flag[i] = flag;
    this.age[i] = this.generation;
  }

  newSearch(): void {
    this.generation = this.generation >= 255 ? 1 : this.generation + 1;
  }
}

let sharedTable: TranspositionTable | null = null;
function table(): TranspositionTable {
  if (!sharedTable) sharedTable = new TranspositionTable();
  return sharedTable;
}

/** Mate scores are stored relative to the node, not the root. */
function toTT(score: number, ply: number): number {
  if (score >= MATE_BOUND) return score + ply;
  if (score <= -MATE_BOUND) return score - ply;
  return score;
}
function fromTT(score: number, ply: number): number {
  if (score >= MATE_BOUND) return score - ply;
  if (score <= -MATE_BOUND) return score + ply;
  return score;
}

/* ------------------------------------------------------------------ */
/* Search                                                              */
/* ------------------------------------------------------------------ */

export interface SearchConfig {
  /** Deepest iteration (plies, ≥ 1). */
  maxDepth: number;
  /** Absolute time (now()) at which the search stops (after depth 1 is complete). */
  deadline: number;
  /** Absolute time after which no new iteration is started. */
  softDeadline: number;
  /** Polled during the search; returning true aborts it. */
  shouldStop?: () => boolean;
  /** Resolve fours/forced replies at the leaves (off for the weakest levels). */
  quiescence: boolean;
  /** Maximum quiescence plies. */
  qMaxPly: number;
  /** Number of root moves that get exact scores. */
  multiPv: number;
  /** Candidate cap at inner nodes, indexed by remaining depth (last entry for deeper). */
  widths: readonly number[];
  /** Stop iterating when there is only one root move. */
  stopOnSingle: boolean;
}

export interface RootLine {
  move: number;
  /** Side-to-move POV. Exact when `exact`, otherwise an upper bound. */
  score: number;
  exact: boolean;
  pv: number[];
}

export interface SearchReport {
  /** Root moves, best first. */
  lines: RootLine[];
  /** Deepest completed iteration. */
  depth: number;
  nodes: number;
  /** True when the search was cut short by time or `shouldStop`. */
  interrupted: boolean;
}

/** Root move list with the tactical situation that produced it. */
export interface RootMoves {
  /** 'win': moves[0] completes five. 'defend': only defences listed. 'lost': no defence exists. */
  kind: 'win' | 'defend' | 'lost' | 'normal' | 'none';
  moves: number[];
}

const NODE_CHECK_MASK = 511;
/** Even depth 1 gives up after this many nodes (pathological quiescence). */
const DEPTH1_NODE_CAP = 600_000;
const MAX_EXTENSIONS = 8;

export class Searcher {
  readonly b: FastBoard;
  private readonly n: number;
  private readonly tt: TranspositionTable;
  private cfg: SearchConfig;
  nodes = 0;
  private stopped = false;
  private iterDepth = 0;
  private readonly moves: Int32Array;
  private readonly scores: Int32Array;
  private readonly killers: Int32Array;
  private readonly history: Int32Array;
  private readonly pv: Int32Array;
  private readonly pvLen: Int32Array;
  private readonly bonus: Int32Array;
  private readonly bonusStamp: Int32Array;
  private stamp = 0;

  constructor(board: FastBoard, cfg: SearchConfig) {
    this.b = board;
    this.n = board.n;
    this.cfg = cfg;
    this.tt = table();
    this.moves = new Int32Array(MAX_PLY * this.n);
    this.scores = new Int32Array(MAX_PLY * this.n);
    this.killers = new Int32Array(MAX_PLY * 2).fill(-1);
    this.history = new Int32Array(3 * this.n);
    this.pv = new Int32Array(MAX_PLY * MAX_PLY);
    this.pvLen = new Int32Array(MAX_PLY);
    this.bonus = new Int32Array(this.n);
    this.bonusStamp = new Int32Array(this.n);
  }

  /* ------------------------------ evaluation ------------------------------ */

  /** Static evaluation, side-to-move POV. */
  evaluate(): number {
    const b = this.b;
    const me = b.toMove;
    const opp = 3 - me;
    let s = b.sum[me] - b.sum[opp] + (((16 - OPP_THREAT_16) * b.sumT[opp]) >> 4) + TEMPO;
    s += (b.caps[me] - b.caps[opp]) * CAPTURE_COUNT_VALUE;
    const a = b.scanAtari();
    if (a.count) s += this.atariTerm(me);
    return s;
  }

  /**
   * Capture dynamics: an opponent group in atari can be taken now (its
   * stones leave their lines and our blocked lines reopen); our own group in
   * atari costs a tempo to save. Uses the last `scanAtari()` result.
   */
  private atariTerm(me: number): number {
    const b = this.b;
    const a = b.atari;
    let bestGain = 0;
    let otherGain = 0;
    let worstLoss = 0;
    for (let i = 0; i < a.count; i++) {
      const c = a.color[i];
      const size = a.size[i];
      let v = ATARI_STONE_VALUE * size;
      for (let j = a.start[i], e = j + size; j < e; j++) {
        const s = a.stones[j];
        v += (b.pointValue(c, s) >> 1) + (b.pointValue(3 - c, s) >> 2);
      }
      if (c !== me) {
        if (a.liberty[i] === b.ko) continue;
        if (v > bestGain) {
          otherGain += bestGain;
          bestGain = v;
        } else otherGain += v;
      } else if (v > worstLoss) worstLoss = v;
    }
    return ((bestGain * 13) >> 4) + (otherGain >> 3) - ((worstLoss * 6) >> 4);
  }

  /* --------------------------- move generation --------------------------- */

  /** Mark liberties of groups in atari with capture / rescue bonuses. */
  private markAtariBonuses(me: number): number {
    const b = this.b;
    const a = b.scanAtari();
    const stamp = ++this.stamp;
    if (a.count === 0) return stamp;
    for (let i = 0; i < a.count; i++) {
      const c = a.color[i];
      const lib = a.liberty[i];
      const size = a.size[i];
      let importance = 0;
      for (let j = a.start[i], e = j + size; j < e; j++) {
        const s = a.stones[j];
        importance += b.pointValue(c, s) + b.pointValue(3 - c, s);
      }
      const v = c !== me ? 70 * size + (importance >> 1) : 45 * size + (importance >> 2);
      if (this.bonusStamp[lib] !== stamp) {
        this.bonusStamp[lib] = stamp;
        this.bonus[lib] = 0;
      }
      this.bonus[lib] += v;
    }
    return stamp;
  }

  /**
   * Candidate moves for a quiet node: empty points within distance 2 of a
   * stone, scored by attack + defence value, capture bonuses, TT move,
   * killers and history; sorted best first. Returns the count (≤ width).
   */
  genCandidates(ply: number, ttMove: number, width: number): number {
    const b = this.b;
    const n = this.n;
    const me = b.toMove;
    const opp = 3 - me;
    const off = ply * n;
    const moves = this.moves;
    const scores = this.scores;
    const cells = b.cells;
    const near = b.near;
    const val = b.val;
    const mb = (me - 1) * n;
    const ob = (opp - 1) * n;
    const stamp = this.markAtariBonuses(me);
    const hb = me * n;
    const k1 = this.killers[ply * 2];
    const k2 = this.killers[ply * 2 + 1];
    let count = 0;
    if (b.stones === 0) {
      const c = (this.b.size >> 1) * this.b.size + (this.b.size >> 1);
      if (c !== b.ko) {
        moves[off] = c;
        return 1;
      }
    }
    for (let p = 0; p < n; p++) {
      if (cells[p] !== 0 || near[p] === 0 || p === b.ko) continue;
      let s = val[mb + p] * 4 + val[ob + p] * 3;
      if (this.bonusStamp[p] === stamp) s += this.bonus[p] * 4;
      s += this.history[hb + p] >> 6;
      if (p === ttMove) s += 1 << 28;
      else if (p === k1 || p === k2) s += 120;
      // Insertion into a sorted list that keeps only the best `width`.
      if (count === width) {
        if (scores[off + count - 1] >= s) continue;
        count--;
      }
      let i = count++;
      while (i > 0 && scores[off + i - 1] < s) {
        scores[off + i] = scores[off + i - 1];
        moves[off + i] = moves[off + i - 1];
        i--;
      }
      scores[off + i] = s;
      moves[off + i] = p;
    }
    return count;
  }

  /**
   * Moves that stop every five point of the opponent: blocks and captures of
   * groups in atari, each verified by playing it. Sorted by heuristic value.
   */
  genDefenses(ply: number): number {
    const b = this.b;
    const n = this.n;
    const me = b.toMove;
    const opp = 3 - me;
    const off = ply * n;
    const moves = this.moves;
    const scores = this.scores;
    let k = b.fivePoints(opp, moves, off);
    const a = b.scanAtari();
    for (let i = 0; i < a.count; i++) {
      if (a.color[i] !== opp) continue;
      const lib = a.liberty[i];
      let dup = false;
      for (let j = 0; j < k; j++) if (moves[off + j] === lib) dup = true;
      if (!dup) moves[off + k++] = lib;
    }
    const val = b.val;
    let w = 0;
    for (let i = 0; i < k; i++) {
      const m = moves[off + i];
      if (!b.make(m)) continue;
      const ok = b.fives[opp] === 0;
      const captured = b.lastCapturedCount();
      b.unmake();
      if (!ok) continue;
      const s = val[(me - 1) * n + m] * 4 + val[(opp - 1) * n + m] * 3 + captured * 200;
      let j = w++;
      while (j > 0 && scores[off + j - 1] < s) {
        scores[off + j] = scores[off + j - 1];
        moves[off + j] = moves[off + j - 1];
        j--;
      }
      scores[off + j] = s;
      moves[off + j] = m;
    }
    return w;
  }

  /** The i-th move produced by the last root-level (ply 0) generator call. */
  candidateAt(i: number): number {
    return this.moves[i];
  }

  /** Every legal move (fallback when no candidate is legal). */
  private genAllLegal(ply: number): number {
    const b = this.b;
    const off = ply * this.n;
    let k = 0;
    for (let p = 0; p < this.n; p++) {
      if (b.cells[p] === 0 && b.isLegal(p)) this.moves[off + k++] = p;
    }
    return k;
  }

  /**
   * Root moves for the current position: an immediate win, the verified
   * defences against a five threat, or the quiet candidates (capped at
   * `width`). Falls back to every legal move when nothing nearby is legal.
   */
  rootMoves(width: number): RootMoves {
    const b = this.b;
    const me = b.toMove;
    const opp = 3 - me;
    if (b.fives[me] > 0) {
      const k = b.fivePoints(me, this.moves, 0);
      for (let i = 0; i < k; i++) {
        if (b.isLegal(this.moves[i])) return { kind: 'win', moves: [this.moves[i]] };
      }
    }
    if (b.fives[opp] > 0) {
      const k = this.genDefenses(0);
      if (k > 0) return { kind: 'defend', moves: Array.from(this.moves.subarray(0, k)) };
      return { kind: 'lost', moves: this.legalOrdered(width) };
    }
    const k = this.genCandidates(0, this.ttMoveAt(), width);
    const out: number[] = [];
    for (let i = 0; i < k; i++) {
      const m = this.moves[i];
      if (b.isLegal(m)) out.push(m);
    }
    if (out.length) return { kind: 'normal', moves: out };
    const all = this.legalOrdered(width);
    return { kind: all.length ? 'normal' : 'none', moves: all };
  }

  /** Legal moves, blocks of the opponent's five points first, then by heuristic value. */
  private legalOrdered(limit: number): number[] {
    const b = this.b;
    const n = this.n;
    const me = b.toMove;
    const opp = 3 - me;
    const list: { m: number; s: number }[] = [];
    for (let p = 0; p < n; p++) {
      if (b.cells[p] !== 0 || !b.isLegal(p)) continue;
      const s = (b.isFiveAt(opp, p) ? 1 << 24 : 0) + b.val[(me - 1) * n + p] * 4 + b.val[(opp - 1) * n + p] * 3 + b.near[p];
      list.push({ m: p, s });
    }
    list.sort((x, y) => y.s - x.s);
    return list.slice(0, Math.max(1, limit)).map((x) => x.m);
  }

  private ttMoveAt(): number {
    const i = this.tt.probe(this.b.hashLo, this.b.hashHi);
    return i >= 0 ? this.tt.move[i] : -1;
  }

  /* -------------------------------- search -------------------------------- */

  private checkTime(): void {
    const cfg = this.cfg;
    if (cfg.shouldStop && cfg.shouldStop()) this.stopped = true;
    else if (this.iterDepth > 1 && now() >= cfg.deadline) this.stopped = true;
    else if (this.iterDepth <= 1 && this.nodes > DEPTH1_NODE_CAP) this.stopped = true;
  }

  private setWinPv(ply: number): void {
    const b = this.b;
    const k = b.fivePoints(b.toMove, this.moves, ply * this.n);
    if (k > 0 && ply < MAX_PLY - 1) {
      this.pv[ply * MAX_PLY + ply] = this.moves[ply * this.n];
      this.pvLen[ply] = ply + 1;
    }
  }

  private updatePv(ply: number, m: number): void {
    const base = ply * MAX_PLY;
    const child = (ply + 1) * MAX_PLY;
    this.pv[base + ply] = m;
    const end = ply + 1 < MAX_PLY ? Math.max(this.pvLen[ply + 1], ply + 1) : ply + 1;
    for (let j = ply + 1; j < end; j++) this.pv[base + j] = this.pv[child + j];
    this.pvLen[ply] = end;
  }

  /** Negamax alpha-beta with PVS. */
  private search(depth: number, alpha: number, beta: number, ply: number, ext: number): number {
    const b = this.b;
    if (depth <= 0) return this.cfg.quiescence ? this.qsearch(alpha, beta, ply, 0) : this.leaf(ply, beta - alpha > 1);
    this.pvLen[ply] = ply;
    if ((++this.nodes & NODE_CHECK_MASK) === 0) this.checkTime();
    if (this.stopped) return 0;
    const me = b.toMove;
    const opp = 3 - me;
    if (b.fives[me] > 0) {
      if (beta - alpha > 1) this.setWinPv(ply);
      return WIN_SCORE - ply - 1;
    }
    if (ply >= MAX_PLY - 24) return this.evaluate();

    // Mate-distance pruning.
    const lossNext = -(WIN_SCORE - ply - 2);
    if (alpha < lossNext) {
      alpha = lossNext;
      if (alpha >= beta) return alpha;
    }

    const pvNode = beta - alpha > 1;
    const tt = this.tt;
    let ttMove = -1;
    const ti = tt.probe(b.hashLo, b.hashHi);
    if (ti >= 0) {
      ttMove = tt.move[ti];
      if (!pvNode && tt.depth[ti] >= depth) {
        const s = fromTT(tt.score[ti], ply);
        const f = tt.flag[ti];
        if (f === EXACT || (f === LOWER && s >= beta) || (f === UPPER && s <= alpha)) return s;
      }
    }

    const forced = b.fives[opp] > 0;
    let count: number;
    if (forced) {
      count = this.genDefenses(ply);
      if (count === 0) return lossNext;
    } else {
      const widths = this.cfg.widths;
      count = this.genCandidates(ply, ttMove, widths[Math.min(depth, widths.length - 1)]);
    }

    let newDepth = depth - 1;
    let newExt = ext;
    if (forced && count === 1 && ext < MAX_EXTENSIONS) {
      newDepth = depth;
      newExt = ext + 1;
    }

    const off = ply * this.n;
    const alphaOrig = alpha;
    let best = -INF;
    let bestMove = -1;
    let legal = 0;
    for (let pass = 0; pass < 2 && legal === 0; pass++) {
      if (pass === 1) {
        // Nothing nearby was legal: consider every legal move, or it is a draw.
        count = this.genAllLegal(ply);
        if (count === 0) return 0;
      }
      for (let i = 0; i < count; i++) {
        const m = this.moves[off + i];
        if (!b.make(m)) continue;
        legal++;
        let s: number;
        if (legal === 1) {
          s = -this.search(newDepth, -beta, -alpha, ply + 1, newExt);
        } else {
          // Late quiet moves at depth ≥ 3 are first searched one ply shallower.
          const reduce = !forced && depth >= 3 && legal > 4 && newDepth >= 2 ? 1 : 0;
          s = -this.search(newDepth - reduce, -alpha - 1, -alpha, ply + 1, newExt);
          if (s > alpha && reduce && !this.stopped) s = -this.search(newDepth, -alpha - 1, -alpha, ply + 1, newExt);
          if (s > alpha && s < beta && !this.stopped) s = -this.search(newDepth, -beta, -alpha, ply + 1, newExt);
        }
        b.unmake();
        if (this.stopped) return 0;
        if (s > best) {
          best = s;
          bestMove = m;
          if (s > alpha) {
            alpha = s;
            this.updatePv(ply, m);
            if (alpha >= beta) {
              if (!forced) {
                const kb = ply * 2;
                if (this.killers[kb] !== m) {
                  this.killers[kb + 1] = this.killers[kb];
                  this.killers[kb] = m;
                }
                this.history[me * this.n + m] += depth * depth;
              }
              break;
            }
          }
        }
      }
    }

    const flag = best >= beta ? LOWER : best > alphaOrig ? EXACT : UPPER;
    tt.store(b.hashLo, b.hashHi, depth, flag, toTT(best, ply), bestMove);
    return best;
  }

  /** Leaf without quiescence (weak levels): immediate wins still count. */
  private leaf(ply: number, pvNode: boolean): number {
    this.pvLen[ply] = ply;
    this.nodes++;
    if (this.b.fives[this.b.toMove] > 0) {
      if (pvNode) this.setWinPv(ply);
      return WIN_SCORE - ply - 1;
    }
    return this.evaluate();
  }

  /**
   * Quiescence: resolve five threats (forced defences) and try our own fours
   * (victory by continuous fours) before trusting the static evaluation.
   */
  private qsearch(alpha: number, beta: number, ply: number, qd: number): number {
    const b = this.b;
    this.pvLen[ply] = ply;
    if ((++this.nodes & NODE_CHECK_MASK) === 0) this.checkTime();
    if (this.stopped) return 0;
    const me = b.toMove;
    const opp = 3 - me;
    if (b.fives[me] > 0) {
      if (beta - alpha > 1) this.setWinPv(ply);
      return WIN_SCORE - ply - 1;
    }
    const off = ply * this.n;
    if (b.fives[opp] > 0) {
      if (qd >= this.cfg.qMaxPly || ply >= MAX_PLY - 4) return this.evaluate();
      const count = this.genDefenses(ply);
      if (count === 0) return -(WIN_SCORE - ply - 2);
      let best = -INF;
      for (let i = 0; i < count; i++) {
        const m = this.moves[off + i];
        if (!b.make(m)) continue;
        const s = -this.qsearch(-beta, -alpha, ply + 1, qd + 1);
        b.unmake();
        if (this.stopped) return 0;
        if (s > best) {
          best = s;
          if (s > alpha) {
            alpha = s;
            this.updatePv(ply, m);
            if (alpha >= beta) break;
          }
        }
      }
      return best;
    }

    const stand = this.evaluate();
    if (stand >= beta || qd >= this.cfg.qMaxPly || ply >= MAX_PLY - 4) return stand;
    if (stand > alpha) alpha = stand;
    let best = stand;
    if (b.fours[me] === 0) return best;

    // Our fours, most valuable first (at most 8).
    let count = b.fourPoints(me, this.moves, off);
    const val = b.val;
    const n = this.n;
    const scores = this.scores;
    for (let i = 0; i < count; i++) scores[off + i] = val[(me - 1) * n + this.moves[off + i]] * 4 + val[(opp - 1) * n + this.moves[off + i]];
    for (let i = 1; i < count; i++) {
      const m = this.moves[off + i];
      const s = scores[off + i];
      let j = i;
      while (j > 0 && scores[off + j - 1] < s) {
        scores[off + j] = scores[off + j - 1];
        this.moves[off + j] = this.moves[off + j - 1];
        j--;
      }
      scores[off + j] = s;
      this.moves[off + j] = m;
    }
    if (count > 8) count = 8;
    for (let i = 0; i < count; i++) {
      const m = this.moves[off + i];
      if (!b.make(m)) continue;
      const s = -this.qsearch(-beta, -alpha, ply + 1, qd + 1);
      b.unmake();
      if (this.stopped) return 0;
      if (s > best) {
        best = s;
        if (s > alpha) {
          alpha = s;
          this.updatePv(ply, m);
          if (alpha >= beta) break;
        }
      }
    }
    return best;
  }

  /** Follow TT best moves to lengthen a principal variation (display only). */
  private extendPv(pv: number[], maxLen: number): number[] {
    const b = this.b;
    let made = 0;
    for (const m of pv) {
      if (!b.make(m)) break;
      made++;
    }
    const out = pv.slice(0, made);
    while (out.length < maxLen && !b.lastWin) {
      const i = this.tt.probe(b.hashLo, b.hashHi);
      if (i < 0) break;
      const m = this.tt.move[i];
      if (m < 0 || !b.make(m)) break;
      made++;
      out.push(m);
    }
    for (let i = 0; i < made; i++) b.unmake();
    return out;
  }

  /**
   * Iterative deepening over `rootMoves` (already legal, best-guess order).
   * Always completes depth 1 unless `shouldStop` fires.
   */
  run(rootMoves: number[]): SearchReport {
    const cfg = this.cfg;
    const b = this.b;
    this.tt.newSearch();
    this.nodes = 0;
    this.stopped = false;
    let order = rootMoves.slice();
    let report: RootLine[] = order.map((m) => ({ move: m, score: 0, exact: false, pv: [m] }));
    let completed = 0;
    let interrupted = false;
    if (order.length === 0) return { lines: [], depth: 0, nodes: 0, interrupted };
    const K = Math.max(1, Math.min(cfg.multiPv, order.length));

    for (let depth = 1; depth <= Math.max(1, cfg.maxDepth); depth++) {
      this.iterDepth = depth;
      const iter: RootLine[] = [];
      const exactScores: number[] = [];
      for (let i = 0; i < order.length; i++) {
        const m = order[i];
        const alpha = exactScores.length >= K ? exactScores[K - 1] : -INF;
        if (!b.make(m)) continue;
        const wins = b.lastWin;
        let s: number;
        if (wins) {
          s = WIN_SCORE - 1;
          this.pvLen[1] = 1;
        } else if (alpha === -INF) {
          s = -this.search(depth - 1, -INF, INF, 1, 0);
        } else {
          s = -this.search(depth - 1, -alpha - 1, -alpha, 1, 0);
          if (s > alpha && !this.stopped) s = -this.search(depth - 1, -INF, -alpha, 1, 0);
        }
        b.unmake();
        if (this.stopped) break;
        const exact = wins || alpha === -INF || s > alpha;
        const childPv: number[] = [];
        if (exact) for (let j = 1; j < this.pvLen[1]; j++) childPv.push(this.pv[MAX_PLY + j]);
        iter.push({ move: m, score: s, exact, pv: [m, ...childPv] });
        if (exact) {
          exactScores.push(s);
          exactScores.sort((x, y) => y - x);
        }
      }

      if (!this.stopped) {
        const rank = (l: RootLine) => (l.exact ? 0 : 1);
        iter.sort((x, y) => rank(x) - rank(y) || (x.exact ? y.score - x.score : 0));
        // Keep moves we never got to (should not happen) at the end in old order.
        const seen = new Set(iter.map((l) => l.move));
        for (const l of report) if (!seen.has(l.move)) iter.push({ ...l, exact: false });
        report = iter;
        completed = depth;
        order = report.map((l) => l.move);
      } else {
        interrupted = true;
        if (iter.length > 0) {
          // Moves finished at this depth are trustworthy. Keep the previous
          // iteration's report unless one of them beat the previous best (which
          // was searched first); scores shown stay from a single depth.
          const finished = iter.filter((l) => l.exact).sort((x, y) => y.score - x.score);
          const beatBest = completed === 0 || (finished.length > 0 && finished[0].move !== iter[0].move);
          if (beatBest) {
            const done = new Set(finished.map((l) => l.move));
            report = [...finished, ...report.filter((l) => !done.has(l.move)).map((l) => ({ ...l, exact: false }))];
          }
        }
        break;
      }

      const bestScore = report[0].score;
      if (report[0].exact && bestScore >= MATE_BOUND) break;
      if (report[0].exact && bestScore <= -MATE_BOUND) break;
      if (order.length === 1 && cfg.stopOnSingle) break;
      if (now() >= cfg.softDeadline) break;
    }

    // Lengthen the displayed principal variations from the table.
    const maxLen = Math.max(completed + 4, 6);
    for (let i = 0; i < Math.min(K, report.length); i++) {
      const l = report[i];
      if (l.exact && l.pv.length < maxLen && Math.abs(l.score) < MATE_BOUND) report[i] = { ...l, pv: this.extendPv(l.pv, maxLen) };
    }
    return { lines: report, depth: completed, nodes: this.nodes, interrupted };
  }
}
