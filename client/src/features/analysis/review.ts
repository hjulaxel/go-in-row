/**
 * Game review: the engine looks at every position of a finished game and
 * points out the moves that decided it, like Lichess's computer analysis.
 * In this game the key moments are a missed forced five and a move that
 * let the opponent force one; other moves are marked by how much they cut
 * the mover's winning chances.
 *
 * Each position is searched twice (review.worker.ts): to the review depth,
 * for the best move and the evaluation before the next move, and one ply
 * shallower, for the evaluation after the move that led to it. The
 * shallower search of the position after a move looks exactly as far
 * ahead as the deeper search of the position before it, so the two scores
 * are comparable. (This engine's scores lean towards whoever is to move at
 * the end of a line, so scores of different depths swing from ply to ply.)
 *
 * Pure module: no React, no DOM, no workers.
 */
import { opposite, toCoord, type Color, type Position } from '@gir/shared';
import { forcedWinIn, MATE_BOUND, winChance, WIN_SCORE } from '@gir/shared/ai';

/* ------------------------------------------------------------------ */
/* Engine budget                                                       */
/* ------------------------------------------------------------------ */

/**
 * Depth of the deep search of each position (plies); the shallow one goes
 * one less. Depth caps rather than time make the result the same on fast
 * and slow devices; at 7 a 60-move game takes about 15 s on a fast laptop.
 */
export const REVIEW_DEPTH = 7;
/**
 * Time caps (ms) for the deep and the shallow search: a safety net for the
 * few positions (a few percent) that take long to reach their depth. The
 * engine starts no new iteration after 45% of its time, so these leave room
 * to finish the last one.
 */
export const REVIEW_TIME_MS = 1500;
export const REVIEW_SHALLOW_TIME_MS = 700;

/* ------------------------------------------------------------------ */
/* Evaluations                                                         */
/* ------------------------------------------------------------------ */

/** What the review worker found in one position. Scores are from the side to move's point of view. */
export interface PositionEval {
  /** Score of the deep search; null for the game's last position (no move follows it). */
  score: number | null;
  /** The engine's move in this position (deep search); null when there is none. */
  best: number | null;
  /** Score of the search one ply shallower; null for the first position. */
  shallow: number | null;
}

/** Evaluation of a finished position (five made, or no legal moves): no search needed. */
export function terminalEval(pos: Position): PositionEval | null {
  if (!pos.outcome) return null;
  const score = pos.outcome.winner ? -WIN_SCORE : 0;
  return { score, best: null, shallow: score };
}

const isWin = (s: number | null) => s !== null && s >= MATE_BOUND;
const isLoss = (s: number | null) => s !== null && s <= -MATE_BOUND;

/**
 * One number for a position, side to move's point of view: the mean of the
 * deep and the shallow score, which cancels most of the swing between plies.
 * A forced five found by either search wins over the mean.
 */
export function positionScore(e: PositionEval): number | null {
  const { score, shallow } = e;
  if (score === null) return shallow;
  if (shallow === null) return score;
  if (isWin(score) || isLoss(score)) return score;
  if (isWin(shallow) || isLoss(shallow)) return shallow;
  return (score + shallow) / 2;
}

/* ------------------------------------------------------------------ */
/* Classification                                                      */
/* ------------------------------------------------------------------ */

export type MoveKind = 'missedWin' | 'allowedFive' | 'blunder' | 'mistake' | 'inaccuracy';
export type Glyph = '??' | '?' | '?!';

export const MOVE_KINDS: readonly MoveKind[] = ['missedWin', 'allowedFive', 'blunder', 'mistake', 'inaccuracy'];

/**
 * Drops in the mover's winning chances (0…1, winChance) that make a move an
 * inaccuracy, a mistake or a blunder. Tuned on bot games of every level:
 * this engine's scores move by a few points from one good move to the next,
 * so these sit a little above Lichess's. On bot games about one move in
 * seven gets a mark at the strong levels, one in four at the weak ones.
 */
export const THRESHOLDS = { inaccuracy: 0.15, mistake: 0.25, blunder: 0.35 } as const;

