import { describe, expect, it } from 'vitest';
import { renderLid, renderSound, seededRandom, type SoundName } from './soundSynth';

const NAMES: SoundName[] = ['move', 'capture', 'start', 'end', 'win', 'lose', 'notify', 'lowTime', 'error', 'challenge'];

function energy(x: ArrayLike<number>, from = 0, to = x.length): number {
  let e = 0;
  for (let i = from; i < to; i++) e += x[i] * x[i];
  return e;
}

/** `x` through a second-order high-pass (RBJ cookbook) at `freq`. */
function highpass(x: Float32Array, freq: number, sr: number): Float64Array {
  const w = (2 * Math.PI * freq) / sr;
  const alpha = Math.sin(w) / Math.SQRT2;
  const a0 = 1 + alpha;
  const b0 = (1 + Math.cos(w)) / 2 / a0;
  const a1 = (-2 * Math.cos(w)) / a0;
  const a2 = (1 - alpha) / a0;
  const y = new Float64Array(x.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < x.length; i++) {
    y[i] = b0 * (x[i] - 2 * x1 + x2) - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x[i];
    y2 = y1;
    y1 = y[i];
  }
  return y;
}

describe('renderSound', () => {
  it.each(NAMES)('renders %s as clean, bounded samples at common rates', (name) => {
    for (const sr of [44100, 48000]) {
      const x = renderSound(name, sr, seededRandom(7));
      expect(x.length).toBeGreaterThan(sr * 0.05);
      expect(x.length).toBeLessThan(sr * 2);
      let peak = 0;
      for (const v of x) {
        expect(Number.isFinite(v)).toBe(true);
        peak = Math.max(peak, Math.abs(v));
      }
      expect(peak).toBeGreaterThan(0.05);
      expect(peak).toBeLessThanOrEqual(0.9);
      expect(Math.abs(x[x.length - 1])).toBeLessThan(1e-3); // no click at the end
    }
  });

  it('is reproducible with a seeded random, and each stone is a little different', () => {
    const a = renderSound('move', 48000, seededRandom(1));
    expect(renderSound('move', 48000, seededRandom(1))).toEqual(a);
    expect(renderSound('move', 48000, seededRandom(2))).not.toEqual(a);
  });

  it('places a stone with a short, bright click, not a low boop', () => {
    const sr = 48000;
    for (let seed = 1; seed <= 5; seed++) {
      const x = renderSound('move', sr, seededRandom(seed));
      expect(x.length / sr).toBeLessThan(0.2);
      // Real stones put most of their energy around 3–6 kHz.
      expect(energy(highpass(x, 1500, sr)) / energy(x)).toBeGreaterThan(0.75);
      // And it is over quickly.
      expect(energy(x, 0, Math.round(sr * 0.05)) / energy(x)).toBeGreaterThan(0.99);
    }
  });

  it('follows a capture with the captured stones dropping into the lid', () => {
    const sr = 48000;
    const x = renderSound('capture', sr, seededRandom(3));
    const click = Math.round(sr * 0.09);
    expect(x.length / sr).toBeGreaterThan(0.25);
    const after = energy(x, click);
    expect(after / energy(x)).toBeGreaterThan(0.1);
    // The placing click stays the loudest part.
    let peakAfter = 0;
    for (let i = click; i < x.length; i++) peakAfter = Math.max(peakAfter, Math.abs(x[i]));
    let peakClick = 0;
    for (let i = 0; i < click; i++) peakClick = Math.max(peakClick, Math.abs(x[i]));
    expect(peakAfter).toBeLessThan(peakClick);
  });

  it('renders a capture\'s lid on its own, silent where the stone goes', () => {
    const sr = 48000;
    for (let seed = 1; seed <= 5; seed++) {
      const x = renderLid(sr, seededRandom(seed));
      const stone = Math.round(sr * 0.095);
      expect(energy(x, 0, stone)).toBe(0);
      let peak = 0;
      for (const v of x) peak = Math.max(peak, Math.abs(v));
      expect(peak).toBeCloseTo(0.09, 5);
      expect(Math.abs(x[x.length - 1])).toBeLessThan(1e-3);
    }
  });
});
