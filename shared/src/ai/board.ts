/**
 * FastBoard — the AI's mutable board.
 *
 * Mirrors the rules of shared/src/engine.ts exactly (captures, suicide
 * illegal unless it completes five, simple ko, five-or-more wins) but is
 * built for search speed: typed arrays, incremental make/unmake with capture
 * undo, a 2×32-bit Zobrist hash (stones, side to move, ko point, capture
 * counts) and incrementally maintained line shapes (see patterns.ts) with
 * per-colour cell values, so evaluation and threat queries are cheap.
 *
 * Stones: 0 empty, 1 black, 2 white. Index = y·size + x, as in the engine.
 * The parity test (board.test.ts) checks it against the engine move by move.
 */
import { stoneOf, type Position } from '../engine';
import * as patterns from './patterns';
import { seededRandom } from './random';

// Module-local copies: transpilers that turn imports into property getters
// (tsx, vitest) would otherwise slow the hot loops down several times.
const { slotOf } = patterns;
const COMBO_VALUE: Int32Array = patterns.COMBO_VALUE;
const COMBO_THREAT: Int32Array = patterns.COMBO_THREAT;
const SHAPE_BY_KEY: readonly Uint8Array[] = patterns.SHAPE_BY_KEY;
const FOUR = 6;
const OPEN4 = 7;
const FIVE = 8;
if (FOUR !== patterns.FOUR || OPEN4 !== patterns.OPEN4 || FIVE !== patterns.FIVE) throw new Error('shape levels out of sync');

/** Direction steps: horizontal, vertical, diagonal, anti-diagonal. */
const DIRS: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [0, 1],
  [1, 1],
  [1, -1],
];

/** Longest supported search path (plies) including extensions and quiescence. */
export const MAX_STACK = 512;

/** Precomputed per-size geometry and Zobrist keys (shared by all boards of a size). */
interface Geometry {
  size: number;
  n: number;
  /** 4 orthogonal neighbours per cell, −1 when off board. */
  nb4: Int32Array;
  /** For cell q: entries updStart[q]..updStart[q+1] of cells whose keys see q. */
  updStart: Int32Array;
  /** dir·n + p for each affected (cell p, direction) pair. */
  updIdx: Int32Array;
  updCell: Int32Array;
  updShift: Uint8Array;
  /** 9^direction for each entry (combo-index weight of that direction). */
  updPow: Uint16Array;
  /** For cell q: cells within Chebyshev distance 2 (nearStart[q]..nearStart[q+1]). */
  nearStart: Int32Array;
  nearCells: Int32Array;
  /** Pattern keys of the empty board (off-board slots marked as walls). */
  emptyKeys: Uint16Array;
  zStoneLo: Int32Array;
  zStoneHi: Int32Array;
  zKoLo: Int32Array;
  zKoHi: Int32Array;
  zCapLo: Int32Array;
  zCapHi: Int32Array;
  zSideLo: number;
  zSideHi: number;
}

const geometries = new Map<number, Geometry>();

