// The fast packets. All of them are allowed to get lost, so each one is complete in itself:
// key presses are repeated until the host confirms them, and a snapshot is the full picture
// of everything that moves in ways a guest cannot work out alone. And voices, a moment at a time.

import { WEAPON } from '../game/constants';
import type { Dir, Plant, Player, Point, Soldier, World } from '../game/types';
import type { SeenSoldier } from '../play/session';
import { Reader, Writer } from './bytes';

const KEYS = 1;
const SNAP = 2;
const VOICE = 3;
const SCALE = 1024; // positions are sent in 1/1024 of a tile
/** Stands for an empty slot. */
const NOTHING = 255;

/** For crosshairs. */
const writePoint = (w: Writer, { x, y }: Point) => {
  w.f32(x);
  w.f32(y);
};
const readPoint = (r: Reader): Point => ({ x: r.f32(), y: r.f32() });

/** What somebody has put down in bomb plant mode is at a hundredth of a tile, see spotOf. */
const HUNDREDTHS = 100;

function open(data: ArrayBuffer, kind: number) {
  const r = new Reader(data);
  if (r.u8() !== kind) throw new Error('Unexpected packet');
  return r;
}

// --- Guest to host: key presses ---------------------------------------------

export interface KeyTick {
  seq: number;
  /** World tick on the guest's screen at that moment. */
  view: number;
  /** The input of each of this guest's players, see BTN_FIRE. */
  btns: number[];
}

/** At most this many unconfirmed ticks are repeated in one packet. */
const MAX_REPEAT = 90;

/** Which of these there are, one bit for each. Never more than the players at one computer. */
const mask = (list: unknown[]) => list.reduce<number>((bits, item, i) => bits | (item ? 1 << i : 0), 0);

/** `cursors` are the crosshairs of this guest's players, for the others in a party. */
export function encodeKeys(round: number, ticks: KeyTick[], cursors: (Point | null)[] = []) {
  const send = ticks.slice(-MAX_REPEAT);
  const w = new Writer();
  w.u8(KEYS);
  w.u8(round);
  w.u32(send[0]?.seq ?? 0);
  w.u8(send.length);
  w.u8(send[0]?.btns.length ?? 0);
  w.u8(mask(cursors));
  for (const cursor of cursors) if (cursor) writePoint(w, cursor);
  for (const { view, btns } of send) {
    // The upper halves are only needed for aiming, so most of the time they are left out.
    const uppers = btns.map((b) => b >>> 16);
    w.i32(view);
    w.u8(mask(uppers));
    for (const b of btns) w.u16(b & 0xffff);
    for (const upper of uppers) if (upper) w.u16(upper);
  }
  return w.done();
}

export function decodeKeys(data: ArrayBuffer): { round: number; ticks: KeyTick[]; cursors: (Point | null)[] } {
  const r = open(data, KEYS);
  const round = r.u8();
  const first = r.u32();
  const count = r.u8();
  const players = r.u8();
  const each = <T>(read: (i: number) => T) => Array.from({ length: players }, (_, i) => read(i));
  const shown = r.u8();
  const cursors = each((i) => (shown & (1 << i) ? readPoint(r) : null));
  const ticks: KeyTick[] = [];
  for (let n = 0; n < count; n++) {
    const view = r.i32();
    const uppers = r.u8();
    const lower = each(() => r.u16());
    ticks.push({ seq: first + n, view, btns: each((i) => lower[i] | (uppers & (1 << i) ? r.u16() << 16 : 0)) });
  }
  return { round, ticks, cursors };
}

// --- Host to guest: snapshots -----------------------------------------------

/** What everyone sees of a player. */
export interface SeenPlayer {
  slot: number;
  alive: boolean;
  moving: boolean;
  aiming: boolean;
  freeLook: boolean;
  dir: Dir;
  weapon: number;
  x: number;
  y: number;
  ax: number;
  ay: number;
  /** Where their crosshair is, if this is a party and it does not belong to a weapon at ax/ay. */
  cursor: Point | null;
  soldier: SeenSoldier | null;
}

