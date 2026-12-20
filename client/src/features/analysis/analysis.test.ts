// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { fromCoord, initialPosition, parseRecord, toCoord } from '@gir/shared';
import { WIN_SCORE } from '@gir/shared/ai';
import { evalView, formatNodes, outcomeView } from './evaluation';
import { exportRecord, parseAnalysisSearch, parseImport, rootFromSetup, setupOf, shareUrl } from './record';
import {
  createTree,
  deleteAt,
  extendToEnd,
  isMainline,
  mainlinePath,
  moveLabel,
  moveNumbering,
  nodeAt,
  playAt,
  playLine,
  promote,
  treeFromMoves,
  type Path,
  type TreeNode,
} from './tree';

const at = (c: string) => fromCoord(c)!;
const coords = (path: Path) => path.map((i) => toCoord(i));

function mustPlay(root: TreeNode, path: Path, c: string) {
  const r = playAt(root, path, at(c));
  if (!r.ok) throw new Error(`${c}: ${r.reason}`);
  return r;
}

describe('move tree', () => {
  it('builds a main line and reuses existing moves', () => {
    const { root, path, error } = treeFromMoves(initialPosition(), ['G7', 'H8', 'G8'].map(at));
    expect(error).toBeNull();
    expect(coords(path)).toEqual(['G7', 'H8', 'G8']);
    const again = mustPlay(root, [at('G7')], 'H8');
    expect(again.added).toBe(false);
    expect(again.root).toBe(root);
  });

  it('creates variations, promotes and deletes them', () => {
    let root = treeFromMoves(initialPosition(), ['G7', 'H8', 'G8'].map(at)).root;
    // Variation at ply 2: H7 instead of H8, then a sub-variation.
    let r = mustPlay(root, [at('G7')], 'H7');
    expect(r.added).toBe(true);
    root = r.root;
    r = mustPlay(root, r.path, 'J9');
    root = r.root;
    const varPath = r.path;
    expect(isMainline(root, varPath)).toBe(false);
    expect(coords(mainlinePath(root))).toEqual(['G7', 'H8', 'G8']);

    root = promote(root, varPath, false);
    expect(coords(mainlinePath(root))).toEqual(['G7', 'H7', 'J9']);
    expect(isMainline(root, varPath)).toBe(true);
    // The old main line is still there as a variation.
    expect(nodeAt(root, ['G7', 'H8', 'G8'].map(at))).not.toBeNull();

    root = deleteAt(root, [at('G7'), at('H8')]);
    expect(nodeAt(root, [at('G7'), at('H8')])).toBeNull();
    expect(nodeAt(root, [at('G7')])!.children).toHaveLength(1);
    // The root can't be deleted.
    expect(deleteAt(root, [])).toBe(root);
  });

  it('promotes all the way to the main line', () => {
    let root = treeFromMoves(initialPosition(), ['G7', 'H8', 'G8', 'H9'].map(at)).root;
    let r = mustPlay(root, [at('G7')], 'H7');
    root = r.root;
    r = mustPlay(root, r.path, 'G9');
    root = r.root;
    r = mustPlay(root, [at('G7'), at('H7')], 'G6');
    root = r.root;
    const deep = r.path; // G7 H7 G6 — a variation inside a variation
    const once = promote(root, deep, false);
    expect(isMainline(once, deep)).toBe(false);
    const full = promote(root, deep, true);
    expect(isMainline(full, deep)).toBe(true);
    expect(coords(mainlinePath(full))).toEqual(['G7', 'H7', 'G6']);
  });

  it('rejects illegal moves and stops lines at them', () => {
    const { root, path } = treeFromMoves(initialPosition(), [at('G7')]);
    const r = playAt(root, path, at('G7'));
    expect(r).toEqual({ ok: false, reason: 'occupied' });
    const line = playLine(root, path, ['H8', 'G7', 'J9'].map(at));
    expect(line.played).toBe(1);
    const t = treeFromMoves(initialPosition(), ['G7', 'G7'].map(at));
    expect(t.error).toEqual({ ply: 1, move: at('G7') });
  });

  it('extends a path to the end of its line', () => {
    const { root } = treeFromMoves(initialPosition(), ['G7', 'H8', 'G8'].map(at));
    expect(coords(extendToEnd(root, [at('G7')]))).toEqual(['G7', 'H8', 'G8']);
  });

  it('numbers moves, also when White moves first from a setup', () => {
    expect(moveNumbering(1, 'black')).toEqual({ number: 1, color: 'black' });
    expect(moveNumbering(2, 'black')).toEqual({ number: 1, color: 'white' });
    expect(moveNumbering(3, 'black')).toEqual({ number: 2, color: 'black' });
    expect(moveNumbering(1, 'white')).toEqual({ number: 1, color: 'white' });
    expect(moveNumbering(2, 'white')).toEqual({ number: 2, color: 'black' });
    const { root } = treeFromMoves(initialPosition(), ['G7', 'H8'].map(at));
    const n1 = nodeAt(root, [at('G7')])!;
    const n2 = nodeAt(root, [at('G7'), at('H8')])!;
    expect(moveLabel(n1, 'black', false)).toBe('1. G7');
    expect(moveLabel(n2, 'black', false)).toBe('H8');
    expect(moveLabel(n2, 'black', true)).toBe('1… H8');
  });

  it('keeps node identity for untouched branches', () => {
    let root = createTree(initialPosition());
    root = mustPlay(root, [], 'G7').root;
    const g7 = nodeAt(root, [at('G7')])!;
    root = mustPlay(root, [], 'A1').root;
    expect(nodeAt(root, [at('G7')])!.position).toBe(g7.position);
  });
});

