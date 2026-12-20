/**
 * Hand-drawn shapes for the Paper theme (five in a row on squared paper):
 * crosses for Black, circles for White, the stroke through a winning row.
 * Each shape varies a little by a seed (the point's index), the way quick pen
 * marks do, but stays the same from render to render.
 */

/** Small deterministic PRNG (mulberry32): the same seed gives the same marks. */
function rng(seed: number): () => number {
  let a = (seed * 2654435761) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const f = (n: number) => Math.round(n * 1000) / 1000;

/** A cross of two slightly bowed strokes, about 0.6 cells wide. */
export function crossPath(cx: number, cy: number, seed: number): string {
  const r = rng(seed + 1);
  const j = (k: number) => (r() - 0.5) * k;
  const s = 0.27 + j(0.03);
  const stroke = (x1: number, y1: number, x2: number, y2: number) => {
    const ax = cx + x1 + j(0.05);
    const ay = cy + y1 + j(0.05);
    const bx = cx + x2 + j(0.05);
    const by = cy + y2 + j(0.05);
    // Bow the stroke a touch to one side, like a quick pen line.
    const bow = j(0.08);
    const mx = (ax + bx) / 2 + (by - ay) * bow;
    const my = (ay + by) / 2 - (bx - ax) * bow;
    return `M${f(ax)} ${f(ay)}Q${f(mx)} ${f(my)} ${f(bx)} ${f(by)}`;
  };
  return stroke(-s, -s, s, s) + stroke(s, -s, -s, s);
}

/** A circle drawn in one go: slightly uneven, its end running past its start. */
export function circlePath(cx: number, cy: number, seed: number): string {
  const r = rng(seed + 7);
  const base = 0.29 + (r() - 0.5) * 0.03;
  const start = r() * Math.PI * 2;
  const squash = 1 + (r() - 0.5) * 0.1;
  const tilt = r() * Math.PI;
  const n = 10;
  const sweep = Math.PI * 2 * (1.04 + r() * 0.06);
  const pts: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const t = start + (sweep * i) / n;
    // The radius drifts outward towards the end, so the overlap doesn't sit on the start.
    const rad = base * (1 + (r() - 0.5) * 0.04 + (i / n) * 0.05);
    const x = Math.cos(t) * rad * squash;
    const y = Math.sin(t) * rad;
    pts.push([cx + x * Math.cos(tilt) - y * Math.sin(tilt), cy + x * Math.sin(tilt) + y * Math.cos(tilt)]);
  }
  return smooth(pts);
}

/** A pen stroke through a winning row: runs a little past both ends, slightly bowed. */
export function strikePath(x1: number, y1: number, x2: number, y2: number, seed: number): string {
  const r = rng(seed + 13);
  const len = Math.hypot(x2 - x1, y2 - y1) || 1;
  const ux = (x2 - x1) / len;
  const uy = (y2 - y1) / len;
  // Past the end marks: a diagonal cross reaches 0.38 along its own diagonal.
  const o1 = 0.5 + r() * 0.12;
  const o2 = 0.5 + r() * 0.12;
  const sx = x1 - ux * o1;
  const sy = y1 - uy * o1;
  const ex = x2 + ux * o2;
  const ey = y2 + uy * o2;
  const bow = (r() - 0.5) * 0.18;
  const mx = (sx + ex) / 2 - uy * bow;
  const my = (sy + ey) / 2 + ux * bow;
  return `M${f(sx)} ${f(sy)}Q${f(mx)} ${f(my)} ${f(ex)} ${f(ey)}`;
}

/** Catmull-Rom through the points, as cubic Béziers. */
function smooth(p: [number, number][]): string {
  let d = `M${f(p[0][0])} ${f(p[0][1])}`;
  for (let i = 0; i < p.length - 1; i++) {
    const p0 = p[Math.max(0, i - 1)];
    const p1 = p[i];
    const p2 = p[i + 1];
    const p3 = p[Math.min(p.length - 1, i + 2)];
    const c1x = p1[0] + (p2[0] - p0[0]) / 6;
    const c1y = p1[1] + (p2[1] - p0[1]) / 6;
    const c2x = p2[0] - (p3[0] - p1[0]) / 6;
    const c2y = p2[1] - (p3[1] - p1[1]) / 6;
    d += `C${f(c1x)} ${f(c1y)} ${f(c2x)} ${f(c2y)} ${f(p2[0])} ${f(p2[1])}`;
  }
  return d;
}
