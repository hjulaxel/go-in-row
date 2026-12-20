/**
 * Line-shape tables for the AI.
 *
 * For every empty cell, direction and colour the engine knows the *shape*
 * a stone placed there would form along that direction — FIVE, OPEN4
 * (two winning points in the line, e.g. a straight four), FOUR (one winning
 * point), OPEN3 (can become an OPEN4 in one more move), and so on.
 *
 * A shape only depends on the 4 cells on each side of the centre (any five
 * through the centre lies inside that 9-cell window). The 8 neighbours are
 * packed into a 16-bit key, 2 bits each: 0 empty, 1 black, 2 white, 3 off
 * board. `SHAPE_BY_KEY[colour][key]` is a precomputed lookup, so keeping
 * shapes up to date after a move is a few XORs and table reads.
 *
 * Slot layout of a key: slots 0..3 hold offsets −4..−1, slots 4..7 hold
 * offsets +1..+4 (2 bits per slot, slot s at bit 2·s).
 */

/** Shape levels, weakest to strongest. */
export const NONE = 0;
export const ONE = 1;
export const TWO = 2;
export const OPEN2 = 3;
export const THREE = 4;
export const OPEN3 = 5;
export const FOUR = 6;
export const OPEN4 = 7;
export const FIVE = 8;
export const LEVEL_COUNT = 9;

/** Slot (0..7) of the neighbour at `offset` (−4..−1, 1..4) from the centre. */
export function slotOf(offset: number): number {
  return offset < 0 ? offset + 4 : offset + 3;
}

const POW3 = [1, 3, 9, 27, 81, 243, 729, 2187];
const CONFIGS = 6561; // 3^8: each neighbour is empty (0), own stone (1) or blocked (2)

/**
 * Shape level for every ternary configuration of the 8 neighbours, computed
 * recursively: the level of a placement is derived from the levels reachable
 * by adding one more own stone in the window.
 */
function buildConfigTable(): Uint8Array {
  const table = new Uint8Array(CONFIGS);
  const done = new Uint8Array(CONFIGS);

  const level = (cfg: number): number => {
    if (done[cfg]) return table[cfg];
    let c = cfg;
    const d: number[] = [];
    for (let s = 0; s < 8; s++) {
      d.push(c % 3);
      c = (c - (c % 3)) / 3;
    }
    let result: number;
    let left = 0;
    for (let s = 3; s >= 0 && d[s] === 1; s--) left++;
    let right = 0;
    for (let s = 4; s < 8 && d[s] === 1; s++) right++;
    if (left + right + 1 >= 5) {
      result = FIVE;
    } else {
      let spanL = 0;
      for (let s = 3; s >= 0 && d[s] !== 2; s--) spanL++;
      let spanR = 0;
      for (let s = 4; s < 8 && d[s] !== 2; s++) spanR++;
      if (spanL + spanR + 1 < 5) {
        result = NONE; // no five through the centre can ever fit here
      } else {
        let fives = 0;
        let hasOpen4 = false;
        let hasFour = false;
        let hasOpen3 = false;
        let hasThree = false;
        let hasTwo = false;
        for (let s = 0; s < 8; s++) {
          if (d[s] !== 0) continue;
          const sub = level(cfg + POW3[s]);
          if (sub === FIVE) fives++;
          else if (sub === OPEN4) hasOpen4 = true;
          else if (sub === FOUR) hasFour = true;
          else if (sub === OPEN3) hasOpen3 = true;
          else if (sub === THREE) hasThree = true;
          else if (sub === OPEN2 || sub === TWO) hasTwo = true;
        }
        if (fives >= 2) result = OPEN4;
        else if (fives === 1) result = FOUR;
        else if (hasOpen4) result = OPEN3;
        else if (hasFour) result = THREE;
        else if (hasOpen3) result = OPEN2;
        else if (hasThree) result = TWO;
        else if (hasTwo) result = ONE;
        else result = NONE;
      }
    }
    done[cfg] = 1;
    table[cfg] = result;
    return result;
  };

  for (let cfg = 0; cfg < CONFIGS; cfg++) level(cfg);
  return table;
}

/** Map 16-bit neighbour keys to shape levels for black (index 1) and white (index 2). */
function buildKeyTables(): [Uint8Array, Uint8Array, Uint8Array] {
  const cfgTable = buildConfigTable();
  const black = new Uint8Array(65536);
  const white = new Uint8Array(65536);
  // cell code → ternary digit, per colour: own = 1, empty = 0, other/wall = 2
  const asBlack = [0, 1, 2, 2];
  const asWhite = [0, 2, 1, 2];
  for (let key = 0; key < 65536; key++) {
    let cb = 0;
    let cw = 0;
    for (let s = 0; s < 8; s++) {
      const code = (key >> (2 * s)) & 3;
      cb += asBlack[code] * POW3[s];
      cw += asWhite[code] * POW3[s];
    }
    black[key] = cfgTable[cb];
    white[key] = cfgTable[cw];
  }
  return [new Uint8Array(0), black, white];
}

/** `SHAPE_BY_KEY[colour][key]` — colour 1 = black, 2 = white. */
export const SHAPE_BY_KEY: readonly Uint8Array[] = buildKeyTables();

/* ------------------------------------------------------------------ */
/* Values                                                              */
/* ------------------------------------------------------------------ */

/**
 * Value of a single-direction shape on an empty cell: how much that cell is
 * worth to a colour along one line. Tuned by self-play; FIVE cells are
 * normally resolved by the search before evaluation.
 */
export const LEVEL_VALUE: readonly number[] = [0, 0, 2, 7, 10, 32, 36, 170, 1400];

/** Extra value of a cell that creates several threats at once (forks). */
export const FORK_DOUBLE_FOUR = 650; // two fours / straight four: wins unless captured
export const FORK_FOUR_THREE = 330; // a four plus an open three
export const FORK_THREE_THREE = 160; // two open threes

/**
 * Combined value of a cell from its 4 direction levels, index =
 * l0 + 9·l1 + 81·l2 + 729·l3. `threatOnly` keeps just the decisive part
 * (OPEN4 / FIVE levels and fork bonuses) — the part a defender can parry
 * with one move, which the evaluation discounts for the side not to move.
 */
function buildComboTable(threatOnly: boolean): Int32Array {
  const combo = new Int32Array(LEVEL_COUNT ** 4);
  for (let i = 0; i < combo.length; i++) {
    const ls = [i % 9, Math.floor(i / 9) % 9, Math.floor(i / 81) % 9, Math.floor(i / 729) % 9];
    let v = 0;
    let fours = 0;
    let open4 = false;
    let threes = 0;
    for (const l of ls) {
      if (!threatOnly || l >= OPEN4) v += LEVEL_VALUE[l];
      if (l === FOUR) fours++;
      if (l === OPEN4) {
        fours++;
        open4 = true;
      }
      if (l === OPEN3) threes++;
    }
    if (open4 || fours >= 2) v += FORK_DOUBLE_FOUR;
    else if (fours >= 1 && threes >= 1) v += FORK_FOUR_THREE;
    else if (threes >= 2) v += FORK_THREE_THREE;
    combo[i] = v;
  }
  return combo;
}

/** Full value of a cell for a colour. */
export const COMBO_VALUE: Int32Array = buildComboTable(false);
/** The decisive-threat part of COMBO_VALUE. */
export const COMBO_THREAT: Int32Array = buildComboTable(true);
