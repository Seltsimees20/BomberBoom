// The sound effects. There are no sound files: each one is synthesized once when the sound
// is first switched on, and kept. Playing a finished recording costs next to nothing, and no
// browser can cut off the start of a very short one, such as a footstep. Only a few of them also have
// a voice, which is at the very end.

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
  victory: { wave: 'triangle', steps: [[523.25, 0], [659.25, 0.15], [783.99, 0.3], [1046.5, 0.45]], volume: 0.3, length: 1 },
  gameOver: { wave: 'square', from: 440, to: 110, volume: 0.3, length: 0.8 },
  gameStart: { wave: 'sine', steps: [[783.99, 0], [1046.5, 0.1], [783.99, 0.2]], volume: 0.3, length: 0.5 },
  weaponSwitch: { wave: 'triangle', from: 1200, volume: 0.1, length: 0.08 },
  teleport: { wave: 'sawtooth', from: 200, to: 2000, slide: 'exponential', volume: 0.2, length: 0.3, linearFade: true },
  vortexAppear: { wave: 'sawtooth', from: 120, to: 40, slide: 'exponential', volume: 0.4, length: 1.5, attack: 0.2, linearFade: true },
  fortify: { wave: 'square', from: 150, to: 50, slide: 'exponential', volume: 0.4, length: 0.2 },
  blockPlace: { wave: 'sine', from: 250, to: 100, slide: 'exponential', volume: 0.3, length: 0.1 },
  projectileHit: { wave: 'triangle', from: 1900, to: 700, volume: 0.22, length: 0.09 },
  ricochet: { wave: 'triangle', from: 3100, to: 1500, volume: 0.07, length: 0.11 },
  hit: { wave: 'triangle', steps: [[1568, 0], [2349, 0.03]], volume: 0.26, length: 0.09 },
  airstrikeConfirm: { wave: 'sine', from: 1500, volume: 0.2, length: 0.1 }, // followed by a whoosh
  placeSatchel: { wave: 'square', steps: [[1400, 0], [1900, 0.05]], volume: 0.06, length: 0.1 },
  ringing: { wave: 'sine', from: 3400, volume: 0.07, length: 3 },
  hurt: { wave: 'square', from: 220, to: 90, volume: 0.2, length: 0.12 },
  buy: { wave: 'triangle', steps: [[1318.5, 0], [1975.5, 0.07]], volume: 0.2, length: 0.22 },
  refund: { wave: 'triangle', steps: [[1975.5, 0], [1318.5, 0.07]], volume: 0.2, length: 0.22 },
  hillOurs: { wave: 'triangle', steps: [[523.25, 0], [659.25, 0.08], [783.99, 0.16]], volume: 0.28, length: 0.4 },
  hillTheirs: { wave: 'square', steps: [[392, 0], [311.13, 0.12]], volume: 0.11, length: 0.34 },
  beep: { wave: 'square', from: 2093, volume: 0.09, length: 0.09 },
  planting: { wave: 'square', steps: [[587.33, 0], [880, 0.05]], volume: 0.08, length: 0.12 },
  keypad: { wave: 'square', steps: [[1244.5, 0], [1661.2, 0.04]], volume: 0.1, length: 0.11 },
  letGo: { wave: 'square', from: 330, to: 165, volume: 0.08, length: 0.12 },
  planted: { wave: 'square', steps: [[880, 0], [880, 0.12], [1318.5, 0.24], [1318.5, 0.36]], volume: 0.16, length: 0.6 },
  defused: { wave: 'triangle', steps: [[1046.5, 0], [783.99, 0.12], [1046.5, 0.24], [1568, 0.36]], volume: 0.3, length: 0.8 },
  t: { wave: 'triangle', steps: [[440, 0], [587.33, 0.1]], volume: 0.14, length: 0.35 },
  ct: { wave: 'triangle', steps: [[659.25, 0], [880, 0.1]], volume: 0.14, length: 0.35 },
};

