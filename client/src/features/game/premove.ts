/**
 * Premoves (real-time games only), as on Lichess: while the opponent is to
 * move, a player picks their next point in advance. It is played the instant
 * the opponent's move arrives, if it is still legal there; otherwise it is
 * dropped with a short notice. Pure helpers, unit-tested in premove.test.ts;
 * GameScreen keeps the state and plays the move through useGame.submitMove.
 */
import { illegalReason, ILLEGAL_MESSAGES, toCoord, type Color, type GameStatus, type IllegalReason, type Position, type TimeControl } from '@gir/shared';

export interface Premove {
  idx: number;
  /** Number of displayed moves when it was set (the opponent was to move). */
  ply: number;
  /** The last of those moves, so a takeback followed by new moves is noticed too. */
  last: string | null;
}

/** What the game page knows when it decides about a premove. */
export interface PremoveContext {
  /** preferences.premoves */
  enabled: boolean;
  timeControl: TimeControl;
  status: GameStatus;
  /** The viewer's color, or null for spectators. */
  me: Color | null;
  /** Displayed moves: the server's, plus the viewer's own move while it is on its way. */
  moves: readonly string[];
  /** The position after `moves`. */
  live: Position;
  /** The player is looking at the latest position, not browsing earlier moves. */
  viewingLive: boolean;
}

/** A premove may stay set: a real-time game the viewer plays, still on, with the live position on screen. */
function premoveKept(c: PremoveContext): boolean {
  return c.enabled && c.timeControl.kind === 'realtime' && c.me !== null && c.status === 'active' && c.viewingLive && !c.live.outcome;
}

/** Can the viewer set a premove now (it is the opponent's turn)? */
export function canPremove(c: PremoveContext): boolean {
  return premoveKept(c) && c.live.toMove !== c.me;
}

/**
 * The premove after the player picked `idx`: picking the premove's own point
 * again cancels it, another empty point moves it there. Occupied points and
 * times when no premove can be set leave it as it was.
 */
export function pickPremove(current: Premove | null, idx: number, c: PremoveContext): Premove | null {
  if (!canPremove(c) || c.live.board[idx] !== 0) return current;
  if (current && current.idx === idx) return null;
  return { idx, ply: c.moves.length, last: c.moves[c.moves.length - 1] ?? null };
}

export type PremoveStep =
  /** Still the opponent's turn: keep it. */
  | { kind: 'wait' }
  /** Forget it without a word: game over, takeback, browsing, premoves switched off… */
  | { kind: 'drop' }
  /** The opponent moved and the point is legal: play it now. */
  | { kind: 'play'; coord: string }
  /** The opponent moved and the point is no longer legal. */
  | { kind: 'cancel'; coord: string; reason: IllegalReason };

const WAIT: PremoveStep = { kind: 'wait' };
const DROP: PremoveStep = { kind: 'drop' };

/** What to do with a premove now. Run it on every update of the game. */
export function premoveStep(p: Premove, c: PremoveContext): PremoveStep {
  if (!premoveKept(c)) return DROP;
  const n = c.moves.length;
  // Fewer moves (a takeback, my own move refused) or other moves than when it was set.
  if (n < p.ply || (p.ply > 0 && c.moves[p.ply - 1] !== p.last)) return DROP;
  if (n === p.ply) return c.live.toMove === c.me ? DROP : WAIT;
  // Exactly the opponent's reply is new, and it is my move. Anything else
  // (several moves, a move made from another tab) is not what was planned.
  if (n > p.ply + 1 || c.live.toMove !== c.me) return DROP;
  const coord = toCoord(p.idx, c.live.size);
  const reason = illegalReason(c.live, p.idx);
  return reason ? { kind: 'cancel', coord, reason } : { kind: 'play', coord };
}

/** The toast's second line when a premove could not be played. */
export function premoveCancelText(reason: IllegalReason): string {
  switch (reason) {
    case 'occupied':
      // The point was empty when the premove was set; only the opponent's stone was added since.
      return 'Your opponent played there.';
    case 'ko':
      return 'Ko: you cannot recapture there right away.';
    case 'suicide':
      return 'The stone would have no liberties there now.';
    default:
      return ILLEGAL_MESSAGES[reason];
  }
}
