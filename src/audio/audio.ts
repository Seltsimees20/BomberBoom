// Switches sound on and off, plays effects and keeps the music going. And at the end: files of your own, and voice chat.

import { Store } from '../app/store';
import { VOICE_PIECE, VOICE_RATE, VoicePacker, unpackVoice } from '../net/packets';
import { renderEffects, renderGuns } from './effects';
import { Music } from './music';
import type { SfxName } from './names';

/** Shortest time between two of the same sound, so a chain of 30 bombs does not become a roar. */
const GAP: Partial<Record<SfxName, number>> = { explosion: 0.045, blockPlace: 0.05, playerMove: 0.03, ricochet: 0.03, hit: 0.04 };

/** These play a little higher or lower each time, so many in a row do not sound like a machine. */
const VARIED: SfxName[] = ['explosion', 'ricochet', 'hurt', 'playerMove', 'blockPlace', 'keypad', 'tools'];

/** Where a sound comes from: on which side, from -1 on the left to 1 on the right, and how far away, from 0 to 1. In how
 *  many seconds, and how fast it is played: if that is less than 1, it is longer and deeper. */
interface Placing {
  side?: number;
  distance?: number;
  after?: number;
  pace?: number;
}

class Audio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private musicGain!: GainNode;
  private sfxGain!: GainNode;
  private noise!: AudioBuffer;
  /** For most of them there is only one recording. If there are more, it takes turns. */
  private effects = new Map<SfxName, AudioBuffer[]>();
  private turn = 0;
  /** Whether somebody is about to hear the guns of bomb plant mode, and whether they are being made. */
  private guns = { areWanted: false, areMade: false };
  /** The shots that can still be heard, the oldest first. */
  private shots: Playing[] = [];
  private music: Music | null = null;
  private wanted: number | null = null;
  private lastPlayed = new Map<SfxName, number>();
  private muted = true;
  private volumes = { music: 0.2, sfx: 0.4 };
  /** Files that are played instead of the sounds of the game: those of this site for everybody, and before them those
   *  that somebody has chosen on this computer. */
  private clips = { site: new Map<SfxName, Clip>(), mine: new Map<SfxName, Clip>() };
  /** What those on this computer are called. */
  readonly files = new Store<Partial<Record<OwnSound, string>>>({});
  private isLoaded = false;
  /** Of the sounds that can be long, those that can be heard right now. */
  private running = new Map<SfxName, Playing>();

  /** Browsers only allow sound after a click or key press, so this is called on every one. */
  unlock() {
    if (!this.ctx) {
      try {
        this.ctx = new AudioContext();
      } catch {
        return;
      }
      const { ctx } = this;
      // Keeps many sounds at once from distorting.
      const limiter = ctx.createDynamicsCompressor();
      limiter.connect(ctx.destination);
      this.master = ctx.createGain();
      this.musicGain = ctx.createGain();
      this.sfxGain = ctx.createGain();
      this.musicGain.connect(this.master);
      this.sfxGain.connect(this.master);
      this.master.connect(limiter);

      // One second of noise, the raw material of every explosion, shot and drum.
      this.noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const samples = this.noise.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      void renderEffects(this.noise, this.effects).then(() => this.makeGuns());
      void this.load();
      this.apply();
      this.updateMusic();
    }
    // Safari also stops the sound ("interrupted") after a call or a visit to another app.
    if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
  }

  /** From now on there are also the guns of bomb plant mode, unless the sound is off. */
  wantGuns() {
    this.guns.areWanted = true;
    this.makeGuns();
  }

  private makeGuns() {
    // The last one of the usual sounds is the rocket. Until then it does not begin with these.
    if (!this.guns.areWanted || this.guns.areMade || this.muted || !this.effects.has('shootRocket')) return;
    this.guns.areMade = true;
    void renderGuns(this.noise, this.effects);
  }

  /** Where everything is played, for whoever has something of their own to play. Null until the first click. */
  get context() {
    return this.ctx;
  }

  configure(settings: { muted: boolean; music: number; sfx: number }) {
    this.muted = settings.muted;
    this.volumes = settings;
    this.apply();
    this.updateMusic();
    this.makeGuns();
  }

  private apply() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(this.muted ? 0 : 1, now, 0.01);
    this.musicGain.gain.setTargetAtTime(this.volumes.music, now, 0.01);
    this.sfxGain.gain.setTargetAtTime(this.volumes.sfx, now, 0.01);
  }

  /** The song for a round, or null for silence. */
  playMusic(round: number | null) {
    if (this.wanted === round) return;
    this.wanted = round;
    this.music?.stop();
    this.music = null;
    this.updateMusic();
  }

  private updateMusic() {
    const audible = this.ctx && !this.muted && this.volumes.music > 0 && this.wanted !== null;
    if (audible && !this.music) this.music = new Music(this.ctx!, this.musicGain, this.noise, this.wanted!);
    else if (!audible && this.music) {
      this.music.stop();
      this.music = null;
    }
  }

  play(name: SfxName, volume = 1, { side = 0, distance = 0, after = 0, pace = 1 }: Placing = {}) {
    const { ctx } = this;
    const clip = this.clipFor(name);
    const takes = this.effects.get(name) ?? [];
    const effect = clip?.buffer ?? takes[this.turn++ % takes.length];
    if (!ctx || !effect || this.muted || ctx.state !== 'running' || volume < 0.003) return;
    if ((name === 'keypad' && this.clipFor('planting')) || (name === 'tools' && this.clipFor('defusing'))) return; // whoever has their own file for that wants to hear only that
    const now = ctx.currentTime;
    if (now - (this.lastPlayed.get(name) ?? -1) < (GAP[name] ?? 0.01)) return;
    this.lastPlayed.set(name, now);

    const source = ctx.createBufferSource();
    const out = ctx.createGain();
    source.buffer = effect;
    // Of the guns there are several takes, so that is not as much there.
    const vary = VARIED.includes(name) ? 0.06 : takes.length > 1 ? 0.025 : 0;
    source.playbackRate.value = pace * (1 + vary * (2 * Math.random() - 1));
    out.gain.value = volume * (clip ? this.gainFor(name, clip) : 1);
    let last: AudioNode = source.connect(out);
    if (distance > 0.1) {
      // From far away only the low part gets here.
      const dull = ctx.createBiquadFilter();
      dull.type = 'lowpass';
      dull.frequency.value = 18_000 * 0.05 ** distance;
      last = last.connect(dull);
    }
    if (Math.abs(side) > 0.05) {
      const pan = ctx.createStereoPanner();
      pan.pan.value = side;
      last = last.connect(pan);
    }
    last.connect(this.sfxGain);
    const start = now + after;
    if (isShot(name)) {
      // A file of somebody's own may begin with silence, and go on for a minute.
      const from = clip?.begins ?? 0;
      const end = start + Math.min(LONGEST_SHOT, effect.duration - from);
      source.start(start, from);
      if (effect.duration - from > LONGEST_SHOT) fade({ source, out, end }, end - 0.4, 0.08);
      this.shots = this.shots.filter((shot) => shot.end > now);
      if (this.shots.length >= MOST_SHOTS) fade(this.shots.shift()!, now, 0.03);
      this.shots.push({ source, out, end });
      return;
    }
    source.start(start);
    if (!OWN_SOUNDS.some((own) => own === name)) return;
    this.stop(name);
    this.running.set(name, { source, out, end: start + effect.duration });
  }

  /** How many seconds one of the long ones still goes on, but at most so many. */
  leftOf(name: LongSound, most: number) {
    return this.ctx ? Math.max(0, Math.min(most, (this.running.get(name)?.end ?? 0) - this.ctx.currentTime)) : 0;
  }

  /** Whether somebody has a file of their own for this. */
  hasFile = (name: LongSound) => this.clipFor(name) !== undefined;

  /** Ends sounds that would go on for longer than what they are about. */
  stop(...names: SfxName[]) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    for (const name of names) {
      const playing = this.running.get(name);
      this.running.delete(name);
      if (playing) fade(playing, now, 0.02);
    }
  }

  // --- Files of your own ---------------------------------------------------------------

  /** Makes it as loud as what it is played instead of. */
  private gainFor(name: SfxName, { loudest, peak }: Clip) {
    if (loudest === 0) return 1;
    const [take] = this.effects.get(name) ?? [];
    return Math.min((isShot(name) && take ? levelOf(take).loudest : LOUDNESS) / loudest, 1 / peak);
  }

  private clipFor = (name: SfxName) => this.clips.mine.get(name) ?? this.clips.site.get(name);

  /** Gets the files that there are. Whatever does not work is left out, and then the game has its own sound. */
  async load() {
    if (this.isLoaded) return;
    this.isLoaded = true;
    const { mine, site } = this.clips;
    await Promise.allSettled(
      [...OWN_SOUNDS, ...OWN_SHOTS].flatMap((name) => [
        database<Kept | undefined>('readonly', (sounds) => sounds.get(name)).then(async (kept) => {
          if (!kept || mine.has(soundOf(name))) return;
          mine.set(soundOf(name), await readClip(kept.data));
          this.files.update({ [name]: kept.name });
        }),
        SITE_SOUNDS[name] && loadFile(SITE_SOUNDS[name]).then(async (data) => site.set(soundOf(name), await readClip(data))),
      ]),
    );
  }

  /** Somebody has chosen a file. Returns what is wrong with it, if anything is. */
  async choose(name: OwnSound, file: File): Promise<string | null> {
    if (file.size > BIGGEST) return 'That file is too big. The most is 20 MB.';
    const data = await file.arrayBuffer();
    const clip = await readClip(data).catch(() => null);
    if (!clip) return 'This browser cannot read that file. Try a WAV or an MP3.';
    if (clip.buffer.duration > LONGEST) return 'That is too long. The most is one minute.';
    this.clips.mine.set(soundOf(name), clip);
    this.files.update({ [name]: file.name });
    try {
      await database('readwrite', (sounds) => sounds.put({ name: file.name, data } satisfies Kept, name));
      return null;
    } catch {
      return 'It works for now, but this browser does not keep it for the next time.';
    }
  }

  /** Back to the sound of the game. */
  forget(name: OwnSound) {
    this.stop(soundOf(name));
    this.clips.mine.delete(soundOf(name));
    this.files.update({ [name]: undefined });
    void database('readwrite', (sounds) => sounds.delete(name)).catch(() => {});
  }
}