function geometry(size: number): Geometry {
  let g = geometries.get(size);
  if (g) return g;
  const n = size * size;
  const onBoard = (x: number, y: number) => x >= 0 && y >= 0 && x < size && y < size;

  const nb4 = new Int32Array(n * 4).fill(-1);
  for (let i = 0; i < n; i++) {
    const x = i % size;
    const y = (i - x) / size;
    if (y > 0) nb4[i * 4] = i - size;
    if (y < size - 1) nb4[i * 4 + 1] = i + size;
    if (x > 0) nb4[i * 4 + 2] = i - 1;
    if (x < size - 1) nb4[i * 4 + 3] = i + 1;
  }

  const updStart = new Int32Array(n + 1);
  const idx: number[] = [];
  const cell: number[] = [];
  const shift: number[] = [];
  const pow: number[] = [];
  const emptyKeys = new Uint16Array(4 * n);
  for (let q = 0; q < n; q++) {
    updStart[q] = idx.length;
    const qx = q % size;
    const qy = (q - qx) / size;
    for (let d = 0; d < 4; d++) {
      const [dx, dy] = DIRS[d];
      for (let k = -4; k <= 4; k++) {
        if (k === 0) continue;
        // cell p sees q at offset k  ⇔  q = p + k·dir  ⇔  p = q − k·dir
        const px = qx - k * dx;
        const py = qy - k * dy;
        if (!onBoard(px, py)) continue;
        idx.push(d * n + py * size + px);
        cell.push(py * size + px);
        shift.push(2 * slotOf(k));
        pow.push(9 ** d);
      }
      // walls in q's own key
      for (let k = -4; k <= 4; k++) {
        if (k === 0) continue;
        if (!onBoard(qx + k * dx, qy + k * dy)) emptyKeys[d * n + q] |= 3 << (2 * slotOf(k));
      }
    }
  }
  updStart[n] = idx.length;

  const nearStart = new Int32Array(n + 1);
  const near: number[] = [];
  for (let q = 0; q < n; q++) {
    nearStart[q] = near.length;
    const qx = q % size;
    const qy = (q - qx) / size;
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        if ((dx || dy) && onBoard(qx + dx, qy + dy)) near.push((qy + dy) * size + qx + dx);
      }
    }
  }
  nearStart[n] = near.length;

  // Fixed seed: hashes must be identical across workers and sessions.
  const rnd = seededRandom(0x60a1 + size * 7919);
  const r32 = () => (rnd() * 4294967296) | 0;
  const fill = (len: number) => {
    const a = new Int32Array(len);
    for (let i = 0; i < len; i++) a[i] = r32();
    return a;
  };
  g = {
    size,
    n,
    nb4,
    updStart,
    updIdx: Int32Array.from(idx),
    updCell: Int32Array.from(cell),
    updShift: Uint8Array.from(shift),
    updPow: Uint16Array.from(pow),
    nearStart,
    nearCells: Int32Array.from(near),
    emptyKeys,
    zStoneLo: fill(2 * n),
    zStoneHi: fill(2 * n),
    zKoLo: fill(n),
    zKoHi: fill(n),
    zCapLo: fill(2 * 64),
    zCapHi: fill(2 * 64),
    zSideLo: r32(),
    zSideHi: r32(),
  };
  geometries.set(size, g);
  return g;
}

/** A group with exactly one liberty, found by `scanAtari()`. */
export interface AtariInfo {
  count: number;
  color: Int32Array;
  liberty: Int32Array;
  start: Int32Array;
  size: Int32Array;
  /** Stones of all atari groups, group i at start[i]..start[i]+size[i]. */
  stones: Int32Array;
}

export class FastBoard {
  readonly size: number;
  readonly n: number;
  private readonly g: Geometry;

  /** 0 empty, 1 black, 2 white. */
  readonly cells: Uint8Array;
  /** Number of stones within Chebyshev distance 2 of each cell. */
  readonly near: Uint8Array;
  /** Pattern key per (direction, cell): index d·n + p. */
  readonly keys: Uint16Array;
  /**
   * Shape level per (colour, direction, cell): index (c−1)·4n + d·n + p.
   * Shapes, combo indices and values are maintained for EMPTY cells only
   * (recomputed from the keys when a cell is vacated).
   */
  readonly shapes: Uint8Array;
  /** COMBO table index per (colour, cell): index (c−1)·n + p. */
  private readonly combo: Uint16Array;
  /** Combined cell value per (colour, cell): index (c−1)·n + p. */
  readonly val: Int32Array;
  /** Threat part of `val` (see COMBO_THREAT), same indexing. */
  readonly valT: Int32Array;
  /** Sum of `val` over empty cells, per colour (index 1, 2). */
  readonly sum = new Int32Array(3);
  /** Sum of `valT` over empty cells, per colour. */
  readonly sumT = new Int32Array(3);
  /** Count of (empty cell, direction) pairs where the colour would make five. */
  readonly fives = new Int32Array(3);
  /** Count of (empty cell, direction) pairs where the colour would make a four. */
  readonly fours = new Int32Array(3);
  /**
   * Count of (empty cell, direction) pairs where the colour would make a
   * straight four (two winning points) — i.e. it has an open three.
   */
  readonly straights = new Int32Array(3);
  /** Stones captured BY each colour (index 1, 2). */
  readonly caps = new Int32Array(3);

  toMove = 1;
  /** Ko point for the side to move, or −1. */
  ko = -1;
  ply = 0;
  stones = 0;
  hashLo = 0;
  hashHi = 0;
  /** True when the last move made five (the mover won). */
  lastWin = false;

