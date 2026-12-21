/**
 * 22-plane equivariant binary feature extractor for GoRowNet (`[1, 22, 13, 13]`,
 * side-to-move POV). Mirrors `engine/crates/core/src/features.rs` bit-for-bit.
 *
 * Planes:
 *  0: my_stones
 *  1: opp_stones
 *  2: empty
 *  3: ko_point
 *  4: last_move
 *  5: second_last_move
 *  6: my_group_1_lib (atari)
 *  7: my_group_2_lib
 *  8: my_group_3+_lib
 *  9: opp_group_1_lib (capturable now)
 * 10: opp_group_2_lib
 * 11: opp_group_3+_lib
 * 12: is_legal (incl. Ko & suicide-win)
 * 13: my_win_in_1
 * 14: opp_win_in_1
 * 15: is_capture_move (for me)
 * 16: is_self_atari (for me)
 * 17: my_open_or_closed_4 (placing here creates a 4-in-a-row with >=1 open end)
 * 18: opp_open_or_closed_4
 * 19: my_open_3 (placing here creates .OOO.)
 * 20: opp_open_3
 * 21: ones_plane (board boundary indicator)
 */
import { BOARD_SIZE, stoneOf, type Position, type Stone } from '@gir/shared';

export const FEATURE_PLANES = 22;
export const CELL_COUNT = BOARD_SIZE * BOARD_SIZE;

const ORTHO_DIRS: readonly [number, number][] = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
];

const LINE_DIRS: readonly [number, number][] = [
  [0, 1],
  [1, 0],
  [1, 1],
  [1, -1],
];

function setPlane(buf: Float32Array, plane: number, idx: number): void {
  buf[plane * CELL_COUNT + idx] = 1;
}

/** Count liberties of every stone's connected group (0 for empty cells). */
export function computeGroupLiberties(cells: readonly Stone[]): Uint16Array {
  const libs = new Uint16Array(CELL_COUNT);
  const visited = new Uint8Array(CELL_COUNT);
  const libMark = new Int32Array(CELL_COUNT);
  const stack = new Int32Array(CELL_COUNT);
  const group = new Int32Array(CELL_COUNT);
  let markId = 0;

  for (let start = 0; start < CELL_COUNT; start++) {
    const color = cells[start];
    if (color === 0 || visited[start]) continue;
    markId++;
    let sp = 0;
    let gp = 0;
    let libCount = 0;
    visited[start] = 1;
    stack[sp++] = start;

    while (sp > 0) {
      const cur = stack[--sp]!;
      group[gp++] = cur;
      const r = (cur / BOARD_SIZE) | 0;
      const c = cur - r * BOARD_SIZE;
      for (let d = 0; d < 4; d++) {
        const nr = r + ORTHO_DIRS[d]![0];
        const nc = c + ORTHO_DIRS[d]![1];
        if (nr < 0 || nr >= BOARD_SIZE || nc < 0 || nc >= BOARD_SIZE) continue;
        const nidx = nr * BOARD_SIZE + nc;
        const v = cells[nidx];
        if (v === 0) {
          if (libMark[nidx] !== markId) {
            libMark[nidx] = markId;
            libCount++;
          }
        } else if (v === color && !visited[nidx]) {
          visited[nidx] = 1;
          stack[sp++] = nidx;
        }
      }
    }
    for (let i = 0; i < gp; i++) {
      libs[group[i]!] = libCount;
    }
  }
  return libs;
}

/** True if placing `player` at `(r, c)` forms 5 or more in a row. */
export function formsWinAt(cells: readonly Stone[], r: number, c: number, player: 1 | 2): boolean {
  for (let d = 0; d < 4; d++) {
    const dr = LINE_DIRS[d]![0];
    const dc = LINE_DIRS[d]![1];
    let count = 1;
    let nr = r + dr;
    let nc = c + dc;
    while (nr >= 0 && nr < BOARD_SIZE && nc >= 0 && nc < BOARD_SIZE && cells[nr * BOARD_SIZE + nc] === player) {
      count++;
      nr += dr;
      nc += dc;
    }
    nr = r - dr;
    nc = c - dc;
    while (nr >= 0 && nr < BOARD_SIZE && nc >= 0 && nc < BOARD_SIZE && cells[nr * BOARD_SIZE + nc] === player) {
      count++;
      nr -= dr;
      nc -= dc;
    }
    if (count >= 5) return true;
  }
  return false;
}

