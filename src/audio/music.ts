// The music of a round: one of the songs in src/audio/music. If there are none, or if one does not arrive, the game composes a
// techno track of its own.

// --- Songs ----------------------------------------------------------------------------

/** The whole address of every song, in the order of their names. Everybody who plays on this site gets the same ones. */
export const SONGS = Object.values(
  import.meta.glob<string>('./music/*.{mp3,ogg,oga,opus,m4a,aac,flac,wav,webm,MP3,OGG,M4A,FLAC,WAV}', { eager: true, query: '?url', import: 'default' }),
).map((url) => new URL(url, import.meta.url).href);

/** In every round another one, until it has been the turn of all of them. If a song ends before the round does, the next one is
 *  not that of the next round. */
export const songOf = (round: number, before = 0) => (SONGS.length > 0 ? SONGS[(round + 3 * before) % SONGS.length] : null);

/** With this it is as loud as the music that the game composes. */
const SONG_LEVEL = 1.5;

/** Many songs begin or end with silence. Returns from where to where there is something to hear, in seconds. */
export function edgesOf(song: Pick<AudioBuffer, 'sampleRate' | 'length' | 'numberOfChannels' | 'getChannelData'>) {
  const { sampleRate, length } = song;
  const isLoud = (v: number) => Math.abs(v) > 0.01;
  let [first, last] = [length, 0];
  for (let i = 0; i < song.numberOfChannels; i++) {
    const samples = song.getChannelData(i);
    const at = samples.findIndex(isLoud);
    if (at < 0) continue;
    first = Math.min(first, at);
    last = Math.max(last, samples.findLastIndex(isLoud) + 1);
  }
  return first < last ? { begins: first / sampleRate, ends: last / sampleRate } : { begins: 0, ends: length / sampleRate };
}

/** Songs that somebody has heard here once are kept: they do not have to come from the network again, and also play without
 *  internet. The name must not begin like those of the caches in webapp.ts, which only last until the next version. */
const SHELF = 'bomberboom-songs';

async function loadSong(url: string): Promise<ArrayBuffer> {
  const shelf = 'caches' in globalThis ? await caches.open(SHELF).catch(() => null) : null;
  const kept = await shelf?.match(url).catch(() => undefined);
  if (kept) return kept.arrayBuffer();
  const answer = await fetch(url);
  if (!answer.ok) throw new Error(`${url} is not there`);
  if (shelf) {
    const copy = answer.clone();
    void (async () => {
      await shelf.put(url, copy);
      for (const old of await shelf.keys()) if (!SONGS.includes(old.url)) await shelf.delete(old);
    })().catch(() => {}); // the disk is full, and then it comes from the network every time
  }
  return answer.arrayBuffer();
}

export class Music {
  private isOver = false;
  private playing: { stop(): void } | null = null;

  constructor(
    private ctx: AudioContext,
    private output: AudioNode,
    private noise: AudioBuffer,
    private round: number,
  ) {
    void this.play(0);
  }

  stop() {
    this.isOver = true;
    this.playing?.stop();
  }

  /** `before`: how many songs there have been in this round. */
  private async play(before: number) {
    const { ctx, round } = this;
    const url = songOf(round, before);
    const song = url && (await loadSong(url).then((data) => ctx.decodeAudioData(data)).catch(() => null));
    if (this.isOver) return;
    if (!song) {
      this.playing = new Techno(ctx, this.output, this.noise, round);
      return;
    }
    const { begins, ends } = edgesOf(song);
    const source = ctx.createBufferSource();
    const clean = ctx.createBiquadFilter();
    const out = ctx.createGain();
    source.buffer = song;
    // Some songs are off centre. Nobody hears that, except as a click at the beginning and at the end.
    clean.type = 'highpass';
    clean.frequency.value = 25;
    out.gain.setValueAtTime(0, ctx.currentTime);
    out.gain.linearRampToValueAtTime(SONG_LEVEL, ctx.currentTime + 0.03);
    source.connect(clean).connect(out).connect(this.output);
    source.start(0, begins, ends - begins);
    source.onended = () => {
      out.disconnect();
      if (!this.isOver) void this.play(before + 1);
    };
    this.playing = {
      stop() {
        out.gain.setTargetAtTime(0, ctx.currentTime, 0.06);
        source.stop(ctx.currentTime + 0.4);
      },
    };
    // So that the next round does not begin in silence.
    if (before === 0) void loadSong(songOf(round + 1)!).catch(() => {});
  }
}

// --- Techno ---------------------------------------------------------------------------