  // undo stack
  private top = 0;
  private readonly uMove = new Int32Array(MAX_STACK);
  private readonly uKo = new Int32Array(MAX_STACK);
  private readonly uCapStart = new Int32Array(MAX_STACK);
  private readonly uHashLo = new Int32Array(MAX_STACK);
  private readonly uHashHi = new Int32Array(MAX_STACK);
  private readonly uWin = new Uint8Array(MAX_STACK);
  private capStack: Int32Array;
  private capTop = 0;

  // flood-fill scratch
  private readonly mark: Int32Array;
  private readonly libMark: Int32Array;
  private markGen = 0;
  private readonly stack: Int32Array;
  private readonly group: Int32Array;

  /** Fresh flood-fill generation (resets the mark arrays long before int32 overflow). */
  private nextGen(): number {
    if (this.markGen > 0x3fffffff) {
      this.mark.fill(0);
      this.markGen = 0;
    }
    return ++this.markGen;
  }

  private libGen = 0;
  private nextLibGen(): number {
    if (this.libGen > 0x3fffffff) {
      this.libMark.fill(0);
      this.libGen = 0;
    }
    return ++this.libGen;
  }

  /** Scratch result of `scanAtari()` (overwritten by each call). */
  readonly atari: AtariInfo;

  constructor(size: number) {
    if (!Number.isInteger(size) || size < 5 || size > 19) throw new Error(`Unsupported board size ${size}`);
    this.size = size;
    this.n = size * size;
    this.g = geometry(size);
    const n = this.n;
    this.cells = new Uint8Array(n);
    this.near = new Uint8Array(n);
    this.keys = this.g.emptyKeys.slice();
    this.shapes = new Uint8Array(8 * n);
    this.combo = new Uint16Array(2 * n);
    this.val = new Int32Array(2 * n);
    this.valT = new Int32Array(2 * n);
    this.capStack = new Int32Array(4 * n + 256);
    this.mark = new Int32Array(n);
    this.libMark = new Int32Array(n);
    this.stack = new Int32Array(n);
    this.group = new Int32Array(n);
    this.atari = {
      count: 0,
      color: new Int32Array(n),
      liberty: new Int32Array(n),
      start: new Int32Array(n),
      size: new Int32Array(n),
      stones: new Int32Array(n),
    };
    for (let p = 0; p < n; p++) {
      this.refreshCell(p);
      for (let c = 1; c <= 2; c++) {
        this.sum[c] += this.val[(c - 1) * n + p];
        this.sumT[c] += this.valT[(c - 1) * n + p];
      }
    }
  }

  /** Board for an engine position (stones, side to move, ko, capture counts). */
  static fromPosition(pos: Position): FastBoard {
    const b = new FastBoard(pos.size);
    for (let i = 0; i < b.n; i++) {
      const s = pos.board[i];
      if (s) b.setCell(i, s);
    }
    b.toMove = stoneOf(pos.toMove);
    if (b.toMove === 2) {
      b.hashLo ^= b.g.zSideLo;
      b.hashHi ^= b.g.zSideHi;
    }
    if (pos.ko !== null && pos.ko >= 0 && pos.ko < b.n) {
      b.ko = pos.ko;
      b.hashLo ^= b.g.zKoLo[pos.ko];
      b.hashHi ^= b.g.zKoHi[pos.ko];
    }
    b.setCaptureCount(1, pos.captures.black);
    b.setCaptureCount(2, pos.captures.white);
    b.ply = pos.ply;
    return b;
  }

  private setCaptureCount(c: number, count: number): void {
    const g = this.g;
    const o = (c - 1) * 64;
    this.hashLo ^= g.zCapLo[o + Math.min(this.caps[c], 63)] ^ g.zCapLo[o + Math.min(count, 63)];
    this.hashHi ^= g.zCapHi[o + Math.min(this.caps[c], 63)] ^ g.zCapHi[o + Math.min(count, 63)];
    this.caps[c] = count;
  }

  /** Recompute shapes, combo indices and values of cell q from its keys. */
  private refreshCell(q: number): void {
    const n = this.n;
    const keys = this.keys;
    const shapes = this.shapes;
    const blackTable = SHAPE_BY_KEY[1];
    const whiteTable = SHAPE_BY_KEY[2];
    let cb = 0;
    let cw = 0;
    for (let d = 0, pw = 1; d < 4; d++, pw *= 9) {
      const key = keys[d * n + q];
      const sb = blackTable[key];
      const sw = whiteTable[key];
      shapes[d * n + q] = sb;
      shapes[4 * n + d * n + q] = sw;
      cb += sb * pw;
      cw += sw * pw;
    }
    this.combo[q] = cb;
    this.combo[n + q] = cw;
    this.val[q] = COMBO_VALUE[cb];
    this.valT[q] = COMBO_THREAT[cb];
    this.val[n + q] = COMBO_VALUE[cw];
    this.valT[n + q] = COMBO_THREAT[cw];
  }

