/**
 * Pure helpers for the game page — no React, no DOM. Replay caching, move-list
 * rows, clock arithmetic, countdown wording, titles and keyboard navigation.
 * Unit-tested in logic.test.ts.
 */
import {
  BOARD_SIZE,
  formatClock,
  fromCoord,
  initialPosition,
  opposite,
  play,
  type ChatMessage,
  type ClockState,
  type Color,
  type ConfirmMoves,
  type GameSummary,
  type GameView,
  type Position,
  type PublicUser,
  type TimeControl,
} from '@gir/shared';
import { formatCountdown, resultSentence } from '../../lib/format';

/* ------------------------------------------------------------------ */
/* Replay                                                              */
/* ------------------------------------------------------------------ */

export interface ReplayState {
  /** The moves the positions were built from (a private copy). */
  moves: readonly string[];
  /** positions[0] = empty board, positions[n] = after n moves. */
  positions: readonly Position[];
  /** Index of the first move that could not be replayed, or null. */
  error: number | null;
}

/**
 * Positions for `moves`, reusing `prev` as far as the two move lists agree.
 * Growing the list by one move costs one `play()`; a takeback is a slice.
 * Returns `prev` itself when nothing changed, so memoised consumers stay stable.
 */
export function extendReplay(prev: ReplayState | null, moves: readonly string[], size: number = BOARD_SIZE): ReplayState {
  const usable = prev !== null && prev.error === null && prev.positions[0]?.size === size;
  let keep = 0;
  if (usable) {
    const max = Math.min(prev.moves.length, moves.length);
    while (keep < max && prev.moves[keep] === moves[keep]) keep++;
    if (keep === prev.moves.length && keep === moves.length) return prev;
  }
  const positions: Position[] = usable ? prev.positions.slice(0, keep + 1) : [initialPosition(size)];
  for (let i = keep; i < moves.length; i++) {
    const idx = fromCoord(moves[i], size);
    const r = idx === null ? null : play(positions[positions.length - 1], idx);
    if (!r || !r.ok) return { moves: moves.slice(), positions, error: i };
    positions.push(r.position);
  }
  return { moves: moves.slice(), positions, error: null };
}

