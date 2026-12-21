/**
 * Turning a position into a verified puzzle, or rejecting it.
 *
 * Win puzzles ("Black to play and win in 3"):
 *  - the side to move forces five in N moves and not fewer (exact solver);
 *  - the first move is the only legal move that forces five within N: every
 *    other legal move is refuted by the solver, not just the engine's top
 *    candidates; the same holds at each later move of the solver except the
 *    last, where any five counts;
 *  - each defender reply in the stored line resists longest (proved by the
 *    solver); among equally long defences the engine's choice is taken;
 *  - a win in 1 is kept only when it needs a rule to see (the five is a
 *    suicide point, or the move captures) and it is the only five.
 *
 * Defend puzzles ("White to play: stop Black's attack"):
 *  - the opponent, if it were to move, would force five within 3;
 *  - the side to move has no forced five of its own within the horizon;
 *  - after every legal move but one the solver proves a forced five within
 *    4 moves; after that one move (the save) the solver proves there is no
 *    forced five within SAVE_DEPTH (6) moves, and a 4-second engine search
 *    finds none at any depth (defenceHolds). A save that only delays the
 *    loss is no save: when in doubt (search limit, engine sees a win), the
 *    position is dropped.
 */
import { play, type Position } from '@gir/shared';
import { analyze, forcedWinIn } from '@gir/shared/ai';
import { CELLS, SearchLimit, Solver, SolverBoard } from './solver';

export type Theme = 'capture' | 'fiveBeatsSuicide' | 'doubleThreat' | 'quietMove' | 'defend' | 'counterThreat' | 'blockIsSuicide';

export interface VerifiedPuzzle {
  kind: 'win' | 'defend';
  /** Win puzzles: moves to five. Defend puzzles: how fast the opponent's threat wins. */
  winIn: number;
  /** Board indices from the puzzle position: solver, reply, solver, … (defend: just the saving move). */
  line: number[];
  themes: Theme[];
  nodes: number;
}

export type Verdict = { ok: true; puzzle: VerifiedPuzzle } | { ok: false; reason: string };

/** Deterministic engine preference (no time limit decides anything). */
export function engineOrder(pos: Position): number[] {
  const a = analyze(pos, { timeMs: 120_000, maxDepth: 4, multiPv: 6 });
  const out: number[] = [];
  for (const c of a.candidates) if (!out.includes(c.move)) out.push(c.move);
  if (a.best !== null && !out.includes(a.best)) out.unshift(a.best);
  return out;
}

/** Legal moves of the side to move that force five within `r` (r ≥ 1). Stops after `limit` found. */
function winningMoves(s: Solver, r: number, limit = Infinity): number[] {
  const b = s.b;
  if (r === 1) return b.fivePoints(b.toMove, true);
  const out: number[] = [];
  for (let m = 0; m < CELLS; m++) {
    if (b.cells[m] !== 0) continue;
    const res = b.play(m);
    if (res === 0) continue;
    const ok = res === 2 || s.loses(r - 1);
    b.undo();
    if (ok) {
      out.push(m);
      if (out.length >= limit) break;
    }
  }
  return out;
}

/** Smallest k ≤ max with win(k) for the side to move (null if none). */
function fastestWin(s: Solver, max: number): number | null {
  return s.winIn(max);
}

interface LineResult {
  line: number[];
  themes: Set<Theme>;
}

/**
 * From an attacker node needing exactly `r` more moves, extend the line with
 * unique attacker moves and longest-resisting defender replies.
 */