  /**
   * Value of point p for colour c as if a c stone were placed there — also
   * for occupied points (what the stone there is worth to the lines through it).
   */
  pointValue(c: number, p: number): number {
    const n = this.n;
    if (this.cells[p] === 0) return this.val[(c - 1) * n + p];
    const t = SHAPE_BY_KEY[c];
    const k = this.keys;
    return COMBO_VALUE[t[k[p]] + 9 * t[k[n + p]] + 81 * t[k[2 * n + p]] + 729 * t[k[3 * n + p]]];
  }

  /** Put stone `v` (0 = remove) on cell q, updating every incremental structure. */
  private setCell(q: number, v: number): void {
    const cells = this.cells;
    const old = cells[q];
    if (old === v) return;
    const n = this.n;
    const g = this.g;
    const val = this.val;
    const valT = this.valT;
    const sum = this.sum;
    const sumT = this.sumT;
    if (old === 0) {
      sum[1] -= val[q];
      sum[2] -= val[n + q];
      sumT[1] -= valT[q];
      sumT[2] -= valT[n + q];
      this.flagCell(q, -1);
      for (let i = g.nearStart[q], e = g.nearStart[q + 1]; i < e; i++) this.near[g.nearCells[i]]++;
      this.stones++;
    }
    cells[q] = v;
    const x = old ^ v;
    const keys = this.keys;
    const shapes = this.shapes;
    const combo = this.combo;
    const fives = this.fives;
    const fours = this.fours;
    const straights = this.straights;
    const blackTable = SHAPE_BY_KEY[1];
    const whiteTable = SHAPE_BY_KEY[2];
    const updIdx = g.updIdx;
    const updCell = g.updCell;
    const updShift = g.updShift;
    const updPow = g.updPow;
    const off2 = 4 * n;
    for (let i = g.updStart[q], e = g.updStart[q + 1]; i < e; i++) {
      const ki = updIdx[i];
      const key = keys[ki] ^ (x << updShift[i]);
      keys[ki] = key;
      const p = updCell[i];
      if (cells[p] !== 0) continue;
      let ns = blackTable[key];
      let os = shapes[ki];
      if (ns !== os) {
        shapes[ki] = ns;
        // FOUR (6) < OPEN4 (7) < FIVE (8) are the top levels.
        if (os >= FOUR) {
          if (os === FIVE) fives[1]--;
          else {
            fours[1]--;
            if (os === OPEN4) straights[1]--;
          }
        }
        if (ns >= FOUR) {
          if (ns === FIVE) fives[1]++;
          else {
            fours[1]++;
            if (ns === OPEN4) straights[1]++;
          }
        }
        const ci = combo[p] + (ns - os) * updPow[i];
        combo[p] = ci;
        const nv = COMBO_VALUE[ci];
        const nt = COMBO_THREAT[ci];
        sum[1] += nv - val[p];
        sumT[1] += nt - valT[p];
        val[p] = nv;
        valT[p] = nt;
      }
      ns = whiteTable[key];
      os = shapes[off2 + ki];
      if (ns !== os) {
        shapes[off2 + ki] = ns;
        if (os >= FOUR) {
          if (os === FIVE) fives[2]--;
          else {
            fours[2]--;
            if (os === OPEN4) straights[2]--;
          }
        }
        if (ns >= FOUR) {
          if (ns === FIVE) fives[2]++;
          else {
            fours[2]++;
            if (ns === OPEN4) straights[2]++;
          }
        }
        const wp = n + p;
        const ci = combo[wp] + (ns - os) * updPow[i];
        combo[wp] = ci;
        const nv = COMBO_VALUE[ci];
        const nt = COMBO_THREAT[ci];
        sum[2] += nv - val[wp];
        sumT[2] += nt - valT[wp];
        val[wp] = nv;
        valT[wp] = nt;
      }
    }
    if (v === 0) {
      this.refreshCell(q);
      sum[1] += val[q];
      sum[2] += val[n + q];
      sumT[1] += valT[q];
      sumT[2] += valT[n + q];
      this.flagCell(q, 1);
      for (let i = g.nearStart[q], e = g.nearStart[q + 1]; i < e; i++) this.near[g.nearCells[i]]--;
      this.stones--;
    }
    const zi = ((old || v) - 1) * n + q;
    this.hashLo ^= g.zStoneLo[zi];
    this.hashHi ^= g.zStoneHi[zi];
  }

