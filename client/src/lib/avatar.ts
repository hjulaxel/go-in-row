/**
 * Generated avatars: every player without a profile picture gets one, made
 * from their username, so it is the same on every screen and needs nothing
 * stored. It is a small mirrored pattern of black and white stones on a
 * coloured tile, like a tiny position from the game.
 *
 *   const a = generatedAvatar('alice');   // { colors: [top, bottom], cells: 25 × 0|1|2 }
 *
 * Guests ("Anonymous") all share one grey tile.
 */

export const AVATAR_GRID = 5;

export interface GeneratedAvatar {
  /** Tile gradient, light to dark. */
  colors: readonly [string, string];
  /** AVATAR_GRID² cells, row by row: 0 empty, 1 black stone, 2 white stone. Mirrored left to right. */
  cells: readonly (0 | 1 | 2)[];
}

/** Mid-tone tiles that both stone colours stand out on. */
const PALETTE: readonly (readonly [string, string])[] = [
  ['#d27a52', '#b2552f'], // terracotta
  ['#d9a043', '#b67b1e'], // amber
  ['#a3ad4c', '#7f8a2c'], // olive
  ['#62ab73', '#3f8752'], // fern
  ['#45a39a', '#2a7f77'], // teal
  ['#5095cc', '#3272a8'], // blue
  ['#6b7dd2', '#4c5bb0'], // indigo
  ['#9572cc', '#7152ad'], // violet
  ['#c56a9e', '#a3487c'], // orchid
  ['#d1696f', '#b0474e'], // rose
  ['#9a876f', '#78664f'], // taupe
  ['#6593ac', '#45728b'], // steel
];
const GUEST_COLORS = ['#7a7772', '#5c5955'] as const;

/** FNV-1a: a stable 32-bit hash of the seed text. */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** mulberry32: small seeded PRNG in [0, 1). */
function rng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const cache = new Map<string, GeneratedAvatar>();

export function generatedAvatar(username: string, guest = false): GeneratedAvatar {
  const key = guest ? '\u0000guest' : username.toLowerCase();
  const hit = cache.get(key);
  if (hit) return hit;
  const h = hash(guest ? 'Anonymous' : key);
  const next = rng(h);
  const colors = guest ? GUEST_COLORS : PALETTE[h % PALETTE.length];
  const half = Math.ceil(AVATAR_GRID / 2);

  // Draw until the pattern has some body to it: enough stones, both colours.
  let cells: (0 | 1 | 2)[] = [];
  for (let attempt = 0; attempt < 30; attempt++) {
    cells = new Array<0 | 1 | 2>(AVATAR_GRID * AVATAR_GRID).fill(0);
    for (let y = 0; y < AVATAR_GRID; y++) {
      for (let x = 0; x < half; x++) {
        const r = next();
        const v: 0 | 1 | 2 = r < 0.45 ? 0 : r < 0.75 ? 1 : 2;
        cells[y * AVATAR_GRID + x] = v;
        cells[y * AVATAR_GRID + (AVATAR_GRID - 1 - x)] = v;
      }
    }
    const black = cells.filter((c) => c === 1).length;
    const white = cells.filter((c) => c === 2).length;
    if (black >= 3 && white >= 3 && black + white >= 9 && black + white <= 17) break;
  }
  const out: GeneratedAvatar = { colors, cells };
  if (cache.size > 2000) cache.clear();
  cache.set(key, out);
  return out;
}
