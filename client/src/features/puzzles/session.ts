/**
 * Solving one puzzle: a small pure state machine the view drives.
 *
 *   let s = startPuzzle(puzzle);
 *   const r = tryMove(s, idx);        // the player's move: illegal | wrong | correct | solved
 *   s = r.state;
 *   if (s.phase === 'reply') s = opponentReply(s);   // after a short pause
 *   s = revealNext(s);                // "Show solution": one move at a time
 *
 * Every move goes through the rules engine. A win puzzle's last move accepts
 * any five; every other move must be the stored one (the generator proved it
 * is the only one that wins in time). Pure module: no React, no DOM.
 */
import {
  fromCoord,
  ILLEGAL_MESSAGES,
  illegalReason,
  opposite,
  play,
  replay,
  toCoord,
  winningPoints,
  type Color,
  type Position,
} from '@gir/shared';
import type { Puzzle } from './types';

export type Phase =
  /** The player's turn. */
  | 'playing'
  /** The player's move was right; the opponent answers next. */
  | 'reply'
  /** "Show solution" is playing the line out. */
  | 'reveal'
  | 'solved'
  /** Over without being solved (the solution was shown). */
  | 'failed';

export interface PuzzleState {
  puzzle: Puzzle;
  /** The colour the player plays. */
  solver: Color;
  /** Position before the opponent's last move (the page animates that move in). */
  before: Position;
  /** The puzzle position. */
  start: Position;
  position: Position;
  /** Index into puzzle.line of the next move. */
  step: number;
  phase: Phase;
  mistakes: number;
  /** The last wrong try, shown with a cross. */
  wrong: { idx: number; message: string } | null;
  /** Stones removed by the last move, for the fade-out. */
  fading: { idx: number; stone: 1 | 2 }[];
}

export type MoveVerdict = 'illegal' | 'wrong' | 'correct' | 'solved';

const NAME: Record<Color, string> = { black: 'Black', white: 'White' };

export function lineIndices(p: Puzzle, size: number): number[] {
  return p.line.map((c) => {
    const i = fromCoord(c, size);
    if (i === null) throw new Error(`Bad move ${c} in puzzle ${p.id}`);
    return i;
  });
}

export function startPuzzle(p: Puzzle): PuzzleState {
  const { positions, error } = replay(p.moves);
  if (error) throw new Error(`Puzzle ${p.id} does not replay (move ${error.ply + 1}).`);
  const start = positions[positions.length - 1];
  const before = positions[Math.max(0, positions.length - 2)];
  return { puzzle: p, solver: start.toMove, before, start, position: start, step: 0, phase: 'playing', mistakes: 0, wrong: null, fading: [] };
}

/** "Black to play and win in 3" / "White to play: stop Black's attack". */
export function promptText(p: Puzzle, solver: Color): string {
  if (p.kind === 'defend') return `${NAME[solver]} to play: stop ${NAME[opposite(solver)]}’s attack`;
  return `${NAME[solver]} to play and win in ${p.winIn}`;
}

/** Moves the player still has to make (including the current one). */
export function movesLeft(s: PuzzleState): number {
  return Math.ceil((s.puzzle.line.length - s.step) / 2);
}

function advance(s: PuzzleState, idx: number): PuzzleState {
  const r = play(s.position, idx);
  if (!r.ok) throw new Error('advance() expects a legal move');
  const fading = r.captured.map((c) => ({ idx: c, stone: s.position.board[c] as 1 | 2 }));
  return { ...s, position: r.position, step: s.step + 1, wrong: null, fading };
}

/** Why a wrong move fails, as far as a quick look can tell. */
function wrongMessage(s: PuzzleState, idx: number): string {
  const after = play(s.position, idx);
  const opp = opposite(s.solver);
  if (after.ok && !after.position.outcome) {
    const fives = winningPoints(after.position, opp);
    if (fives.length) return `Then ${NAME[opp]} makes five at ${toCoord(fives[0], s.position.size)}.`;
  }
  if (s.puzzle.kind === 'defend') return `${NAME[opp]} still wins after that.`;
  const left = movesLeft(s);
  if (left === 1) return 'That doesn’t make five.';
  return left === s.puzzle.winIn ? `That doesn’t win in ${left}.` : `That doesn’t win in the ${left} moves left.`;
}

export function tryMove(s: PuzzleState, idx: number): { state: PuzzleState; verdict: MoveVerdict; message?: string } {
  if (s.phase !== 'playing') return { state: s, verdict: 'illegal', message: 'Wait for your turn.' };
  const reason = illegalReason(s.position, idx);
  if (reason) return { state: s, verdict: 'illegal', message: ILLEGAL_MESSAGES[reason] };

  const line = lineIndices(s.puzzle, s.position.size);
  const last = s.step === line.length - 1;
  const r = play(s.position, idx);
  const fives = r.ok && r.position.outcome?.winner === s.solver;
  // Any five wins, at any step; otherwise the stored move is the only right one.
  const correct = fives || idx === line[s.step];
  if (!correct) {
    const message = wrongMessage(s, idx);
    return { state: { ...s, mistakes: s.mistakes + 1, wrong: { idx, message } }, verdict: 'wrong', message };
  }
  const next = advance(s, idx);
  if (fives || last) return { state: { ...next, phase: 'solved' }, verdict: 'solved' };
  return { state: { ...next, phase: 'reply' }, verdict: 'correct' };
}

/** The opponent's stored answer. */
export function opponentReply(s: PuzzleState): PuzzleState {
  if (s.phase !== 'reply') return s;
  const line = lineIndices(s.puzzle, s.position.size);
  return { ...advance(s, line[s.step]), phase: 'playing' };
}

/** Start or continue "Show solution": play the next move of the line, whoever's it is. */
export function revealNext(s: PuzzleState): PuzzleState {
  if (s.phase === 'solved' || s.phase === 'failed') return s;
  const line = lineIndices(s.puzzle, s.position.size);
  if (s.step >= line.length) return { ...s, phase: 'failed' };
  const next = advance(s, line[s.step]);
  return { ...next, phase: next.step >= line.length ? 'failed' : 'reveal' };
}

export function isOver(s: PuzzleState): boolean {
  return s.phase === 'solved' || s.phase === 'failed';
}

/** How the attempt went, for the rating and the streak. */
export type Outcome = 'clean' | 'mistakes' | 'revealed';

export function outcomeOf(s: PuzzleState): Outcome | null {
  if (s.phase === 'solved') return s.mistakes ? 'mistakes' : 'clean';
  if (s.phase === 'failed') return 'revealed';
  return null;
}

/** Link to the analysis board: the puzzle position, with the moves played so far as the line to step through. */
export function analysisLink(s: PuzzleState): string {
  const played = s.puzzle.line.slice(0, s.step);
  const moves = [...s.puzzle.moves, ...played];
  const q = `moves=${moves.join(',')}${played.length ? `&ply=${s.puzzle.moves.length}` : ''}`;
  return `/analysis?${q}`;
}
