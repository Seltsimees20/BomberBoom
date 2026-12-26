// The sound effects. There are no sound files: each one is synthesized once when the sound
// is first switched on, and kept. Playing a finished recording costs next to nothing, and no
// browser can cut off the start of a very short one, such as a footstep.

import { SFX, type SfxName } from './names';

type Tone = {
  wave: OscillatorType;
  /** Frequency steps: [Hz, seconds]. */
  steps?: [hz: number, at: number][];
  from?: number;
  to?: number;
  slide?: 'linear' | 'exponential';
  volume: number;
  length: number;
  /** Seconds to fade in. */
  attack?: number;
  linearFade?: boolean;
};

type Burst = {
  length: number;
  volume: number;
  filter?: BiquadFilterType;
  from?: number;
  to?: number;
};

const TONES: Partial<Record<SfxName, Tone>> = {
  playerMove: { wave: 'square', from: 80, volume: 0.1, length: 0.05 },
  uiClick: { wave: 'triangle', from: 880, volume: 0.2, length: 0.1 },
  placeBomb: { wave: 'square', from: 120, volume: 0.3, length: 0.2 },
  powerUp: { wave: 'sine', from: 440, to: 880, volume: 0.2, length: 0.2 },
  playerDie: { wave: 'sawtooth', from: 300, to: 50, volume: 0.3, length: 0.5 },
  shootRocket: { wave: 'sawtooth', from: 50, to: 200, volume: 0.4, length: 0.4 },
  victory: { wave: 'triangle', steps: [[523.25, 0], [659.25, 0.15], [783.99, 0.3], [1046.5, 0.45]], volume: 0.3, length: 1 },
  gameOver: { wave: 'square', from: 440, to: 110, volume: 0.3, length: 0.8 },
  gameStart: { wave: 'sine', steps: [[783.99, 0], [1046.5, 0.1], [783.99, 0.2]], volume: 0.3, length: 0.5 },
  weaponSwitch: { wave: 'triangle', from: 1200, volume: 0.1, length: 0.08 },
  teleport: { wave: 'sawtooth', from: 200, to: 2000, slide: 'exponential', volume: 0.2, length: 0.3, linearFade: true },
  vortexAppear: { wave: 'sawtooth', from: 120, to: 40, slide: 'exponential', volume: 0.4, length: 1.5, attack: 0.2, linearFade: true },
  fortify: { wave: 'square', from: 150, to: 50, slide: 'exponential', volume: 0.4, length: 0.2 },
  blockPlace: { wave: 'sine', from: 250, to: 100, slide: 'exponential', volume: 0.3, length: 0.1 },
  projectileHit: { wave: 'square', from: 2000, volume: 0.15, length: 0.1 },
  airstrikeConfirm: { wave: 'sine', from: 1500, volume: 0.2, length: 0.1 }, // followed by a whoosh
  placeC4: { wave: 'square', steps: [[1400, 0], [1900, 0.05]], volume: 0.06, length: 0.1 },
  ringing: { wave: 'sine', from: 3400, volume: 0.07, length: 3 },
  hurt: { wave: 'square', from: 220, to: 90, volume: 0.2, length: 0.12 },
  buy: { wave: 'triangle', steps: [[1318.5, 0], [1975.5, 0.07]], volume: 0.2, length: 0.22 },
  beep: { wave: 'square', from: 2093, volume: 0.09, length: 0.09 },
  planted: { wave: 'square', steps: [[880, 0], [880, 0.12], [1318.5, 0.24], [1318.5, 0.36]], volume: 0.16, length: 0.6 },
  defused: { wave: 'triangle', steps: [[1046.5, 0], [783.99, 0.12], [1046.5, 0.24], [1568, 0.36]], volume: 0.3, length: 0.8 },
};

