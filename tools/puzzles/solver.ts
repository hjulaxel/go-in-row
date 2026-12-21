/**
 * An exact solver for "can the side to move force five within k moves?".
 *
 * Used offline to verify puzzles. It is deliberately independent of the bot
 * engine (shared/src/ai): the engine finds candidate positions, this proves
 * or disproves them. It never prunes a move unless a rule of the game makes
 * the move provably irrelevant, so "true" and "false" are both exact (within
 * the node budget; past it the search throws `SearchLimit`).
 *
 * The board mirrors shared/src/engine.ts move for move (captures, suicide
 * unless it makes five, simple ko, no legal move = draw); solver.test.ts
 * checks that on thousands of random moves.
 *
 * Sound move restrictions used by the search (A = attacker, D = defender):
 *  1. A move only adds the mover's stone and removes opponent stones, so it
 *     can never create a five point for the opponent. Hence, if A has no five
 *     point after its move, it can't make five on its next move.
 *  2. If the opponent has a five point, the side to move must occupy one of
 *     them or capture (removing stones from the line); any other move leaves
 *     every five point in place and loses on the spot.
 *  3. So A's second-to-last move must create a five point (a "four"), and a
 *     non-capturing move creates five points only on lines through itself.
 */
import { BOARD_SIZE, type Position } from '@gir/shared';

export const SIZE = BOARD_SIZE;
export const CELLS = SIZE * SIZE;

/** Thrown when a search goes past its node budget. */
export class SearchLimit extends Error {
  constructor() {
    super('search node limit reached');
  }
}

/* ------------------------------------------------------------------ */
/* Geometry                                                            */
/* ------------------------------------------------------------------ */

const DIRS: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [0, 1],
  [1, 1],
  [1, -1],
];

/** Orthogonal neighbours of every cell. */
const NB: Int16Array[] = [];
for (let i = 0; i < CELLS; i++) {
  const x = i % SIZE;
  const y = (i - x) / SIZE;
  const nb: number[] = [];
  if (y > 0) nb.push(i - SIZE);
  if (y < SIZE - 1) nb.push(i + SIZE);
  if (x > 0) nb.push(i - 1);
  if (x < SIZE - 1) nb.push(i + 1);
  NB.push(Int16Array.from(nb));
}

/**
 * Every 5-cell line segment ("window") on the board. A point completes five
 * for a colour exactly when some window through it holds four of that colour
 * and nothing else, so counting stones per window answers every shape
 * question in a few lookups.
 */
const WIN_CELLS: number[] = [];
const CELL_WINDOWS_LIST: number[][] = Array.from({ length: CELLS }, () => []);
for (const [dx, dy] of DIRS) {
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const ex = x + dx * 4;
      const ey = y + dy * 4;
      if (ex < 0 || ey < 0 || ex >= SIZE || ey >= SIZE) continue;
      const w = WIN_CELLS.length / 5;
      for (let k = 0; k < 5; k++) {
        const c = (y + dy * k) * SIZE + (x + dx * k);
        WIN_CELLS.push(c);
        CELL_WINDOWS_LIST[c].push(w);
      }
    }
  }
}
const WINDOWS = WIN_CELLS.length / 5;
const WCELLS = Int16Array.from(WIN_CELLS);
const CELL_WINDOWS: Int16Array[] = CELL_WINDOWS_LIST.map((l) => Int16Array.from(l));

/* ------------------------------------------------------------------ */
/* Zobrist keys (three independent 32-bit hashes)                      */
/* ------------------------------------------------------------------ */

function xorshift(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s;
  };
}

function table(seed: number, n: number): Uint32Array {
  const r = xorshift(seed);
  const t = new Uint32Array(n);
  for (let i = 0; i < n; i++) t[i] = r();
  return t;
}

// Stones: index cell * 2 + (stone - 1). Ko: CELLS * 2 + cell. Side: last.
const ZN = CELLS * 3 + 1;
const Z1 = table(0x9e3779b9, ZN);
const Z2 = table(0x85ebca6b, ZN);
const Z3 = table(0xc2b2ae35, ZN);
const Z_KO = CELLS * 2;
const Z_SIDE = CELLS * 3;

/* ------------------------------------------------------------------ */
/* Board                                                               */
/* ------------------------------------------------------------------ */

interface Undo {
  idx: number;
  captured: number[];
  ko: number;
  h1: number;
  h2: number;
  h3: number;
}

export type PlayResult = 0 | 1 | 2; // illegal | played | played and made five

