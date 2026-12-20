/**
 * The synthesised sound effects of lib/sound.ts, rendered sample by sample:
 * no asset files and no Web Audio graph. A render is plain arithmetic into a
 * Float32Array, so sound.ts renders each sound once and caches it, and tests
 * and offline previews render the very same sounds outside a browser.
 *
 * A placed stone is normally a recording (assets/stones.wav, see sound.ts);
 * the synthesised stone here stands in until that has loaded, or if it
 * can't, and renderLid() gives a capture's clinks to play after it.
 *
 * The synthesised stones are modelled on recordings of real stones on a wooden
 * board. Placing a stone is a click whose energy sits around 3–6 kHz: a
 * sub-millisecond contact, then a cluster of inharmonic stone modes ringing
 * for 5–20 ms over a little woody body and a soft low thump, all gone within
 * about a tenth of a second. A capture adds the captured stones dropping into
 * the lid: brighter stone-on-stone clinks that ring a little longer. Each
 * render draws new detail from `random`, so no two stones sound quite alike.
 *
 * The signals are struck wood too, marimba notes and a wood-block tick, so
 * they sound like part of the same board instead of electronic beeps. A
 * game's end has three: 'win' rises through a major chord, 'lose' falls
 * slowly through a minor one, and 'end' (a draw, or a game you only
 * watched) falls gently home.
 */
export type SoundName = 'move' | 'capture' | 'start' | 'end' | 'win' | 'lose' | 'notify' | 'lowTime' | 'error' | 'challenge';

/** A source of uniform numbers in [0, 1), like Math.random. */
export type Random = () => number;