/** Everything the owner's computer needs to carry on predicting this player. */
export type OwnPlayer = Pick<
  Player,
  | 'slot' | 'alive' | 'moving' | 'aiming' | 'freeLook' | 'dir' | 'weapon' | 'x' | 'y' | 'tx' | 'ty'
  | 'turnWait' | 'cool' | 'wish' | 'ax' | 'ay' | 'broken' | 'flame' | 'ammo' | 'loadout' | 'chosen' | 'soldier' | 'fate'
>;

export interface Snapshot {
  round: number;
  tick: number;
  /** The last key press tick of this guest that is included. */
  ack: number;
  /** How many event messages the host had sent by then, so a guest notices when one is late. */
  sent: number;
  players: SeenPlayer[];
  own: OwnPlayer[];
  /** Bombs that a vortex is moving. */
  bombs: Map<number, { x: number; y: number }>;
  /** Bomb plant mode: the C4. */
  plant: Pick<Plant, 'carrier' | 'x' | 'y' | 'end' | 'isOver'> | null;
}

/** For the parts of a soldier that are only needed by their own computer. */
const HIDDEN = { wait: 0, cool: 0, wish: 0, firing: false, using: false, isDone: false, bought: [], pistol: WEAPON.gun };
const AIM_STEPS = 1024 / (2 * Math.PI);

function writeSoldier(w: Writer, s: Soldier | null, isOwn: boolean) {
  w.u8(s ? 1 | (mask([s.kit, s.firing, s.using, s.isDone]) << 1) : 0);
  if (!s) return;
  w.u8(Math.max(0, s.health));
  w.u16(s.money);
  w.u16(s.work);
  w.u16(Math.round(s.aim * AIM_STEPS) & 1023);
  w.u8(Math.round(s.reach * 8));
  w.u8(s.shown);
  if (!isOwn) return;
  w.u8(s.wait);
  w.u8(s.cool);
  w.u8(s.wish);
  w.u8(s.bought.length);
  for (const item of s.bought) w.u8(item);
}

function readSoldier(r: Reader, isOwn: boolean): Soldier | null {
  const bits = r.u8();
  if (!bits) return null;
  const seen = { kit: (bits & 2) !== 0, health: r.u8(), money: r.u16(), work: r.u16(), aim: r.u16() / AIM_STEPS, reach: r.u8() / 8, shown: r.u8() };
  if (!isOwn) return { ...seen, ...HIDDEN };
  const [firing, using, isDone] = [4, 8, 16].map((bit) => (bits & bit) !== 0);
  return { ...seen, firing, using, isDone, wait: r.u8(), cool: r.u8(), wish: r.u8(), bought: Array.from({ length: r.u8() }, () => r.u8()), pistol: WEAPON.gun };
}

const flags = (p: Player) => mask([p.alive, p.moving, p.aiming, p.freeLook]);