/**
 * Each player's first move isn't judged: the engine has no opening
 * knowledge, and near the empty board its preferences between sensible
 * moves are noise.
 */
export const UNJUDGED_PLIES = 2;

export interface Judgement {
  kind: MoveKind;
  glyph: Glyph;
  /** The engine's move in the position before (null if it had none). */
  better: number | null;
  /** Scores from the mover's point of view: best play before, and after the move played. */
  before: number;
  after: number;
  /** Missed win: moves to five with `better`. Allowed five: moves the opponent now needs. Otherwise null. */
  fiveIn: number | null;
}

function glyphFor(drop: number): Glyph | null {
  if (drop >= THRESHOLDS.blunder) return '??';
  if (drop >= THRESHOLDS.mistake) return '?';
  if (drop >= THRESHOLDS.inaccuracy) return '?!';
  return null;
}

/** The reply to a move and the evaluation of the position after it: lets a delayed win count as no mistake. */
export interface NextMove {
  reply: number;
  eval: PositionEval;
}

/**
 * Judge `played`, made in the position evaluated by `before`, which led to
 * the position evaluated by `after`. Null when the move is fine (or the
 * evaluations are missing).
 *
 *  - missed win: the mover could force five and after the move can't. If the
 *    opponent's reply was the engine's choice and the mover can force five
 *    again after it, the move only delayed the win (the search after the move
 *    didn't reach far enough to see it): not marked;
 *  - allowed five: after the move the opponent can force five, and the mover
 *    wasn't already lost;
 *  - otherwise blunder / mistake / inaccuracy by the drop in the mover's
 *    winning chances (THRESHOLDS).
 *
 * Missed wins and allowed fives get the glyph of what they cost: "??" when
 * the game turned, "?!" when the mover was still far ahead (missed win) or
 * already far behind (allowed five). The engine's own move is never marked.
 */
export function classifyMove(before: PositionEval, after: PositionEval, played: number, next?: NextMove): Judgement | null {
  if (before.score === null || after.shallow === null) return null;
  if (played === before.best) return null;
  const bestBefore = before.score;
  // The opponent is to move after the move: flip the sign. The shallow search
  // of `after` looks as far ahead as the deep search of `before`.
  const afterScore = -after.shallow;
  // For forced fives trust whichever search found one.
  const moverWinsAfter = isLoss(after.shallow) || isLoss(after.score);
  const opponentWinsAfter = isWin(after.shallow) || isWin(after.score);
  const moverLostBefore = isLoss(before.score) || isLoss(before.shallow);
  const base = { better: before.best, before: bestBefore, after: afterScore };

  if (isWin(bestBefore) && !moverWinsAfter) {
    const winsAgain = next && next.reply === after.best && (isWin(next.eval.score) || isWin(next.eval.shallow));
    if (winsAgain) return null;
    const glyph = glyphFor(1 - winChance(afterScore)) ?? '?!';
    return { ...base, kind: 'missedWin', glyph, fiveIn: forcedWinIn(bestBefore) };
  }
  if (opponentWinsAfter && !moverLostBefore) {
    const theirs = isWin(after.shallow) ? after.shallow! : after.score!;
    const glyph = glyphFor(winChance(bestBefore)) ?? '?!';
    return { ...base, after: -theirs, kind: 'allowedFive', glyph, fiveIn: forcedWinIn(theirs) };
  }
  if (moverWinsAfter || moverLostBefore) return null;
  const glyph = glyphFor(winChance(bestBefore) - winChance(afterScore));
  if (!glyph) return null;
  return { ...base, kind: glyph === '??' ? 'blunder' : glyph === '?' ? 'mistake' : 'inaccuracy', glyph, fiveIn: null };
}

/* ------------------------------------------------------------------ */
/* A whole game                                                        */
/* ------------------------------------------------------------------ */

export interface ReviewedMove {
  /** 1-based: the move that led to position `ply`. */
  ply: number;
  color: Color;
  move: number;
  judgement: Judgement | null;
}

/** Who made the move that led to position `ply` (1-based) in a game that starts with `firstToMove`. */
export function moverOf(ply: number, firstToMove: Color = 'black'): Color {
  return ply % 2 === 1 ? firstToMove : opposite(firstToMove);
}