describe('evaluation', () => {
  it('converts to Black’s point of view', () => {
    expect(evalView(130, 'black').text).toBe('+1.3');
    expect(evalView(130, 'white').text).toBe('-1.3');
    expect(evalView(2, 'black').text).toBe('0.0');
    expect(evalView(0, 'black').blackShare).toBeCloseTo(0.5);
    expect(evalView(500, 'black').blackShare).toBeGreaterThan(0.8);
    expect(evalView(500, 'white').blackShare).toBeLessThan(0.2);
  });

  it('shows forced wins as #n for the right side', () => {
    const v = evalView(WIN_SCORE - 5, 'black');
    expect(v.text).toBe('#3');
    expect(v.forced).toEqual({ winner: 'black', moves: 3 });
    expect(v.blackShare).toBe(1);
    const w = evalView(WIN_SCORE - 1, 'black');
    expect(w.text).toBe('#1');
    const lost = evalView(-(WIN_SCORE - 2), 'black');
    expect(lost.forced).toEqual({ winner: 'white', moves: 1 });
    expect(evalView(-(WIN_SCORE - 2), 'white').forced?.winner).toBe('black');
  });

  it('fills the bar for the winner of a finished position', () => {
    expect(outcomeView('black')).toMatchObject({ blackShare: 1, text: '1–0' });
    expect(outcomeView('white')).toMatchObject({ blackShare: 0, text: '0–1' });
    expect(outcomeView(null)).toMatchObject({ blackShare: 0.5, text: '½' });
  });

  it('formats node counts', () => {
    expect(formatNodes(950)).toBe('950');
    expect(formatNodes(12345)).toBe('12k');
    expect(formatNodes(4_100_000)).toBe('4.1M');
  });
});

describe('records and links', () => {
  it('parses ?moves= with a ply and keeps the legal prefix', () => {
    const a = parseAnalysisSearch('?moves=G7,H8,G8&ply=1');
    expect(a.moves.map((i) => toCoord(i))).toEqual(['G7', 'H8', 'G8']);
    expect(a.ply).toBe(1);
    expect(a.warning).toBeNull();
    const b = parseAnalysisSearch('?moves=G7,G7,H8');
    expect(b.moves).toHaveLength(1);
    expect(b.warning).toMatch(/Move 2 \(G7\) is not legal/);
    const c = parseAnalysisSearch('?moves=G7,Z99');
    expect(c.warning).toMatch(/not a point/);
    expect(parseAnalysisSearch('?moves=G7&ply=9').ply).toBeNull();
    expect(parseAnalysisSearch('').moves).toEqual([]);
  });

  it('round-trips a setup through links and records', () => {
    const root = rootFromSetup({ black: [at('C3'), at('D4')], white: [at('E5')], toMove: 'white' });
    const line = [at('F6'), at('G7')];
    const url = shareUrl('https://example.org', root, line, 1);
    expect(url).toBe('https://example.org/analysis?black=D4,C3&white=E5&turn=w&moves=F6,G7&ply=1');
    const back = parseAnalysisSearch(url.slice(url.indexOf('?')));
    expect(setupOf(back.start)).toEqual(setupOf(root));
    expect(back.moves).toEqual(line);
    expect(back.ply).toBe(1);

    const text = exportRecord(root, line, { Event: 'Analysis' });
    expect(parseRecord(text).moves).toEqual(['F6', 'G7']);
    const imported = parseImport(text);
    expect('error' in imported).toBe(false);
    if (!('error' in imported)) {
      expect(setupOf(imported.start)).toEqual(setupOf(root));
      expect(imported.moves).toEqual(line);
      expect(imported.tags.Event).toBe('Analysis');
    }
  });

  it('plain games have no setup and short links', () => {
    expect(setupOf(initialPosition())).toBeNull();
    expect(shareUrl('', initialPosition(), [at('G7')], 1)).toBe('/analysis?moves=G7');
    expect(shareUrl('', initialPosition(), [], 0)).toBe('/analysis');
  });

  it('rejects impossible setups and empty imports', () => {
    expect(parseImport('   ')).toEqual({ error: expect.stringMatching(/Paste/) });
    expect(parseImport('hello world')).toEqual({ error: expect.stringMatching(/No moves/) });
    const dead = parseImport('[SetupBlack "A1"] [SetupWhite "A2,B1"]');
    expect(dead).toEqual({ error: expect.stringMatching(/no liberties/) });
    const bad = parseAnalysisSearch('?black=A1&white=A2,B1&moves=G7');
    expect(bad.warning).toMatch(/could not be set up/);
    expect(setupOf(bad.start)).toBeNull();
  });

  it('imports a record exported by the game server format', () => {
    const r = parseImport('[Black "alice"]\n[White "bob"]\n[Result "B+F"]\n\n1. G7 H7 2. H8 K10 B+F\n');
    expect('error' in r).toBe(false);
    if (!('error' in r)) {
      expect(r.moves.map((i) => toCoord(i))).toEqual(['G7', 'H7', 'H8', 'K10']);
      expect(r.tags.Black).toBe('alice');
    }
  });
});
