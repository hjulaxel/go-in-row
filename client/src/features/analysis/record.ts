/**
 * Getting positions in and out of the analysis board: share links
 * (/analysis?moves=G7,H8&ply=1), game records (formatRecord/parseRecord)
 * and hand-made setups.
 *
 * A setup position travels as extra URL params (black=, white=, turn=) or
 * record tags ([SetupBlack "C3,D4"] [SetupWhite "E5"] [SetupToMove "white"]).
 *
 * Pure module: no React, no DOM.
 */
import {
  BOARD_SIZE,
  formatRecord,
  fromCoord,
  hasLegalMove,
  initialPosition,
  parseRecord,
  play,
  positionFromSetup,
  toCoord,
  type Color,
  type Position,
} from '@gir/shared';
import { describeSetupProblem, setupProblems } from '../learn/setup';

/** Longest record / move list we accept (a 13×13 game can't get anywhere near this). */
const MAX_MOVES = 600;
const MAX_RECORD_CHARS = 100_000;

export interface AnalysisStart {
  /** Root position (empty board or a setup). */
  start: Position;
  /** Main line, as board indices. */
  moves: number[];
  /** Number of main-line moves to show initially; null = the end. */
  ply: number | null;
  tags: Record<string, string>;
  /** Something could not be loaded completely. */
  warning: string | null;
}

export interface SetupStones {
  black: number[];
  white: number[];
  toMove: Color;
}

/** The setup behind `root`, or null when it is the normal empty starting position. */
export function setupOf(root: Position): SetupStones | null {
  const black: number[] = [];
  const white: number[] = [];
  root.board.forEach((s, i) => {
    if (s === 1) black.push(i);
    else if (s === 2) white.push(i);
  });
  if (!black.length && !white.length && root.toMove === 'black') return null;
  return { black, white, toMove: root.toMove };
}

/** Root position for a setup; a side without legal moves gets a drawn (terminal) position. */
export function rootFromSetup(s: SetupStones, size = BOARD_SIZE): Position {
  const pos = positionFromSetup({ size, black: s.black, white: s.white, toMove: s.toMove });
  if (!hasLegalMove(pos)) return { ...pos, outcome: { winner: null, reason: 'noMoves', line: null } };
  return pos;
}

function splitList(v: string | null | undefined): string[] {
  return (v ?? '')
    .split(/[\s,;]+/)
    .map((t) => t.trim())
    .filter(Boolean);
}

/** Coordinates → indices; reports the first invalid token. */
function toIndices(tokens: string[], size: number): { idx: number[]; bad: string | null } {
  const idx: number[] = [];
  let bad: string | null = null;
  for (const t of tokens.slice(0, MAX_MOVES)) {
    const i = fromCoord(t, size);
    if (i === null) bad ??= t;
    else idx.push(i);
  }
  return { idx, bad };
}

/** Validate a setup; returns the root position or an explanation. */
function buildSetupRoot(blackTokens: string[], whiteTokens: string[], toMoveRaw: string | null | undefined): { root: Position } | { error: string } {
  const size = BOARD_SIZE;
  const b = toIndices(blackTokens, size);
  const w = toIndices(whiteTokens, size);
  if (b.bad || w.bad) return { error: `“${b.bad ?? w.bad}” is not a point on the board.` };
  const all = new Set<number>();
  for (const i of [...b.idx, ...w.idx]) {
    if (all.has(i)) return { error: `There are two stones on ${toCoord(i, size)}.` };
    all.add(i);
  }
  const t = (toMoveRaw ?? '').toLowerCase();
  const toMove: Color = t === 'w' || t === 'white' ? 'white' : 'black';
  const root = rootFromSetup({ black: b.idx, white: w.idx, toMove }, size);
  const problems = setupProblems(root.board, size);
  if (problems.length) return { error: `Invalid position: ${describeSetupProblem(problems[0], root.board, size)}` };
  return { root };
}