/** The sounds that somebody can have a file of their own for, by what the file is called. These ones can be long, so each of them
 *  only goes on until it is played again. */
export const OWN_SOUNDS = ['planting', 'planted', 'defusing', 'defused', 't', 'ct'] as const;
const SHOTS = {
  pistol: 'shootGun', duals: 'shootDuals', burstpistol: 'shootBurst', autopistol: 'shootAutoPistol', revolver: 'shootRevolver',
  smg: 'shootSmg', shotgun: 'shootShotgun', silencedsmg: 'shootQuietSmg', autoshotgun: 'shootAutoShotgun', rocket: 'shootRocket', machinegun: 'shootMachineGun',
  scout: 'shootScout', lightrifle: 'shootLightRifle', rifle: 'shootRifle', silencedrifle: 'shootQuietRifle', sniper: 'shootSniper', autosniper: 'shootAutoSniper',
} as const satisfies Record<string, SfxName>;
/** And the guns. */
export const OWN_SHOTS = Object.keys(SHOTS) as (keyof typeof SHOTS)[];
type LongSound = (typeof OWN_SOUNDS)[number];
export type OwnSound = LongSound | keyof typeof SHOTS;
export const soundOf = (name: OwnSound): SfxName => (name in SHOTS ? SHOTS[name as keyof typeof SHOTS] : (name as LongSound));
const isShot = (name: SfxName) => Object.values<SfxName>(SHOTS).includes(name);

