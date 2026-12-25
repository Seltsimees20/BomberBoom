import type { SfxName } from '../audio/names';
import type { Rules } from './modes';

/** 0 = standing still, then up, down, left, right. */
export type Dir = 0 | 1 | 2 | 3 | 4;
export const DX = [0, 0, 0, -1, 1];
export const DY = [0, -1, 1, 0, 0];

/** In tiles. Whole numbers are the middle of a tile. */
export interface Point {
  x: number;
  y: number;
}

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
  /** Players with the same number play together. Without teams it is their slot. */
  team: number;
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
  /** Walks one way and looks another: with two sets of keys, the mouse or a controller. Otherwise,
   *  with only a few keys, walking turns them. Every tick of input says which it is, see BTN_FREE. */
  freeLook: boolean;
  turnWait: number;
  /** There is a crosshair at ax/ay. Without freeLook the player stands still meanwhile. */
  aiming: boolean;
  ax: number;
  ay: number;
  weapon: number;
  /** By weapon index. ammo[0] is how many bombs can be down at once. */
  ammo: number[];
  flame: number;
  /** The weapon in each of this player's slots, in the order they are switched through. Null: they
   *  have nothing there (yet). There is no ammo for any weapon that is not in a slot. */
  loadout: (number | null)[];
  /** What they want there, from the buy menu. */
  chosen: number[];
  /** How many blocks they have broken in this round, see blocksBefore. */
  broken: number;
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

/** C4 on the floor. Everybody can walk over it. */
export interface Charge {
  id: number;
  x: number;
  y: number;
  owner: number;
  /** Ticks left once something has set it off. Until then: Infinity. */
  fuse: number;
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

export const StrikeKind = { Plane: 0, Implosion: 1, Fortify: 2, Flash: 3 } as const;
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
  /** How much of it there is: one, or whatever was left when a player put it down. */
  n: number;
}

export type BlastKind = 'bomb' | 'rocket' | 'air' | 'kamikaze' | 'c4';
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
  | [type: 'c4', id: number, x: number, y: number, owner: number]
  | [type: 'c4-', id: number]
  | [type: 'shot', id: number, kind: ShotKind, x: number, y: number, dir: Dir, owner: number]
  | [type: 'shot-', id: number]
  | [type: 'strike', strike: Strike]
  /** Shot down on the way. */
  | [type: 'strike-', id: number]
  | [type: 'fizzle', x: number, y: number]
  | [type: 'vortex', vortex: Vortex]
  /** A flashbang went off. Who is blinded is up to each screen, see sight.ts. */
  | [type: 'flash', x: number, y: number, by: number]
  | [type: 'blast', kind: BlastKind, tiles: number[], by: number]
  | [type: 'item', id: number, i: number, kind: number, n: number]
  /** Whoever picked it up. -1: nobody, a blast destroyed it. */
  | [type: 'item-', id: number, slot: number, i: number, kind: number, n: number]
  | [type: 'warp', slot: number, x0: number, y0: number, x1: number, y1: number]
  | [type: 'die', slot: number, by: number, cause: DeathCause, x: number, y: number]
  | [type: 'spawn', slot: number, x: number, y: number]
  | [type: 'end', winner: number];

export interface World {
  tick: number;
  map: number;
  rules: Rules;
  /** How many teams there are, 0 when everybody plays for themselves. */
  teams: number;
  /** Whether you can hurt your own team. */
  friendlyFire: boolean;
  /** People play at more than one computer, so that nobody can wait for somebody who is buying. */
  online: boolean;
  /** Everybody looks at a screen of their own, so that a flashbang makes sense. */
  ownScreens: boolean;
  /** How many different weapons everybody can carry. */
  slots: number;
  tiles: Uint8Array;
  players: Player[];
  bombs: Bomb[];
  charges: Charge[];
  shots: Shot[];
  strikes: Strike[];
  vortexes: Vortex[];
  items: Item[];
  hazards: Hazard[];
  /** Players who blow themselves up in the next tick, and where. */
  leaps: { slot: number; x: number; y: number }[];
  /** Who was hit in the last tick in which anybody was, and whose blasts or shots that were. */
  lastBlow: { tick: number; deaths: { slot: number; by: number[] }[] };
  /** Tiles that became free recently, and when. See isWalkable. */
  opened: Map<number, number>;
  /** The team that has won, -1 for a draw, null while playing. */
  winner: number | null;
  /** Tick of the most recent death. */
  lastDeath: number;
  nextId: number;
  rng: number;
}

// One tick of input, packed into one number:
//   0 - 2    direction to walk, or for a crosshair if there are no other keys for it
//   3        fire
//   4 - 7    change of weapon
//   14       move the crosshair one tile in that direction
// and for players with freeLook:
//   8 - 10   direction to look, or 5 for wherever they walk
//   11 - 13  another direction to walk, for when the first one is blocked
//   14       move the crosshair one tile in the direction to look
//   15       always set, so that the game knows
//   16 - 25  the tile the mouse points at, counting from 1, as long as it is used to aim
//   26 - 28  another direction to move the crosshair in, for two look keys at the same time
// and for everybody:
//   29       secondary fire
//   30       take what lies here, for a weapon that they put down
//   31       the walk button is held
export const BTN_FIRE = 8;
export const BTN_NEXT = 1 << 4;
export const BTN_PREV = 2 << 4;
/** Straight to the nth weapon that the player carries, counting from 0. */
export const btnWeapon = (n: number) => (n + 3) << 4;
export const btnLook = (dir: Dir) => dir << 8;
export const BTN_LOOK_AHEAD = 5 << 8;
export const btnElse = (dir: Dir) => dir << 11;
export const BTN_STEP = 1 << 14;
export const BTN_FREE = 1 << 15;
export const btnTile = (tile: number) => (tile + 1) << 16;
export const btnStepToo = (dir: Dir) => dir << 26;
export const BTN_SECOND = 1 << 29;
export const BTN_TAKE = 1 << 30;
export const BTN_PACE = 1 << 31;

const WALKING = 7 | (7 << 11);
export const AIMING = (7 << 8) | BTN_STEP | (1023 << 16) | (7 << 26);
const CHANGING = 15 << 4;

/** For somebody who uses two things to play with. Where both of them say something, the first one counts. */
export function mergeInput(first: number, second: number) {
  const pick = (bits: number) => (first & bits ? first : second) & bits;
  return pick(WALKING) | pick(AIMING) | pick(CHANGING) | ((first | second) & ~(WALKING | AIMING | CHANGING));
}

export interface TickInput {
  btn: number;
  /** World tick the player was looking at when pressing. */
  view: number;
}
