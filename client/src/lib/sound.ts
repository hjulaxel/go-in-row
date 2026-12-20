/**
 * Synthesised sound effects (Web Audio, no asset files). Respect the user's
 * `preferences.sound` by calling setSoundEnabled() — SessionProvider does.
 *
 *   playSound('move');  'capture' | 'start' | 'end' | 'notify' | 'lowTime' | 'error' | 'challenge'
 */
export type SoundName = 'move' | 'capture' | 'start' | 'end' | 'notify' | 'lowTime' | 'error' | 'challenge';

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

/** Wooden "clack": filtered noise burst + short low thump. */
function clack(a: AudioContext, at: number, gain = 0.5): void {
  const len = Math.floor(a.sampleRate * 0.05);
  const buf = a.createBuffer(1, len, a.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 6);
  const src = a.createBufferSource();
  src.buffer = buf;
  const bp = a.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = 2200;
  bp.Q.value = 1.4;
  const g = a.createGain();
  g.gain.value = gain;
  src.connect(bp).connect(g).connect(a.destination);
  src.start(at);

  const osc = a.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(240, at);
  osc.frequency.exponentialRampToValueAtTime(120, at + 0.06);
  const og = a.createGain();
  og.gain.setValueAtTime(gain * 0.6, at);
  og.gain.exponentialRampToValueAtTime(0.001, at + 0.08);
  osc.connect(og).connect(a.destination);
  osc.start(at);
  osc.stop(at + 0.09);
}

function tone(a: AudioContext, freq: number, at: number, dur: number, gain = 0.18, type: OscillatorType = 'sine'): void {
  const osc = a.createOscillator();
  osc.type = type;
  osc.frequency.value = freq;
  const g = a.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(gain, at + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  osc.connect(g).connect(a.destination);
  osc.start(at);
  osc.stop(at + dur + 0.02);
}

export function playSound(name: SoundName): void {
  if (!enabled) return;
  const a = audio();
  if (!a) return;
  const t = a.currentTime + 0.01;
  switch (name) {
    case 'move':
      clack(a, t);
      break;
    case 'capture':
      clack(a, t, 0.55);
      clack(a, t + 0.07, 0.3);
      clack(a, t + 0.12, 0.22);
      break;
    case 'start':
      tone(a, 523, t, 0.18);
      tone(a, 784, t + 0.12, 0.3);
      break;
    case 'end':
      tone(a, 659, t, 0.2);
      tone(a, 523, t + 0.15, 0.2);
      tone(a, 392, t + 0.3, 0.45);
      break;
    case 'notify':
      tone(a, 880, t, 0.12, 0.12);
      tone(a, 1175, t + 0.09, 0.22, 0.1);
      break;
    case 'challenge':
      tone(a, 587, t, 0.14, 0.14, 'triangle');
      tone(a, 880, t + 0.12, 0.14, 0.14, 'triangle');
      tone(a, 1175, t + 0.24, 0.3, 0.12, 'triangle');
      break;
    case 'lowTime':
      tone(a, 1000, t, 0.06, 0.08, 'square');
      break;
    case 'error':
      tone(a, 180, t, 0.15, 0.12, 'sawtooth');
      break;
  }
}