/** True if placing `player` at empty `idx` is legal (respecting ko and suicide-win). */
function isLegalFor(
  cells: readonly Stone[],
  libs: Uint16Array,
  idx: number,
  player: 1 | 2,
  koIdx: number | null,
  currentStone: 1 | 2,
): boolean {
  if (cells[idx] !== 0) return false;
  if (player === currentStone && koIdx === idx) return false;

  const r = (idx / BOARD_SIZE) | 0;
  const c = idx - r * BOARD_SIZE;
  const opp: 1 | 2 = player === 1 ? 2 : 1;

  // 1. Any adjacent empty liberty -> legal
  // 2. Captures an adjacent opp group in atari -> legal
  // 3. Connects to a friendly group with >= 2 liberties -> legal
  for (let d = 0; d < 4; d++) {
    const nr = r + ORTHO_DIRS[d]![0];
    const nc = c + ORTHO_DIRS[d]![1];
    if (nr < 0 || nr >= BOARD_SIZE || nc < 0 || nc >= BOARD_SIZE) continue;
    const nidx = nr * BOARD_SIZE + nc;
    const v = cells[nidx];
    if (v === 0) return true;
    if (v === opp && libs[nidx]! === 1) return true;
    if (v === player && libs[nidx]! >= 2) return true;
  }

  // 4. Suicide is legal iff it completes 5+ in a row
  return formsWinAt(cells, r, c, player);
}

/** True if placing `player` at `(r, c)` creates a 4-in-a-row with >=1 open end. */
function createsThreat4(cells: readonly Stone[], r: number, c: number, player: 1 | 2): boolean {
  for (let d = 0; d < 4; d++) {
    const dr = LINE_DIRS[d]![0];
    const dc = LINE_DIRS[d]![1];
    let count = 1;
    let nr = r + dr;
    let nc = c + dc;
    while (nr >= 0 && nr < BOARD_SIZE && nc >= 0 && nc < BOARD_SIZE && cells[nr * BOARD_SIZE + nc] === player) {
      count++;
      nr += dr;
      nc += dc;
    }
    const openPos = nr >= 0 && nr < BOARD_SIZE && nc >= 0 && nc < BOARD_SIZE && cells[nr * BOARD_SIZE + nc] === 0;

    nr = r - dr;
    nc = c - dc;
    while (nr >= 0 && nr < BOARD_SIZE && nc >= 0 && nc < BOARD_SIZE && cells[nr * BOARD_SIZE + nc] === player) {
      count++;
      nr -= dr;
      nc -= dc;
    }
    const openNeg = nr >= 0 && nr < BOARD_SIZE && nc >= 0 && nc < BOARD_SIZE && cells[nr * BOARD_SIZE + nc] === 0;

    if (count === 4 && (openPos || openNeg)) return true;
  }
  return false;
}

/** True if placing `player` at `(r, c)` creates an open 3 (.OOO.). */
function createsOpen3(cells: readonly Stone[], r: number, c: number, player: 1 | 2): boolean {
  for (let d = 0; d < 4; d++) {
    const dr = LINE_DIRS[d]![0];
    const dc = LINE_DIRS[d]![1];
    let count = 1;
    let nr = r + dr;
    let nc = c + dc;
    while (nr >= 0 && nr < BOARD_SIZE && nc >= 0 && nc < BOARD_SIZE && cells[nr * BOARD_SIZE + nc] === player) {
      count++;
      nr += dr;
      nc += dc;
    }
    const openPos = nr >= 0 && nr < BOARD_SIZE && nc >= 0 && nc < BOARD_SIZE && cells[nr * BOARD_SIZE + nc] === 0;

    nr = r - dr;
    nc = c - dc;
    while (nr >= 0 && nr < BOARD_SIZE && nc >= 0 && nc < BOARD_SIZE && cells[nr * BOARD_SIZE + nc] === player) {
      count++;
      nr -= dr;
      nc -= dc;
    }
    const openNeg = nr >= 0 && nr < BOARD_SIZE && nc >= 0 && nc < BOARD_SIZE && cells[nr * BOARD_SIZE + nc] === 0;

    if (count === 3 && openPos && openNeg) return true;
  }
  return false;
}