/** So many shots at once are enough. Then the oldest one, of which only the end is left, makes room. */
const MOST_SHOTS = 32;
/** Longer than so many seconds no shot goes on, whatever file it is. */
const LONGEST_SHOT = 4;

interface Playing {
  source: AudioBufferSourceNode;
  out: GainNode;
  end: number;
}

/** Lets it end from a moment on, without a click. */
function fade({ source, out }: Playing, at: number, seconds: number) {
  out.gain.setTargetAtTime(0, at, seconds);
  source.stop(at + 6 * seconds);
}

/** In bytes, and in seconds. */
const BIGGEST = 20_000_000;
const LONGEST = 60;

interface Clip extends Level {
  buffer: AudioBuffer;
}

interface Level {
  /** How loud the loudest tenth of a second is, and the very loudest moment. */
  loudest: number;
  peak: number;
  /** After so many seconds there is something to hear. */
  begins: number;
}

/** So loud a file is played. For a gun it is as loud as the game's own sound for that. */
const LOUDNESS = 0.32;

/** Reads any kind of file that this browser knows. */
async function readClip(data: ArrayBuffer): Promise<Clip> {
  const buffer = await new OfflineAudioContext(1, 1, 48_000).decodeAudioData(data.slice(0)); // it takes away what it is given
  return { buffer, ...levelOf(buffer) };
}

const levels = new WeakMap<AudioBuffer, Level>();

function levelOf(buffer: AudioBuffer): Level {
  const known = levels.get(buffer);
  if (known) return known;
  let [loudest, peak] = [0, 0];
  const step = Math.ceil(buffer.sampleRate / 10);
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const samples = buffer.getChannelData(channel);
    for (let from = 0; from < samples.length; from += step) {
      let sum = 0;
      for (let i = from; i < Math.min(samples.length, from + step); i++) {
        sum += samples[i] ** 2;
        peak = Math.max(peak, Math.abs(samples[i]));
      }
      loudest = Math.max(loudest, Math.sqrt(sum / step));
    }
  }
  let first = buffer.length;
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const at = buffer.getChannelData(channel).findIndex((v) => Math.abs(v) > 0.04 * peak);
    if (at >= 0) first = Math.min(first, at);
  }
  const level = { loudest, peak, begins: peak === 0 ? 0 : Math.max(0, first / buffer.sampleRate - 0.002) };
  levels.set(buffer, level);
  return level;
}