const BURSTS: Partial<Record<SfxName, Burst>> = {
  projectileHit: { length: 0.05, volume: 0.4, filter: 'bandpass', from: 3200 },
  ricochet: { length: 0.045, volume: 0.5, filter: 'highpass', from: 2200 },
  smoke: { length: 1.1, volume: 0.22, filter: 'highpass', from: 2400, to: 900 },
  weaponEmpty: { length: 0.05, volume: 0.2, filter: 'bandpass', from: 4000 },
  throw: { length: 0.22, volume: 0.25, filter: 'bandpass', from: 500, to: 1800 },
  flashbang: { length: 0.45, volume: 0.4, filter: 'highpass', from: 700 },
};

/** A gunshot or an explosion, in layers that all begin at once. */
interface Shot {
  volume: number;
  /** Only what is above so many Hz, for so many seconds. */
  crack: [hz: number, seconds: number, volume: number];
  /** The bang itself. It gets darker while it lasts. */
  bang: [from: number, to: number, seconds: number];
  /** What is around so many Hz. Without it a gun sounds like a drum with a hiss. */
  bark: [hz: number, seconds: number, volume: number];
  /** What you feel in your stomach. */
  thump: [from: number, to: number, seconds: number, volume: number];
  /** How much the walls close by throw back at once, and what comes from far away after that. */
  slap: number;
  echo: [hz: number, seconds: number, volume: number];
  /** What the gun does after that, to load the next one. */
  clicks?: [at: number, hz: number, volume: number][];
}

const SHOTS: Partial<Record<SfxName, Shot>> = {
  shootGun: { volume: 0.46, crack: [2600, 0.03, 0.8], bang: [5200, 900, 0.1], bark: [950, 0.07, 3.2], thump: [185, 75, 0.075, 0.55], slap: 0.3, echo: [1100, 0.3, 0.12], clicks: [[0.075, 3200, 0.1], [0.105, 2400, 0.07]] },
  shootRevolver: { volume: 0.6, crack: [1900, 0.045, 0.9], bang: [4200, 420, 0.2], bark: [700, 0.13, 3.6], thump: [150, 48, 0.15, 0.8], slap: 0.4, echo: [850, 0.7, 0.2], clicks: [[0.29, 2600, 0.08]] },
  shootSmg: { volume: 0.38, crack: [3000, 0.022, 0.7], bang: [6000, 1300, 0.07], bark: [1250, 0.045, 3], thump: [205, 95, 0.055, 0.45], slap: 0.22, echo: [1300, 0.18, 0.08] },
  shootRifle: { volume: 0.48, crack: [2100, 0.036, 0.9], bang: [4800, 620, 0.13], bark: [820, 0.09, 3.6], thump: [165, 58, 0.1, 0.7], slap: 0.34, echo: [900, 0.45, 0.16], clicks: [[0.06, 3600, 0.06]] },
  shootMachineGun: { volume: 0.5, crack: [1700, 0.032, 0.7], bang: [3600, 480, 0.13], bark: [620, 0.1, 3.8], thump: [138, 50, 0.11, 0.8], slap: 0.28, echo: [700, 0.32, 0.14] },
  // With the pump, and with the bolt.
  shootShotgun: { volume: 0.66, crack: [1400, 0.055, 0.8], bang: [3000, 300, 0.26], bark: [520, 0.19, 4], thump: [125, 40, 0.2, 0.9], slap: 0.45, echo: [600, 0.8, 0.24], clicks: [[0.32, 1700, 0.2], [0.45, 2300, 0.18]] },
  shootSniper: { volume: 0.72, crack: [2700, 0.055, 1.1], bang: [5600, 340, 0.3], bark: [660, 0.18, 3.8], thump: [145, 38, 0.23, 0.9], slap: 0.55, echo: [750, 1.4, 0.3], clicks: [[0.62, 2100, 0.12], [0.78, 1600, 0.15], [0.93, 2600, 0.1]] },
  shootRocket: { volume: 0.5, crack: [900, 0.08, 0.5], bang: [1800, 300, 0.5], bark: [420, 0.4, 3], thump: [110, 42, 0.3, 0.8], slap: 0.3, echo: [500, 0.8, 0.5] },
  explosion: { volume: 0.31, crack: [800, 0.05, 0.4], bang: [2300, 110, 0.95], bark: [260, 0.75, 3.4], thump: [92, 27, 0.85, 1.1], slap: 0.35, echo: [420, 1.6, 0.5] },
};

