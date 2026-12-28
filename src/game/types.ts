import type { SfxName } from '../audio/names';
import type { Area } from './maps';
import { GRID_H, GRID_W } from './constants';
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

// How the tiles of a board are numbered: row by row. Boards can have any size, so whatever works with the
// number of a tile has to say which board it means. A world, an arena and a picture all know how big they are.

export interface Grid {
  width: number;
  height: number;
}

export interface Board extends Grid {
  tiles: Uint8Array;
}

/** The usual one. */
export const USUAL: Grid = { width: GRID_W, height: GRID_H };

/** The tile at a point, which can also be somewhere between the middles of two tiles. */
export const tileAt = ({ width }: Grid, x: number, y: number) => Math.round(y) * width + Math.round(x);
export const columnOf = ({ width }: Grid, i: number) => i % width;
export const rowOf = ({ width }: Grid, i: number) => Math.floor(i / width);

export const inGrid = ({ width, height }: Grid, x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height;
export const isBorder = ({ width, height }: Grid, x: number, y: number) => x <= 0 || y <= 0 || x >= width - 1 || y >= height - 1;

// One byte per tile:
//   0        floor
//   1        wall
//   2 - 6    brick with 1 - 5 health
//   7 - 16   fortified brick with 1 - 10 health
//   17 - 21  block with 1 - 5 health that somebody has put there, in bomb plant mode
export const FLOOR = 0;
export const WALL = 1;
export const brick = (hp: number) => 1 + hp;
export const fort = (hp: number) => 6 + hp;
export const block = (hp: number) => 16 + hp;
/** Any of them that can be broken. */
export const isBrick = (t: number) => t >= 2;
export const isFort = (t: number) => t >= 7 && t < 17;
export const isBlock = (t: number) => t >= 17;
export const hpOf = (t: number) => (isBlock(t) ? t - 16 : isFort(t) ? t - 6 : t - 1);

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
  /** What they want to carry, for whenever they get something new: all weapons, the best first. */
  order: number[];
  /** Tick at which they come back, in practice and in Team wipeout. */
  respawnAt: number;
  /** Nothing can hurt them before this tick, because they have only just come back. */
  safeUntil: number;
  /** Only in bomb plant mode, see plant.ts. */
  soldier: Soldier | null;
  /** They have used an auto clicker. */
  fate: Fate | null;
}

/** What the wheel brings somebody. */
export interface Fate {
  /** Its number in FATES. */
  kind: number;
  /** Ticks until the wheel is done, and how many are left of what comes after that. */
  spin: number;
  left: number;
}

/** What bomb plant mode has to know about a player, besides everything else. */
export interface Soldier {
  /** From 100 down. */
  health: number;
  /** In dollars. */
  money: number;
  /** Has a defuse kit. */
  kit: boolean;
  /** Ticks until they can fire again. */
  wait: number;
  /** The same for their big gun, which goes on while they have something else in their hands. */
  cool: number;
  /** For how many more ticks the last press of the fire button counts, if it came too early for that. */
  wish: number;
  /** Whether the fire button and the interact button were down in the last tick. */
  firing: boolean;
  using: boolean;
  /** For how many ticks they have been planting or defusing. */
  work: number;
  /** They have just finished that, and have to let go of the interact button before they can do it again. */
  isDone: boolean;
  /** Where they aim, in radians and clockwise from the right, and how far a grenade would go. */
  aim: number;
  reach: number;
  /** For how many more ticks they can be seen as usual, if they go on standing still with the walk button held.
   *  At 0 the other side can hardly see them. */
  shown: number;
  /** What they have bought in this round and could still give back. */
  bought: number[];
  /** The pistol that is theirs, also while it is used up and the first one is in its place. Guests do not need to know. */
  pistol: number;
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
  /** Bombs that set each other off have the same number here, and so do all those of a carpet bomb. */
  chain?: number;
}

/** A satchel on the floor. Everybody can walk over it. */
export interface Charge {
  id: number;
  x: number;
  y: number;
  owner: number;
  /** Ticks left once something has set it off. Until then: Infinity. */
  fuse: number;
  /** See Bomb. */
  chain?: number;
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
  /** Bomb plant mode: what it was fired with, in which direction, and how many ticks late the screen was of
   *  whoever has fired it. */
  weapon?: number;
  angle?: number;
  lag?: number;
  /** How far it has come. */
  flown?: number;
}

export const StrikeKind = { Plane: 0, Implosion: 1, Fortify: 2, Flash: 3, Frag: 4, Smoke: 5, Fire: 6 } as const;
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
  /** An explosion has brought it here, see Bomb. It is safe from the others of the same chain. */
  chain?: number;
}

