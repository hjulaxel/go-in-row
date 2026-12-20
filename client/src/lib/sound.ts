/**
 * Sound effects, synthesised in code (lib/soundSynth.ts, no asset files) and
 * played through Web Audio. Respect the user's `preferences.sound` by calling
 * setSoundEnabled() — SessionProvider does.
 *
 *   playSound('move');  'capture' | 'start' | 'end' | 'notify' | 'lowTime' | 'error' | 'challenge'
 *
 * Each sound that actually plays is announced as a `gir:sound` window event
 * whose detail is its name.
 */
import { renderSound, type SoundName } from './soundSynth';

export type { SoundName } from './soundSynth';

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

// Unlock on the first interaction.
if (typeof window !== 'undefined') {
  const unlock = () => {
    gestureSeen = true;
    audio();
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
  };
  window.addEventListener('pointerdown', unlock);
  window.addEventListener('keydown', unlock);
}

/**
 * How many takes of a sound to keep. Stones get several, each a little
 * different, so a game doesn't click the same click over and over; the
 * signals stay the same every time.
 */
const TAKES: Partial<Record<SoundName, number>> = { move: 8, capture: 4 };

const takes = new Map<SoundName, AudioBuffer[]>();
let lastTake: AudioBuffer | null = null;

/** A take of `name`: rendered on first use, one per play until the pool is full, then a random one. */
function take(a: AudioContext, name: SoundName): AudioBuffer {
  let pool = takes.get(name);
  if (!pool) takes.set(name, (pool = []));
  if (pool.length < (TAKES[name] ?? 1)) {
    const data = renderSound(name, a.sampleRate);
    const buf = a.createBuffer(1, data.length, a.sampleRate);
    buf.copyToChannel(data, 0);
    pool.push(buf);
    return buf;
  }
  let i = Math.floor(Math.random() * pool.length);
  if (pool.length > 1 && pool[i] === lastTake) i = (i + 1) % pool.length;
  return pool[i];
}

export function playSound(name: SoundName): void {
  if (!enabled) return;
  const a = audio();
  if (!a) return;
  const buf = take(a, name);
  lastTake = buf;
  const src = a.createBufferSource();
  src.buffer = buf;
  const g = a.createGain();
  if (TAKES[name]) {
    // And vary each play a little more: pitch ±2 %, level 0 to −1.5 dB.
    src.playbackRate.value = 0.98 + Math.random() * 0.04;
    g.gain.value = 0.84 + Math.random() * 0.16;
  }
  src.connect(g).connect(a.destination);
  src.start();
  // Say what played, for anyone listening: the e2e suite checks sounds this way.
  window.dispatchEvent(new CustomEvent('gir:sound', { detail: name }));
}