/** The whole address of every file, by its name without the ending. The tests on GitHub get here too as soon as there is
 *  a file, and they run without a browser: so nothing in here may need a page. */
export const addressesOf = (files: Record<string, string>): Partial<Record<OwnSound, string>> =>
  Object.fromEntries(Object.entries(files).map(([path, url]) => [path.slice(2, path.lastIndexOf('.')).toLowerCase(), new URL(url, import.meta.url).href]));

/** Files that lie next to this one and are called planting, planted, defusing, defused, t or ct, whatever their ending is. They
 *  are for everybody who plays on this site, see README.md. */
export const SITE_SOUNDS = addressesOf(
  import.meta.glob<string>('./*.{wav,mp3,ogg,oga,opus,m4a,aac,flac,webm,WAV,MP3,OGG,M4A,FLAC}', { eager: true, query: '?url', import: 'default' }),
);

/** Without internet it comes from where the whole game is kept, see webapp.ts. */
async function loadFile(url: string) {
  const answer = await fetch(url).catch(() => caches.match(url));
  if (!answer?.ok) throw new Error(`${url} is not there`);
  return answer.arrayBuffer();
}

/** A file in the browser's database, by the name of the sound. */
interface Kept {
  name: string;
  data: ArrayBuffer;
}

function database<T>(mode: IDBTransactionMode, use: (sounds: IDBObjectStore) => IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    const opening = indexedDB.open('bomberboom', 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore('sounds');
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const db = opening.result;
      const transaction = db.transaction('sounds', mode);
      const request = use(transaction.objectStore('sounds'));
      transaction.oncomplete = () => {
        db.close();
        resolve(request.result);
      };
      transaction.onabort = () => {
        db.close();
        reject(transaction.error);
      };
    };
  });
}

export const audio = new Audio();

// --- Voice chat ----------------------------------------------------------------------
//
// The microphone is cut into pieces of 40 ms, and whoever is allowed to hear them gets them by way of the host, see packets.ts.
// It is off until somebody switches it on, and off again as soon as they leave the room.

/** These two run next to the page, where nothing holds them up. One takes pieces from the microphone, and the other one plays
 *  those of somebody else. Plain JavaScript, because the browser gets it as text. */