/** `cursors` are everybody's crosshairs in a party, by slot. */
export function encodeSnapshot(round: number, world: World, ack: number, sent: number, ownSlots: number[], cursors?: Map<number, Point>) {
  const w = new Writer();
  const position = (v: number) => w.u16(Math.max(0, Math.min(65535, Math.round(v * SCALE))));
  // The big maps are too wide for that.
  const place = world.plant ? (v: number) => w.f32(v) : position;
  w.u8(SNAP);
  w.u8(round);
  w.i32(world.tick);
  w.u32(ack);
  w.u32(sent);

  w.u8(world.plant ? 1 : 0);
  w.u8(world.players.length);
  for (const p of world.players) {
    const cursor = cursors?.get(p.slot);
    w.u8(p.slot | (flags(p) << 4));
    w.u8(p.dir | (cursor ? 8 : 0));
    w.u8(p.weapon);
    place(p.x);
    place(p.y);
    w.u8(p.ax);
    w.u8(p.ay);
    if (cursor) writePoint(w, cursor);
    writeSoldier(w, p.soldier, false);
  }

  w.u8(ownSlots.length);
  for (const slot of ownSlots) {
    const p = world.players[slot];
    w.u8(p.slot | (flags(p) << 4));
    w.u8(p.dir);
    w.u8(p.weapon);
    for (const v of [p.x, p.y, p.tx, p.ty]) w.f64(v);
    for (const v of [p.turnWait, p.cool, p.wish, p.ax, p.ay, Math.min(255, p.broken)]) w.u8(v);
    w.u16(p.flame);
    w.u8(p.ammo.length);
    for (const amount of p.ammo) w.u16(amount);
    for (const weapons of [p.loadout, p.chosen]) {
      w.u8(weapons.length);
      for (const weapon of weapons) w.u8(weapon ?? NOTHING);
    }
    writeSoldier(w, p.soldier, true);
    w.u8(p.fate?.kind ?? NOTHING);
    if (p.fate) {
      w.u8(p.fate.spin);
      w.u16(p.fate.left);
    }
  }

  const adrift = world.bombs.filter((b) => b.adrift);
  w.u16(adrift.length);
  for (const b of adrift) {
    w.u32(b.id);
    position(b.x);
    position(b.y);
  }

  const { plant } = world;
  w.u8(plant ? mask([true, plant.carrier !== null, plant.end !== null, plant.isOver]) : 0);
  if (plant) {
    w.u8(plant.carrier ?? 0);
    w.u16(Math.round(plant.x * HUNDREDTHS));
    w.u16(Math.round(plant.y * HUNDREDTHS));
    w.i32(plant.end ?? 0);
  }
  return w.done();
}

export function decodeSnapshot(data: ArrayBuffer): Snapshot {
  const r = open(data, SNAP);
  const round = r.u8();
  const tick = r.i32();
  const ack = r.u32();
  const sent = r.u32();

  const head = () => {
    const a = r.u8();
    const b = r.u8();
    const state = {
      slot: a & 15,
      alive: (a & 16) !== 0,
      moving: (a & 32) !== 0,
      aiming: (a & 64) !== 0,
      freeLook: (a & 128) !== 0,
      dir: (b & 7) as Dir,
      weapon: r.u8(),
    };
    return { state, hasCursor: (b & 8) !== 0 };
  };

  const list = () => Array.from({ length: r.u8() }, () => r.u8());
  const isBig = r.u8() === 1;
  const place = () => (isBig ? r.f32() : r.u16() / SCALE);

  const players: SeenPlayer[] = [];
  for (let n = r.u8(); n > 0; n--) {
    const { state, hasCursor } = head();
    players.push({ ...state, x: place(), y: place(), ax: r.u8(), ay: r.u8(), cursor: hasCursor ? readPoint(r) : null, soldier: readSoldier(r, false) });
  }
  const fate = () => {
    const kind = r.u8();
    return kind === NOTHING ? null : { kind, spin: r.u8(), left: r.u16() };
  };
  const own: OwnPlayer[] = [];
  for (let n = r.u8(); n > 0; n--) {
    own.push({
      ...head().state,
      x: r.f64(),
      y: r.f64(),
      tx: r.f64(),
      ty: r.f64(),
      turnWait: r.u8(),
      cool: r.u8(),
      wish: r.u8(),
      ax: r.u8(),
      ay: r.u8(),
      broken: r.u8(),
      flame: r.u16(),
      ammo: Array.from({ length: r.u8() }, () => r.u16()),
      loadout: list().map((weapon) => (weapon === NOTHING ? null : weapon)),
      chosen: list(),
      soldier: readSoldier(r, true),
      fate: fate(),
    });
  }
  const bombs = new Map<number, { x: number; y: number }>();
  for (let n = r.u16(); n > 0; n--) bombs.set(r.u32(), { x: r.u16() / SCALE, y: r.u16() / SCALE });

  const state = r.u8();
  const readPlant = () => {
    const [carrier, x, y, end] = [r.u8(), r.u16() / HUNDREDTHS, r.u16() / HUNDREDTHS, r.i32()];
    return { carrier: state & 2 ? carrier : null, x, y, end: state & 4 ? end : null, isOver: (state & 8) !== 0 };
  };
  return { round, tick, ack, sent, players, own, bombs, plant: state ? readPlant() : null };
}