  /** Add (sign 1) or remove (sign −1) the five/four flags of cell q. */
  private flagCell(q: number, sign: number): void {
    const n = this.n;
    for (let c = 1; c <= 2; c++) {
      const base = (c - 1) * 4 * n + q;
      for (let d = 0; d < 4; d++) {
        const s = this.shapes[base + d * n];
        if (s === FIVE) this.fives[c] += sign;
        else if (s >= FOUR) {
          this.fours[c] += sign;
          if (s === OPEN4) this.straights[c] += sign;
        }
      }
    }
  }

  /** Strongest single-direction shape colour c would make at empty cell p. */
  maxShape(c: number, p: number): number {
    const n = this.n;
    const b = (c - 1) * 4 * n + p;
    const s = this.shapes;
    let m = s[b];
    if (s[b + n] > m) m = s[b + n];
    if (s[b + 2 * n] > m) m = s[b + 2 * n];
    if (s[b + 3 * n] > m) m = s[b + 3 * n];
    return m;
  }

  /** Would a stone of colour c on empty cell p complete five? */
  isFiveAt(c: number, p: number): boolean {
    return this.maxShape(c, p) === FIVE;
  }

  /** Empty cells where colour c completes five now. Returns the count written to `out`. */
  fivePoints(c: number, out: Int32Array, offset = 0): number {
    if (this.fives[c] === 0) return 0;
    let k = 0;
    for (let p = 0; p < this.n; p++) {
      if (this.cells[p] === 0 && this.isFiveAt(c, p)) out[offset + k++] = p;
    }
    return k;
  }

  /** Empty cells where colour c makes a four (or straight four). Returns the count. */
  fourPoints(c: number, out: Int32Array, offset = 0): number {
    if (this.fours[c] === 0) return 0;
    let k = 0;
    for (let p = 0; p < this.n; p++) {
      if (this.cells[p] !== 0) continue;
      const m = this.maxShape(c, p);
      if (m === FOUR || m === OPEN4) out[offset + k++] = p;
    }
    return k;
  }