/** Stones removed by the move that produced `cur` (for the fade-out animation). */
export function fadingStones(prev: Position | undefined, cur: Position): { idx: number; stone: 1 | 2 }[] {
  if (!prev || cur.lastCaptured.length === 0) return [];
  const out: { idx: number; stone: 1 | 2 }[] = [];
  for (const idx of cur.lastCaptured) {
    const s = prev.board[idx];
    if (s === 1 || s === 2) out.push({ idx, stone: s });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Move list                                                           */
/* ------------------------------------------------------------------ */

export interface MoveCell {
  /** Position index after this move (1-based ply). */
  ply: number;
  coord: string;
  /** Stones this move captured. */
  captured: number;
}

export interface MoveRow {
  number: number;
  black: MoveCell;
  white: MoveCell | null;
}

/** Numbered pairs: "1. G7 H8". Capture counts come from the replayed positions. */
export function moveRows(moves: readonly string[], positions: readonly Position[]): MoveRow[] {
  const cell = (i: number): MoveCell => ({ ply: i + 1, coord: moves[i], captured: positions[i + 1]?.lastCaptured.length ?? 0 });
  const rows: MoveRow[] = [];
  for (let i = 0; i < moves.length; i += 2) {
    rows.push({ number: i / 2 + 1, black: cell(i), white: i + 1 < moves.length ? cell(i + 1) : null });
  }
  return rows;
}

/**
 * Keyboard history navigation. Returns the ply to show, or undefined when the
 * key is not a navigation key. ←/→ step, Home/↑ first, End/↓ last.
 */
export function navTarget(key: string, shown: number, latest: number): number | undefined {
  switch (key) {
    case 'ArrowLeft':
      return Math.max(0, shown - 1);
    case 'ArrowRight':
      return Math.min(latest, shown + 1);
    case 'Home':
    case 'ArrowUp':
      return 0;
    case 'End':
    case 'ArrowDown':
      return latest;
    default:
      return undefined;
  }
}

/* ------------------------------------------------------------------ */
/* Players                                                             */
/* ------------------------------------------------------------------ */

export const colorName = (c: Color): string => (c === 'black' ? 'Black' : 'White');

export const displayName = (u: PublicUser): string => (u.isGuest ? 'Anonymous' : u.username);

/** The viewer's color in this game, or null for spectators. */
export function playerColor(view: Pick<GameView, 'black' | 'white'>, userId: string | null | undefined): Color | null {
  if (!userId) return null;
  if (view.black.user.id === userId) return 'black';
  if (view.white.user.id === userId) return 'white';
  return null;
}

/** "+12", "−8", "±0" (typographic minus). */
export function ratingDiffLabel(diff: number): string {
  if (diff > 0) return `+${diff}`;
  if (diff < 0) return `−${-diff}`;
  return '±0';
}

export type PersonalOutcome = 'win' | 'loss' | 'draw' | 'aborted';

export function personalOutcome(view: Pick<GameView, 'status' | 'winner'>, me: Color | null): PersonalOutcome | null {
  if (!me || view.status === 'active') return null;
  if (view.status === 'aborted') return 'aborted';
  if (!view.winner) return 'draw';
  return view.winner === me ? 'win' : 'loss';
}

/** The sound for a game's end: 'win' or 'lose' for its players, 'end' for a draw, an aborted game or spectators. */
export function endSound(outcome: PersonalOutcome | null): 'win' | 'lose' | 'end' {
  if (outcome === 'win') return 'win';
  if (outcome === 'loss') return 'lose';
  return 'end';
}

/**
 * The sentence under the result headline. The headline of an aborted game
 * already says "Game aborted", so the sentence explains it instead.
 */
export function resultDetail(view: Pick<GameView, 'status' | 'winner' | 'endReason'>, outcome: PersonalOutcome | null): string {
  if (outcome === 'aborted') return 'No result: the game ended before both players had moved.';
  return resultSentence(view);
}

/* ------------------------------------------------------------------ */
/* Time                                                                */
/* ------------------------------------------------------------------ */

/** Milliseconds left on `color`'s clock at server time `now`. */
export function clockRemaining(clock: ClockState, color: Color, now: number): number {
  const base = clock[color];
  const spent = clock.running === color ? Math.max(0, now - clock.at) : 0;
  return Math.max(0, base - spent);
}

/** Delay until the clock display next changes (seconds above 10 s, tenths below). */
export function msUntilNextTick(remaining: number): number {
  if (remaining <= 0) return Infinity;
  const step = remaining < 10_000 ? 100 : 1000;
  const rest = remaining % step;
  return Math.max(16, (rest === 0 ? step : rest) + 2);
}

export function needsConfirmation(pref: ConfirmMoves, tc: TimeControl): boolean {
  return pref === 'always' || (pref === 'correspondence' && tc.kind === 'correspondence');
}

const unit = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Two-unit countdown ("2 days 4 hours"); lives in lib/format so lists use the same wording. */
export { formatCountdown };

/** Clock-box wording for a correspondence deadline: "2d 4h", "5h 12m", "12:34". */
export function compactCountdown(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(s / 86_400);
  const h = Math.floor((s % 86_400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return formatClock(ms);
}

/** "You have 24 s to make your first move" / "Waiting for White's first move — 18 s". */
export function firstMoveText(mine: boolean, color: Color, ms: number): string {
  const secs = Math.max(0, Math.ceil(ms / 1000));
  return mine ? `You have ${secs} s to make your first move` : `Waiting for ${colorName(color)}'s first move — ${secs} s`;
}

/* ------------------------------------------------------------------ */
/* Misc                                                                */
/* ------------------------------------------------------------------ */

/** Browser tab title. */
export function documentTitle(view: Pick<GameView, 'black' | 'white' | 'status' | 'toMove'> | null, me: Color | null): string {
  if (!view) return 'Game · Go in Row';
  if (me && view.status === 'active' && view.toMove === me) {
    return `Your turn · vs ${displayName(view[opposite(me)].user)} · Go in Row`;
  }
  return `${displayName(view.white.user)} vs ${displayName(view.black.user)} · Go in Row`;
}

/** First active game (other than `excludeId`) where it is `userId`'s turn. */
export function nextGameAwaiting(games: readonly GameSummary[], userId: string, excludeId: string): string | null {
  for (const g of games) {
    if (g.id === excludeId || g.status !== 'active') continue;
    if (g[g.toMove].user.id === userId) return g.id;
  }
  return null;
}

/** Union of two chat lists by id, in chronological order. */
export function mergeChat(a: readonly ChatMessage[], b: readonly ChatMessage[]): ChatMessage[] {
  if (b.length === 0) return a as ChatMessage[];
  const byId = new Map<string, ChatMessage>();
  for (const m of a) byId.set(m.id, m);
  let added = false;
  for (const m of b) {
    if (!byId.has(m.id)) added = true;
    byId.set(m.id, m);
  }
  if (!added && a.length === byId.size) return a as ChatMessage[];
  return [...byId.values()].sort((x, y) => Date.parse(x.at) - Date.parse(y.at));
}

/** Screen-reader sentence for a move: "Black K10, captures 2 stones". */
export function moveAnnouncement(pos: Position, coord: string): string {
  const mover = colorName(opposite(pos.toMove));
  const n = pos.lastCaptured.length;
  let s = `${mover} ${coord}`;
  if (n > 0) s += `, captures ${unit(n, 'stone')}`;
  if (pos.outcome?.reason === 'five') s += ', five in a row';
  return s;
}
