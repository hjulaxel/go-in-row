/**
 * Puzzle data, as stored in data/puzzles.json (written by
 * tools/puzzles/generate.ts) and as used by the app.
 */

export type PuzzleTheme =
  | 'capture'
  | 'fiveBeatsSuicide'
  | 'doubleThreat'
  | 'quietMove'
  | 'defend'
  | 'counterThreat'
  | 'blockIsSuicide';

/** One puzzle in puzzles.json: move lists as space-separated coordinates to keep the file small. */
export interface PuzzleRecord {
  /** Short stable id, used in /puzzles/:id. */
  id: string;
  /** Moves from the empty board to the puzzle position ("G7 H8 …"); replay() rebuilds captures and ko. */
  moves: string;
  /** The solution: solver, reply, solver, … (a defend puzzle has the saving move only). */
  line: string;
  kind: 'win' | 'defend';
  /** Win puzzles: moves to five. Defend puzzles: how fast the opponent's threat would win. */
  winIn: number;
  themes: PuzzleTheme[];
  /** Difficulty on the bots' rating scale (800 + 160 × the lowest level that finds the first move). */
  rating: number;
}

export interface PuzzleFile {
  version: 1;
  puzzles: PuzzleRecord[];
}

export interface Puzzle {
  id: string;
  moves: string[];
  line: string[];
  kind: 'win' | 'defend';
  winIn: number;
  themes: PuzzleTheme[];
  rating: number;
}

export function fromRecord(r: PuzzleRecord): Puzzle {
  const split = (s: string) => s.split(' ').filter(Boolean);
  return { id: r.id, moves: split(r.moves), line: split(r.line), kind: r.kind, winIn: r.winIn, themes: r.themes, rating: r.rating };
}

export const THEME_LABELS: Record<PuzzleTheme, string> = {
  capture: 'Capture',
  fiveBeatsSuicide: 'Five beats suicide',
  doubleThreat: 'Double threat',
  quietMove: 'Quiet move',
  defend: 'Defend',
  counterThreat: 'Counter-threat',
  blockIsSuicide: 'No way to block',
};

/** Theme filter choices on /puzzles: "win2" style keys for the number of moves, theme names otherwise. */
export type PuzzleFilter = 'all' | 'win1' | 'win2' | 'win3' | 'win4' | PuzzleTheme;

export function matchesFilter(p: Puzzle, f: PuzzleFilter): boolean {
  if (f === 'all') return true;
  if (f.startsWith('win') && f.length === 4) return p.kind === 'win' && p.winIn === Number(f[3]);
  return p.themes.includes(f as PuzzleTheme);
}

export function filterLabel(f: PuzzleFilter): string {
  if (f === 'all') return 'All puzzles';
  if (f.startsWith('win') && f.length === 4) return `Win in ${f[3]}`;
  return THEME_LABELS[f as PuzzleTheme];
}