/** A seeded Random (mulberry32), for reproducible renders. */
export function seededRandom(seed: number): Random {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Renders one take of a sound as mono samples in [-1, 1] at `sampleRate`. */
export function renderSound(name: SoundName, sampleRate: number, random: Random = Math.random): Float32Array<ArrayBuffer> {
  return render(SOUNDS[name], sampleRate, random);
}

/**
 * Renders the second half of a capture on its own: the captured stones
 * dropping into the lid, without the capturing stone. sound.ts plays it
 * together with a recorded stone, so it starts with the stone's 0.1–0.15 s,
 * silent here.
 */
export function renderLid(sampleRate: number, random: Random = Math.random): Float32Array<ArrayBuffer> {
  return render(LID, sampleRate, random);
}

function render(spec: Spec, sampleRate: number, random: Random): Float32Array<ArrayBuffer> {
  const out: Out = { data: new Float64Array(Math.ceil(spec.seconds * sampleRate)), sr: sampleRate, rnd: random };
  spec.draw(out);
  return finish(out.data, spec.peak);
}

/* ---------------- the sounds ---------------- */

interface Spec {
  /** Room to render into; the silent tail is trimmed off. */
  seconds: number;
  /**
   * Peak level after normalising. The signals are mellow and sustained, so
   * they sound about as loud as a stone at a much lower peak than its click.
   */
  peak: number;
  draw: (o: Out) => void;
}

const C5 = 523.25;
const E5 = 659.26;
const G4 = 392.0;
const G5 = 783.99;
const A5 = 880.0;
const D5 = 587.33;
const D6 = 1174.66;
const D4 = 293.66;
const B3 = 246.94;
const C6 = 1046.5;
const Eb4 = 311.13;
const C4 = 261.63;

const SOUNDS: Record<SoundName, Spec> = {
  move: { seconds: 0.25, peak: 0.65, draw: (o) => stone(o, 0, 1) },
  capture: { seconds: 0.9, peak: 0.65, draw: capture },
  start: {
    seconds: 1.2,
    peak: 0.15,
    draw: (o) => {
      bar(o, 0, C5, 0.8, 0.5);
      bar(o, 0.12, G5, 1, 0.9);
    },
  },
  end: {
    seconds: 1.6,
    peak: 0.19,
    draw: (o) => {
      bar(o, 0, E5, 0.9, 0.45);
      bar(o, 0.15, C5, 0.9, 0.45);
      bar(o, 0.3, G4, 1, 1.1);
    },
  },
  win: {
    seconds: 1.8,
    peak: 0.135,
    draw: (o) => {
      bar(o, 0, C5, 0.75, 0.4);
      bar(o, 0.09, E5, 0.8, 0.4);
      bar(o, 0.18, G5, 0.85, 0.45);
      bar(o, 0.3, C6, 1, 1.3);
    },
  },
  lose: {
    seconds: 2.0,
    peak: 0.25,
    draw: (o) => {
      bar(o, 0, G4, 0.9, 0.5);
      bar(o, 0.22, Eb4, 0.9, 0.55);
      bar(o, 0.44, C4, 1, 1.4);
    },
  },
  notify: {
    seconds: 1.0,
    peak: 0.1,
    draw: (o) => {
      bar(o, 0, A5, 0.85, 0.45);
      bar(o, 0.09, D6, 1, 0.7);
    },
  },
  challenge: {
    seconds: 1.2,
    peak: 0.105,
    draw: (o) => {
      bar(o, 0, D5, 0.9, 0.4);
      bar(o, 0.12, A5, 0.9, 0.4);
      bar(o, 0.24, D6, 1, 0.8);
    },
  },
  lowTime: {
    seconds: 0.4,
    peak: 0.12,
    draw: (o) => {
      woodBlock(o, 0, 1250, 1);
      woodBlock(o, 0.13, 940, 0.8);
    },
  },
  error: {
    seconds: 0.6,
    peak: 0.16,
    draw: (o) => {
      bar(o, 0, D4, 1, 0.22);
      bar(o, 0.11, B3, 1, 0.3);
    },
  },
};

/**
 * The lid alone. Its peak is the loudest clink's in a whole 'capture'
 * (median 0.09 over 40 renders), so it sits under a stone as loud as the
 * synthesised one (the recorded stones are matched to that) as it does in
 * a 'capture'.
 */
const LID: Spec = { seconds: 0.9, peak: 0.09, draw: lid };

/** Modes as [frequency Hz, level, decay time constant ms]. */
type Modes = readonly (readonly [number, number, number])[];

/** The stone's ring on the board: the strongest peaks in recordings of real stones. */
const STONE_MODES: Modes = [
  [2300, 0.3, 10],
  [2850, 0.4, 11],
  [3300, 0.55, 9],
  [3950, 0.5, 12],
  [4250, 0.6, 7],
  [4800, 0.7, 10],
  [5300, 0.55, 6],
  [6050, 0.35, 7],
  [6650, 0.3, 8],
  [7900, 0.15, 5],
];

/**
 * How strongly a stone rings at `freq`, relative to its 3.5–5.5 kHz peak:
 * the spectral envelope of the recordings.
 */
function stoneEnvelope(freq: number): number {
  if (freq < 1500) return 0.1;
  if (freq < 2000) return 0.3;
  if (freq < 3500) return 0.6;
  if (freq < 5500) return 1;
  if (freq < 7000) return 0.6;
  return 0.25;
}

/** The wooden board's body, well below the stone. */
const BOARD_MODES: Modes = [
  [520, 0.12, 9],
  [760, 0.1, 8],
  [1150, 0.12, 7],
  [1650, 0.15, 9],
];

/** Two stones striking each other: a few clear, longer-ringing modes. */
const CLINK_MODES: Modes = [
  [3150, 1, 40],
  [5380, 0.7, 28],
  [8330, 0.45, 18],
];

/** A stone placed on the board. */
function stone(o: Out, at: number, level: number): void {
  const { rnd } = o;
  const pitch = jitter(rnd, 1, 0.04); // each stone, and each spot on the board, a little different
  burst(o, at, level * 0.9, 0.0003, 4500, 0.6); // the contact
  burst(o, at, level * 0.12, 0.005, 4000, 0.5); // a short diffuse tail
  burst(o, at, level * 0.05, 0.03, 2500, 0.5); // and the room around the board
  for (const [f, a, tau] of STONE_MODES) {
    mode(o, at, jitter(rnd, f * pitch, 0.03), level * jitter(rnd, a, 0.4), jitter(rnd, tau, 0.2) / 1000);
  }
  // Many weaker modes between the strong ones, so it clicks rather than pings.
  for (let i = 0; i < 18; i++) {
    const f = 1800 * Math.pow(5, rnd()); // 1.8–9 kHz, spread evenly in pitch
    const tau = 0.012 * Math.pow(3000 / f, 0.7) * (0.5 + rnd() * 0.7); // higher modes die sooner
    mode(o, at, f, level * 0.3 * stoneEnvelope(f) * (0.3 + rnd() * 0.7), tau);
  }
  for (const [f, a, tau] of BOARD_MODES) {
    mode(o, at, jitter(rnd, f, 0.05), level * jitter(rnd, a, 0.3), jitter(rnd, tau, 0.2) / 1000);
  }
  mode(o, at, jitter(rnd, 130, 0.1), level * 0.35, 0.014, 0.003); // the thump of the board
}

/** The capturing stone, then the captured stones dropping into the lid. */
function capture(o: Out): void {
  stone(o, 0, 1);
  lid(o);
}

/** The captured stones dropping into the lid, from 0.1–0.15 s after the capturing stone. */
function lid(o: Out): void {
  const { rnd } = o;
  const count = 3 + Math.floor(rnd() * 3);
  let t = 0.1 + rnd() * 0.05;
  for (let i = 0; i < count; i++) {
    const level = (0.35 - i * 0.05) * jitter(rnd, 1, 0.35);
    clink(o, t, level);
    if (rnd() < 0.4) clink(o, t + 0.006 + rnd() * 0.01, level * 0.35); // a bounce
    t += 0.025 + rnd() * 0.07;
  }
}

/** One captured stone landing on the others in the lid. */
function clink(o: Out, at: number, level: number): void {
  const { rnd } = o;
  const pitch = jitter(rnd, 1, 0.08);
  burst(o, at, level * 0.7, 0.00015, 6000, 0.7);
  for (const [f, a, tau] of CLINK_MODES) {
    mode(o, at, jitter(rnd, f * pitch, 0.015), level * jitter(rnd, a, 0.3), jitter(rnd, tau, 0.25) / 1000);
  }
  mode(o, at, jitter(rnd, 700, 0.1), level * 0.12, 0.02); // the hollow lid
}

/**
 * A marimba note: a struck bar with partials at 1×, 4× and ~10× the
 * fundamental. `ring` is the time it takes to fade by 60 dB.
 */
function bar(o: Out, at: number, freq: number, level: number, ring: number): void {
  const tau = ring / 6.9;
  mode(o, at, freq, level, tau, 0.0015);
  mode(o, at, freq * 4, level * 0.25, tau / 3.5, 0.0008);
  mode(o, at, freq * 9.8, level * 0.06, tau / 8, 0.0004);
  burst(o, at, level * 0.12, 0.0006, 2500, 0.8); // the mallet
}

/** A dry wood-block tick. */
function woodBlock(o: Out, at: number, freq: number, level: number): void {
  burst(o, at, level * 0.5, 0.0004, freq * 2, 1);
  mode(o, at, freq, level, 0.035);
  mode(o, at, freq * 2.32, level * 0.35, 0.012);
  mode(o, at, freq * 3.9, level * 0.15, 0.006);
}

/* ---------------- building blocks ---------------- */

interface Out {
  readonly data: Float64Array;
  readonly sr: number;
  readonly rnd: Random;
}

/** `x` moved at random by up to ±`by` of itself. */
function jitter(rnd: Random, x: number, by: number): number {
  return x * (1 + (rnd() * 2 - 1) * by);
}

/**
 * A damped sine starting at `at` seconds: level `amp`, falling by 1/e every
 * `tau` seconds, its onset softened over `rise` seconds if given. Runs a
 * two-pole resonator instead of calling Math.sin for every sample.
 */
function mode(o: Out, at: number, freq: number, amp: number, tau: number, rise = 0): void {
  const { data, sr } = o;
  if (freq <= 0 || freq >= sr * 0.45 || tau <= 0) return;
  const start = Math.round(at * sr);
  const n = Math.min(data.length - start, Math.ceil(tau * sr * 11.5)); // down 100 dB
  const w = (2 * Math.PI * freq) / sr;
  const r = Math.exp(-1 / (tau * sr));
  const c = 2 * r * Math.cos(w);
  const r2 = r * r;
  const qa = rise > 0 ? Math.exp(-1 / (rise * sr)) : 0;
  let q = 1;
  let y1 = 0;
  let y2 = 0;
  for (let k = 0; k < n; k++) {
    // y[k] = amp · r^k · sin(w·k)
    const y = k === 1 ? amp * r * Math.sin(w) : c * y1 - r2 * y2;
    y2 = y1;
    y1 = y;
    q *= qa;
    data[start + k] += y * (1 - q);
  }
}

/** A burst of noise at `at` seconds: level `amp`, decaying with `tau`, band-passed around `freq`. */
function burst(o: Out, at: number, amp: number, tau: number, freq: number, q: number): void {
  const { data, sr, rnd } = o;
  const start = Math.round(at * sr);
  const n = Math.min(data.length - start, Math.ceil(tau * sr * 9.3) + 64); // down 80 dB, plus the filter's ring
  const filter = bandpass(freq, q, sr);
  const k = Math.exp(-1 / (tau * sr));
  let env = amp;
  for (let i = 0; i < n; i++) {
    data[start + i] += filter((rnd() * 2 - 1) * env);
    env *= k;
  }
}

/** A band-pass biquad (RBJ cookbook, 0 dB peak). */
function bandpass(freq: number, q: number, sr: number): (x: number) => number {
  const w = (2 * Math.PI * Math.min(freq, sr * 0.45)) / sr;
  const alpha = Math.sin(w) / (2 * q);
  const a0 = 1 + alpha;
  const b0 = alpha / a0;
  const a1 = (-2 * Math.cos(w)) / a0;
  const a2 = (1 - alpha) / a0;
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  return (x) => {
    const y = b0 * (x - x2) - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    return y;
  };
}

/** Normalises to `peak`, trims the inaudible tail and fades out what is left of it. */
function finish(data: Float64Array, peak: number): Float32Array<ArrayBuffer> {
  let max = 0;
  for (const x of data) max = Math.max(max, Math.abs(x));
  const gain = max > 0 ? peak / max : 0;
  let end = data.length;
  while (end > 0 && Math.abs(data[end - 1] * gain) < 1e-4) end--; // −80 dBFS
  const out = new Float32Array(end);
  for (let i = 0; i < end; i++) out[i] = data[i] * gain;
  const fade = Math.min(end, 256);
  for (let i = 1; i <= fade; i++) out[end - i] *= (i - 1) / fade;
  return out;
}