/** Fast exact self-atari check when placing `me` at empty `idx` captures no opponent stones. */
function isSelfAtariNoCapture(cells: readonly Stone[], idx: number, me: 1 | 2): boolean {
  const r0 = (idx / BOARD_SIZE) | 0;
  const c0 = idx - r0 * BOARD_SIZE;
  let directEmpty = 0;
  let hasFriendly = false;
  for (let d = 0; d < 4; d++) {
    const nr = r0 + ORTHO_DIRS[d]![0];
    const nc = c0 + ORTHO_DIRS[d]![1];
    if (nr < 0 || nr >= BOARD_SIZE || nc < 0 || nc >= BOARD_SIZE) continue;
    const v = cells[nr * BOARD_SIZE + nc];
    if (v === 0) {
      directEmpty++;
      if (directEmpty >= 2) return false;
    } else if (v === me) {
      hasFriendly = true;
    }
  }
  if (!hasFriendly) return directEmpty === 1;

  const visited = new Uint8Array(CELL_COUNT);
  const stack = new Int32Array(CELL_COUNT);
  let sp = 0;
  visited[idx] = 1;
  stack[sp++] = idx;

  let libCount = 0;
  let firstLib = -1;

  while (sp > 0) {
    const cur = stack[--sp]!;
    const r = (cur / BOARD_SIZE) | 0;
    const c = cur - r * BOARD_SIZE;
    for (let d = 0; d < 4; d++) {
      const nr = r + ORTHO_DIRS[d]![0];
      const nc = c + ORTHO_DIRS[d]![1];
      if (nr < 0 || nr >= BOARD_SIZE || nc < 0 || nc >= BOARD_SIZE) continue;
      const nidx = nr * BOARD_SIZE + nc;
      if (nidx === idx) continue;
      const v = cells[nidx];
      if (v === 0) {
        if (libCount === 0) {
          firstLib = nidx;
          libCount = 1;
        } else if (nidx !== firstLib) {
          return false;
        }
      } else if (v === me && !visited[nidx]) {
        visited[nidx] = 1;
        stack[sp++] = nidx;
      }
    }
  }

  return libCount === 1;
}

/** Extract `[22 * 169]` Float32 feature planes into `out` (or a new Float32Array). */
export function extractFeatures(
  pos: Position,
  secondLastMove: number | null = null,
  out: Float32Array = new Float32Array(FEATURE_PLANES * CELL_COUNT),
): Float32Array {
  out.fill(0);
  const cells = pos.board;
  const me: 1 | 2 = stoneOf(pos.toMove);
  const opp: 1 | 2 = me === 1 ? 2 : 1;
  const libs = computeGroupLiberties(cells);

  // Planes 0-2, 6-11, 21
  for (let i = 0; i < CELL_COUNT; i++) {
    const v = cells[i];
    if (v === me) {
      setPlane(out, 0, i);
      const lb = libs[i]!;
      if (lb === 1) setPlane(out, 6, i);
      else if (lb === 2) setPlane(out, 7, i);
      else if (lb >= 3) setPlane(out, 8, i);
    } else if (v === opp) {
      setPlane(out, 1, i);
      const lb = libs[i]!;
      if (lb === 1) setPlane(out, 9, i);
      else if (lb === 2) setPlane(out, 10, i);
      else if (lb >= 3) setPlane(out, 11, i);
    } else {
      setPlane(out, 2, i);
    }
    setPlane(out, 21, i);
  }

  // Planes 3-5
  if (pos.ko !== null && pos.ko >= 0 && pos.ko < CELL_COUNT) {
    setPlane(out, 3, pos.ko);
  }
  if (pos.lastMove !== null && pos.lastMove >= 0 && pos.lastMove < CELL_COUNT) {
    setPlane(out, 4, pos.lastMove);
  }
  if (secondLastMove !== null && secondLastMove >= 0 && secondLastMove < CELL_COUNT) {
    setPlane(out, 5, secondLastMove);
  }

  // Planes 12-20 on empty cells
  for (let i = 0; i < CELL_COUNT; i++) {
    if (cells[i] !== 0) continue;
    const r = (i / BOARD_SIZE) | 0;
    const c = i - r * BOARD_SIZE;

    if (isLegalFor(cells, libs, i, me, pos.ko, me)) {
      setPlane(out, 12, i);
      if (formsWinAt(cells, r, c, me)) {
        setPlane(out, 13, i);
      }
      let captures = false;
      for (let d = 0; d < 4; d++) {
        const nr = r + ORTHO_DIRS[d]![0];
        const nc = c + ORTHO_DIRS[d]![1];
        if (nr >= 0 && nr < BOARD_SIZE && nc >= 0 && nc < BOARD_SIZE) {
          const nidx = nr * BOARD_SIZE + nc;
          if (cells[nidx] === opp && libs[nidx]! === 1) {
            captures = true;
            break;
          }
        }
      }
      if (captures) {
        setPlane(out, 15, i);
      } else if (isSelfAtariNoCapture(cells, i, me)) {
        setPlane(out, 16, i);
      }
    }

    if (isLegalFor(cells, libs, i, opp, pos.ko, me) && formsWinAt(cells, r, c, opp)) {
      setPlane(out, 14, i);
    }
    if (createsThreat4(cells, r, c, me)) setPlane(out, 17, i);
    if (createsThreat4(cells, r, c, opp)) setPlane(out, 18, i);
    if (createsOpen3(cells, r, c, me)) setPlane(out, 19, i);
    if (createsOpen3(cells, r, c, opp)) setPlane(out, 20, i);
  }

  return out;
}
