// What the screens need from a running game, whether this computer hosts it or not.

import { BLAST_TICKS } from '../game/constants';
import type { Offer } from '../game/player';
import type { BlastKind, Dir, GameEvent, Item, ShotKind, StrikeKind } from '../game/types';

/** Everything needed to draw one picture. */
export interface Frame {
  tick: number;
  tiles: Uint8Array;
  items: Item[];
  bombs: { x: number; y: number; fuse: number; hot: boolean; owner: number }[];
  charges: { x: number; y: number; owner: number }[];
  shots: { kind: ShotKind; x: number; y: number; dir: Dir }[];
  strikes: { kind: StrikeKind; x: number; y: number; sx: number; sy: number; ex: number; ey: number; owner: number }[];
  vortexes: { x: number; y: number; left: number }[];
  blasts: { kind: BlastKind; tiles: number[]; age: number }[];
  players: FramePlayer[];
  friendlyFire: boolean;
  /** For the only player at this computer: where their next shot goes, and where their mouse is. */
  sight?: { slot: number; x: number; y: number };
  pointer?: { slot: number; x: number; y: number };
  /** The tiles that their kamikaze would reach. */
  reach?: number[];
}

export interface FramePlayer {
  slot: number;
  team: number;
  name: string;
  color: string;
  mine: boolean;
  alive: boolean;
  x: number;
  y: number;
  dir: Dir;
  moving: boolean;
  aiming: boolean;
  ax: number;
  ay: number;
  weapon: number;
}

/** What the scoreboard and weapon bars show. */
export interface Hud {
  /** Seconds until the start, 0 once playing. */
  countdown: number;
  paused: boolean;
  /** The host has gone quiet. */
  waiting: boolean;
  /** Whole seconds in which the loadout can still be changed for this round. Infinity at one computer. */
  buyTime: number;
  /** The team that has won, -1 for a draw. */
  winner: number | null;
  /** How many teams there are, 0 when everybody plays for themselves. */
  teams: number;
  players: HudPlayer[];
}

export interface HudPlayer {
  slot: number;
  team: number;
  name: string;
  color: string;
  mine: boolean;
  alive: boolean;
  weapon: number;
  ammo: number[];
  flame: number;
  freeLook: boolean;
  /** The rest is only right for our own players. */
  loadout: (number | null)[];
  /** What the buy menu has changed in this round. */
  chosen: number[];
  /** What the take key would do right now. */
  offer: Offer | null;
  /** Whether they have C4 somewhere on the floor. */
  hasCharges: boolean;
}

export interface Session {
  readonly round: number;
  readonly map: number;
  /** Runs the game up to the given time (milliseconds, performance.now). */
  advance(now: number): void;
  frame(now: number): Frame;
  hud(): Hud;
}

/** Reads and uses up the key presses of one of the players on this keyboard. */
export type KeySource = (localIndex: number) => number;

/** Told about everything that happens, in time with the picture. */
export type EventSink = (event: GameEvent) => void;

export const COUNTDOWN_TICKS = 90;

/** Keeps the picture steady when a position jumps, and slides it over to the new place. */
class Glide {
  private x = 0;
  private y = 0;

  jump(dx: number, dy: number) {
    this.x -= dx;
    this.y -= dy;
    if (Math.abs(this.x) + Math.abs(this.y) > 2) this.x = this.y = 0; // too far to slide: just cut
  }

  decay() {
    this.x *= 0.78;
    this.y *= 0.78;
  }

  get offset() {
    return { x: this.x, y: this.y };
  }
}

/** Position of one player on screen, moving smoothly between ticks. */
export class Mover {
  private glide = new Glide();
  private px = 0;
  private py = 0;
  private x = 0;
  private y = 0;

  /** `soft` evens out the uneven steps of a player whose keys arrive over the network. */
  constructor(
    x: number,
    y: number,
    private soft = false,
  ) {
    this.x = this.px = x;
    this.y = this.py = y;
  }

  /** The simulation moved one tick. */
  step(x: number, y: number) {
    this.glide.decay();
    if (this.soft && Math.abs(x - this.x) + Math.abs(y - this.y) < 2) {
      x = this.x + (x - this.x) * 0.4;
      y = this.y + (y - this.y) * 0.4;
    }
    const dx = x - this.x;
    const dy = y - this.y;
    this.px = this.x;
    this.py = this.y;
    this.x = x;
    this.y = y;
    // Walking and being dragged together move at most 0.29 in a tick. More than that is a jump.
    if (Math.abs(dx) + Math.abs(dy) > 0.3) this.shift(dx, dy);
  }

  /** The position was corrected: everything shifts, the picture stays put and glides over. */
  correct(x: number, y: number) {
    const dx = x - this.x;
    const dy = y - this.y;
    this.x = x;
    this.y = y;
    if (dx || dy) this.shift(dx, dy);
  }

  private shift(dx: number, dy: number) {
    this.px += dx;
    this.py += dy;
    this.glide.jump(dx, dy);
  }

  at(alpha: number) {
    const o = this.glide.offset;
    return { x: this.px + (this.x - this.px) * alpha + o.x, y: this.py + (this.y - this.py) * alpha + o.y };
  }
}

/** Remembers blasts for as long as they are visible. */
export class BlastList {
  private list: { kind: BlastKind; tiles: number[]; t0: number }[] = [];

  add(kind: BlastKind, tiles: number[], tick: number) {
    this.list.push({ kind, tiles, t0: tick });
  }

  visible(tick: number) {
    this.list = this.list.filter((b) => tick - b.t0 < BLAST_TICKS);
    return this.list
      .filter((b) => b.t0 <= tick)
      .map((b) => ({ kind: b.kind, tiles: b.tiles, age: (tick - b.t0) / BLAST_TICKS }));
  }
}