export const WORKLET = `
const PIECE = ${VOICE_PIECE};
const RATE = ${VOICE_RATE};

class Ear extends AudioWorkletProcessor {
  constructor() {
    super();
    this.isOn = true;
    this.piece = new Float32Array(PIECE);
    this.n = 0;
    this.at = 0;
    this.last = 0;
    // Without what is too high for so few samples: four filters in a row.
    const w = (2 * Math.PI * Math.min(7000, 0.45 * sampleRate)) / sampleRate;
    this.filters = [0.51, 0.601, 0.9, 2.563].map((q) => {
      const a = Math.sin(w) / (2 * q);
      const c = Math.cos(w);
      return { b: (1 - c) / 2 / (1 + a), a1: (-2 * c) / (1 + a), a2: (1 - a) / (1 + a), x1: 0, x2: 0, y1: 0, y2: 0 };
    });
    this.port.onmessage = () => (this.isOn = false);
  }

  process([[input]]) {
    if (!input) return this.isOn;
    for (let v of input) {
      for (const f of this.filters) {
        const y = f.b * (v + 2 * f.x1 + f.x2) - f.a1 * f.y1 - f.a2 * f.y2;
        f.x2 = f.x1;
        f.x1 = v;
        f.y2 = f.y1;
        f.y1 = y;
        v = y;
      }
      // at: how far it is from the last sample to the next one that is needed.
      for (; this.at < 1; this.at += sampleRate / RATE) {
        this.piece[this.n++] = this.last + (v - this.last) * this.at;
        if (this.n < PIECE) continue;
        this.port.postMessage(this.piece);
        this.n = 0;
      }
      this.at -= 1;
      this.last = v;
    }
    return this.isOn;
  }
}

class Mouth extends AudioWorkletProcessor {
  constructor() {
    super();
    this.isOn = true;
    /** What has arrived, by its number, and the number that comes next. */
    this.pieces = new Map();
    this.next = 0;
    /** The one that is being played, how far, and how loud. */
    this.piece = null;
    this.i = 0;
    this.loud = 1;
    this.isPlaying = false;
    this.waited = 0;
    /** So many should be there before it begins. The worse the connection, the more. And how many there were this time. */
    this.wanted = 2;
    this.began = 2;
    this.missed = 0;
    this.good = 0;
    /** Two pieces that do not belong together go over into each other. */
    this.old = 0;
    this.mix = 0;
    this.near = [0, 0, 0, 0];
    this.at = 0;
    this.port.onmessage = ({ data }) => (data ? this.take(data) : (this.isOn = false));
  }

  take(piece) {
    const ahead = ((piece.n - this.next + 98304) & 65535) - 32768;
    if (Math.abs(ahead) > 50) {
      this.pieces.clear(); // that is a new beginning
      this.isPlaying = false;
      this.next = piece.n;
    } else if (this.isPlaying && ahead < 0) return; // too late
    else if (!this.isPlaying && (ahead < 0 || this.pieces.size === 0)) this.next = piece.n;
    if (this.pieces.size === 0 && !this.isPlaying) this.waited = 0;
    this.pieces.set(piece.n, piece);
  }

  /** What comes after this piece. */
  turn() {
    const was = this.piece;
    this.i = 0;
    // What got lost has been covered up already. On with what there is.
    if (this.missed > 0 && this.pieces.size > 0 && !this.pieces.has(this.next)) {
      const ahead = (n) => (n - this.next) & 65535;
      this.next = [...this.pieces.keys()].reduce((first, n) => (ahead(n) < ahead(first) ? n : first));
    }
    let found = this.pieces.get(this.next);
    if (found) {
      this.pieces.delete(this.next);
      this.next = (this.next + 1) & 65535;
      // If too much is waiting, one is left out.
      if (this.pieces.size > this.wanted + 3 && this.pieces.has(this.next)) {
        found = this.pieces.get(this.next);
        this.pieces.delete(this.next);
        this.next = (this.next + 1) & 65535;
        this.mix = 64;
      }
      if (this.missed > 0) this.mix = 64;
      this.missed = 0;
      this.piece = found;
      this.loud = 1;
      if (++this.good > 250 && this.wanted > 2) {
        this.wanted--;
        this.good = 0;
      }
      return;
    }
    if (!was || was.isLast || this.missed > 2) {
      this.piece = null;
      this.isPlaying = false;
      this.mix = 64;
      return;
    }
    // It got lost, or it is late: the last one once more, and softer. If nothing else is here either, the next one may still come.
    if (this.pieces.size > 0) this.next = (this.next + 1) & 65535;
    else if (this.missed === 0) this.wanted = Math.min(6, this.wanted + 1, this.began + 2);
    this.good = 0;
    this.missed++;
    this.loud *= 0.4;
    this.mix = 64;
  }

  pull() {
    if (this.isPlaying && (!this.piece || this.i === PIECE)) this.turn();
    let v = this.isPlaying ? this.piece.samples[this.i++] * this.loud : 0;
    if (this.mix > 0) {
      v += ((this.old - v) * this.mix) / 64;
      this.mix--;
    }
    return (this.old = v);
  }

  process(_, [[out]]) {
    if (!this.isPlaying) {
      if (this.pieces.size === 0 && this.mix === 0) return this.isOn;
      this.waited += out.length / sampleRate;
      const isAll = [...this.pieces.values()].some((piece) => piece.isLast);
      if (this.pieces.size > 0 && (isAll || this.pieces.size >= this.wanted || this.waited > (this.wanted * PIECE) / RATE)) {
        this.isPlaying = true;
        this.began = this.wanted;
        this.missed = 0;
      }
    }
    for (let i = 0; i < out.length; i++) {
      for (this.at += RATE / sampleRate; this.at >= 1; this.at -= 1) {
        this.near.shift();
        this.near.push(this.pull());
      }
      const [a, b, c, d] = this.near;
      const t = this.at;
      out[i] = b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
    }
    return this.isOn;
  }
}

registerProcessor('ear', Ear);
registerProcessor('mouth', Mouth);
`;

/** Opens when somebody speaks, and closes a moment after they have stopped. A fan in the background does not count. */
export class Gate {
  /** How loud the last piece was. */
  loud = 0;
  /** How loud the room is when nobody speaks. It goes up slowly, and down in the shortest pause between two words. */
  private floor = 0.002;
  private left = 0;

