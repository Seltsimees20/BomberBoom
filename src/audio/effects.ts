// The sound effects. There are no sound files: each one is synthesized once when the sound
// is first switched on, and kept. Playing a finished recording costs next to nothing, and no
// browser can cut off the start of a very short one, such as a footstep. Only three of them also have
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
  placeSatchel: { wave: 'square', steps: [[1400, 0], [1900, 0.05]], volume: 0.06, length: 0.1 },
  ringing: { wave: 'sine', from: 3400, volume: 0.07, length: 3 },
  hurt: { wave: 'square', from: 220, to: 90, volume: 0.2, length: 0.12 },
  buy: { wave: 'triangle', steps: [[1318.5, 0], [1975.5, 0.07]], volume: 0.2, length: 0.22 },
  beep: { wave: 'square', from: 2093, volume: 0.09, length: 0.09 },
  planting: { wave: 'square', steps: [[587.33, 0], [880, 0.05]], volume: 0.08, length: 0.12 },
  keypad: { wave: 'square', steps: [[1244.5, 0], [1661.2, 0.04]], volume: 0.1, length: 0.11 },
  letGo: { wave: 'square', from: 330, to: 165, volume: 0.08, length: 0.12 },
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

async function render(name: SfxName, noise: AudioBuffer) {
  const t = TONES[name];
  const b = BURSTS[name];
  const { at, mp3 } = VOICES[name] ?? { at: 0, mp3: null };
  const voice = mp3 && (await decode(mp3, noise.sampleRate));
  const length = voice ? at + voice.duration : name === 'airstrikeConfirm' ? WHOOSH.at + WHOOSH.length : (t ?? b)!.length;
  const ctx = new OfflineAudioContext(1, Math.ceil(length * noise.sampleRate), noise.sampleRate);
  if (t) tone(ctx, t);
  if (b) burst(ctx, b, noise);
  if (name === 'airstrikeConfirm') whoosh(ctx, noise);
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
  // "Planting the bomb. Cover me!"
  planting: { at: 0.06, mp3: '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' },
  // "The bomb is planted! Forty seconds!"
  planted: { at: 0.5, mp3: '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' },
  // "The bomb has been defused."
  defused: { at: 0.8, mp3: '//M4xAAUCrZ84UIoARAJ/O8785zoBnknAxaB8Pn/0bO//OQjTnO5A+dCMomcQAMDuQhJ6v/JU8hGEwADjKeQkhG+hz/oc///Ic9M7oc70ISpCdCEUOE7wAiCPwcAKjH95zFSAABD17kJHsQX//M4xA4XaSbhk4UwAA4HwGqW5+mg5TIeJcdDQzf902hom69JO0b4tNJbtyLVi6JxiSwDFgMJgWBMWywUNAc4JFKDId7qxhYYwuFluJBxDAvahlImoe3Utmd///9F/NWUoIRIPHHUUKJiQsJI//M4xA8YWp7EAYcoAHh4WBAkzT24W0HZDn6KUTAQ40TsVDHLLWYwiEImYbjisOlqYR3C6lQRcOid3SZm3k6IcSIhjFETKR+pGKaTd0/uaxlV3iSAMJhoYOJSw//Cf/KqAOI004gwwIIA/zzi//M4xAwYCsLtlYpQAKZiAHgVACJ+CgjgBQBZfshIp5UupHcxpxARD0uc5po/tJ9zBECMOE5CMQQgbRqn2YkPMU5TdjaNZrdiiqULKYvdSVLf/55ckP+Y/b///6MWJzPiBNX60K0z5sBYGCCp//M4xAoW8nrcAY1oAAZiaOo1gBwNxJhgSgJIPYzcjsOw2utJFkZ0vnRkHjMyNRGlJtNkRGQVbJomIgQX4zLqzxtWubNSd2e//0klkw3RS6VRtW3/1I37qtV/qR//MUkIHtv+Dtfx8DxaWVd7//M4xA0X2ZKwy494AMg+gl6mE4yuhEhaS9BktCMjwaHCcy3Jaf+P64pGtEFyZtyRkXiNjVVG9Yo/254UMDfrm1sY3iDJGvb69vXOv9fPtWsuItwGpouKLyd6Zlnd/f0KHk8MkQ/spChqMYBP//M4xAwW2VLsy4p4AADHDGilVzRRpDf/1SHHT905ly/pfN6M/ewYC3RFaZHkRnfx7XnzBk8bN7d5T/X9d4lyCzZoRgQ4JwIODB0OoXY0MA+9APgQAvYKBoqvZ/0VAtLh0WU5h+kRxNE6Yp6h//M4xA8ZErruN9FQAh0C7Jpj59ayKBtpNGw9JTZABQQjcmJISAbBDHO6nRgLJrNq5Kb+PWXzDTn+Y99DCsqtKKiHdTzDvZv90bqeh3qeY+dc8uPS3VXb/+lhc3J/xCDSSAFVANQgGH+0AV+M//M4xAkUucbSBA4EmFs61fLDIccPGv48z/rMHVvZ9w7xjDVqbC7a5ZlY0W9lcxrfM2fOjkkZVMZ1DiWbqopr+P+Qyd7WTecNwexoW5/gkPXCP9bi7v/UAIgBghZDEB/YGOQ+MJ4te0GLI8Bl//M4xBUT2R7i1ivQlCqzT4ypzy1qn0/N8Z8T/GWAlAmoEYqZLGKt8y8/+9h2caOFSNRA9cUDv/irIYJcW5ZyWmTonHOrUZ11A/EoeH6gM5FT4RCPfazW6kDPGLNbEqHivoyDn5u1I1RT0wny//M4xCQUAQ7eBCvGeFYdZXa319TaaE8/dwQSDoOBEiegR5RjyU27Z0jUzST6gl01JBdoBH3CRW3rA9LMMGK2+YWUhFy/gbRBJAjRGZgcHsCoTKncYOD0rLcbsyAcMRKbMyuE5GEk9duOBIKF//M4xDMU8NbZ7APYMM0JQ0GAdIBgLEjAWc9h8Nh14s39o48to1irHcYPQxv/qRKwCNh82ePel2N+wyMFTnQ0TZkdwISgFvDlPn70xGzN9TDqEwlK2Y0hiB4KlsVDhqBoZaQE5FYjBtNSJcRW//M4xD4U+NrZ7AvYNEDLD5patS6HOwgtFaVXGREce5RPd9gfdATQqyFwP//lOWtuQ7QlqjziNldB172coj4uGrz8pR7DhNq2GoBhKtnyQA8vtdQi7+V2hy7bqLfI/oX1bvGm6BYsd8aHua0///M4xEkUsaLmVnsK0PdkXxC+vndx+HoJiENSIBM5APmAPe9mBWGYSkdWozqDDD6fPIlHCRGWkdQ4alU+oiTzCraoEnWhERTnOsi2Ylt2oRSNfbTV4jgE7JfshmMckXeoDH+fujBD60fvzJbk//M4xFUUAYbq9gPKHHNNBX6YUYZieqi/e+L1ufHbJeD+yx2oWAFSjaMrOT0cTieAmaOQhDEpPK/36Yzqu8Y9PrVaapWmv/P72mApwRsct0kWQ2j9phBliVBgvTUf22v66kvH/yKiY182YpLO//M4xGQU2abcAgmefB24ALwmwhlUJwZ1DY/vDhT7zazjx21iYxIjpo9kjLasB/qoxq3H+6mtz2f54ULA1eOCIHMCA0YBxZAPb+Wew8kXRsmoa2D///xUfZrMbuStwxhLu2o/L6jSGU2VVRco//M4xG8UATcaNljMmhbS0uWIjP25we+6Var3wQcj9WJO4cUzFqWhfzrWi1vmNd7Ddi//DRGiRe1Cf+dr3AIOKhZER/Spp0fati+VSDJYFFZDDBhQEd6qsKhvVIVtDAUFDKJMdoK1gEFQ6WEA//M4xH4USer2NMIE0sHpEQVvHMtqXSeK3Lvh5zZguIIYKM9dBNqHILqKiRHyHwiJxMYqMAQKZmZzcdqblIigPCQpo2E6xg/KRzjamH2MVa7UurUpuRLoo6qcehg1ahOJV3M6iSJqXOGrUJjR//M4xIsUULr2NgvGKpbYVldRppm8ciVi1lLxQxxN/Vcrn3MRX2ehW+XS2zM7KVyVslkVhC8unjrbOWhRXSroOWIxaeX8slEw6dYRRa5VidTzyu8/9e9aZ3N9asmo2y1jJQKLLzbY44kB/POB//M4xJgjKzK1Y0xIAaiIQIATs4lW00OZ24MsZub4zLvVYkB5Dnuts8rCyPd4itnUeF8y4LGw+y+xuaOZ0zH2YYdY63qFtzFGlb26ZuWIEKI9eIx/PalPEg7mezYvnUZks36mzPiI/3qjYqFl//M4xGomsvaQ9Yh4Ae6bYrdXPtaFi+ozykOPSFb6cmRUXzvL++M47biE+i1e5rBrr41//////+87nBaZ5/EIvDHfHDTDDkD//5/hqaSVsVAnhBR5sjg2THaq9gSCFLmt8WgSx9IGqzeC5ubW//M4xC4g0grplY94AO/u2YVcxN4aVYXAqiGIXBfLvEI07b1BiwVHAzH94LnLGpf6o5S6zTuURYZ6XxDlvHj0j4z/rvIV4v/hSvY/xXc8RBsNAQ6aQwGhCWExcCGfqnB3gCUVGrYG7VEpR/8w//M4xAkWwrr2N88oAmCX106zU3QG0uRyUko3i+cZpvlTuBdyB1nVEFwQ1aruVCKNSwxS11KXddTOilKhZily/1oXrMY1Uf/p/a6I6snVvqZEo5DcosbvUpYkX/v0gKkWUkJqVM3eP//DLdFe//M4xA0XErruVnsEzpOlcGkYB9/cF69Foi7l5eKY4XXW4E/7M+6MBGfsXJfhZzg0lqh2yWyHdTMhVd37//WQh5zBAgzzT0//9uvZ9/zWsazRVKpNWZyqHG1f21pVEQACsEdA///9Q7+FPK2B//M4xA8YgrrOF1goAINFCuQw6CwiApQGpSOw/EFxqfYuMMo1xMKAUqMx0R2qUzseNQzFV0dmsIigvIQ4gZjvM/Zr0ZnO1ih4LFVfK3/Wznm3W6KznkZv3/01mbpdTxHoAH98ey+2tttt0ts1//M4xAwYCr9CX4coAqOPxwJFCeJzhe8ohBIYGiaCm6LFbioiJMRyI1D1L7Me+HRQxTFVHVsluDDVZndmVUrKehL+cXlQqI5Ts7+T/Q4kpVoxnX/25Pt+YpRAyCaOu3//DioSwAH4Rh/8mD5R//M4xAoVObbiLcsYACSWgdIXt1gPgHIJtXqDutq0tVrwUTJSUF5ZlqrDGjE7uWUpMlMOC+pTUrDLP/bI9YDI8qoVqOlZRBw7D7VMbwfHA+92mswWDhsU1x/JJZJ1zc4/+xr8bYKswJsDEtV+//M4xBQUmzsOVhhLC0a6c4c2dRcLdkTVDjQoLZDGEUr/fnRDc1XPNbQzur1p72lPsfq8v2cpptUigdR791omqIgl//1/tIJJPFyhKgDLmNd5ghVw//aGhVIIZFhJck+Fa5zQxBBz84HfiHCs//M4xCATMcLy9hhHhOXpdj4h0ja8MFerdFY8wuZJxCBAAAMH96xTpZ0JFFn3A0Y74IHwuBEvXu/wQgCZmbrJ21QINmm+bpJKiBrzIKEMoCbITR643NghXtJVibW5fSUVU44AInW6nOzarVNN//M4xDITuccS9AZENk2uqtqnMltKrc3/T+kxnNMUwUaEAyn+z9THOf/XAJVI0lscSbgDCRFp//5jlVGWmuZQkVBDlNTx0DyepPOWZGLmqQGKg9NQ7s9G26O/oaZdpQlFTAe+U7sUbros79XZ//M4xEIR2Tse/gYUMnix3T0Sag21Rr9ttEbMB7KMAdqFlGAxwPQMlG4yS0Iy79bWKXrzJXOK2VnOeoPd3ZiTP3UIOkIRGelEMtH/t+Rmo6XI5kT/uVTX9Puqr70Z7lVHdb/8tYQ1CIQCLTmo//M4xFkUqrsG/msEjM4fI51n1hIYkA1KEyQGsnB7xMyQ1er2RawQnE3f1BDlwzC26WqjqXk+ZH2dylzesTz7f+f5RAx4BUwa0upTVlVqUFHijHVFg6VZ9CiCE5IgLUggwD5vokPyg2xYYkap//M4xGUUqbLq9AvGNGQVJLibae3cH2dWiOXxiCD6q5FTmbdTPbcjh0m+alkQLSSiIx7iqUVLw222woFCgE+79P0QIBXnXfaAwzUf3qVRWbLkSA+MKCGuLbQMj83D9AIDLWSha++TAGUxXDdu//M4xHETmZ7eVgvGOMRbW/6Cu2bBjHMCff1Q+gkzZR3mQcNQiJbTQIBKPHCqwaSp5QWwz6MWW1jVBI2fGC/+tQlUU1lGXW5OB8OhNQ2xmxIsq4AG40yq5mHk1Ya3yO3vFIIlzJhFNyya9P/W//M4xIEVISbqfi4EVNSJfLnfCKfn8ubfhkcgTAZBgXLb9COrbGiJcOvQPnKz1biaPQPABUfUmSK1AjolNy4QQW5Z1FB1LapFnZq3TqqJlZtyqU6gznY25r4cQiDIxTL3dV7ZqPrypKz9+3////M4xIsTqSLrFhPGVP/5P2rachDoASKc9sTekgq9pBezuoLo57kLnte9gRgWQEjCOHUCRHroWINH/80LB0HySokOmCxcelofbStPYpOLA2Q0JjJyR5bVBiOouNKMrr5pIlORRh5tvF8b9ty1//M4xJsYGzLVbmiTP1fX319sYzc6nrTNEU7X/2V5P0br+qHMcpWIh6NMxDmDGq+jU3VrbKiVVZcyCLkrz5TiQVr6bSoAuGa2t41FH//8WZ2JYeikDEegPIqJNTyxhXrW46o2QQ6rQ2EoFK7N//M4xJkcC0riNkCf6vqjqtEhWO7Q/P/Uy5WjH/YdlLjEaeWfYVzP6eeCS/PEpVE+ejngR4KCQNgkA3WOb0AaJRQ8HGUAq77r1QyBMMWIf8rAzEGOOCRpWMLEjoVzddjNu/NHd9eB/1yFJxn///M4xIcXqhbe9UYYADczPzccB0n0Llx9Hyc9u2HhDHdODc3Pjl5AHlYwlKv6uuiHdIoJii/ThVdmXsZtLc9SvSvfJ7R4w5K/vyWss9mmLNpy+Zkz1rEst1JatzvEh0/XqbLbSVVNdmb59dZt//M4xIclCva9nYJgAr0FmWa9XLymLDjgf8aqAAdmhF1t+t0jsrcZLS1v6ZPqO0QCKDYVEy46xb21TNbLdneYfP2xaizH6wOb6A9ZUu+SyJu9bXsCK8aW9jfuLcrWxsrqr985f71ZgN5XH6zr//M4xFEmyu8a/5J4ApZEm99tbjdjo4R4GMYthqraHimv2vWJ//iJS3+PWE10p6a22yMn/r87+8Xr/////Wy4eskTxP9f6/8ObeYuPb///xnzvnP+If+LVQh0MTfgPn9OfFWWDcX6JVRwemnK//M4xBQaAsrOzcgYASoPlsoQamEQOLAlBFQZHhwgwWuS3XHqifiFaokiAHCs2sCIf3RK8khEWZHwtmdJPO3M////8v/0It5JGY+LDKZv9IoTMCD+RCCH8pD26pMz/gcAMx3UWkZMlQcdwzAy//M4xAsXagbaTgpGXLQ1qmUSbab6tlq5Y3u/p19rSVhpAyZTSXLKgsjP4VzOy5G+XJnckdAisr2Z698lMdy+MhJnSzjm+oPCQVAwqeqsEIpvhYfzRAA1TL2tL3Rx8Wi6GjJhQ1hbsJCnQqhU//M4xAwUyNrOIgDGCSCBhCHUkjM+TjUGENSjlNV6lGOvIF0VzF4IWtvmqgHkue3R5VvdxTKurXsifSduyHzve17dYM1xr///1/vNd8zWXCnNfl791R3E+pyDH67zOO6gOCAQTAjZiHISKPwT//M4xBcUGZbKLUMYAEVASaOlT1aZYNWI2RnzY13KTKSXzlz99tZkXxzGlgq4XJDTA2sNMYxjePJq4z8q40ws0g+ItOx4lcoTukskjv+4NbFICDgQCJYkQJWhLwVoajrEvLaaNoalpR5xz5HZ//M4xCUcyp6sy4MwAQyAsiR8Etgopm+JJJAYsejJ0bX9lHW0v6rRR1GokiGJYW9m1W+cx5bIMQVZTG3himMfmXGZ6+M/nt6n94RztPdlpYSLn6VBgljKrbzv/lUiBpKhH9/jfGZmZl9QEBAV//M4xBAVGVZwV8MYAC//Zm+qql+qqUYCAgFVVV/jMzf1mZmZmbYMKDvBUFTvER7g0d1nfEoKgqCobW5YKh3iEFQ0VBUGgaPFQWBp8GjsShryqkxBTUUzLjEwMKqqqqqqqqqqqqqqqqqqqqqq//M4xBoAAANIAAAAAKqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq' },
};