/**
 * Judgements for every move whose two positions are evaluated.
 * `positions[k]` is the position after `moves[k - 1]`; `evals` runs parallel to `positions`.
 */
export function reviewMoves(positions: readonly Position[], moves: readonly number[], evals: readonly (PositionEval | null)[]): ReviewedMove[] {
  const out: ReviewedMove[] = [];
  for (let ply = 1; ply <= moves.length && ply < positions.length; ply++) {
    const before = evals[ply - 1];
    const after = evals[ply];
    const nextEval = evals[ply + 1];
    const next = nextEval && ply < moves.length ? { reply: moves[ply], eval: nextEval } : undefined;
    out.push({
      ply,
      color: positions[ply - 1].toMove,
      move: moves[ply - 1],
      judgement: ply > UNJUDGED_PLIES && before && after ? classifyMove(before, after, moves[ply - 1], next) : null,
    });
  }
  return out;
}

export type KindCounts = Record<MoveKind, number>;
export type ReviewSummary = Record<Color, KindCounts>;

const zeroCounts = (): KindCounts => ({ missedWin: 0, allowedFive: 0, blunder: 0, mistake: 0, inaccuracy: 0 });

/** How many moves of each kind each player made. */
export function summarize(moves: readonly ReviewedMove[]): ReviewSummary {
  const out: ReviewSummary = { black: zeroCounts(), white: zeroCounts() };
  for (const m of moves) if (m.judgement) out[m.color][m.judgement.kind]++;
  return out;
}

/** The next move (by ply, wrapping around) after `fromPly` that `color` made of `kind`; null when there is none. */
export function nextOfKind(moves: readonly ReviewedMove[], color: Color, kind: MoveKind, fromPly: number): number | null {
  const hits = moves.filter((m) => m.color === color && m.judgement?.kind === kind).map((m) => m.ply);
  if (!hits.length) return null;
  return hits.find((p) => p > fromPly) ?? hits[0];
}

/**
 * Black's winning chances (0…1) at every position, for the graph; null
 * where the position isn't evaluated yet. Finished positions show the result.
 */
export function blackChances(positions: readonly Position[], evals: readonly (PositionEval | null)[]): (number | null)[] {
  return positions.map((pos, k) => {
    if (pos.outcome) return pos.outcome.winner === null ? 0.5 : pos.outcome.winner === 'black' ? 1 : 0;
    const e = evals[k];
    const s = e ? positionScore(e) : null;
    if (s === null) return null;
    const own = winChance(s);
    return pos.toMove === 'black' ? own : 1 - own;
  });
}

/* ------------------------------------------------------------------ */
/* Words                                                               */
/* ------------------------------------------------------------------ */

export const KIND_LABELS: Record<MoveKind, { one: string; many: string }> = {
  missedWin: { one: 'Missed win', many: 'Missed wins' },
  allowedFive: { one: 'Allowed five', many: 'Allowed five' },
  blunder: { one: 'Blunder', many: 'Blunders' },
  mistake: { one: 'Mistake', many: 'Mistakes' },
  inaccuracy: { one: 'Inaccuracy', many: 'Inaccuracies' },
};

const NAMES: Record<Color, string> = { black: 'Black', white: 'White' };
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** One or two short sentences about a judged move, e.g. "Better was H7: Black forces five in 3." */
export function adviceText(j: Judgement, mover: Color, size: number): string {
  const better = j.better === null ? null : toCoord(j.better, size);
  const opp = NAMES[opposite(mover)];
  if (j.kind === 'missedWin') {
    const how = j.fiveIn ? `${NAMES[mover]} forces five in ${plural(j.fiveIn, 'move')}` : `${NAMES[mover]} forces five`;
    return better ? `Better was ${better}: ${how}.` : `${how}.`;
  }
  if (j.kind === 'allowedFive') {
    const now = j.fiveIn ? `${opp} can now force five in ${plural(Math.abs(j.fiveIn), 'move')}.` : `${opp} can now force five.`;
    return better ? `${now} Better was ${better}.` : now;
  }
  return better ? `Better was ${better}.` : '';
}