// --- Everybody to everybody, by way of the host: voices ----------------------------
//
// A voice goes out in pieces. Every sample takes 4 bits: how far it is from what one would expect, in steps that get
// larger and smaller with the voice (IMA ADPCM). That needs no help from the browser, so everybody hears everybody.

/** Samples in a second, and in a piece: that is 40 ms. */
export const VOICE_RATE = 16_000;
export const VOICE_PIECE = 640;

const STEPS = Array.from({ length: 89 }, (_, i) => Math.floor(7 * 1.1 ** i + 0.5)).map((step) => Math.min(32_767, step));
/** How much larger or smaller the next step is, by how large this one was. */
const TURNS = [-1, -1, -1, -1, 2, 4, 6, 8];
const HEAD = 8;
const FULL = 32_000;

export interface VoicePiece {
  /** The number of the computer that it comes from, see Seat. */
  from: number;
  /** Counts up by one, from 0 to 65535 and then again. */
  n: number;
  /** Nothing comes after this one for a while. */
  isLast: boolean;
  samples: Float32Array<ArrayBuffer>;
}

/** What somebody who hears it would expect next, and how large the steps are. */
interface Guess {
  value: number;
  size: number;
}

/** One step from here, by its 4 bits. */
function follow(guess: Guess, code: number) {
  const step = STEPS[guess.size];
  const far = ((2 * (code & 7) + 1) * step) / 8;
  guess.value = Math.max(-32_768, Math.min(32_767, Math.round(guess.value + (code & 8 ? -far : far))));
  guess.size = Math.max(0, Math.min(STEPS.length - 1, guess.size + TURNS[code & 7]));
}

/** Packs one voice, piece after piece. */
export class VoicePacker {
  private guess: Guess = { value: 0, size: 0 };
  private n = 0;

  pack(samples: Float32Array, isLast: boolean): ArrayBuffer {
    const data = new ArrayBuffer(HEAD + VOICE_PIECE / 2);
    const view = new DataView(data);
    const { guess } = this;
    view.setUint8(0, VOICE);
    view.setUint8(2, Number(isLast));
    view.setUint16(3, this.n++ & 0xffff);
    view.setInt16(5, guess.value);
    view.setUint8(7, guess.size);
    for (let i = 0; i < VOICE_PIECE; i++) {
      const off = Math.max(-1, Math.min(1, samples[i] ?? 0)) * FULL - guess.value;
      const code = (off < 0 ? 8 : 0) | Math.min(7, Math.floor((4 * Math.abs(off)) / STEPS[guess.size]));
      follow(guess, code);
      const at = HEAD + (i >> 1);
      view.setUint8(at, i % 2 ? view.getUint8(at) | (code << 4) : code);
    }
    return data;
  }
}

export function unpackVoice(data: ArrayBuffer): VoicePiece {
  const view = new DataView(data);
  const guess = { value: view.getInt16(5), size: Math.min(STEPS.length - 1, view.getUint8(7)) };
  const samples = new Float32Array(VOICE_PIECE);
  for (let i = 0; i < VOICE_PIECE; i++) {
    const both = view.getUint8(HEAD + (i >> 1));
    follow(guess, i % 2 ? both >> 4 : both & 15);
    samples[i] = guess.value / FULL;
  }
  return { from: view.getUint8(1), n: view.getUint16(3), isLast: view.getUint8(2) === 1, samples };
}

/** Whether this is somebody's voice, and nothing else. */
export const isVoice = (data: ArrayBuffer) => data.byteLength === HEAD + VOICE_PIECE / 2 && new Uint8Array(data, 0, 1)[0] === VOICE;
export const speakerOf = (data: ArrayBuffer) => new Uint8Array(data, 0, 2)[1];
/** The host writes down whose it is. Nobody can pretend to be somebody else. */
export function signVoice(data: ArrayBuffer, from: number) {
  new Uint8Array(data)[1] = from;
  return data;
}