const BURSTS: Partial<Record<SfxName, Burst>> = {
  explosion: { length: 0.8, volume: 0.5, filter: 'lowpass', from: 1000, to: 100 },
  shootGun: { length: 0.1, volume: 0.3 },
  shootRifle: { length: 0.07, volume: 0.26, filter: 'lowpass', from: 5200, to: 1800 },
  smoke: { length: 1.1, volume: 0.22, filter: 'highpass', from: 2400, to: 900 },
  weaponEmpty: { length: 0.05, volume: 0.2, filter: 'bandpass', from: 4000 },
  throw: { length: 0.22, volume: 0.25, filter: 'bandpass', from: 500, to: 1800 },
  flashbang: { length: 0.45, volume: 0.4, filter: 'highpass', from: 700 },
};

const WHOOSH = { at: 0.1, length: 0.4 };

export async function renderEffects(noise: AudioBuffer): Promise<Map<SfxName, AudioBuffer>> {
  const done = new Map<SfxName, AudioBuffer>();
  for (const name of SFX) done.set(name, await render(name, noise));
  return done;
}

function render(name: SfxName, noise: AudioBuffer) {
  const t = TONES[name];
  const b = BURSTS[name];
  const length = name === 'airstrikeConfirm' ? WHOOSH.at + WHOOSH.length : (t ?? b)!.length;
  const ctx = new OfflineAudioContext(1, Math.ceil(length * noise.sampleRate), noise.sampleRate);
  if (t) tone(ctx, t);
  if (b) burst(ctx, b, noise);
  if (name === 'airstrikeConfirm') whoosh(ctx, noise);
  return ctx.startRendering();
}

function tone(ctx: OfflineAudioContext, t: Tone) {
  const osc = ctx.createOscillator();
  const env = ctx.createGain();
  osc.type = t.wave;
  if (t.steps) for (const [hz, at] of t.steps) osc.frequency.setValueAtTime(hz, at);
  else {
    osc.frequency.setValueAtTime(t.from!, 0);
    if (t.to && t.slide === 'exponential') osc.frequency.exponentialRampToValueAtTime(t.to, t.length);
    else if (t.to) osc.frequency.linearRampToValueAtTime(t.to, t.length);
  }
  if (t.attack) {
    env.gain.setValueAtTime(0, 0);
    env.gain.linearRampToValueAtTime(t.volume, t.attack);
  } else env.gain.setValueAtTime(t.volume, 0);
  if (t.linearFade) env.gain.linearRampToValueAtTime(0, t.length);
  else env.gain.exponentialRampToValueAtTime(0.001, t.length);
  osc.connect(env).connect(ctx.destination);
  osc.start(0);
  osc.stop(t.length);
}

function burst(ctx: OfflineAudioContext, b: Burst, noise: AudioBuffer) {
  const source = ctx.createBufferSource();
  const env = ctx.createGain();
  source.buffer = noise;
  env.gain.setValueAtTime(b.volume, 0);
  env.gain.exponentialRampToValueAtTime(0.001, b.length);
  if (b.filter) {
    const filter = ctx.createBiquadFilter();
    filter.type = b.filter;
    filter.frequency.setValueAtTime(b.from!, 0);
    if (b.to) filter.frequency.linearRampToValueAtTime(b.to, b.length);
    source.connect(filter).connect(env);
  } else source.connect(env);
  env.connect(ctx.destination);
  source.start(0, 0, b.length);
}

/** The plane flying in after the beep of an airstrike. */
function whoosh(ctx: OfflineAudioContext, noise: AudioBuffer) {
  const { at, length } = WHOOSH;
  const source = ctx.createBufferSource();
  const filter = ctx.createBiquadFilter();
  const env = ctx.createGain();
  source.buffer = noise;
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(200, at);
  filter.frequency.linearRampToValueAtTime(1500, at + length);
  env.gain.setValueAtTime(0, at);
  env.gain.linearRampToValueAtTime(0.3, at + length / 4);
  env.gain.linearRampToValueAtTime(0, at + length);
  source.connect(filter).connect(env).connect(ctx.destination);
  source.start(at, 0, length);
}