export class SolverBoard {
  readonly cells = new Uint8Array(CELLS);
  /** 1 = black, 2 = white. */
  toMove: 1 | 2 = 1;
  /** Point the side to move may not play (ko), or -1. */
  ko = -1;
  h1 = 0;
  h2 = 0;
  h3 = 0;
  private readonly undos: Undo[] = [];
  private readonly sMark = new Uint32Array(CELLS);
  private readonly lMark = new Uint32Array(CELLS);
  private stamp = 0;
  private readonly stack = new Int16Array(CELLS);
  /** Stones of each colour per window: count[1][w] black, count[2][w] white. */
  private readonly count: [Uint8Array, Uint8Array, Uint8Array] = [new Uint8Array(0), new Uint8Array(WINDOWS), new Uint8Array(WINDOWS)];

  static fromPosition(pos: Position): SolverBoard {
    if (pos.size !== SIZE) throw new Error(`solver supports ${SIZE}×${SIZE} only`);
    const b = new SolverBoard();
    for (let i = 0; i < CELLS; i++) {
      const s = pos.board[i];
      if (s) b.put(i, s);
    }
    b.toMove = pos.toMove === 'black' ? 1 : 2;
    if (b.toMove === 2) b.hashSide();
    b.setKo(pos.ko ?? -1);
    return b;
  }

  clone(): SolverBoard {
    const b = new SolverBoard();
    b.cells.set(this.cells);
    b.count[1].set(this.count[1]);
    b.count[2].set(this.count[2]);
    b.toMove = this.toMove;
    b.ko = this.ko;
    b.h1 = this.h1;
    b.h2 = this.h2;
    b.h3 = this.h3;
    return b;
  }

  /** Hand the turn to the other side without a move (threat analysis). Clears ko. */
  passTurn(): void {
    this.setKo(-1);
    this.toMove = this.toMove === 1 ? 2 : 1;
    this.hashSide();
  }

  get depth(): number {
    return this.undos.length;
  }

  private hashStone(i: number, s: number): void {
    const z = i * 2 + s - 1;
    this.h1 ^= Z1[z];
    this.h2 ^= Z2[z];
    this.h3 ^= Z3[z];
  }

  /** Place a stone of colour `s` (no rules: captures are the caller's job). */
  private put(i: number, s: number): void {
    this.cells[i] = s;
    this.hashStone(i, s);
    const cnt = this.count[s];
    const ws = CELL_WINDOWS[i];
    for (let j = 0; j < ws.length; j++) cnt[ws[j]]++;
  }

  private take(i: number): void {
    const s = this.cells[i];
    this.cells[i] = 0;
    this.hashStone(i, s);
    const cnt = this.count[s];
    const ws = CELL_WINDOWS[i];
    for (let j = 0; j < ws.length; j++) cnt[ws[j]]--;
  }

  private hashSide(): void {
    this.h1 ^= Z1[Z_SIDE];
    this.h2 ^= Z2[Z_SIDE];
    this.h3 ^= Z3[Z_SIDE];
  }

  private setKo(ko: number): void {
    if (this.ko >= 0) {
      this.h1 ^= Z1[Z_KO + this.ko];
      this.h2 ^= Z2[Z_KO + this.ko];
      this.h3 ^= Z3[Z_KO + this.ko];
    }
    this.ko = ko;
    if (ko >= 0) {
      this.h1 ^= Z1[Z_KO + ko];
      this.h2 ^= Z2[Z_KO + ko];
      this.h3 ^= Z3[Z_KO + ko];
    }
  }

  /** Liberties of the group at `start`, counted up to `limit`. */
  liberties(start: number, limit: number): number {
    const color = this.cells[start];
    const st = ++this.stamp;
    const stack = this.stack;
    let sp = 0;
    stack[sp++] = start;
    this.sMark[start] = st;
    let libs = 0;
    while (sp) {
      const c = stack[--sp];
      const nb = NB[c];
      for (let j = 0; j < nb.length; j++) {
        const n = nb[j];
        const v = this.cells[n];
        if (v === 0) {
          if (this.lMark[n] !== st) {
            this.lMark[n] = st;
            if (++libs >= limit) return libs;
          }
        } else if (v === color && this.sMark[n] !== st) {
          this.sMark[n] = st;
          stack[sp++] = n;
        }
      }
    }
    return libs;
  }

  /** Remove the group at `start`, appending its stones to `out`. */
  private removeGroup(start: number, out: number[]): void {
    const color = this.cells[start];
    const stack = this.stack;
    let sp = 0;
    stack[sp++] = start;
    this.take(start);
    out.push(start);
    while (sp) {
      const c = stack[--sp];
      const nb = NB[c];
      for (let j = 0; j < nb.length; j++) {
        const n = nb[j];
        if (this.cells[n] === color) {
          this.take(n);
          out.push(n);
          stack[sp++] = n;
        }
      }
    }
  }

