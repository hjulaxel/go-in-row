/**
 * Sound effects, played through Web Audio. Respect the user's
 * `preferences.sound` by calling setSoundEnabled() — SessionProvider does.
 *
 *   playSound('move');  'capture' | 'start' | 'end' | 'win' | 'lose' | 'notify' | 'lowTime' | 'error' | 'challenge'
 *
 * A placed stone is a recording of real stones (assets/stones.wav, loaded in
 * the background from page load), and a capture is that stone with the
 * captured stones dropping into the lid. Everything else is synthesised in
 * lib/soundSynth.ts, and so are the stones until the recording has loaded,
 * or if it can't.
 *
 * Each sound that actually plays is announced as a `gir:sound` window event
 * whose detail is its name.
 */
import stonesUrl from '../assets/stones.wav';
import { renderLid, renderSound, type SoundName } from './soundSynth';

export type { SoundName } from './soundSynth';

/**
 * assets/stones.wav holds this many takes of a stone, of equal length, back
 * to back: each starts 2 ms before the stone lands and fades out to silence.
 */
export const RECORDED_TAKES = 8;

let enabled = true;
let ctx: AudioContext | null = null;
let gestureSeen = false;

export function setSoundEnabled(on: boolean): void {
  enabled = on;
}

/** Whether the page has had a user gesture, without which browsers refuse to start audio. */
function mayPlay(): boolean {
  if (gestureSeen) return true;
  const activation = (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation;
  return !!activation?.hasBeenActive;
}

/**
 * The shared AudioContext, created (or resumed) only after a user gesture:
 * before that the browser would refuse and log a warning for every sound —
 * e.g. a spectator who never clicked gets one per move.
 */
function audio(): AudioContext | null {
  if (typeof window === 'undefined' || !('AudioContext' in window)) return null;
  if (!mayPlay()) return null;
  if (!ctx) ctx = new AudioContext();
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

if (typeof window !== 'undefined') {
  loadStones();
  // Unlock on the first interaction.
  const unlock = () => {
    gestureSeen = true;
    audio();
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
  };
  window.addEventListener('pointerdown', unlock);
  window.addEventListener('keydown', unlock);
}

/** The recorded stones, once fetched and decoded. */
let recorded: AudioBuffer[] | null = null;

/**
 * Fetches and decodes the recorded stones in the background. An offline
 * context decodes without waiting for a user gesture, so even the first
 * stone is a recorded one; at the recording's own rate, so it isn't
 * resampled until it plays.
 */
function loadStones(): void {
  if (!('OfflineAudioContext' in window)) return;
  const a = new OfflineAudioContext(1, 1, 48000);
  fetch(stonesUrl)
    .then((res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.arrayBuffer();
    })
    .then((bytes) => a.decodeAudioData(bytes))
    .then((sprite) => {
      const len = Math.floor(sprite.length / RECORDED_TAKES);
      const data = sprite.getChannelData(0);
      recorded = Array.from({ length: RECORDED_TAKES }, (_, i) => {
        const buf = a.createBuffer(1, len, sprite.sampleRate);
        buf.copyToChannel(data.subarray(i * len, (i + 1) * len), 0);
        return buf;
      });
    })
    .catch((err) => console.warn('Recorded stones unavailable, synthesising them instead:', err));
}

/** A synthesised sound, or the lid of a capture played after a recorded stone. */
type Synth = SoundName | 'lid';

/**
 * How many takes of a synthesised sound to keep. Stones get several, each a
 * little different, so a game doesn't click the same click over and over;
 * the signals stay the same every time.
 */
const TAKES: Partial<Record<Synth, number>> = { move: 8, capture: 4, lid: 4 };

const takes = new Map<Synth, AudioBuffer[]>();

/** What each pool of takes played last. */
const lastOf = new WeakMap<AudioBuffer[], AudioBuffer>();

/** A random take from `pool`, never the one it gave last time. */
function pick(pool: AudioBuffer[]): AudioBuffer {
  let i = Math.floor(Math.random() * pool.length);
  if (pool.length > 1 && pool[i] === lastOf.get(pool)) i = (i + 1) % pool.length;
  lastOf.set(pool, pool[i]);
  return pool[i];
}

/** A take of `name`: rendered on first use, one per play until the pool is full, then a random one. */
function take(a: AudioContext, name: Synth): AudioBuffer {
  let pool = takes.get(name);
  if (!pool) takes.set(name, (pool = []));
  if (pool.length < (TAKES[name] ?? 1)) {
    const data = name === 'lid' ? renderLid(a.sampleRate) : renderSound(name, a.sampleRate);
    const buf = a.createBuffer(1, data.length, a.sampleRate);
    buf.copyToChannel(data, 0);
    pool.push(buf);
    lastOf.set(pool, buf);
    return buf;
  }
  return pick(pool);
}

/** Plays `buf` now, a stone a little differently each time: pitch ±2 %, level 0 to −1.5 dB. */
function start(a: AudioContext, buf: AudioBuffer, vary: boolean): void {
  const src = a.createBufferSource();
  src.buffer = buf;
  const g = a.createGain();
  if (vary) {
    src.playbackRate.value = 0.98 + Math.random() * 0.04;
    g.gain.value = 0.84 + Math.random() * 0.16;
  }
  src.connect(g).connect(a.destination);
  src.start();
}

export function playSound(name: SoundName): void {
  if (!enabled) return;
  const a = audio();
  if (!a) return;
  if (recorded && (name === 'move' || name === 'capture')) {
    start(a, pick(recorded), true);
    if (name === 'capture') start(a, take(a, 'lid'), true);
  } else {
    start(a, take(a, name), !!TAKES[name]);
  }
  // Say what played, for anyone listening: the e2e suite checks sounds this way.
  window.dispatchEvent(new CustomEvent('gir:sound', { detail: name }));
}
