/**
 * Small deterministic random helpers for the AI. Pure TypeScript so they run
 * in Node worker threads and browser Web Workers alike.
 */

/** A source of uniform randomness in [0, 1). */
export type Rng = () => number;

/** mulberry32 — tiny, fast, good enough for games, tests and Zobrist keys. */
export function seededRandom(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Standard normal sample (Box–Muller) drawn from `rng`. */
export function gaussian(rng: Rng): number {
  let u = 0;
  while (u <= Number.EPSILON) u = rng();
  const v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/** Monotonic-ish millisecond clock available in Node and browsers. */
export const now: () => number = (() => {
  const perf = (globalThis as { performance?: { now(): number } }).performance;
  return perf && typeof perf.now === 'function' ? () => perf.now() : () => Date.now();
})();