  /** Would `color` complete five at empty point `i`? (Ignores ko.) */
  makesFive(i: number, color: number): boolean {
    if (this.cells[i] !== 0) return false;
    const own = this.count[color];
    const opp = this.count[color === 1 ? 2 : 1];
    const ws = CELL_WINDOWS[i];
    for (let j = 0; j < ws.length; j++) {
      const w = ws[j];
      if (own[w] === 4 && opp[w] === 0) return true;
    }
    return false;
  }

  /** The empty cell of window `w` (one with four stones of a colour and no others). */
  private gapOf(w: number): number {
    const base = w * 5;
    for (let k = 0; k < 5; k++) {
      const c = WCELLS[base + k];
      if (this.cells[c] === 0) return c;
    }
    return -1;
  }

  /**
   * Empty points where `color` completes five. With `respectKo`, the ko
   * point is excluded when `color` is the side to move (as the rules do).
   */
  fivePoints(color: number, respectKo: boolean): number[] {
    const out: number[] = [];
    const own = this.count[color];
    const opp = this.count[color === 1 ? 2 : 1];
    const skip = respectKo && color === this.toMove ? this.ko : -1;
    for (let w = 0; w < WINDOWS; w++) {
      if (own[w] !== 4 || opp[w] !== 0) continue;
      const g = this.gapOf(w);
      if (g !== skip && !out.includes(g)) out.push(g);
    }
    return out;
  }

  hasFivePoint(color: number, respectKo: boolean): boolean {
    const own = this.count[color];
    const opp = this.count[color === 1 ? 2 : 1];
    const skip = respectKo && color === this.toMove ? this.ko : -1;
    for (let w = 0; w < WINDOWS; w++) {
      if (own[w] === 4 && opp[w] === 0 && (skip < 0 || this.gapOf(w) !== skip)) return true;
    }
    return false;
  }

  /** Points where `color` would capture at least one stone (liberties of opposing groups in atari). */
  capturingPoints(color: number): number[] {
    const them = color === 1 ? 2 : 1;
    const st = ++this.stamp;
    const seen = this.sMark;
    const stack = this.stack;
    const out: number[] = [];
    const cells = this.cells;
    for (let i = 0; i < CELLS; i++) {
      if (cells[i] !== them || seen[i] === st) continue;
      // Flood the group, collecting distinct liberties (stop counting at 2).
      let sp = 0;
      stack[sp++] = i;
      seen[i] = st;
      let lib1 = -1;
      let libs = 0;
      while (sp) {
        const c = stack[--sp];
        const nb = NB[c];
        for (let j = 0; j < nb.length; j++) {
          const n = nb[j];
          const v = cells[n];
          if (v === 0) {
            if (libs === 0) {
              lib1 = n;
              libs = 1;
            } else if (n !== lib1) libs = 2;
          } else if (v === them && seen[n] !== st) {
            seen[n] = st;
            stack[sp++] = n;
          }
        }
      }
      if (libs === 1 && !out.includes(lib1)) out.push(lib1);
    }
    return out;
  }

  /** Is `idx` legal for the side to move? (Cheap: no board copy.) */
  isLegal(idx: number): boolean {
    if (this.cells[idx] !== 0 || idx === this.ko) return false;
    const nb = NB[idx];
    for (let j = 0; j < nb.length; j++) if (this.cells[nb[j]] === 0) return true;
    const r = this.play(idx);
    if (r) this.undo();
    return r !== 0;
  }

  hasLegalMove(): boolean {
    for (let i = 0; i < CELLS; i++) if (this.cells[i] === 0 && this.isLegal(i)) return true;
    return false;
  }

