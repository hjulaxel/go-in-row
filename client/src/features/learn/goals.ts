/**
 * Exercise goals for the interactive tutorial, checked with the real rules
 * engine: a move is played through `play()` and the resulting position is
 * tested against the exercise's goals. Wrong answers get an explanation
 * computed from the position (remaining liberties, open winning points, …).
 *
 * Pure module: no React, no DOM.
 */
import { groupAt, ILLEGAL_MESSAGES, opposite, play, winningPoints, type Color, type Position } from '@gir/shared';
import { listCoords, parseCoords } from './setup';

export type Goal =
  /** The move completes five (or more) in a row. */
  | { kind: 'five' }
  /** Every listed opponent stone is captured by the move. */
  | { kind: 'capture'; stones: string }
  /** The opponent group containing the listed stones is left with exactly one liberty. */
  | { kind: 'atari'; stones: string }
  /** The listed own stones end up with at least two liberties (safe from immediate capture). */
  | { kind: 'save'; stones: string }
  /** Afterwards the opponent has no point where they could make five. */
  | { kind: 'block' }
  /** Afterwards the mover has at least `count` points where they could make five. */
  | { kind: 'threat'; count: number };

export type Attempt =
  | { result: 'illegal'; message: string }
  | { result: 'wrong'; message: string; after: Position; captured: number[]; focus: number[] }
  | { result: 'solved'; after: Position; captured: number[]; wonOutright: boolean };

const NAME: Record<Color, string> = { black: 'Black', white: 'White' };

type Check = { ok: true } | { ok: false; message: string; focus: number[] };

function checkGoal(goal: Goal, before: Position, after: Position, captured: number[]): Check {
  const size = before.size;
  const mover = before.toMove;
  const opp = opposite(mover);

  switch (goal.kind) {
    case 'five':
      return after.outcome?.winner === mover
        ? { ok: true }
        : { ok: false, message: 'That doesn’t make five in a row.', focus: [] };

    case 'capture': {
      const targets = parseCoords(goal.stones, size);
      const left = targets.filter((t) => !captured.includes(t));
      if (left.length === 0) return { ok: true };
      const libs = new Set<number>();
      for (const t of left) for (const l of groupAt(after.board, size, t).liberties) libs.add(l);
      const libList = [...libs];
      const subject = `${NAME[opp]}’s ${left.length === 1 ? 'stone' : 'stones'} ${left.length === 1 ? 'still has' : 'still have'}`;
      const detail =
        libList.length === 1 ? `a liberty at ${listCoords(libList, size)}` : `${libList.length} liberties (${listCoords(libList, size)})`;
      return { ok: false, message: `Not captured: ${subject} ${detail}.`, focus: libList };
    }

    case 'atari': {
      const targets = parseCoords(goal.stones, size);
      if (targets.some((t) => after.board[t] === 0)) return { ok: true }; // captured outright: even better
      const libs = groupAt(after.board, size, targets[0]).liberties;
      if (libs.length === 1) return { ok: true };
      return {
        ok: false,
        message: `${NAME[opp]}’s group still has ${libs.length} liberties (${listCoords(libs, size)}). Leave it just one.`,
        focus: libs,
      };
    }

    case 'save': {
      const targets = parseCoords(goal.stones, size);
      const libs = groupAt(after.board, size, targets[0]).liberties;
      if (libs.length >= 2) return { ok: true };
      return {
        ok: false,
        message: `Your stones would still be in atari — ${NAME[opp]} captures them at ${listCoords(libs, size)}.`,
        focus: libs,
      };
    }

    case 'block': {
      const wins = winningPoints(after, opp);
      if (wins.length === 0) return { ok: true };
      return { ok: false, message: `${NAME[opp]} can still make five at ${listCoords(wins, size)}.`, focus: wins };
    }

    case 'threat': {
      const wins = winningPoints(after, mover);
      if (wins.length >= goal.count) return { ok: true };
      if (wins.length === 0) {
        return { ok: false, message: `That doesn’t threaten anything — ${NAME[mover]} has no point to make five next move.`, focus: [] };
      }
      return {
        ok: false,
        message: `That threatens five only at ${listCoords(wins, size)} — ${NAME[opp]} simply blocks there. Make ${goal.count} threats at once.`,
        focus: wins,
      };
    }
  }
}

/**
 * Play `move` for the side to move in `start` and judge it against `goals`
 * (all must hold). A move that wins outright always counts as solved.
 */
export function attempt(start: Position, move: number, goals: readonly Goal[]): Attempt {
  const r = play(start, move);
  if (!r.ok) return { result: 'illegal', message: ILLEGAL_MESSAGES[r.reason] };
  const after = r.position;
  const wonOutright = after.outcome?.winner === start.toMove;
  if (wonOutright) return { result: 'solved', after, captured: r.captured, wonOutright: true };
  for (const g of goals) {
    const c = checkGoal(g, start, after, r.captured);
    if (!c.ok) return { result: 'wrong', message: c.message, after, captured: r.captured, focus: c.focus };
  }
  return { result: 'solved', after, captured: r.captured, wonOutright: false };
}