  /**
   * Play `m` for the side to move. Returns false (board unchanged) when the
   * move is illegal: occupied, ko, or suicide that does not complete five.
   */
  make(m: number): boolean {
    const cells = this.cells;
    if (m < 0 || m >= this.n || cells[m] !== 0 || m === this.ko) return false;
    const me = this.toMove;
    const opp = 3 - me;
    const g = this.g;
    const nb4 = g.nb4;
    const five = this.isFiveAt(me, m);
    const t = this.top;
    if (t >= MAX_STACK) throw new Error('FastBoard stack overflow');
    const hashLo = this.hashLo;
    const hashHi = this.hashHi;

    this.setCell(m, me);

    // Remove opponent groups left without liberties.
    const capStart = this.capTop;
    if (capStart + this.n > this.capStack.length) {
      const grown = new Int32Array(this.capStack.length * 2);
      grown.set(this.capStack);
      this.capStack = grown;
    }
    const mark = this.mark;
    const stack = this.stack;
    const gen = this.nextGen();
    for (let k = 0; k < 4; k++) {
      const start = nb4[m * 4 + k];
      if (start < 0 || cells[start] !== opp || mark[start] === gen) continue;
      let sp = 0;
      let count = 0;
      let hasLib = false;
      stack[sp++] = start;
      mark[start] = gen;
      while (sp) {
        const s = stack[--sp];
        this.group[count++] = s;
        for (let j = s * 4, e = j + 4; j < e; j++) {
          const t2 = nb4[j];
          if (t2 < 0) continue;
          const ct = cells[t2];
          if (ct === 0) hasLib = true;
          else if (ct === opp && mark[t2] !== gen) {
            mark[t2] = gen;
            stack[sp++] = t2;
          }
        }
      }
      if (!hasLib) for (let i = 0; i < count; i++) this.capStack[this.capTop++] = this.group[i];
    }
    const nCap = this.capTop - capStart;
    for (let i = capStart; i < this.capTop; i++) this.setCell(this.capStack[i], 0);

    if (nCap === 0 && !five && !this.hasLiberty(m)) {
      this.setCell(m, 0);
      this.hashLo = hashLo;
      this.hashHi = hashHi;
      return false;
    }

    // Simple ko: a lone stone that captured one stone and has that point as its only liberty.
    let newKo = -1;
    if (nCap === 1 && !five) {
      const captured = this.capStack[capStart];
      let lone = true;
      let libs = 0;
      let libAt = -1;
      for (let j = m * 4, e = j + 4; j < e; j++) {
        const t2 = nb4[j];
        if (t2 < 0) continue;
        if (cells[t2] === me) lone = false;
        else if (cells[t2] === 0) {
          libs++;
          libAt = t2;
        }
      }
      if (lone && libs === 1 && libAt === captured) newKo = captured;
    }

    this.uMove[t] = m;
    this.uKo[t] = this.ko;
    this.uCapStart[t] = capStart;
    this.uHashLo[t] = hashLo;
    this.uHashHi[t] = hashHi;
    this.uWin[t] = this.lastWin ? 1 : 0;
    this.top = t + 1;

    if (nCap) this.setCaptureCount(me, this.caps[me] + nCap);
    if (this.ko >= 0) {
      this.hashLo ^= g.zKoLo[this.ko];
      this.hashHi ^= g.zKoHi[this.ko];
    }
    if (newKo >= 0) {
      this.hashLo ^= g.zKoLo[newKo];
      this.hashHi ^= g.zKoHi[newKo];
    }
    this.hashLo ^= g.zSideLo;
    this.hashHi ^= g.zSideHi;
    this.ko = newKo;
    this.toMove = opp;
    this.ply++;
    this.lastWin = five;
    return true;
  }

  /** Undo the last `make`. */
  unmake(): void {
    const t = --this.top;
    if (t < 0) throw new Error('FastBoard: nothing to undo');
    const m = this.uMove[t];
    const capStart = this.uCapStart[t];
    const mover = 3 - this.toMove;
    const opp = this.toMove;
    const nCap = this.capTop - capStart;
    for (let i = this.capTop - 1; i >= capStart; i--) this.setCell(this.capStack[i], opp);
    this.capTop = capStart;
    this.setCell(m, 0);
    this.caps[mover] -= nCap;
    this.ko = this.uKo[t];
    this.toMove = mover;
    this.ply--;
    this.lastWin = this.uWin[t] === 1;
    this.hashLo = this.uHashLo[t];
    this.hashHi = this.uHashHi[t];
  }

  /** Number of moves made on this board since it was created (undo depth). */
  get depth(): number {
    return this.top;
  }

  /** The move made `back` plies ago (1 = last move), or −1. */
  recentMove(back = 1): number {
    const i = this.top - back;
    return i >= 0 ? this.uMove[i] : -1;
  }

  /** Stones removed by the last move. */
  lastCapturedCount(): number {
    return this.top > 0 ? this.capTop - this.uCapStart[this.top - 1] : 0;
  }

  /** Does the group containing stone `start` have at least one liberty? */
  hasLiberty(start: number): boolean {
    const cells = this.cells;
    const nb4 = this.g.nb4;
    const color = cells[start];
    const mark = this.mark;
    const stack = this.stack;
    const gen = this.nextGen();
    let sp = 0;
    stack[sp++] = start;
    mark[start] = gen;
    while (sp) {
      const s = stack[--sp];
      for (let j = s * 4, e = j + 4; j < e; j++) {
        const t = nb4[j];
        if (t < 0) continue;
        const ct = cells[t];
        if (ct === 0) return true;
        if (ct === color && mark[t] !== gen) {
          mark[t] = gen;
          stack[sp++] = t;
        }
      }
    }
    return false;
  }

  /** Is `m` legal for the side to move? (Makes and unmakes the move.) */
  isLegal(m: number): boolean {
    if (!this.make(m)) return false;
    this.unmake();
    return true;
  }