  /** Play for the side to move. 0 = illegal (board unchanged), 1 = played, 2 = played and made five. */
  play(idx: number): PlayResult {
    const cells = this.cells;
    if (idx < 0 || idx >= CELLS || cells[idx] !== 0 || idx === this.ko) return 0;
    const me = this.toMove;
    const them = me === 1 ? 2 : 1;
    const undo: Undo = { idx, captured: [], ko: this.ko, h1: this.h1, h2: this.h2, h3: this.h3 };
    this.put(idx, me);
    const nb = NB[idx];
    for (let j = 0; j < nb.length; j++) {
      const n = nb[j];
      if (cells[n] === them && this.liberties(n, 1) === 0) this.removeGroup(n, undo.captured);
    }
    let five = false;
    const own = this.count[me];
    const ws = CELL_WINDOWS[idx];
    for (let j = 0; j < ws.length; j++) {
      if (own[ws[j]] === 5) {
        five = true;
        break;
      }
    }
    if (!five && undo.captured.length === 0 && this.liberties(idx, 1) === 0) {
      this.take(idx);
      this.h1 = undo.h1;
      this.h2 = undo.h2;
      this.h3 = undo.h3;
      return 0; // suicide
    }
    let ko = -1;
    if (undo.captured.length === 1 && !five) {
      const c = undo.captured[0];
      let lone = true;
      let libs = 0;
      let libAt = -1;
      for (let j = 0; j < nb.length; j++) {
        const v = cells[nb[j]];
        if (v === me) {
          lone = false;
          break;
        }
        if (v === 0) {
          libs++;
          libAt = nb[j];
        }
      }
      if (lone && libs === 1 && libAt === c) ko = c;
    }
    this.setKo(ko);
    this.toMove = them;
    this.hashSide();
    this.undos.push(undo);
    return five ? 2 : 1;
  }

  undo(): void {
    const u = this.undos.pop();
    if (!u) throw new Error('nothing to undo');
    const mover = this.toMove === 1 ? 2 : 1;
    const them = this.toMove;
    this.take(u.idx);
    for (const c of u.captured) this.put(c, them);
    this.toMove = mover;
    this.ko = u.ko;
    this.h1 = u.h1;
    this.h2 = u.h2;
    this.h3 = u.h3;
  }

  /** Stones captured by the last move. */
  lastCaptured(): readonly number[] {
    return this.undos[this.undos.length - 1]?.captured ?? [];
  }

  /**
   * Shape value of `i` for `color`: over every window through `i` free of
   * opposing stones, 4^(own stones in it). Move ordering only.
   */
  potential(i: number, color: number): number {
    const own = this.count[color];
    const opp = this.count[color === 1 ? 2 : 1];
    const ws = CELL_WINDOWS[i];
    let total = 0;
    for (let j = 0; j < ws.length; j++) {
      const w = ws[j];
      if (opp[w] === 0 && own[w]) total += 1 << (2 * own[w]);
    }
    return total;
  }