function buildLine(s: Solver, pos: Position, r: number, firstMove: number | null): LineResult | null {
  const b = s.b;
  const att = b.toMove;
  if (r === 1) {
    const fives = b.fivePoints(att, true);
    if (!fives.length) return null;
    // Any five counts here. A theme only applies if every five shows it.
    let allSuicide = true;
    let allCapture = true;
    for (const f of fives) {
      b.play(f);
      if (b.lastCaptured().length) allSuicide = false;
      else {
        allCapture = false;
        if (b.liberties(f, 1) > 0) allSuicide = false;
      }
      b.undo();
    }
    const themes = new Set<Theme>();
    if (allSuicide) themes.add('fiveBeatsSuicide');
    if (allCapture && firstMove === -1) themes.add('capture');
    return { line: [fives[0]], themes };
  }
  const winners = firstMove !== null ? [firstMove] : winningMoves(s, r, 2);
  if (winners.length !== 1) return null;
  const m = winners[0];
  const themes = new Set<Theme>();
  if (b.play(m) === 0) return null;
  if (b.lastCaptured().length) themes.add('capture');
  const threats = b.fivePoints(att, false);
  if (threats.length >= 2) themes.add('doubleThreat');
  if (threats.length === 0) themes.add('quietMove');
  const after = play(pos, m);
  if (!after.ok) throw new Error('solver and engine disagree on legality');
  const defPos = after.position;

  // Defender replies and how long each holds out (attacker moves still needed).
  const candidates: number[] = [];
  if (threats.length) {
    for (const t of threats) candidates.push(t);
    for (const c of b.capturingPoints(b.toMove)) if (!candidates.includes(c)) candidates.push(c);
    if (threats.some((t) => !b.isLegal(t))) themes.add('blockIsSuicide');
  } else {
    for (let i = 0; i < CELLS; i++) if (b.cells[i] === 0) candidates.push(i);
  }
  let bestResist = 0;
  const resist = new Map<number, number>();
  if (threats.length && !candidates.some((d) => b.isLegal(d))) {
    // No block is legal (every one is suicide) and nothing captures: whatever
    // the defender does, the attacker makes five next move.
    if (r !== 2) {
      b.undo();
      return null;
    }
    const pref = engineOrder(defPos).filter((d) => b.isLegal(d));
    const d = pref[0] ?? [...Array(CELLS).keys()].find((i) => b.isLegal(i));
    if (d === undefined) {
      b.undo();
      return null; // no legal move: a draw, not a win
    }
    b.play(d);
    const next = play(defPos, d);
    if (!next.ok) throw new Error('solver and engine disagree on legality');
    const rest = buildLine(s, next.position, 1, null);
    b.undo();
    b.undo();
    if (!rest) return null;
    for (const t of rest.themes) themes.add(t);
    return { line: [m, d, ...rest.line], themes };
  }
  for (const d of candidates) {
    if (b.play(d) === 0) continue;
    const k = fastestWin(s, r - 1);
    b.undo();
    if (k === null) {
      // The attacker no longer wins in time: the move was not a win after all.
      b.undo();
      return null;
    }
    resist.set(d, k);
    if (k > bestResist) bestResist = k;
  }
  if (bestResist !== r - 1) {
    // Every defence loses faster: then the position was won faster than r.
    b.undo();
    return null;
  }
  const best = [...resist].filter(([, k]) => k === bestResist).map(([d]) => d);
  const pref = engineOrder(defPos);
  best.sort((x, y) => rank(pref, x) - rank(pref, y) || (threats.includes(y) ? 1 : 0) - (threats.includes(x) ? 1 : 0) || x - y);

  // Take the engine's favourite best defence for which the rest of the line is unique.
  for (const d of best.slice(0, 4)) {
    b.play(d);
    const next = play(defPos, d);
    if (!next.ok) throw new Error('solver and engine disagree on legality');
    const rest = buildLine(s, next.position, r - 1, null);
    b.undo();
    if (rest) {
      b.undo();
      for (const t of rest.themes) themes.add(t);
      return { line: [m, d, ...rest.line], themes };
    }
  }
  b.undo();
  return null;
}

function rank(order: number[], m: number): number {
  const i = order.indexOf(m);
  return i < 0 ? order.length : i;
}

export interface VerifyOptions {
  maxWinIn?: number;
  maxNodes?: number;
}

