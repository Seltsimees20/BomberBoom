// The two fast packets. Both are allowed to get lost, so each one is complete in itself:
// key presses are repeated until the host confirms them, and a snapshot is the full picture
// of everything that moves in ways a guest cannot work out alone.

import { WEAPONS } from '../game/constants';
import type { Dir, Player, World } from '../game/types';
import { Reader, Writer } from './bytes';

const KEYS = 1;
const SNAP = 2;
const SCALE = 1024; // positions are sent in 1/1024 of a tile
/** Stands for an empty slot. */
const NOTHING = 255;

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

export function encodeKeys(round: number, ticks: KeyTick[]) {
  const send = ticks.slice(-MAX_REPEAT);
  const w = new Writer();
  w.u8(KEYS);
  w.u8(round);
  w.u32(send[0]?.seq ?? 0);
  w.u8(send.length);
  w.u8(send[0]?.btns.length ?? 0);
  for (const t of send) {
    w.i32(t.view);
    for (const b of t.btns) {
      // The upper half is only needed for aiming, so most of the time it is left out.
      const upper = b >>> 16;
      w.u16((b & 0x7fff) | (upper ? 0x8000 : 0));
      if (upper) w.u16(upper);
    }
  }
  return w.done();
}

export function decodeKeys(data: ArrayBuffer): { round: number; ticks: KeyTick[] } {
  const r = open(data, KEYS);
  const round = r.u8();
  const first = r.u32();
  const count = r.u8();
  const players = r.u8();
  const ticks: KeyTick[] = [];
  for (let n = 0; n < count; n++) {
    const view = r.i32();
    const btns = Array.from({ length: players }, () => {
      const b = r.u16();
      return b & 0x8000 ? (b & 0x7fff) | (r.u16() << 16) : b;
    });
    ticks.push({ seq: first + n, view, btns });
  }
  return { round, ticks };
}

// --- Host to guest: snapshots -----------------------------------------------

/** What everyone sees of a player. */
export interface SeenPlayer {
  slot: number;
  alive: boolean;
  moving: boolean;
  aiming: boolean;
  dir: Dir;
  weapon: number;
  x: number;
  y: number;
  ax: number;
  ay: number;
}

/** Everything the owner's computer needs to carry on predicting this player. */
export type OwnPlayer = Pick<
  Player,
  | 'slot' | 'alive' | 'moving' | 'aiming' | 'dir' | 'weapon' | 'x' | 'y' | 'tx' | 'ty'
  | 'turnWait' | 'aimWait' | 'ax' | 'ay' | 'flame' | 'ammo' | 'loadout' | 'chosen'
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
}

const flags = (p: { alive: boolean; moving: boolean; aiming: boolean }) =>
  (p.alive ? 1 : 0) | (p.moving ? 2 : 0) | (p.aiming ? 4 : 0);

export function encodeSnapshot(round: number, world: World, ack: number, sent: number, ownSlots: number[]) {
  const w = new Writer();
  const position = (v: number) => w.u16(Math.max(0, Math.min(65535, Math.round(v * SCALE))));
  w.u8(SNAP);
  w.u8(round);
  w.i32(world.tick);
  w.u32(ack);
  w.u32(sent);

  w.u8(world.players.length);
  for (const p of world.players) {
    w.u8(p.slot | (flags(p) << 4));
    w.u8(p.dir | (p.weapon << 4));
    position(p.x);
    position(p.y);
    w.u8(p.ax);
    w.u8(p.ay);
  }

  w.u8(ownSlots.length);
  for (const slot of ownSlots) {
    const p = world.players[slot];
    w.u8(p.slot | (flags(p) << 4));
    w.u8(p.dir | (p.weapon << 4));
    for (const v of [p.x, p.y, p.tx, p.ty]) w.f64(v);
    for (const v of [p.turnWait, p.aimWait, p.ax, p.ay]) w.u8(v);
    w.u16(p.flame);
    for (const amount of p.ammo) w.u16(amount);
    for (const weapons of [p.loadout, p.chosen]) {
      w.u8(weapons.length);
      for (const weapon of weapons) w.u8(weapon ?? NOTHING);
    }
  }

  const adrift = world.bombs.filter((b) => b.adrift);
  w.u16(adrift.length);
  for (const b of adrift) {
    w.u32(b.id);
    position(b.x);
    position(b.y);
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
    return {
      slot: a & 15,
      alive: (a & 16) !== 0,
      moving: (a & 32) !== 0,
      aiming: (a & 64) !== 0,
      dir: (b & 7) as Dir,
      weapon: b >> 4,
    };
  };

  const list = () => Array.from({ length: r.u8() }, () => r.u8());

  const players: SeenPlayer[] = [];
  for (let n = r.u8(); n > 0; n--) {
    players.push({ ...head(), x: r.u16() / SCALE, y: r.u16() / SCALE, ax: r.u8(), ay: r.u8() });
  }
  const own: OwnPlayer[] = [];
  for (let n = r.u8(); n > 0; n--) {
    own.push({
      ...head(),
      x: r.f64(),
      y: r.f64(),
      tx: r.f64(),
      ty: r.f64(),
      turnWait: r.u8(),
      aimWait: r.u8(),
      ax: r.u8(),
      ay: r.u8(),
      flame: r.u16(),
      ammo: WEAPONS.map(() => r.u16()),
      loadout: list().map((weapon) => (weapon === NOTHING ? null : weapon)),
      chosen: list(),
    });
  }
  const bombs = new Map<number, { x: number; y: number }>();
  for (let n = r.u16(); n > 0; n--) bombs.set(r.u32(), { x: r.u16() / SCALE, y: r.u16() / SCALE });
  return { round, tick, ack, sent, players, own, bombs };
}