/** Replay `tokens` from `start`, keeping the legal prefix. */
function loadMoves(start: Position, tokens: string[]): { moves: number[]; warning: string | null } {
  if (tokens.length > MAX_MOVES) return { moves: [], warning: `That record is too long (more than ${MAX_MOVES} moves).` };
  const moves: number[] = [];
  let pos = start;
  for (let i = 0; i < tokens.length; i++) {
    const idx = fromCoord(tokens[i], start.size);
    const r = idx === null ? null : play(pos, idx);
    if (idx === null || !r || !r.ok) {
      const reason = idx === null ? 'is not a point on the board' : pos.outcome ? 'comes after the game was already over' : 'is not legal';
      const loaded = i === 0 ? 'No moves were loaded.' : `Loaded the first ${i} ${i === 1 ? 'move' : 'moves'}.`;
      return { moves, warning: `Move ${i + 1} (${tokens[i]}) ${reason}. ${loaded}` };
    }
    moves.push(idx);
    pos = r.position;
  }
  return { moves, warning: null };
}

/**
 * Parse the analysis URL query: `moves` (comma-separated coordinates),
 * optional setup (`black`, `white`, `turn`) and `ply` (position to open).
 */
export function parseAnalysisSearch(search: string): AnalysisStart {
  const q = new URLSearchParams(search);
  let start = initialPosition();
  const warnings: string[] = [];
  if (q.has('black') || q.has('white') || q.has('turn')) {
    const r = buildSetupRoot(splitList(q.get('black')), splitList(q.get('white')), q.get('turn'));
    if ('error' in r) warnings.push(`The position in the link could not be set up. ${r.error}`);
    else start = r.root;
  }
  const { moves, warning } = loadMoves(start, splitList(q.get('moves')));
  if (warning) warnings.push(warning);
  const plyRaw = q.get('ply');
  const plyNum = plyRaw === null ? NaN : Number(plyRaw);
  const ply = Number.isInteger(plyNum) && plyNum >= 0 && plyNum <= moves.length ? plyNum : null;
  return { start, moves, ply, tags: {}, warning: warnings.length ? warnings.join(' ') : null };
}

/** Parse a pasted game record. */
export function parseImport(text: string): AnalysisStart | { error: string } {
  if (!text.trim()) return { error: 'Paste a game record or a list of moves first.' };
  if (text.length > MAX_RECORD_CHARS) return { error: 'That text is too long to be a game record.' };
  const rec = parseRecord(text);
  let start = initialPosition();
  const { SetupBlack, SetupWhite, SetupToMove } = rec.tags;
  if (SetupBlack !== undefined || SetupWhite !== undefined || SetupToMove !== undefined) {
    const r = buildSetupRoot(splitList(SetupBlack), splitList(SetupWhite), SetupToMove);
    if ('error' in r) return { error: r.error };
    start = r.root;
  }
  if (!rec.moves.length && !setupOf(start)) return { error: 'No moves found. Moves look like G7 or K10.' };
  const { moves, warning } = loadMoves(start, rec.moves);
  return { start, moves, ply: null, tags: rec.tags, warning };
}

/** Text record of `line` (moves from the root), including the setup when there is one. */
export function exportRecord(root: Position, line: readonly number[], tags: Record<string, string>): string {
  const setup = setupOf(root);
  const allTags: Record<string, string> = { ...tags };
  if (setup) {
    allTags.SetupBlack = setup.black.map((i) => toCoord(i, root.size)).join(',');
    allTags.SetupWhite = setup.white.map((i) => toCoord(i, root.size)).join(',');
    allTags.SetupToMove = setup.toMove;
  }
  return formatRecord({ tags: allTags, moves: line.map((i) => toCoord(i, root.size)) });
}

/** Share link for `line` opened at `ply` moves. */
export function shareUrl(origin: string, root: Position, line: readonly number[], ply: number): string {
  const q = new URLSearchParams();
  const setup = setupOf(root);
  if (setup) {
    if (setup.black.length) q.set('black', setup.black.map((i) => toCoord(i, root.size)).join(','));
    if (setup.white.length) q.set('white', setup.white.map((i) => toCoord(i, root.size)).join(','));
    q.set('turn', setup.toMove === 'white' ? 'w' : 'b');
  }
  if (line.length) q.set('moves', line.map((i) => toCoord(i, root.size)).join(','));
  if (ply < line.length) q.set('ply', String(ply));
  const qs = q.toString().replace(/%2C/gi, ',');
  return `${origin}/analysis${qs ? `?${qs}` : ''}`;
}