export function verifyWin(pos: Position, opts: VerifyOptions = {}): Verdict {
  const maxN = opts.maxWinIn ?? 4;
  const b = SolverBoard.fromPosition(pos);
  const s = new Solver(b, { maxNodes: opts.maxNodes ?? 6_000_000 });
  const n = s.winIn(maxN);
  if (n === null) return { ok: false, reason: 'no forced five' };
  if (n === 1) {
    const fives = b.fivePoints(b.toMove, true);
    if (fives.length !== 1) return { ok: false, reason: 'several fives' };
    const built = buildLine(s, pos, 1, -1)!;
    if (!built.themes.has('fiveBeatsSuicide') && !built.themes.has('capture')) return { ok: false, reason: 'plain win in 1' };
    return { ok: true, puzzle: { kind: 'win', winIn: 1, line: built.line, themes: [...built.themes], nodes: s.nodes } };
  }
  const winners = winningMoves(s, n, 2);
  if (winners.length !== 1) return { ok: false, reason: `win in ${n}: ${winners.length} first moves win` };
  const built = buildLine(s, pos, n, winners[0]);
  if (!built) return { ok: false, reason: `win in ${n}: no unique line` };
  return { ok: true, puzzle: { kind: 'win', winIn: n, line: built.line, themes: [...built.themes].sort(), nodes: s.nodes } };
}

/** How far the solver proves that a save really saves (attacker moves). */
export const SAVE_DEPTH = 6;
/** The engine's look after the save: time-limited, no depth cap (it reaches 7–12 plies). */
export const SAVE_ENGINE_MS = 4000;

/**
 * After a save, with the attacker to move: null if the attacker has no
 * forced five within SAVE_DEPTH (proved by the solver) and the engine finds
 * none either; otherwise why the save doesn't count.
 */
export function defenceHolds(after: Position, opts: { maxNodes?: number; engineMs?: number } = {}): string | null {
  const s = new Solver(SolverBoard.fromPosition(after), { maxNodes: opts.maxNodes ?? 40_000_000 });
  try {
    for (let k = 1; k <= SAVE_DEPTH; k++) if (s.win(k)) return 'the save only delays the loss';
  } catch (e) {
    if (e instanceof SearchLimit) return 'the save is unproven (search limit)';
    throw e;
  }
  const a = analyze(after, { timeMs: opts.engineMs ?? SAVE_ENGINE_MS, multiPv: 1 });
  const fw = forcedWinIn(a.score);
  if (fw !== null && fw > 0) return 'engine still wins after the defence';
  return null;
}

export function verifyDefend(pos: Position, opts: { horizon?: number; maxNodes?: number; saveNodes?: number } = {}): Verdict {
  const horizon = opts.horizon ?? 4;
  const maxNodes = opts.maxNodes ?? 6_000_000;
  const b = SolverBoard.fromPosition(pos);
  const me = b.toMove;
  if (b.hasFivePoint(me, true)) return { ok: false, reason: 'can win at once' };

  // The threat: what the opponent would do with a free move.
  const tb = b.clone();
  tb.passTurn();
  const threat = new Solver(tb, { maxNodes }).winIn(3);
  if (threat === null) return { ok: false, reason: 'no threat' };

  const s = new Solver(b, { maxNodes });
  if (s.winIn(horizon) !== null) return { ok: false, reason: 'side to move wins' };

  // After each of our moves the opponent is to move: does it force five within the horizon?
  const savers: number[] = [];
  for (let m = 0; m < CELLS; m++) {
    if (b.cells[m] !== 0) continue;
    if (b.play(m) === 0) continue;
    const lost = s.win(horizon);
    b.undo();
    if (!lost) {
      savers.push(m);
      if (savers.length > 1) return { ok: false, reason: 'several defences' };
    }
  }
  if (savers.length !== 1) return { ok: false, reason: 'nothing saves' };
  const save = savers[0];
  // Against a single five point, filling it is no puzzle; capturing the line is.
  if (threat === 1 && b.makesFive(save, me === 1 ? 2 : 1)) return { ok: false, reason: 'plain block' };
  const after = play(pos, save);
  if (!after.ok) throw new Error('solver and engine disagree on legality');
  // The save must hold well past the horizon, not just delay the five.
  const why = defenceHolds(after.position, { maxNodes: opts.saveNodes });
  if (why) return { ok: false, reason: why };

  const themes: Theme[] = ['defend'];
  b.play(save);
  if (b.lastCaptured().length) themes.push('capture');
  if (b.hasFivePoint(me, false)) themes.push('counterThreat');
  b.undo();
  return { ok: true, puzzle: { kind: 'defend', winIn: threat, line: [save], themes: themes.sort(), nodes: s.nodes } };
}
