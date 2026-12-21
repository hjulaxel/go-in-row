/**
 * Analysis share links (/analysis?moves=G7,H8&ply=1, with an optional setup
 * black=C3,D4&white=E5&turn=w), read strictly. The format is the one
 * client/src/features/analysis/record.ts writes (shareUrl) and reads
 * (parseAnalysisSearch); the board loads the legal part of a broken link,
 * but a preview of anything other than a valid link is the site's default.
 */
import { fiveThrough, fromCoord, groupAt, hasLegalMove, initialPosition, play, positionFromSetup, toCoord, type Color, type Position } from '@gir/shared';

/** Longest line the analysis board accepts (record.ts MAX_MOVES). */
const MAX_MOVES = 600;
/** Longer queries are not share links (600 moves at 4 characters is 2400). */
const MAX_QUERY_LENGTH = 4000;

export interface SharedPosition {
  /** The position the link opens at. */
  position: Position;
  /** Moves played to reach it, and in the whole line. */
  ply: number;
  total: number;
  /** The line starts from a set-up position. */
  setup: boolean;
  /** The link's query in canonical form (no "?"); '' for the plain empty board. */
  query: string;
}

/** Same split as the board's: commas, semicolons or whitespace. */
function tokens(v: string | null): string[] {
  return (v ?? '').split(/[\s,;]+/).filter(Boolean);
}

/** Coordinates → points; null when any token is not a point. */
function points(list: string[]): number[] | null {
  const out: number[] = [];
  for (const t of list) {
    const idx = fromCoord(t);
    if (idx === null) return null;
    out.push(idx);
  }
  return out;
}

function parseTurn(v: string | null): Color | null {
  const t = (v ?? '').toLowerCase();
  if (t === '' || t === 'b' || t === 'black') return 'black';
  if (t === 'w' || t === 'white') return 'white';
  return null;
}

/** A set-up that could come up in a game: no group without liberties, no five (learn/setup.ts setupProblems). */
function sane(pos: Position): boolean {
  for (let i = 0; i < pos.board.length; i++) {
    if (pos.board[i] === 0) continue;
    if (groupAt(pos.board, pos.size, i).liberties.length === 0) return false;
    if (fiveThrough(pos.board, pos.size, i)) return false;
  }
  return true;
}

/** Parse a share link's query (without "?"); null unless it is exactly a valid link. */
export function parseSharedPosition(search: string): SharedPosition | null {
  if (search.length > MAX_QUERY_LENGTH) return null;
  let q: URLSearchParams;
  try {
    q = new URLSearchParams(search);
  } catch {
    return null;
  }

  let start = initialPosition();
  let setup = false;
  if (q.has('black') || q.has('white') || q.has('turn')) {
    const black = points(tokens(q.get('black')));
    const white = points(tokens(q.get('white')));
    const toMove = parseTurn(q.get('turn'));
    if (!black || !white || !toMove) return null;
    if (new Set([...black, ...white]).size !== black.length + white.length) return null;
    start = positionFromSetup({ black, white, toMove });
    if (!sane(start)) return null;
    // As the board does (rootFromSetup): a side without a legal move has drawn.
    if (!hasLegalMove(start)) start = { ...start, outcome: { winner: null, reason: 'noMoves', line: null } };
    setup = black.length > 0 || white.length > 0 || toMove === 'white';
  }

  const moveTokens = tokens(q.get('moves'));
  if (moveTokens.length > MAX_MOVES) return null;
  const moves = points(moveTokens);
  if (!moves) return null;
  const positions = [start];
  for (const idx of moves) {
    const r = play(positions[positions.length - 1], idx);
    if (!r.ok) return null;
    positions.push(r.position);
  }

  const total = moves.length;
  const plyRaw = q.get('ply');
  let ply = total;
  if (plyRaw !== null) {
    if (!/^\d{1,4}$/.test(plyRaw) || Number(plyRaw) > total) return null;
    ply = Number(plyRaw);
  }

  // Canonical form, as shareUrl writes it.
  const out = new URLSearchParams();
  if (setup) {
    const coords = (stone: 1 | 2) => start.board.flatMap((s, i) => (s === stone ? [toCoord(i)] : [])).join(',');
    if (coords(1)) out.set('black', coords(1));
    if (coords(2)) out.set('white', coords(2));
    out.set('turn', start.toMove === 'white' ? 'w' : 'b');
  }
  if (total) out.set('moves', moves.map((i) => toCoord(i)).join(','));
  if (ply < total) out.set('ply', String(ply));
  return { position: positions[ply], ply, total, setup, query: out.toString().replace(/%2C/gi, ',') };
}
