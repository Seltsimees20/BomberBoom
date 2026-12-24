import type { SfxName } from '../audio/names';
import type { Rules } from './modes';

/** 0 = standing still, then up, down, left, right. */
export type Dir = 0 | 1 | 2 | 3 | 4;
export const DX = [0, 0, 0, -1, 1];
export const DY = [0, -1, 1, 0, 0];

// One byte per tile:
//   0        floor
//   1        wall
//   2 - 6    brick with 1 - 5 health
//   7 - 16   fortified brick with 1 - 10 health
export const FLOOR = 0;
export const WALL = 1;
export const brick = (hp: number) => 1 + hp;
export const fort = (hp: number) => 6 + hp;
export const isBrick = (t: number) => t >= 2;
export const isFort = (t: number) => t >= 7;
export const hpOf = (t: number) => (t >= 7 ? t - 6 : t - 1);

export interface Player {
  slot: number;
  name: string;
  color: string;
  alive: boolean;
  /** Position in tiles. Whole numbers are tile centres. */
  x: number;
  y: number;
  /** The tile being walked to. */
  tx: number;
  ty: number;
  moving: boolean;
  dir: Dir;
  /** Alone at their computer: one set of keys walks, the other looks around and aims. */
  freeLook: boolean;
  turnWait: number;
  /** Aiming a crosshair at ax/ay. Without freeLook the player stands still meanwhile. */
  aiming: boolean;
  ax: number;
  ay: number;
  aimWait: number;
  weapon: number;
  /** By weapon index. ammo[0] is how many bombs can be down at once. */
  ammo: number[];
  flame: number;
  order: number[];
  /** Newest tick of the world this player had on screen (guests see it slightly late). */
  seen: number;
  respawnAt: number;
}

export interface Bomb {
  id: number;
  x: number;
  y: number;
  range: number;
  owner: number;
  /** Ticks left. */
  fuse: number;
  /** Set off early by another blast. */
  hot: boolean;
  /** Being dragged by a vortex, or sliding back onto the grid. */
  adrift: boolean;
}

export const ShotKind = { Bullet: 0, Rocket: 1, Blockbuster: 2, BlockLayer: 3, Carpet: 4 } as const;
export type ShotKind = (typeof ShotKind)[keyof typeof ShotKind];

export interface Shot {
  id: number;
  kind: ShotKind;
  x: number;
  y: number;
  dir: Dir;
  owner: number;
  hp: number;
  /** It has got away from whoever fired it, so from now on it can hit them too. */
  clear: boolean;
  /** Layers: ticks until the next drop. */
  wait: number;
  /** Blockbuster: bricks it already hit. */
  hit: number[];
}

export const StrikeKind = { Plane: 0, Implosion: 1, Fortify: 2 } as const;
export type StrikeKind = (typeof StrikeKind)[keyof typeof StrikeKind];

export interface Strike {
  id: number;
  kind: StrikeKind;
  sx: number;
  sy: number;
  ex: number;
  ey: number;
  owner: number;
  /** Launch and arrival tick. */
  t0: number;
  t1: number;
}

export interface Vortex {
  id: number;
  x: number;
  y: number;
  t0: number;
  t1: number;
}

export interface Item {
  id: number;
  /** Tile index. */
  i: number;
  kind: number;
}

export type BlastKind = 'bomb' | 'rocket' | 'air';
export type DeathCause = BlastKind | 'gun' | 'left';

/** A blast that players still have to be checked against, see Player.seen. */
export interface Hazard {
  tick: number;
  tiles: Set<number>;
  by: number;
  cause: DeathCause;
}

/** Things that happened, for sound, effects and for sending to guests. */
export type GameEvent =
  | [type: 'sfx', name: SfxName, slot: number]
  | [type: 'tile', i: number, tile: number]
  | [type: 'bomb', id: number, x: number, y: number, owner: number, fuse: number]
  | [type: 'hot', id: number, fuse: number]
  | [type: 'rest', id: number, x: number, y: number]
  | [type: 'bomb-', id: number]
  | [type: 'shot', id: number, kind: ShotKind, x: number, y: number, dir: Dir, owner: number]
  | [type: 'shot-', id: number]
  | [type: 'strike', strike: Strike]
  /** Shot down on the way. */
  | [type: 'strike-', id: number]
  | [type: 'fizzle', x: number, y: number]
  | [type: 'vortex', vortex: Vortex]
  | [type: 'blast', kind: BlastKind, tiles: number[], by: number]
  | [type: 'item', id: number, i: number, kind: number]
  | [type: 'item-', id: number, slot: number, i: number, kind: number]
  | [type: 'warp', slot: number, x0: number, y0: number, x1: number, y1: number]
  | [type: 'die', slot: number, by: number, cause: DeathCause, x: number, y: number]
  | [type: 'spawn', slot: number, x: number, y: number]
  | [type: 'end', winner: number];

export interface World {
  tick: number;
  map: number;
  rules: Rules;
  tiles: Uint8Array;
  players: Player[];
  bombs: Bomb[];
  shots: Shot[];
  strikes: Strike[];
  vortexes: Vortex[];
  items: Item[];
  hazards: Hazard[];
  /** Tiles that became free recently, and when. See isWalkable. */
  opened: Map<number, number>;
  /** Winner's slot, -1 for a draw, null while playing. */
  winner: number | null;
  /** Tick of the most recent death. */
  lastDeath: number;
  nextId: number;
  rng: number;
}

// One tick of input, packed into one number:
//   0 - 2    direction to walk
//   3        fire
//   4 - 7    change of weapon
// and for players with freeLook:
//   8 - 10   direction to look
//   11 - 13  another direction to walk, for when the first one is blocked
//   14       move the crosshair one tile in the direction to look
//   16 - 25  the tile the mouse points at, counting from 1. With fire: a click on that tile
export const BTN_FIRE = 8;
export const BTN_NEXT = 1 << 4;
export const BTN_PREV = 2 << 4;
/** Straight to the nth weapon in the player's own order, counting from 0. */
export const btnWeapon = (n: number) => (n + 3) << 4;
export const btnLook = (dir: Dir) => dir << 8;
export const btnElse = (dir: Dir) => dir << 11;
export const BTN_STEP = 1 << 14;
export const btnTile = (tile: number) => (tile + 1) << 16;

export interface TickInput {
  btn: number;
  /** World tick the player was looking at when pressing. */
  view: number;
}
