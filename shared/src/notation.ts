/**
 * Coordinates and game records.
 *
 * Coordinates follow Go convention: columns A–T skipping I (left → right),
 * rows numbered from the bottom. On 13×13: A1 = bottom-left, N13 = top-right.
 */
import { BOARD_SIZE, type Color, initialPosition, play, type Position } from './engine';

export const COLUMN_LETTERS = 'ABCDEFGHJKLMNOPQRST';

export function toCoord(idx: number, size: number = BOARD_SIZE): string {
  const x = idx % size;
  const y = (idx - x) / size;
  return `${COLUMN_LETTERS[x]}${size - y}`;
}

/** Parse "K10" (case-insensitive). Returns null when invalid for `size`. */
export function fromCoord(coord: string, size: number = BOARD_SIZE): number | null {
  const m = /^([A-HJ-Ta-hj-t])(\d{1,2})$/.exec(coord.trim());
  if (!m) return null;
  const x = COLUMN_LETTERS.indexOf(m[1].toUpperCase());
  const row = Number(m[2]);
  if (x < 0 || x >= size || row < 1 || row > size) return null;
  return (size - row) * size + x;
}

export function columnLabels(size: number = BOARD_SIZE): string[] {
  return COLUMN_LETTERS.slice(0, size).split('');
}

/**
 * Replay a list of coordinates from the start. Returns every position
 * (index 0 = empty board) and stops at the first illegal/unparseable move.
 */
export function replay(
  moves: readonly string[],
  size: number = BOARD_SIZE,
): { positions: Position[]; error: { ply: number; move: string } | null } {
  const positions: Position[] = [initialPosition(size)];
  for (let i = 0; i < moves.length; i++) {
    const idx = fromCoord(moves[i], size);
    const prev = positions[positions.length - 1];
    if (idx === null) return { positions, error: { ply: i, move: moves[i] } };
    const r = play(prev, idx);
    if (!r.ok) return { positions, error: { ply: i, move: moves[i] } };
    positions.push(r.position);
  }
  return { positions, error: null };
}

/** Final position after `moves` (throws on illegal input). */
export function positionAfter(moves: readonly string[], size: number = BOARD_SIZE): Position {
  const { positions, error } = replay(moves, size);
  if (error) throw new Error(`Illegal move ${error.move} at ply ${error.ply + 1}`);
  return positions[positions.length - 1];
}

/* ------------------------------------------------------------------ */
/* Game record (".gir" text) — a PGN-like, human-readable format.      */
/* ------------------------------------------------------------------ */

/**
 * Result tokens: "B+F" black won by five, "W+R" white by resignation,
 * "B+T" on time, "W+A" opponent abandoned, "D" draw, "*" unfinished.
 */
export type ResultToken = string;

export interface GameRecord {
  tags: Record<string, string>;
  moves: string[];
}

export function resultToken(winner: Color | null, reason: string | null, finished: boolean): ResultToken {
  if (!finished) return '*';
  if (!winner) return 'D';
  const w = winner === 'black' ? 'B' : 'W';
  const r: Record<string, string> = { five: 'F', resign: 'R', timeout: 'T', abandoned: 'A' };
  return `${w}+${(reason && r[reason]) || '?'}`;
}

export function formatRecord(rec: GameRecord): string {
  const tagLines = Object.entries(rec.tags).map(([k, v]) => `[${k} "${v.replace(/"/g, "'")}"]`);
  const parts: string[] = [];
  for (let i = 0; i < rec.moves.length; i += 2) {
    parts.push(`${i / 2 + 1}. ${rec.moves[i]}${rec.moves[i + 1] ? ' ' + rec.moves[i + 1] : ''}`);
  }
  const result = rec.tags.Result;
  const body = parts.join(' ') + (result ? ` ${result}` : '');
  return `${tagLines.join('\n')}\n\n${wrap(body, 80)}\n`;
}

/** Tolerant parser: reads [Tag "value"] headers and every coordinate token. */
export function parseRecord(text: string, size: number = BOARD_SIZE): GameRecord {
  const tags: Record<string, string> = {};
  const tagRe = /\[(\w+)\s+"([^"]*)"\]/g;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(text))) tags[m[1]] = m[2];
  const body = text.replace(tagRe, ' ').replace(/\{[^}]*\}/g, ' ');
  const moves: string[] = [];
  for (const tok of body.split(/[\s,;]+/)) {
    const t = tok.replace(/^\d+\.+/, '');
    if (!t) continue;
    const idx = fromCoord(t, size);
    if (idx !== null) moves.push(t.toUpperCase());
  }
  return { tags, moves };
}

function wrap(s: string, width: number): string {
  const words = s.split(' ');
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    if (line && line.length + 1 + w.length > width) {
      lines.push(line);
      line = w;
    } else {
      line = line ? `${line} ${w}` : w;
    }
  }
  if (line) lines.push(line);
  return lines.join('\n');
}