class SeededRandom {
  constructor(private seed: number) {}
  next() {
    this.seed = (this.seed * 9301 + 49297) % 233280;
    return this.seed / 233280;
  }
  int(min: number, max: number) {
    return Math.floor(min + this.next() * (max - min));
  }
  pick<T>(from: readonly T[]): T {
    return from[this.int(0, from.length)];
  }
}

const KEYS = [0, 2, 4, 5, 7, 9, 11]; // C D E F G A B
const SCALES = [
  [0, 2, 3, 5, 7, 8, 10], // minor
  [0, 3, 5, 7, 10], // minor pentatonic
];
const SECTION = 128; // 16th notes: 8 bars
const SECTIONS = 40;

type SectionType = 'verse' | 'chorus' | 'build' | 'breakdown';
type Drum = 'kick' | 'clap' | 'closedHat' | 'openHat';

interface Section {
  type: SectionType;
  bass: ({ note: number; accent: boolean } | null)[];
  stabs: (number[] | null)[];
}

interface Track {
  tempo: number;
  sections: Section[];
  bass: { cutoff: number; resonance: number };
  stab: { detune: number; cutoff: number };
}

function compose(seed: number): Track {
  const random = new SeededRandom(seed);
  const key = random.pick(KEYS);
  const scale = random.pick(SCALES).map((n) => n + key);
  const tempo = random.int(130, 150);

  const order = Array.from({ length: SECTIONS }, () =>
    random.pick<SectionType>(['verse', 'chorus', 'build', 'breakdown']),
  );
  if (order[0] === 'breakdown' || order[0] === 'build') order[0] = 'verse';

  const acidLine = () => {
    let note = random.pick(scale);
    return Array.from({ length: SECTION }, (_, i) => {
      if (random.next() >= 0.75) return null;
      const early = i < SECTION / 2;
      if (random.next() < (early ? 0.1 : 0.15)) note = random.pick(scale);
      return { note: note + 24, accent: random.next() < (early ? 0.2 : 0.25) };
    });
  };
  const chord = [0, 3, 7, 10].map((n) => scale[0] + n + 48); // minor 7th
  const stabLine = () =>
    Array.from({ length: SECTION }, (_, i) =>
      [0, 6, 12].includes(i % 16) && random.next() < 0.8 ? chord : null,
    );

  const sections = order.map((type) => ({
    type,
    bass: type === 'breakdown' ? [] : acidLine(),
    stabs: type === 'verse' ? [] : stabLine(),
  }));
  return {
    tempo,
    sections,
    bass: { cutoff: random.int(300, 600), resonance: random.int(15, 25) },
    stab: { detune: random.int(8, 20), cutoff: random.int(2000, 5000) },
  };
}

function drumsAt(i: number, type: SectionType): Drum[] {
  if (type === 'breakdown') return [];
  if (i >= SECTION - 8 && i % 2 === 0) return ['clap']; // a fill to end the phrase
  const out: Drum[] = [];
  if (i % 4 === 0) out.push('kick');
  if (i % 8 === 4) out.push('clap');
  if (type === 'verse') {
    if (i % 4 === 2) out.push('closedHat');
  } else if (i % 8 === 6) out.push('openHat');
  else if (i % 2 === 1) out.push('closedHat');
  return out;
}

const frequency = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

/** Composes a track, always the same one for the same seed. */
class Techno {
  private song: Track;
  private bus: GainNode;
  /** One echo for the whole song. A new one per chord, as before, slowly ate all processing power. */
  private echo: DelayNode;
  private step = 0;
  private nextTime: number;
  private timer: ReturnType<typeof setInterval>;

  constructor(
    private ctx: AudioContext,
    output: AudioNode,
    private noise: AudioBuffer,
    seed: number,
  ) {
    this.song = compose(seed);
    this.bus = ctx.createGain();
    this.bus.connect(output);

    this.echo = ctx.createDelay(0.5);
    this.echo.delayTime.value = (60 / this.song.tempo) * 0.75; // dotted 8th
    const feedback = ctx.createGain();
    feedback.gain.value = 0.6;
    this.echo.connect(feedback).connect(this.echo);
    this.echo.connect(this.bus);

    this.nextTime = ctx.currentTime + 0.05;
    this.timer = setInterval(() => this.schedule(), 25);
  }

  stop() {
    clearInterval(this.timer);
    const { currentTime } = this.ctx;
    this.bus.gain.setValueAtTime(1, currentTime);
    this.bus.gain.linearRampToValueAtTime(0, currentTime + 0.15);
    setTimeout(() => {
      this.bus.disconnect();
      this.echo.disconnect();
    }, 300);
  }