/** Where a smoke grenade hides everything. */
export interface Smoke {
  id: number;
  x: number;
  y: number;
  tiles: number[];
  t0: number;
  t1: number;
}

/** Where a fire grenade has set the floor on fire. */
export interface Fire extends Smoke {
  /** Whose it was. */
  by: number;
}

/** A block that somebody has put down where they stand. Everything still goes through it, until nobody stands in there any
 *  more. Then it is a tile like any other, see block. */
export interface FreshBlock {
  /** Tile index. */
  i: number;
  by: number;
}

/** The C4 of bomb plant mode, and what else is only there. */
export interface Plant {
  /** Who has the C4. Null: it lies at x, y. */
  carrier: number | null;
  x: number;
  y: number;
  /** The tick at which it goes off. Null until somebody has planted it. */
  end: number | null;
  /** It has been defused, or has gone off. */
  isOver: boolean;
  /** Somebody is alone and tries everything out, so they can plant it and defuse it too. */
  isPractice: boolean;
  smokes: Smoke[];
  fires: Fire[];
  blocks: FreshBlock[];
}

export type BlastKind = 'bomb' | 'rocket' | 'air' | 'kamikaze' | 'satchel' | 'frag' | 'c4';

/** An explosion that begins anywhere, also between two tiles, see plant.ts. */
export interface Burst extends Point {
  /** So many tiles in every direction, and half a tile more. */
  reach: number;
  /** It only goes up, down, left and right. Otherwise it is a square. */
  isCross: boolean;
}

export type GunCause =
  | 'gun' | 'duals' | 'burst' | 'autopistol' | 'revolver' | 'smg' | 'shotgun' | 'quietsmg' | 'autoshotgun' | 'machinegun'
  | 'scout' | 'lightrifle' | 'rifle' | 'quietrifle' | 'sniper' | 'autosniper';
export type DeathCause = BlastKind | GunCause | 'fire' | 'left';
/** How a round of bomb plant mode ended. */
export type Ending = 'dead' | 'time' | 'exploded' | 'defused';

/** A blast that players still have to be checked against, see Player.seen. */
export interface Hazard {
  tick: number;
  tiles: Set<number>;
  burst?: Burst;
  by: number;
  cause: DeathCause;
  /** See Bomb. */
  chain?: number;
}

/** Things that happened, for sound, effects and for sending to guests. */
export type GameEvent =
  | [type: 'sfx', name: SfxName, slot: number]
  | [type: 'tile', i: number, tile: number]
  | [type: 'bomb', id: number, x: number, y: number, owner: number, fuse: number]
  | [type: 'hot', id: number, fuse: number]
  | [type: 'rest', id: number, x: number, y: number]
  | [type: 'bomb-', id: number]
  | [type: 'satchel', id: number, x: number, y: number, owner: number]
  | [type: 'satchel-', id: number]
  /** The last two only in bomb plant mode. */
  | [type: 'shot', id: number, kind: ShotKind, x: number, y: number, dir: Dir, owner: number, angle?: number, weapon?: number]
  | [type: 'shot-', id: number]
  /** A bullet that is there at once: who has fired it, from where, up to where it has got, and with what. */
  | [type: 'ray', slot: number, x: number, y: number, toX: number, toY: number, weapon: number]
  | [type: 'strike', strike: Strike]
  /** Shot down on the way. */
  | [type: 'strike-', id: number]
  | [type: 'fizzle', x: number, y: number]
  | [type: 'vortex', vortex: Vortex]
  /** A flashbang went off. Who is blinded is up to each screen, see sight.ts. */
  | [type: 'flash', x: number, y: number, by: number]
  | [type: 'blast', kind: BlastKind, tiles: number[], by: number, burst?: Burst]
  | [type: 'item', id: number, i: number, kind: number, n: number]
  /** Whoever picked it up. -1: nobody, a blast destroyed it. */
  | [type: 'item-', id: number, slot: number, i: number, kind: number, n: number]
  | [type: 'warp', slot: number, x0: number, y0: number, x1: number, y1: number]
  | [type: 'die', slot: number, by: number, cause: DeathCause, x: number, y: number]
  | [type: 'spawn', slot: number, x: number, y: number]
  /** Somebody was caught with an auto clicker, and this is what they get. */
  | [type: 'fate', slot: number, kind: number]
  | [type: 'end', winner: number, how?: Ending]
  /** King of the hill: other teams are there now than a moment ago, and how long each of them has been there so far. */
  | [type: 'hill', there: number[], held: number[]]
  // Only in bomb plant mode:
  /** Hit by a bullet, or burnt, but not dead. */
  | [type: 'hurt', slot: number, by: number, x: number, y: number]
  | [type: 'smoke', smoke: Smoke]
  | [type: 'fire', fire: Fire]
  | [type: 'planted', slot: number, x: number, y: number]
  | [type: 'defused', slot: number]
  /** The C4 has fallen down, or somebody has picked it up. */
  | [type: 'c4', slot: number | null, x: number, y: number]
  /** Somebody has put a block down there, see FreshBlock. -1: nobody, a blast has destroyed it. */
  | [type: 'block', i: number, by: number]
  /** Somebody has bought this, or has given it back. */
  | [type: 'bought', slot: number, item: number]
  | [type: 'refund', slot: number, item: number];