const WHOOSH = { at: 0.1, length: 0.4 };
const FIRE = 4;

export async function renderEffects(noise: AudioBuffer): Promise<Map<SfxName, AudioBuffer>> {
  const done = new Map<SfxName, AudioBuffer>();
  for (const name of SFX) done.set(name, await render(name, noise));
  return done;
}

async function render(name: SfxName, noise: AudioBuffer) {
  const t = TONES[name];
  const b = BURSTS[name];
  const s = SHOTS[name];
  const { at, mp3 } = VOICES[name] ?? { at: 0, mp3: null };
  const voice = mp3 && (await decode(mp3, noise.sampleRate));
  const length = Math.max(
    t?.length ?? 0, b?.length ?? 0, s ? lengthOf(s) : 0, voice ? at + voice.duration : 0, name === 'airstrikeConfirm' ? WHOOSH.at + WHOOSH.length : 0, name === 'fire' ? FIRE : 0,
  );
  const ctx = new OfflineAudioContext(1, Math.ceil(length * noise.sampleRate), noise.sampleRate);
  if (t) tone(ctx, t);
  if (b) burst(ctx, b, noise);
  if (s) shot(ctx, s, noise);
  if (name === 'airstrikeConfirm') whoosh(ctx, noise);
  if (name === 'fire') blaze(ctx, noise);
  if (voice) {
    const source = ctx.createBufferSource();
    source.buffer = voice;
    source.connect(ctx.destination);
    source.start(at);
  }
  return ctx.startRendering();
}

/** Null if this browser cannot read it. Then there are only the tones. */
async function decode(mp3: string, rate: number) {
  const bytes = Uint8Array.from(atob(mp3), (c) => c.charCodeAt(0));
  try {
    return await new OfflineAudioContext(1, 1, rate).decodeAudioData(bytes.buffer);
  } catch {
    return null;
  }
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

const ECHO_DELAY = 0.035;
/** When and how loud the walls close by answer. */
const SLAPS = [[0.021, 0.62], [0.039, 0.45], [0.064, 0.32], [0.098, 0.2]];
const lengthOf = ({ bang, thump, echo, clicks = [] }: Shot) => Math.max(bang[2], thump[2], ECHO_DELAY + echo[1], ...clicks.map(([at]) => at + 0.05));

function shot(ctx: OfflineAudioContext, { volume, crack, bang, bark, thump, slap, echo, clicks = [] }: Shot, noise: AudioBuffer) {
  // Everything goes through something that gives way when it gets too loud. That is what makes it hard.
  const press = ctx.createWaveShaper();
  press.curve = Float32Array.from({ length: 1025 }, (_, i) => Math.tanh(2.6 * (i / 512 - 1)) / Math.tanh(2.6));
  const out = ctx.createGain();
  out.gain.value = volume;
  press.connect(out).connect(ctx.destination);
  for (const [at, loud] of SLAPS) {
    const late = ctx.createDelay(0.2);
    const dull = ctx.createBiquadFilter();
    const less = ctx.createGain();
    late.delayTime.value = at;
    dull.type = 'lowpass';
    dull.frequency.value = 60 / at;
    less.gain.value = slap * loud;
    press.connect(late).connect(dull).connect(less).connect(out);
  }

  /** A piece of noise that starts at once and fades. Each layer takes another piece, or they would add up to one. */
  const layer = (piece: number, at: number, seconds: number, loud: number, type: BiquadFilterType, from: number, to = from, q = 0.7, target: AudioNode = press) => {
    const source = ctx.createBufferSource();
    source.buffer = noise;
    source.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.Q.value = q;
    filter.frequency.setValueAtTime(from, at);
    filter.frequency.exponentialRampToValueAtTime(to, at + seconds);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, 0);
    env.gain.setValueAtTime(0.0001, at);
    env.gain.exponentialRampToValueAtTime(loud, at + 0.001);
    env.gain.exponentialRampToValueAtTime(0.001, at + seconds);
    source.connect(filter).connect(env).connect(target);
    source.start(at, piece, seconds);
  };
  layer(0.05, 0, crack[1], crack[2], 'highpass', crack[0]);
  layer(0.2, 0, bang[2], 1, 'lowpass', bang[0], bang[1], 1);
  layer(0.3, 0, bark[1], bark[2], 'bandpass', bark[0], bark[0] * 0.7, 0.8);
  layer(0.4, ECHO_DELAY, echo[1], echo[2], 'lowpass', echo[0], echo[0] * 0.4);
  for (const [n, [at, hz, loud]] of clicks.entries()) {
    layer(0.6 + n * 0.1, at, 0.03, loud * 4, 'bandpass', hz, hz, 9, out);
    layer(0.65 + n * 0.1, at + 0.012, 0.02, loud * 2, 'highpass', 4000, 4000, 0.7, out);
  }

  const osc = ctx.createOscillator();
  const env = ctx.createGain();
  osc.frequency.setValueAtTime(thump[0], 0);
  osc.frequency.exponentialRampToValueAtTime(thump[1], thump[2]);
  env.gain.setValueAtTime(thump[3], 0);
  env.gain.exponentialRampToValueAtTime(0.001, thump[2]);
  osc.connect(env).connect(press);
  osc.start(0);
  osc.stop(thump[2]);
}