  private schedule() {
    const { currentTime } = this.ctx;
    if (this.nextTime < currentTime) this.nextTime = currentTime + 0.02; // the tab was asleep
    while (this.nextTime < currentTime + 0.1) {
      this.play(this.nextTime);
      this.nextTime += 15 / this.song.tempo; // a 16th note
      this.step = (this.step + 1) % (SECTION * SECTIONS);
    }
  }

  private play(time: number) {
    const section = this.song.sections[Math.floor(this.step / SECTION)];
    const i = this.step % SECTION;
    const bass = section.bass[i];
    if (bass) this.bass(time, bass.note, bass.accent);
    const chord = section.stabs[i];
    if (chord) this.stab(time, chord, section.type === 'breakdown');
    for (const drum of drumsAt(i, section.type)) this.drum(time, drum);
  }

  private bass(time: number, note: number, accent: boolean) {
    const { cutoff, resonance } = this.song.bass;
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const env = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.value = frequency(note);
    filter.type = 'lowpass';
    filter.Q.value = resonance;
    filter.frequency.setValueAtTime(cutoff, time);
    filter.frequency.linearRampToValueAtTime(cutoff * (accent ? 3 : 2), time + 0.01);
    filter.frequency.exponentialRampToValueAtTime(cutoff, time + 0.15);
    env.gain.setValueAtTime(0, time);
    env.gain.linearRampToValueAtTime(0.5, time + 0.01);
    env.gain.exponentialRampToValueAtTime(0.001, time + 0.15);
    osc.connect(filter).connect(env).connect(this.bus);
    osc.start(time);
    osc.stop(time + 0.2);
  }

  private stab(time: number, chord: number[], breakdown: boolean) {
    const { detune, cutoff } = this.song.stab;
    const length = 30 / this.song.tempo; // two 16th notes
    const filter = this.ctx.createBiquadFilter();
    const env = this.ctx.createGain();
    filter.type = 'lowpass';
    filter.Q.value = 5;
    filter.frequency.value = breakdown ? cutoff / 4 : cutoff;
    env.gain.setValueAtTime(0, time);
    env.gain.linearRampToValueAtTime(0.2, time + 0.01);
    env.gain.exponentialRampToValueAtTime(0.01, time + length);
    env.connect(filter).connect(breakdown ? this.echo : this.bus);
    for (const note of chord) {
      for (let n = 0; n < 6; n++) {
        const osc = this.ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.value = frequency(note);
        osc.detune.value = (n - 3) * detune;
        osc.connect(env);
        osc.start(time);
        osc.stop(time + length + 0.05);
      }
    }
  }

  private drum(time: number, drum: Drum) {
    const { ctx } = this;
    if (drum === 'kick') {
      const thump = ctx.createOscillator();
      const thumpEnv = ctx.createGain();
      thump.frequency.setValueAtTime(150, time);
      thump.frequency.exponentialRampToValueAtTime(40, time + 0.1);
      thumpEnv.gain.setValueAtTime(1, time);
      thumpEnv.gain.exponentialRampToValueAtTime(0.01, time + 0.15);
      thump.connect(thumpEnv).connect(this.bus);
      thump.start(time);
      thump.stop(time + 0.15);

      const click = ctx.createOscillator();
      const clickEnv = ctx.createGain();
      click.type = 'square';
      click.frequency.value = 200;
      clickEnv.gain.setValueAtTime(0.2, time);
      clickEnv.gain.exponentialRampToValueAtTime(0.01, time + 0.02);
      click.connect(clickEnv).connect(this.bus);
      click.start(time);
      click.stop(time + 0.02);
      return;
    }
    const source = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const env = ctx.createGain();
    source.buffer = this.noise;
    let length: number;
    if (drum === 'clap') {
      filter.type = 'bandpass';
      filter.frequency.value = 1500;
      filter.Q.value = 5;
      length = 0.15;
      env.gain.setValueAtTime(0, time);
      env.gain.linearRampToValueAtTime(0.6, time + 0.01);
      env.gain.exponentialRampToValueAtTime(0.01, time + length);
    } else {
      filter.type = 'highpass';
      filter.frequency.value = 8000;
      length = drum === 'closedHat' ? 0.05 : 0.4;
      env.gain.setValueAtTime(0.15, time);
      env.gain.exponentialRampToValueAtTime(0.001, time + length);
    }
    source.connect(filter).connect(env).connect(this.bus);
    source.start(time, Math.random() * 0.5, length);
  }
}