  isOpen(samples: Float32Array) {
    const loud = (this.loud = Math.sqrt(samples.reduce((sum, v) => sum + v * v, 0) / samples.length));
    if (loud > Math.max(0.005, 3 * this.floor)) this.left = 10;
    else if (this.left > 0) this.left--;
    this.floor += (loud < this.floor ? 0.4 : 0.004) * (loud - this.floor);
    return this.left > 0;
  }
}

/** asking: the browser wants to know whether that is all right. missing: there is no microphone, or this browser cannot do it.
 *  gone: it was there, and somebody has pulled the plug. */
export type Mic = 'off' | 'asking' | 'on' | 'refused' | 'missing' | 'gone';

/** One that somebody has chosen. Some browsers give them new ids now and then, and then the name finds it again. */
export interface Microphone {
  id: string;
  name: string;
}

export interface VoiceState {
  mic: Mic;
  /** The others can hear you right now. */
  isTalking: boolean;
  /** Whose voice can be heard right now, and whose you do not want to hear, by the numbers of their computers. */
  talking: number[];
  muted: number[];
  /** Somebody tries out the microphone in the settings. That alone nobody hears. */
  isTesting: boolean;
  /** The microphone is open, for whatever reason. */
  isListening: boolean;
  /** The chosen microphone, if it is not there and another one has to do. */
  lost: string | null;
}

const SILENT: VoiceState = { mic: 'off', isTalking: false, talking: [], muted: [], isTesting: false, isListening: false, lost: null };
const QUIET = { loud: 0, isOpen: false };
/** After the key to talk was let go, the microphone stays ready for at least so long, in milliseconds. */
const READY_TIME = 30_000;
/** Without anything new for so long, somebody is not talking any more. */
const PAUSE = 260;

class Voice {
  readonly state = new Store<VoiceState>(SILENT);
  /** How loud the microphone is right now, and whether that is enough for the others to hear it. */
  readonly meter = new Store(QUIET);
  /** Where the pieces go, see app.ts. */
  onPiece: (data: ArrayBuffer) => void = () => {};
  /** The chosen microphone has a new id, see settings.ts. */
  onMoved: (microphone: Microphone) => void = () => {};
  /** Null: the one that the computer uses. */
  private microphone: Microphone | null = null;
  private volume = 1;
  /** Where the voices of the others go in, and how loud they come out. */
  private entry: AudioNode | null = null;
  private out: GainNode | null = null;
  private loading: Promise<boolean> | null = null;
  /** The microphone, and what cuts it into pieces. It has a context to itself, because some microphones have a pace of their own. */
  private ear: { stream: MediaStream; ctx: AudioContext; node: AudioWorkletNode } | null = null;
  private asked = 0;
  private isOn = false;
  private isHeld = false;
  private closing: ReturnType<typeof setTimeout> | undefined;
  private gate = new Gate();
  private packer = new VoicePacker();
  /** The piece before this one, if it did not go out: a word does not begin all of a sudden. */
  private before: Float32Array | null = null;
  private wasOut = false;
  private mouths = new Map<number, AudioWorkletNode>();
  private heardAt = new Map<number, number>();
  private clock: ReturnType<typeof setInterval> | undefined;

  /** How loud the others are, from 0 to 1, and which microphone we use. Whoever is talking changes over at once. */
  configure({ voices, microphone }: { voices: number; microphone: Microphone | null }) {
    this.volume = voices;
    if (this.out) this.out.gain.value = voices;
    if (microphone?.id === this.microphone?.id) return;
    this.microphone = microphone;
    if (!this.ear && this.state.get().mic !== 'asking') return;
    this.shut();
    if (this.isWanted) void this.open();
    else this.state.update({ mic: 'off' });
  }

  private get isWanted() {
    return this.isOn || this.isHeld || this.state.get().isTesting;
  }

