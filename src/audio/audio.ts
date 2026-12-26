// Switches sound on and off, plays effects and keeps the music going. And at the end: files of your own.

import { Store } from '../app/store';
import { renderEffects } from './effects';
import { Music } from './music';
import type { SfxName } from './names';

/** Shortest time between two of the same sound, so a chain of 30 bombs does not become a roar. */
const GAP: Partial<Record<SfxName, number>> = { explosion: 0.045, blockPlace: 0.05, playerMove: 0.03, ricochet: 0.03, hit: 0.04 };

/** These play a little higher or lower each time, so many in a row do not sound like a machine. */
const VARIED: SfxName[] = [
  'explosion', 'shootGun', 'shootRevolver', 'shootSmg', 'shootShotgun', 'shootRifle', 'shootMachineGun', 'shootSniper', 'shootRocket', 'ricochet', 'hurt', 'playerMove', 'blockPlace', 'keypad',
];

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
  private effects = new Map<SfxName, AudioBuffer>();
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
  private running = new Map<SfxName, { source: AudioBufferSourceNode; out: GainNode; end: number }>();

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
      void renderEffects(this.noise).then((effects) => (this.effects = effects));
      void this.load();
      this.apply();
      this.updateMusic();
    }
    // Safari also stops the sound ("interrupted") after a call or a visit to another app.
    if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
  }

  configure(settings: { muted: boolean; music: number; sfx: number }) {
    this.muted = settings.muted;
    this.volumes = settings;
    this.apply();
    this.updateMusic();
  }

  private apply() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(this.muted ? 0 : 1, now, 0.01);
    this.musicGain.gain.setTargetAtTime(this.volumes.music, now, 0.01);
    this.sfxGain.gain.setTargetAtTime(this.volumes.sfx, now, 0.01);
  }

  /** The track for a map, or null for silence. */
  playMusic(map: number | null) {
    if (this.wanted === map) return;
    this.wanted = map;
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
    const effect = clip?.buffer ?? this.effects.get(name);
    if (!ctx || !effect || this.muted || ctx.state !== 'running' || volume < 0.003) return;
    if (name === 'keypad' && this.clipFor('planting')) return; // whoever has their own file for that wants to hear only that
    const now = ctx.currentTime;
    if (now - (this.lastPlayed.get(name) ?? -1) < (GAP[name] ?? 0.01)) return;
    this.lastPlayed.set(name, now);

    const source = ctx.createBufferSource();
    const out = ctx.createGain();
    source.buffer = effect;
    source.playbackRate.value = pace * (VARIED.includes(name) ? 0.94 + Math.random() * 0.12 : 1);
    out.gain.value = volume * (clip?.gain ?? 1);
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
    source.start(now + after);
    if (!OWN_SOUNDS.some((own) => own === name)) return;
    this.stop(name);
    this.running.set(name, { source, out, end: now + after + effect.duration });
  }

  /** How many seconds one of the long ones still goes on, but at most so many. */
  leftOf(name: OwnSound, most: number) {
    return this.ctx ? Math.max(0, Math.min(most, (this.running.get(name)?.end ?? 0) - this.ctx.currentTime)) : 0;
  }

  /** Whether somebody has a file of their own for this. */
  hasFile = (name: OwnSound) => this.clipFor(name) !== undefined;

  /** Ends sounds that would go on for longer than what they are about. */
  stop(...names: SfxName[]) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    for (const name of names) {
      const { source, out } = this.running.get(name) ?? {};
      this.running.delete(name);
      out?.gain.setTargetAtTime(0, now, 0.02);
      source?.stop(now + 0.15);
    }
  }

  // --- Files of your own ---------------------------------------------------------------

  private clipFor = (name: SfxName) => this.clips.mine.get(name) ?? this.clips.site.get(name);

  /** Gets the files that there are. Whatever does not work is left out, and then the game has its own sound. */
  async load() {
    if (this.isLoaded) return;
    this.isLoaded = true;
    const { mine, site } = this.clips;
    await Promise.allSettled(
      OWN_SOUNDS.flatMap((name) => [
        database<Kept | undefined>('readonly', (sounds) => sounds.get(name)).then(async (kept) => {
          if (!kept || mine.has(name)) return;
          mine.set(name, await readClip(kept.data));
          this.files.update({ [name]: kept.name });
        }),
        SITE_SOUNDS[name] && loadFile(SITE_SOUNDS[name]).then(async (data) => site.set(name, await readClip(data))),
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
    this.clips.mine.set(name, clip);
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
    this.stop(name);
    this.clips.mine.delete(name);
    this.files.update({ [name]: undefined });
    void database('readwrite', (sounds) => sounds.delete(name)).catch(() => {});
  }
}

/** The sounds that somebody can have a file of their own for. */
export const OWN_SOUNDS = ['planting', 'planted', 'defused', 't', 'ct'] as const;
export type OwnSound = (typeof OWN_SOUNDS)[number];

/** In bytes, and in seconds. */
const BIGGEST = 20_000_000;
const LONGEST = 60;

interface Clip {
  buffer: AudioBuffer;
  /** Makes it as loud as everything else. */
  gain: number;
}

/** The loudest tenth of a second of a file is played this loud. */
const LOUDNESS = 0.32;

/** Reads any kind of file that this browser knows. */
async function readClip(data: ArrayBuffer): Promise<Clip> {
  const buffer = await new OfflineAudioContext(1, 1, 48_000).decodeAudioData(data.slice(0)); // it takes away what it is given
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
  return { buffer, gain: loudest > 0 ? Math.min(LOUDNESS / loudest, 1 / peak) : 1 };
}

/** The whole address of every file, by its name without the ending. The tests on GitHub get here too as soon as there is
 *  a file, and they run without a browser: so nothing in here may need a page. */
export const addressesOf = (files: Record<string, string>): Partial<Record<OwnSound, string>> =>
  Object.fromEntries(Object.entries(files).map(([path, url]) => [path.slice(2, path.lastIndexOf('.')).toLowerCase(), new URL(url, import.meta.url).href]));

/** Files that lie next to this one and are called planting, planted, defused, t or ct, whatever their ending is. They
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
