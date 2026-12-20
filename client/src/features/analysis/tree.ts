/**
 * Immutable move tree for the analysis board.
 *
 * A node is identified by its path: the list of moves (board indices) from
 * the root. Two different children of one node never share a move, so a
 * path is unambiguous and survives promotions/deletions elsewhere in the
 * tree. `children[0]` is the main continuation; the others are variations.
 *
 * Pure module: no React, no DOM.
 */
import { play, toCoord, type Color, type IllegalReason, type Position } from '@gir/shared';

export interface TreeNode {
  /** Move (board index) that led to this node; null for the root. */
  readonly move: number | null;
  readonly position: Position;
  /** Continuations; children[0] is the main line. */
  readonly children: readonly TreeNode[];
}

export type Path = readonly number[];

export const pathKey = (path: Path): string => path.join('.');

export function samePath(a: Path, b: Path): boolean {
  return a.length === b.length && a.every((m, i) => m === b[i]);
}

export function isPrefix(prefix: Path, path: Path): boolean {
  return prefix.length <= path.length && prefix.every((m, i) => m === path[i]);
}

export function createTree(root: Position): TreeNode {
  return { move: null, position: root, children: [] };
}

function childIndex(node: TreeNode, move: number): number {
  return node.children.findIndex((c) => c.move === move);
}

/** The node at `path`, or null when the path doesn't exist. */
export function nodeAt(root: TreeNode, path: Path): TreeNode | null {
  let node = root;
  for (const m of path) {
    const i = childIndex(node, m);
    if (i < 0) return null;
    node = node.children[i];
  }
  return node;
}

/** Every node from the root to `path` (inclusive). Stops early if the path breaks. */
export function nodesAlong(root: TreeNode, path: Path): TreeNode[] {
  const out = [root];
  let node = root;
  for (const m of path) {
    const i = childIndex(node, m);
    if (i < 0) break;
    node = node.children[i];
    out.push(node);
  }
  return out;
}

/** Replace the node at `path` with `fn(node)`, copying its ancestors. */
function updateAt(node: TreeNode, path: Path, depth: number, fn: (n: TreeNode) => TreeNode): TreeNode {
  if (depth === path.length) return fn(node);
  const i = childIndex(node, path[depth]);
  if (i < 0) throw new Error('Path not in tree');
  const children = node.children.slice();
  children[i] = updateAt(node.children[i], path, depth + 1, fn);
  return { ...node, children };
}

export type PlayResult = { ok: true; root: TreeNode; path: Path; added: boolean } | { ok: false; reason: IllegalReason };

/**
 * Play `move` at the node `path`. An existing child with that move is
 * reused; otherwise a new child is appended (main line if it is the first).
 */
export function playAt(root: TreeNode, path: Path, move: number): PlayResult {
  const node = nodeAt(root, path);
  // A stale path (the node was deleted meanwhile) can't take moves.
  if (!node) return { ok: false, reason: 'gameOver' };
  const newPath = [...path, move];
  if (childIndex(node, move) >= 0) return { ok: true, root, path: newPath, added: false };
  const r = play(node.position, move);
  if (!r.ok) return r;
  const child: TreeNode = { move, position: r.position, children: [] };
  return { ok: true, root: updateAt(root, path, 0, (n) => ({ ...n, children: [...n.children, child] })), path: newPath, added: true };
}

/** Play several moves in a row from `path`; stops at the first illegal one. */
export function playLine(root: TreeNode, path: Path, moves: readonly number[]): { root: TreeNode; path: Path; played: number } {
  let cur = { root, path };
  let played = 0;
  for (const m of moves) {
    const r = playAt(cur.root, cur.path, m);
    if (!r.ok) break;
    cur = { root: r.root, path: r.path };
    played++;
  }
  return { ...cur, played };
}

/** Build a tree whose main line is `moves`; stops at the first illegal move. */
export function treeFromMoves(start: Position, moves: readonly number[]): { root: TreeNode; path: Path; error: { ply: number; move: number } | null } {
  const r = playLine(createTree(start), [], moves);
  return { root: r.root, path: r.path, error: r.played < moves.length ? { ply: r.played, move: moves[r.played] } : null };
}

/** `path` extended along first children to the end of its line. */
export function extendToEnd(root: TreeNode, path: Path): Path {
  let node = nodeAt(root, path);
  if (!node) return path;
  const out = [...path];
  while (node.children.length) {
    node = node.children[0];
    out.push(node.move!);
  }
  return out;
}

export const mainlinePath = (root: TreeNode): Path => extendToEnd(root, []);

/** True when every move on `path` is a first child. */
export function isMainline(root: TreeNode, path: Path): boolean {
  let node = root;
  for (const m of path) {
    if (!node.children.length || node.children[0].move !== m) return false;
    node = node.children[0];
  }
  return true;
}

/**
 * Promote the variation containing `path`. With `toMainline` false it moves
 * up one level (the nearest branching point); with true it becomes the main
 * line at every branching point.
 */
export function promote(root: TreeNode, path: Path, toMainline: boolean): TreeNode {
  let out = root;
  for (let d = path.length - 1; d >= 0; d--) {
    const parentPath = path.slice(0, d);
    const parent = nodeAt(out, parentPath);
    if (!parent) return root;
    const i = childIndex(parent, path[d]);
    if (i <= 0) continue;
    out = updateAt(out, parentPath, 0, (n) => {
      const children = n.children.slice();
      const [moved] = children.splice(i, 1);
      return { ...n, children: [moved, ...children] };
    });
    if (!toMainline) break;
  }
  return out;
}

/** Remove the node at `path` and everything after it. The root can't be deleted. */
export function deleteAt(root: TreeNode, path: Path): TreeNode {
  if (!path.length || !nodeAt(root, path)) return root;
  const parentPath = path.slice(0, -1);
  const move = path[path.length - 1];
  return updateAt(root, parentPath, 0, (n) => ({ ...n, children: n.children.filter((c) => c.move !== move) }));
}

/** Number of nodes in the tree (excluding the root). */
export function countMoves(node: TreeNode): number {
  return node.children.reduce((n, c) => n + 1 + countMoves(c), 0);
}

/* ------------------------------------------------------------------ */
/* Move numbering                                                      */
/* ------------------------------------------------------------------ */

/**
 * Move number and color of the move that led to a position with `ply`
 * moves played, for a tree whose root has `rootToMove` to play. Black's
 * moves open a new number; a setup with White to move starts at "1…".
 */
export function moveNumbering(ply: number, rootToMove: Color): { number: number; color: Color } {
  const v = ply - 1 + (rootToMove === 'white' ? 1 : 0);
  return { number: Math.floor(v / 2) + 1, color: v % 2 === 0 ? 'black' : 'white' };
}

/** "12. K10" for Black, "12… L11" for White (with `forceNumber`) or "L11". */
export function moveLabel(node: TreeNode, rootToMove: Color, forceNumber: boolean): string {
  const coord = toCoord(node.move!, node.position.size);
  const { number, color } = moveNumbering(node.position.ply, rootToMove);
  if (color === 'black') return `${number}. ${coord}`;
  return forceNumber ? `${number}… ${coord}` : coord;
}
