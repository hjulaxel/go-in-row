import { describe, expect, it } from 'vitest';
import stonesWav from '../assets/stones.wav?inline';
import { RECORDED_TAKES } from './sound';

/** The mono samples of a 16-bit PCM WAV file given as a data: URL. */
function decodeWav(dataUrl: string): { sampleRate: number; samples: Float32Array } {
  const bin = atob(dataUrl.slice(dataUrl.indexOf(',') + 1));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  const view = new DataView(bytes.buffer);
  expect(String.fromCharCode(...bytes.subarray(0, 4)), 'RIFF').toBe('RIFF');
  let off = 12;
  let sampleRate = 0;
  while (off < bytes.length) {
    const id = String.fromCharCode(...bytes.subarray(off, off + 4));
    const len = view.getUint32(off + 4, true);
    if (id === 'fmt ') {
      expect(view.getUint16(off + 8, true), 'PCM').toBe(1);
      expect(view.getUint16(off + 10, true), 'channels').toBe(1);
      expect(view.getUint16(off + 22, true), 'bits').toBe(16);
      sampleRate = view.getUint32(off + 12, true);
    }
    if (id === 'data') {
      const samples = new Float32Array(len / 2);
      for (let i = 0; i < samples.length; i++) samples[i] = view.getInt16(off + 8 + 2 * i, true) / 32768;
      return { sampleRate, samples };
    }
    off += 8 + len + (len & 1);
  }
  throw new Error('no data chunk');
}

describe('assets/stones.wav', () => {
  it('holds RECORDED_TAKES stones of equal length, each landing at its start and fading out', () => {
    const { sampleRate, samples } = decodeWav(stonesWav);
    expect(sampleRate).toBe(48000);
    const len = samples.length / RECORDED_TAKES;
    expect(Number.isInteger(len)).toBe(true);
    expect(len / sampleRate).toBeLessThan(0.3);
    for (let k = 0; k < RECORDED_TAKES; k++) {
      const take = samples.subarray(k * len, (k + 1) * len);
      let peak = 0;
      let at = 0;
      take.forEach((v, i) => {
        if (Math.abs(v) > peak) [peak, at] = [Math.abs(v), i];
      });
      expect(peak, `take ${k}`).toBeGreaterThan(0.2);
      expect(peak, `take ${k}`).toBeLessThan(0.9);
      expect(at / sampleRate, `take ${k} lands late`).toBeLessThan(0.01);
      expect(Math.abs(take[0]), `take ${k} starts with a click`).toBeLessThan(1e-3);
      expect(Math.abs(take[len - 1]), `take ${k} ends with a click`).toBeLessThan(1e-3);
    }
  });
});