/** A fire that breaks out, and crackles. */
function blaze(ctx: OfflineAudioContext, noise: AudioBuffer) {
  const roar = ctx.createBufferSource();
  const filter = ctx.createBiquadFilter();
  const env = ctx.createGain();
  roar.buffer = noise;
  roar.loop = true;
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(300, 0);
  filter.frequency.exponentialRampToValueAtTime(1700, 0.22);
  filter.frequency.exponentialRampToValueAtTime(420, FIRE);
  env.gain.setValueAtTime(0, 0);
  env.gain.linearRampToValueAtTime(0.5, 0.14);
  env.gain.exponentialRampToValueAtTime(0.16, 0.7);
  env.gain.linearRampToValueAtTime(0, FIRE);
  roar.connect(filter).connect(env).connect(ctx.destination);
  roar.start(0);
  for (let at = 0.3; at < FIRE - 0.1; at += 0.03 + Math.random() * 0.11) {
    const crackle = ctx.createBufferSource();
    const high = ctx.createBiquadFilter();
    const fade = ctx.createGain();
    crackle.buffer = noise;
    high.type = 'bandpass';
    high.frequency.value = 1500 + Math.random() * 3500;
    fade.gain.setValueAtTime(0.12 + Math.random() * 0.3, at);
    fade.gain.exponentialRampToValueAtTime(0.001, at + 0.02);
    crackle.connect(high).connect(fade).connect(ctx.destination);
    crackle.start(at, Math.random() * 0.9, 0.02);
  }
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

/** What is said in bomb plant mode, and how long after the tones it begins, in seconds. These recordings are the game's
 *  own: spoken by Kokoro, an open voice model (Apache 2.0), and made to sound like a radio. MP3 files, as text. */
const VOICES: Partial<Record<SfxName, { at: number; mp3: string }>> = {
  // "Planting the bomb!"
  planting: { at: 0.06, mp3: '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' },
  // "The bomb is planted! Forty seconds!"
  planted: { at: 0.5, mp3: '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' },
  // "The bomb has been defused."
  defused: { at: 0.8, mp3: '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' },
  // "Terrorists win."
  t: { at: 0.24, mp3: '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' },
  // "Counter-terrorists win."
  ct: { at: 0.24, mp3: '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' },
};