  /** Does the side to move have any legal move? */
  hasLegalMove(): boolean {
    const nb4 = this.g.nb4;
    for (let p = 0; p < this.n; p++) {
      if (this.cells[p] !== 0 || p === this.ko) continue;
      for (let j = p * 4, e = j + 4; j < e; j++) if (nb4[j] >= 0 && this.cells[nb4[j]] === 0) return true;
      if (this.isLegal(p)) return true;
    }
    return false;
  }

  /** Orthogonal neighbours of p (4 entries, −1 when off board) as a flat array view. */
  get neighbors(): Int32Array {
    return this.g.nb4;
  }

  /** Find every group with exactly one liberty. Results go to `this.atari`. */
  scanAtari(): AtariInfo {
    const a = this.atari;
    const cells = this.cells;
    const nb4 = this.g.nb4;
    const mark = this.mark;
    const libMark = this.libMark;
    const stack = this.stack;
    const gen = this.nextGen();
    let count = 0;
    let top = 0;
    for (let p = 0; p < this.n; p++) {
      const color = cells[p];
      if (color === 0 || mark[p] === gen) continue;
      const lgen = this.nextLibGen();
      let libs = 0;
      let lib = -1;
      let size = 0;
      let sp = 0;
      stack[sp++] = p;
      mark[p] = gen;
      while (sp) {
        const s = stack[--sp];
        a.stones[top + size++] = s;
        for (let j = s * 4, e = j + 4; j < e; j++) {
          const t = nb4[j];
          if (t < 0) continue;
          const ct = cells[t];
          if (ct === 0) {
            if (libMark[t] !== lgen) {
              libMark[t] = lgen;
              libs++;
              lib = t;
            }
          } else if (ct === color && mark[t] !== gen) {
            mark[t] = gen;
            stack[sp++] = t;
          }
        }
      }
      if (libs === 1) {
        a.color[count] = color;
        a.liberty[count] = lib;
        a.start[count] = top;
        a.size[count] = size;
        count++;
        top += size;
      }
    }
    a.count = count;
    return a;
  }

  /** Recompute everything from scratch and compare (tests / debugging). Returns problems found. */
  verify(): string[] {
    const fresh = new FastBoard(this.size);
    for (let i = 0; i < this.n; i++) if (this.cells[i]) fresh.setCell(i, this.cells[i]);
    const problems: string[] = [];
    for (let i = 0; i < this.keys.length; i++) if (fresh.keys[i] !== this.keys[i]) problems.push(`key ${i}`);
    for (let p = 0; p < this.n; p++) {
      if (this.cells[p] !== 0) continue;
      for (let i = p; i < this.shapes.length; i += this.n) if (fresh.shapes[i] !== this.shapes[i]) problems.push(`shape ${i}`);
      for (let i = p; i < this.val.length; i += this.n) {
        if (fresh.val[i] !== this.val[i] || fresh.valT[i] !== this.valT[i] || fresh.combo[i] !== this.combo[i]) problems.push(`val ${i}`);
      }
    }
    for (let i = 0; i < this.n; i++) if (fresh.near[i] !== this.near[i]) problems.push(`near ${i}`);
    for (let c = 1; c <= 2; c++) {
      if (fresh.sum[c] !== this.sum[c] || fresh.sumT[c] !== this.sumT[c]) problems.push(`sum ${c}`);
      if (fresh.fives[c] !== this.fives[c]) problems.push(`fives ${c}`);
      if (fresh.fours[c] !== this.fours[c]) problems.push(`fours ${c}`);
      if (fresh.straights[c] !== this.straights[c]) problems.push(`straights ${c}`);
    }
    if (fresh.stones !== this.stones) problems.push('stones');
    // hash: rebuild stones part + meta
    let lo = fresh.hashLo;
    let hi = fresh.hashHi;
    const g = this.g;
    if (this.toMove === 2) {
      lo ^= g.zSideLo;
      hi ^= g.zSideHi;
    }
    if (this.ko >= 0) {
      lo ^= g.zKoLo[this.ko];
      hi ^= g.zKoHi[this.ko];
    }
    for (let c = 1; c <= 2; c++) {
      lo ^= g.zCapLo[(c - 1) * 64] ^ g.zCapLo[(c - 1) * 64 + Math.min(this.caps[c], 63)];
      hi ^= g.zCapHi[(c - 1) * 64] ^ g.zCapHi[(c - 1) * 64 + Math.min(this.caps[c], 63)];
    }
    if (lo !== this.hashLo || hi !== this.hashHi) problems.push('hash');
    return problems;
  }
}