  /** Gets ready to play the others. Resolves to whether this browser can do it. */
  private load() {
    const ctx = audio.context;
    if (!ctx) return Promise.resolve(false);
    this.loading ??= (async () => {
      if (!(await teach(ctx))) return false;
      // Quiet voices get louder, and loud ones do not hurt. They can be heard also when the sound of the game is off.
      const level = new DynamicsCompressorNode(ctx, { threshold: -20, ratio: 4, knee: 12, attack: 0.005, release: 0.2 });
      // There is nothing above this but what is left over from so few samples.
      const [low, lower] = [-5.3, 2.3].map((Q) => new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 7600, Q }));
      this.out = ctx.createGain();
      low.connect(lower).connect(level).connect(this.out).connect(ctx.destination);
      this.entry = low;
      this.out.gain.value = this.volume;
      return true;
    })();
    return this.loading;
  }

  // --- Your own ---

  /** Switches the microphone on, or off. While it is on, the others hear you whenever you speak. */
  setMic(on: boolean) {
    this.isOn = on;
    if (on) this.listen();
    else this.drop();
  }

  /** Listens so that somebody can see whether the microphone works. */
  test(on: boolean) {
    if (this.state.get().isTesting === on) return;
    this.state.update({ isTesting: on });
    if (on) this.listen();
    else this.drop();
  }

  /** While this key is held they hear everything. */
  hold(down: boolean) {
    if (this.isHeld === down) return;
    this.isHeld = down;
    clearTimeout(this.closing);
    if (down) this.listen();
    else if (!this.isOn) this.closing = setTimeout(() => void this.rest(), READY_TIME);
    this.tell();
  }

  /** Nobody has talked for a while. But if the browser would ask again every time, the microphone stays ready until the end. */
  private async rest() {
    const answer = await navigator.permissions?.query({ name: 'microphone' as PermissionName }).catch(() => null);
    if (answer?.state === 'granted') this.drop();
  }

  /** All that there are. Null: this browser does not tell before it has let us listen. */
  async microphones(): Promise<Microphone[] | null> {
    const devices = (await navigator.mediaDevices?.enumerateDevices().catch(() => [])) ?? [];
    const all = devices.filter(({ kind }) => kind === 'audioinput');
    if (all.some(({ label }) => !label)) return null;
    // Chrome has the one that the computer uses twice, the second time under one of these ids, and puts numbers after some names.
    return all
      .filter(({ deviceId }) => deviceId !== 'default' && deviceId !== 'communications')
      .map(({ deviceId, label }) => ({ id: deviceId, name: label.replace(/ \([0-9a-f]{4}:[0-9a-f]{4}\)$/, '') }));
  }

  /** Opens the chosen microphone, or the one that the computer uses if the chosen one is not there. */
  private async stream(): Promise<{ stream: MediaStream; lost: string | null }> {
    const get = (id?: string) =>
      navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1, ...(id && { deviceId: { exact: id } }) } });
    const chosen = this.microphone;
    if (!chosen) return { stream: await get(), lost: null };
    try {
      return { stream: await get(chosen.id), lost: null };
    } catch (error) {
      if (!['OverconstrainedError', 'NotFoundError'].includes((error as Error).name)) throw error;
    }
    const stream = await get();
    const same = (await this.microphones())?.find(({ name }) => name === chosen.name);
    if (!same || this.microphone !== chosen) return { stream, lost: chosen.name };
    release(stream, null);
    this.microphone = same;
    this.onMoved(same);
    return { stream: await get(same.id), lost: null };
  }

  private listen() {
    if (this.ear) this.tell();
    else if (this.state.get().mic !== 'asking') void this.open();
  }

  private async open() {
    const mine = ++this.asked;
    if (!navigator.mediaDevices?.getUserMedia) return this.fail('missing');
    this.state.update({ mic: 'asking' });
    let stream: MediaStream | null = null;
    let ctx: AudioContext | null = null;
    try {
      const found = await this.stream();
      stream = found.stream;
      if (mine !== this.asked) throw new Error('Too late');
      ctx = new AudioContext();
      if (!(await teach(ctx)) || mine !== this.asked) throw new Error('Too late, or not possible');
      const node = new AudioWorkletNode(ctx, 'ear', { channelCount: 1, channelCountMode: 'explicit' });
      const nowhere = new GainNode(ctx, { gain: 0 }); // some browsers only run what leads to the speakers
      ctx.createMediaStreamSource(stream).connect(node).connect(nowhere).connect(ctx.destination);
      node.port.onmessage = ({ data }: MessageEvent<Float32Array>) => this.speak(data);
      // Somebody has pulled the plug, or taken back the permission.
      for (const track of stream.getTracks()) track.onended = () => this.fail('gone');
      this.ear = { stream, ctx, node };
      this.gate = new Gate();
      if (ctx.state !== 'running') void ctx.resume().catch(() => {});
      this.state.update({ isListening: true, lost: found.lost });
      this.tell();
    } catch (error) {
      release(stream, ctx);
      if (mine === this.asked) this.fail(error instanceof DOMException && error.name === 'NotAllowedError' ? 'refused' : 'missing');
    }
  }

  private fail(mic: Mic) {
    this.isOn = this.isHeld = false;
    this.shut();
    this.state.update({ mic, isTesting: false });
  }

  /** Voice chat is over, for now at least. Also if the key to talk is held. */
  stop() {
    this.isOn = this.isHeld = false;
    if (this.ear || this.state.get().mic === 'asking') this.drop();
  }

  /** One reason less to listen. Without any the microphone is closed. */
  private drop() {
    if (this.isWanted) this.tell();
    else {
      this.shut();
      this.state.update({ mic: 'off' });
    }
  }

  /** Lets go of the microphone, and the browser shows that nobody listens any more. */
  private shut() {
    this.asked++;
    clearTimeout(this.closing);
    if (this.ear) {
      const { stream, ctx, node } = this.ear;
      this.ear = null;
      if (this.wasOut) this.onPiece(this.packer.pack(new Float32Array(VOICE_PIECE), true));
      node.port.postMessage(null);
      release(stream, ctx);
    }
    this.wasOut = false;
    this.before = null;
    this.meter.set(QUIET);
    this.state.update({ isTalking: false, isListening: false, lost: null });
  }

  private speak(samples: Float32Array) {
    if (!this.ear) return;
    const isLoud = this.gate.isOpen(samples);
    const isOut = this.isHeld || (this.isOn && isLoud);
    if (isOut) {
      if (!this.wasOut && this.before) this.onPiece(this.packer.pack(this.before, false));
      this.onPiece(this.packer.pack(samples, false));
    } else if (this.wasOut) this.onPiece(this.packer.pack(samples.map((v, i) => v * (1 - i / samples.length)), true));
    this.before = isOut ? null : samples;
    this.wasOut = isOut;
    this.meter.set({ loud: this.gate.loud, isOpen: isLoud });
    this.tell();
  }

  private tell() {
    const { mic, isTalking } = this.state.get();
    const now: Mic = this.ear ? (this.isOn || this.isHeld ? 'on' : 'off') : mic;
    if (now !== mic || this.wasOut !== isTalking) this.state.update({ mic: now, isTalking: this.wasOut });
  }

  // --- Those of the others ---

  /** A piece has arrived. */
  hear(data: ArrayBuffer) {
    const { from, n, isLast, samples } = unpackVoice(data);
    if (this.state.get().muted.includes(from)) return;
    this.heardAt.set(from, isLast ? -Infinity : performance.now());
    this.clock ??= setInterval(() => this.look(), 80);
    const say = () => this.mouthOf(from)?.port.postMessage({ n, isLast, samples }, [samples.buffer]);
    if (this.mouths.has(from)) say();
    else void this.load().then((canDoIt) => canDoIt && this.heardAt.has(from) && say());
  }

  /** What plays the voice of one computer. */
  private mouthOf(from: number) {
    const known = this.mouths.get(from);
    const ctx = audio.context;
    if (known || !ctx || !this.entry) return known;
    const mouth = new AudioWorkletNode(ctx, 'mouth', { numberOfInputs: 0, outputChannelCount: [1] });
    mouth.connect(this.entry);
    this.mouths.set(from, mouth);
    return mouth;
  }

  /** Who is talking at this moment. */
  private look() {
    const now = performance.now();
    const talking = [...this.heardAt].filter(([, at]) => now - at < PAUSE).map(([from]) => from);
    if (talking.join() !== this.state.get().talking.join()) this.state.update({ talking });
  }

  setMuted(from: number, isMuted: boolean) {
    const muted = this.state.get().muted.filter((other) => other !== from);
    this.state.update({ muted: isMuted ? [...muted, from] : muted });
    if (isMuted) this.forget(from);
  }

  /** Somebody has left, or should not be heard any more. */
  forget(from: number) {
    const mouth = this.mouths.get(from);
    mouth?.port.postMessage(null);
    mouth?.disconnect();
    this.mouths.delete(from);
    this.heardAt.delete(from);
    this.look();
  }

  /** This computer is not in the room any more. The next one with its number is somebody else. */
  part(from: number) {
    if (this.state.get().muted.includes(from)) this.setMuted(from, false);
    this.forget(from);
  }

  /** The end of the room, and of everything that was said in it. */
  leave() {
    this.isOn = this.isHeld = false;
    this.shut();
    for (const from of [...this.mouths.keys()]) this.forget(from);
    clearInterval(this.clock);
    this.clock = undefined;
    this.heardAt.clear();
    this.state.set(SILENT);
  }
}

/** Loads the two that run next to the page. Resolves to whether this browser can do that. */
async function teach(ctx: AudioContext) {
  if (!ctx.audioWorklet) return false;
  const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
  try {
    await ctx.audioWorklet.addModule(url);
    return true;
  } catch (error) {
    console.warn('No voice chat in this browser', error);
    return false;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** After this the browser shows that nobody listens any more. */
function release(stream: MediaStream | null, ctx: AudioContext | null) {
  for (const track of stream?.getTracks() ?? []) {
    track.onended = null;
    track.stop();
  }
  void ctx?.close().catch(() => {});
}

export const voice = new Voice();
