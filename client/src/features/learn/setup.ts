/**
 * Building positions from human-readable setups (lessons, rule diagrams,
 * the analysis board's edit mode) and checking that a setup is sane.
 *
 * Pure module: no React, no DOM — the lesson tests run it under Node.
 */
import {
  fiveThrough,
  fromCoord,
  groupAt,
  play,
  positionFromSetup,
  toCoord,
  type Color,
  type Position,
  type Stone,
} from '@gir/shared';

export interface SetupSpec {
  size: number;
  /** Space-separated coordinates, e.g. "C5 D5 E5". */
  black?: string;
  white?: string;
  /** Side to move in the setup, before `moves` are applied. Default black. */
  toMove?: Color;
  /** Space-separated moves played (alternating) from the setup, e.g. a capture that creates a ko. */
  moves?: string;
}

/** Parse a space/comma separated coordinate list. Throws on any invalid token. */
export function parseCoords(list: string | undefined, size: number): number[] {
  if (!list) return [];
  return list
    .split(/[\s,]+/)
    .filter(Boolean)
    .map((c) => {
      const idx = fromCoord(c, size);
      if (idx === null) throw new Error(`Invalid coordinate "${c}" for a ${size}×${size} board`);
      return idx;
    });
}

/** Single coordinate → index (throws when invalid). */
export function pt(coord: string, size: number): number {
  return parseCoords(coord, size)[0];
}

/** Build the position described by `spec` (throws on overlapping stones or illegal moves). */
export function buildPosition(spec: SetupSpec): Position {
  const black = parseCoords(spec.black, spec.size);
  const white = parseCoords(spec.white, spec.size);
  const seen = new Set<number>();
  for (const i of [...black, ...white]) {
    if (seen.has(i)) throw new Error(`Two stones on ${toCoord(i, spec.size)}`);
    seen.add(i);
  }
  let pos = positionFromSetup({ size: spec.size, black, white, toMove: spec.toMove ?? 'black' });
  for (const idx of parseCoords(spec.moves, spec.size)) {
    const r = play(pos, idx);
    if (!r.ok) throw new Error(`Setup move ${toCoord(idx, spec.size)} is illegal (${r.reason})`);
    pos = r.position;
  }
  return pos;
}

export type SetupProblem =
  | { kind: 'noLiberties'; stones: number[] }
  | { kind: 'five'; line: number[] };

/**
 * Problems that make a hand-made position impossible to reach in a game:
 * groups without liberties (they would have been captured) and an existing
 * five in a row (the game would already be over).
 */
export function setupProblems(board: readonly Stone[], size: number): SetupProblem[] {
  const out: SetupProblem[] = [];
  const seen = new Uint8Array(board.length);
  for (let i = 0; i < board.length; i++) {
    if (board[i] === 0 || seen[i]) continue;
    const g = groupAt(board, size, i);
    for (const s of g.stones) seen[s] = 1;
    if (g.liberties.length === 0) out.push({ kind: 'noLiberties', stones: g.stones });
  }
  for (let i = 0; i < board.length; i++) {
    if (board[i] === 0) continue;
    const line = fiveThrough(board, size, i);
    if (line) {
      out.push({ kind: 'five', line });
      break;
    }
  }
  return out;
}

/** Human sentence for a setup problem. */
export function describeSetupProblem(p: SetupProblem, board: readonly Stone[], size: number): string {
  if (p.kind === 'five') {
    const who = board[p.line[0]] === 1 ? 'Black' : 'White';
    return `${who} already has five in a row (${toCoord(p.line[0], size)}–${toCoord(p.line[p.line.length - 1], size)}).`;
  }
  const who = board[p.stones[0]] === 1 ? 'black' : 'white';
  const where = p.stones
    .slice()
    .sort((a, b) => a - b)
    .slice(0, 4)
    .map((i) => toCoord(i, size))
    .join(', ');
  const more = p.stones.length > 4 ? '…' : '';
  return `The ${who} ${p.stones.length === 1 ? 'stone' : 'stones'} at ${where}${more} ${p.stones.length === 1 ? 'has' : 'have'} no liberties.`;
}

/** "E5", "E5 and F5", "C3, D4 and E5" */
export function listCoords(points: readonly number[], size: number): string {
  const c = points.map((i) => toCoord(i, size));
  if (c.length <= 1) return c.join('');
  return `${c.slice(0, -1).join(', ')} and ${c[c.length - 1]}`;
}