/** King of the hill: a team wins when somebody from it has been there for long enough, all in all. That only counts while
 *  nobody from another team is there too. Without teams all of this is for each player, by slot. */
export interface Hill {
  area: Area;
  /** Ticks until a team has won, and until somebody who has died is back. */
  goal: number;
  back: number;
  /** Which teams are there right now, and for how many ticks each of them has been so far. */
  there: number[];
  held: number[];
}

export interface World extends Board {
  tick: number;
  map: number;
  rules: Rules;
  /** How many teams there are, 0 when everybody plays for themselves. */
  teams: number;
  /** Whether you can hurt your own team. */
  friendlyFire: boolean;
  /** Team wipeout: whoever dies comes back after a while, if somebody from their team is still there. */
  isWipeout: boolean;
  /** People play at more than one computer, so that nobody can wait for somebody who is buying. */
  online: boolean;
  /** Everybody looks at a screen of their own, so that a flashbang makes sense. */
  ownScreens: boolean;
  /** How many different weapons everybody can carry. */
  slots: number;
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
  /** Only in King of the hill. */
  hill: Hill | null;
  /** Only in bomb plant mode. */
  plant: Plant | null;
  /** Bomb plant mode: where everybody was in the last few ticks, by tick. */
  trail: Map<number, Point[]>;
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
// Bomb plant mode has numbers of its own, see below.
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

// One tick of input in bomb plant mode. Everybody moves and aims in any direction there, so the number means
// something else:
//   0 - 5    direction to move in, counting from 1 and clockwise from the right, in steps of 7.5 degrees
//   6        the fire button is held
//   7        secondary fire
//   8        the interact button is held
//   9        the walk button is held
//   10 - 13  change of weapon, like above
//   14 - 23  where they aim, in 1024 steps
//   24 - 30  how far away that is, in eighths of a tile
//   31       always set, so that the game can tell this from silence

export interface Orders {
  /** In radians, clockwise from the right. Null: they stand still. */
  move: number | null;
  fire: boolean;
  second: boolean;
  use: boolean;
  pace: boolean;
  /** 0: none, 1: the next weapon, 2: the previous one, and from 3 up a slot. */
  change: number;
  aim: number;
  /** In tiles. */
  reach: number;
}

const TURN = 2 * Math.PI;
const MOVES = 48;
const AIMS = 1024;
const NEAR = 8;
const FARTHEST = 127;

/** What still counts before a round begins: looking around, and choosing a weapon. */
export const BEFORE_START = (15 << 10) | (AIMS - 1) * (1 << 14) | (FARTHEST << 24) | (1 << 31);

const step = (angle: number, steps: number) => ((Math.round((angle / TURN) * steps) % steps) + steps) % steps;

export function packOrders({ move, fire, second, use, pace, change, aim, reach }: Orders) {
  return (
    (move === null ? 0 : 1 + step(move, MOVES)) |
    (fire ? 1 << 6 : 0) |
    (second ? 1 << 7 : 0) |
    (use ? 1 << 8 : 0) |
    (pace ? 1 << 9 : 0) |
    ((change & 15) << 10) |
    (step(aim, AIMS) << 14) |
    (Math.max(0, Math.min(FARTHEST, Math.round(reach * NEAR))) << 24) |
    (1 << 31)
  );
}

/** Null for silence, when nothing has arrived for example. */
export function readOrders(btn: number): Orders | null {
  if (btn >= 0) return null;
  const move = btn & 63;
  return {
    move: move === 0 ? null : ((move - 1) / MOVES) * TURN,
    fire: (btn & (1 << 6)) !== 0,
    second: (btn & (1 << 7)) !== 0,
    use: (btn & (1 << 8)) !== 0,
    pace: (btn & (1 << 9)) !== 0,
    change: (btn >> 10) & 15,
    aim: (((btn >> 14) & (AIMS - 1)) / AIMS) * TURN,
    reach: ((btn >> 24) & FARTHEST) / NEAR,
  };
}
