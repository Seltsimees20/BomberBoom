// Switches sound on and off, plays effects and keeps the music going.

import { renderEffects } from './effects';
import { Music } from './music';
import type { SfxName } from './names';

/** Shortest time between two of the same sound, so a chain of 30 bombs does not become a roar. */
const GAP: Partial<Record<SfxName, number>> = { explosion: 0.045, blockPlace: 0.05, playerMove: 0.03 };

/** These play a little higher or lower each time, so many in a row do not sound like a machine. */
const VARIED: SfxName[] = ['explosion', 'shootGun', 'shootRifle', 'hurt', 'playerMove', 'blockPlace'];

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

  play(name: SfxName, volume = 1) {
    const { ctx } = this;
    const effect = this.effects.get(name);
    if (!ctx || !effect || this.muted || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    if (now - (this.lastPlayed.get(name) ?? -1) < (GAP[name] ?? 0.01)) return;
    this.lastPlayed.set(name, now);

    const source = ctx.createBufferSource();
    const out = ctx.createGain();
    source.buffer = effect;
    if (VARIED.includes(name)) source.playbackRate.value = 0.94 + Math.random() * 0.12;
    out.gain.value = volume;
    source.connect(out).connect(this.sfxGain);
    source.start();
  }
}

export const audio = new Audio();