  /** Is there a window through `i` with no opposing stone and at least `min` stones of `color`? */
  hasWindow(i: number, color: number, min: number): boolean {
    const own = this.count[color];
    const opp = this.count[color === 1 ? 2 : 1];
    const ws = CELL_WINDOWS[i];
    for (let j = 0; j < ws.length; j++) {
      const w = ws[j];
      if (opp[w] === 0 && own[w] >= min) return true;
    }
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* Search                                                              */
/* ------------------------------------------------------------------ */

interface TTEntry {
  check: number;
  /** Smallest k known to win (Infinity = none known). */
  win: number;
  /** Largest k known not to win (0 = none known). */
  loss: number;
  /** The move that won, tried first next time. */
  move: number;
}

export interface SolverOptions {
  /** Abort with SearchLimit after this many nodes (default 20 million). */
  maxNodes?: number;
  /**
   * Transposition entries kept (default 3 million, a few hundred MB). The
   * table is a cache: when full it is emptied and the search goes on, so a
   * deep search ends in SearchLimit rather than running out of memory.
   */
  maxEntries?: number;
}

/**
 * Exhaustive forced-five search on a SolverBoard. Methods leave the board
 * as they found it.
 *
 *   const s = new Solver(SolverBoard.fromPosition(pos));
 *   s.win(3)   // side to move forces five within 3 of its own moves
 */
export class Solver {
  readonly b: SolverBoard;
  nodes = 0;
  readonly maxNodes: number;
  readonly maxEntries: number;
  private readonly tt = new Map<number, TTEntry>();
  /** Defender refutations that worked recently, per board depth. */
  private readonly killers: number[][] = [];

  constructor(board: SolverBoard, opts: SolverOptions = {}) {
    this.b = board;
    this.maxNodes = opts.maxNodes ?? 20_000_000;
    this.maxEntries = opts.maxEntries ?? 3_000_000;
  }

  /** Transposition entries held now (at most maxEntries). */
  get entries(): number {
    return this.tt.size;
  }

  private key(): number {
    return (this.b.h1 >>> 0) * 2097152 + (this.b.h2 >>> 11);
  }

  /** Can the side to move force five within `k` of its own moves? */
  win(k: number): boolean {
    if (++this.nodes > this.maxNodes) throw new SearchLimit();
    const b = this.b;
    const me = b.toMove;
    if (b.hasFivePoint(me, true)) return true;
    if (k <= 1) return false;

    const key = this.key();
    const check = b.h3;
    let e = this.tt.get(key);
    if (e && e.check !== check) e = undefined;
    if (e) {
      if (k >= e.win) return true;
      if (k <= e.loss) return false;
    }

    let winning = -1;
    for (const m of this.attackMoves(k, e?.move ?? -1)) {
      const r = b.play(m);
      if (r === 0) continue;
      const ok = r === 2 || this.loses(k - 1);
      b.undo();
      if (ok) {
        winning = m;
        break;
      }
    }

    const entry = e ?? { check, win: Infinity, loss: 0, move: -1 };
    if (winning >= 0) {
      entry.win = Math.min(entry.win, k);
      entry.move = winning;
    } else entry.loss = Math.max(entry.loss, k);
    if (!e && this.tt.size >= this.maxEntries) this.tt.clear();
    this.tt.set(key, entry);
    return winning >= 0;
  }

  /**
   * The side to move is the defender: does every move lose, i.e. does the
   * opponent force five within `k` of its moves whatever we play?
   */
  loses(k: number): boolean {
    if (++this.nodes > this.maxNodes) throw new SearchLimit();
    const b = this.b;
    const me = b.toMove;
    const att = me === 1 ? 2 : 1;
    if (b.hasFivePoint(me, true)) return false; // we make five first
    const threats = b.fivePoints(att, false);
    if (!threats.length && k <= 1) return false; // rule 1: no five next move

    let anyLegal = false;
    const tried = new Set<number>();
    const tryMove = (d: number): boolean | null => {
      if (tried.has(d)) return null;
      tried.add(d);
      const r = b.play(d);
      if (r === 0) return null;
      anyLegal = true;
      const lost = this.win(k);
      b.undo();
      return lost;
    };

    if (threats.length) {
      for (const d of this.blockMoves(threats)) {
        if (tryMove(d) === false) {
          this.addKiller(d);
          return false;
        }
      }
      // Rule 2: every other move loses at once. No legal move at all is a draw.
      return anyLegal || b.hasLegalMove();
    }

    // Unforced: recent refutations first, then everything by shape.
    const killers = this.killers[b.depth];
    if (killers) {
      for (let j = killers.length - 1; j >= 0; j--) {
        if (tryMove(killers[j]) === false) {
          this.addKiller(killers[j]);
          return false;
        }
      }
    }
    for (const d of this.ordered(att)) {
      if (tryMove(d) === false) {
        this.addKiller(d);
        return false;
      }
    }
    return anyLegal;
  }

  /** Moves for the side to move that may win within k (k ≥ 2), `first` first. Exhaustive under the rules above. */
  attackMoves(k: number, first = -1): number[] {
    const b = this.b;
    const me = b.toMove;
    const them = me === 1 ? 2 : 1;
    const threats = b.fivePoints(them, false);
    let moves: number[];
    if (threats.length) moves = this.blockMoves(threats);
    else if (k === 2) {
      // Rule 3: the move must create a five point.
      moves = b.capturingPoints(me);
      for (let i = 0; i < CELLS; i++) {
        if (b.cells[i] === 0 && !moves.includes(i) && b.hasWindow(i, me, 3)) moves.push(i);
      }
    } else moves = this.ordered(me);
    if (first >= 0) {
      const at = moves.indexOf(first);
      if (at > 0) {
        moves.splice(at, 1);
        moves.unshift(first);
      }
    }
    return moves;
  }

  /** Answers to five points: occupy one, or capture. */
  private blockMoves(threats: number[]): number[] {
    const out = threats.slice();
    for (const c of this.b.capturingPoints(this.b.toMove)) if (!out.includes(c)) out.push(c);
    return out;
  }

  private addKiller(move: number): void {
    const d = this.b.depth;
    const list = (this.killers[d] ??= []);
    const at = list.indexOf(move);
    if (at >= 0) list.splice(at, 1);
    list.push(move);
    if (list.length > 4) list.shift();
  }

  /** Every empty point, best shape first: the attacker's (`focus`) shape counts double. */
  private ordered(focus: number): number[] {
    const b = this.b;
    const other = focus === 1 ? 2 : 1;
    const pts: number[] = [];
    const score: number[] = [];
    for (let i = 0; i < CELLS; i++) {
      if (b.cells[i] !== 0) continue;
      pts.push(i);
      score[i] = b.potential(i, focus) * 2 + b.potential(i, other);
    }
    pts.sort((x, y) => score[y] - score[x] || x - y);
    return pts;
  }

  /** Smallest k ≤ maxK with win(k), or null. */
  winIn(maxK: number): number | null {
    for (let k = 1; k <= maxK; k++) if (this.win(k)) return k;
    return null;
  }
}
