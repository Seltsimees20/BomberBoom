// One player's tick: weapon switching, firing, aiming, walking and being dragged by a vortex.
//
// This exact function runs in two places: on the host, where it is the truth, and on each
// guest's own computer, where it predicts the result so that controls feel instant. Because
// both run the same code on the same key presses, they agree.

import {
  AIM_AHEAD,
  DT,
  FATE,
  FATES,
  GUN_EARLY,
  GUN_PAUSE,
  IMPLOSION_ARM_TICKS,
  INFINITE,
  ITEM_FLAME,
  PICKUP_DISTANCE,
  SNAIL_PACE,
  STRIKE_MISSILE_SPEED,
  TURN_DELAY,
  VORTEX_PULL,
  VORTEX_RADIUS,
  WALK_SPEED,
  WEAPON,
  blocksBefore,
  isAimed,
} from './constants';
import type { LiveRules } from './modes';
import {
  BTN_FIRE,
  BTN_FREE,
  BTN_LOOK_AHEAD,
  BTN_PACE,
  BTN_SECOND,
  BTN_STEP,
  BTN_TAKE,
  DX,
  DY,
  FLOOR,
  ShotKind,
  StrikeKind,
  WALL,
  btnElse,
  columnOf,
  inGrid,
  isBorder,
  isBrick,
  rowOf,
  tileAt,
  type Board,
  type Bomb,
  type Charge,
  type Dir,
  type Grid,
  type Item,
  type Plant,
  type Player,
  type Strike,
  type Vortex,
} from './types';
import type { SfxName } from '../audio/names';
import type { Job } from './plant';

/** The part of the world a player can bump into or be moved by. */
export interface Arena extends Board {
  bombs: Pick<Bomb, 'x' | 'y' | 'owner'>[];
  charges: Pick<Charge, 'x' | 'y' | 'owner'>[];
  strikes: Strike[];
  vortexes: Vortex[];
  /** Host only: when each recently cleared tile became free. */
  opened?: Map<number, number>;
  rules: Pick<LiveRules, 'speed' | 'pace'>;
  /** Which one it is. In bomb plant mode that is one of the big maps. */
  map: number;
  plant: Plant | null;
}

/** Where a player's actions go: into the world on the host, into a prediction on a guest. */
export interface Actions {
  sfx(name: SfxName): void;
  bomb(x: number, y: number): void;
  /** In bomb plant mode it goes in any direction, in radians. */
  shot(kind: ShotKind, x: number, y: number, dir: Dir, angle?: number): void;
  strike(kind: StrikeKind, sx: number, sy: number, ex: number, ey: number): void;
  warp(x0: number, y0: number, x1: number, y1: number): void;
  kamikaze(x: number, y: number): void;
  charge(x: number, y: number): void;
  /** Secondary fire. */
  detonate(): void;
  /** Swap a weapon for what lies here, see offered. */
  take(): void;
  /** Bomb plant mode: they have held the button for long enough. */
  work(job: Job): void;
  /** Something that the wheel has brought them, see FATES. */
  punish(kind: number): void;
}

export const bombOn = <B extends { x: number; y: number }>(bombs: B[], gx: number, gy: number) =>
  bombs.find((b) => Math.round(b.x) === gx && Math.round(b.y) === gy);

/**
 * A guest's screen runs slightly behind the host. If a brick broke a moment ago, it opens up
 * for that guest when their own screen (`view`) shows it, so both computers agree on the move.
 */
export function isOpen(arena: Arena, x: number, y: number, view: number) {
  if (!inGrid(arena, Math.round(x), Math.round(y))) return false;
  const i = tileAt(arena, x, y);
  return arena.tiles[i] === FLOOR && !((arena.opened?.get(i) ?? view) > view);
}

export const isWalkable = (arena: Arena, x: number, y: number, view: number) =>
  isOpen(arena, x, y, view) && !bombOn(arena.bombs, Math.round(x), Math.round(y));

const isWallAt = (arena: Arena, x: number, y: number) =>
  !inGrid(arena, Math.round(x), Math.round(y)) || arena.tiles[tileAt(arena, x, y)] === WALL;

const isSolidAt = (arena: Arena, x: number, y: number) =>
  isWallAt(arena, x, y) || isBrick(arena.tiles[tileAt(arena, x, y)]);

export function strikePosition(s: Strike, tick: number, speed: number) {
  const dx = s.ex - s.sx;
  const dy = s.ey - s.sy;
  const length = Math.sqrt(dx * dx + dy * dy);
  const travelled = Math.min(length, Math.max(0, tick - s.t0) * speed * DT);
  const k = length > 0 ? travelled / length : 1;
  return { x: s.sx + dx * k, y: s.sy + dy * k };
}

/** Combined drag of every vortex at a point, or null when nothing pulls there. It gets weaker where everybody
 *  is slow, so that they can always get out. */
export function vortexPull(arena: Pick<Arena, 'strikes' | 'vortexes' | 'rules'>, x: number, y: number, tick: number) {
  const strength = VORTEX_PULL * Math.min(1, arena.rules.speed) * DT;
  let px = 0;
  let py = 0;
  let pulled = false;
  const add = (cx: number, cy: number) => {
    const dx = cx - x;
    const dy = cy - y;
    const distance = Math.sqrt(dx * dx + dy * dy);
    if (distance <= 0.01 || distance > VORTEX_RADIUS) return;
    const k = Math.min(1, strength / distance);
    px += dx * k;
    py += dy * k;
    pulled = true;
  };
  for (const v of arena.vortexes) if (tick >= v.t0 && tick <= v.t1) add(v.x, v.y);
  for (const s of arena.strikes) {
    if (s.kind !== StrikeKind.Implosion || tick < s.t0 + IMPLOSION_ARM_TICKS || tick >= s.t1) continue;
    const at = strikePosition(s, tick, STRIKE_MISSILE_SPEED);
    add(at.x, at.y);
  }
  return pulled ? { x: px, y: py } : null;
}

/** Drags a player. Only walls stop them: a vortex pulls people straight through bricks. */
function dragPlayer(arena: Arena, p: Player, pull: { x: number; y: number }) {
  const nx = p.x + pull.x;
  const ny = p.y + pull.y;
  if (!isWallAt(arena, nx, ny)) {
    p.x = nx;
    p.y = ny;
  } else {
    // Slide along the wall, on whichever axis is open.
    const openX = !isWallAt(arena, nx, p.y);
    const openY = !isWallAt(arena, p.x, ny);
    if (openX && (!openY || Math.abs(pull.x) > Math.abs(pull.y))) p.x = nx;
    else if (openY) p.y = ny;
  }
  p.tx = p.x;
  p.ty = p.y;
  p.moving = false;
}

/** Drags a bomb. Walls and bricks both stop it, each axis on its own. */
export function dragBomb(arena: Arena, b: { x: number; y: number }, pull: { x: number; y: number }) {
  if (!isSolidAt(arena, b.x + pull.x, b.y)) b.x += pull.x;
  if (!isSolidAt(arena, b.x, b.y + pull.y)) b.y += pull.y;
}

/** `budget` is how far they get in this tick, in tiles. */
function walk(arena: Arena, p: Player, dir: Dir, dragged: boolean, view: number, budget: number) {
  if (p.turnWait > 0) p.turnWait--;

  if (dir && dir !== p.dir) {
    // Turning always comes before stepping, so a quick tap turns you on the spot.
    p.dir = dir;
    p.turnWait = TURN_DELAY;
    p.moving = false;
    p.x = p.tx = Math.round(p.x);
    p.y = p.ty = Math.round(p.y);
    return;
  }

  while (budget > 1e-9) {
    if (!p.moving) {
      const gx = Math.round(p.x);
      const gy = Math.round(p.y);
      if (dir && p.turnWait <= 0 && isWalkable(arena, gx + DX[dir], gy + DY[dir], view)) {
        p.tx = gx + DX[dir];
        p.ty = gy + DY[dir];
      } else if (!dragged && (p.x !== gx || p.y !== gy)) {
        // A vortex left this player between tiles: drift back onto the grid.
        p.tx = gx;
        p.ty = gy;
      } else return;
      p.moving = true;
    }
    const dx = p.tx - p.x;
    const dy = p.ty - p.y;
    const distance = Math.sqrt(dx * dx + dy * dy);
    if (distance > budget) {
      p.x += (dx / distance) * budget;
      p.y += (dy / distance) * budget;
      return;
    }
    // Arrived with some movement left over: spend it on the next tile, so speed stays exact.
    p.x = p.tx;
    p.y = p.ty;
    p.moving = false;
    budget -= distance;
  }
}

type Tile = { x: number; y: number };

/**
 * The tile to walk to first to get going in the direction `way`, or null if nothing is open
 * there. From between two tiles that can be either of them, whichever leads round the corner.
 */
function towards(arena: Arena, p: Player, way: Dir, view: number): Tile | null {
  const near = { x: Math.round(p.x), y: Math.round(p.y) };
  const lean = { x: Math.sign(p.x - near.x), y: Math.sign(p.y - near.y) };
  const isOpen = (from: Tile) => isWalkable(arena, from.x + DX[way], from.y + DY[way], view);
  if (!lean.x && !lean.y) return isOpen(near) ? { x: near.x + DX[way], y: near.y + DY[way] } : null;
  if (lean.x && lean.y) return near; // a vortex left this player off the grid

  // The nearer tile is where the player counts as standing, so going back there is always fine.
  const far = { x: near.x + lean.x, y: near.y + lean.y };
  const canReachFar = () => (p.moving && p.tx === far.x && p.ty === far.y) || isWalkable(arena, far.x, far.y, view);
  const along = DX[way] * lean.x + DY[way] * lean.y;
  if (along > 0) return canReachFar() ? far : null;
  if (along < 0 || isOpen(near)) return near;
  return isOpen(far) && canReachFar() ? far : null;
}

/**
 * Walking for a player who looks around with other keys: no waiting before the first step, and
 * smoothly round corners. `ways` are the directions held, the most wanted one first. Returns the one
 * that they really take, or the first one if there is a wall everywhere.
 */
function stroll(arena: Arena, p: Player, ways: Dir[], dragged: boolean, view: number, budget: number): Dir {
  let taken: Dir = ways.find((way) => way > 0) ?? 0;
  while (budget > 1e-9) {
    const near = { x: Math.round(p.x), y: Math.round(p.y) };
    let to: Tile | null = null;
    for (const way of ways) {
      if (!way) continue;
      if (!dragged) to = towards(arena, p, way, view);
      else if (isWalkable(arena, near.x + DX[way], near.y + DY[way], view)) to = { x: near.x + DX[way], y: near.y + DY[way] };
      if (!to) continue;
      taken = way;
      break;
    }
    // No key, or nothing open that way: finish the step, or drift back onto the grid.
    if (!to && !dragged && (p.x !== near.x || p.y !== near.y)) to = p.moving ? { x: p.tx, y: p.ty } : near;
    p.moving = to !== null;
    if (!to) break;
    p.tx = to.x;
    p.ty = to.y;
    const dx = p.tx - p.x;
    const dy = p.ty - p.y;
    const distance = Math.sqrt(dx * dx + dy * dy);
    if (distance > budget) {
      p.x += (dx / distance) * budget;
      p.y += (dy / distance) * budget;
      break;
    }
    p.x = p.tx;
    p.y = p.ty;
    p.moving = false;
    budget -= distance;
  }
  return taken;
}

/** How far somebody walks in one tick, in tiles. */
export const stepLength = ({ speed, pace }: Arena['rules'], isPacing: boolean) => WALK_SPEED * speed * (isPacing ? pace : 1) * DT;

function moveCrosshair({ width, height }: Grid, p: Player, dir: Dir) {
  p.ax = Math.max(0, Math.min(width - 1, p.ax + DX[dir]));
  p.ay = Math.max(0, Math.min(height - 1, p.ay + DY[dir]));
}

/** Where a crosshair first appears: some way ahead, or in another direction if there is no room. */
function startAiming(grid: Grid, p: Player) {
  const gx = Math.round(p.x);
  const gy = Math.round(p.y);
  const hasRoom = (d: Dir) => !isBorder(grid, gx + DX[d] * AIM_AHEAD, gy + DY[d] * AIM_AHEAD);
  const dir = ([p.dir, 1, 2, 3, 4] as Dir[]).find(hasRoom) ?? 0;
  p.ax = gx + DX[dir] * AIM_AHEAD;
  p.ay = gy + DY[dir] * AIM_AHEAD;
}

/** What comes out of each weapon that shoots straight ahead. */
export const SHOTS: Record<number, ShotKind | undefined> = {
  [WEAPON.gun]: ShotKind.Bullet,
  [WEAPON.rocket]: ShotKind.Rocket,
  [WEAPON.blockbuster]: ShotKind.Blockbuster,
  [WEAPON.blocklayer]: ShotKind.BlockLayer,
  [WEAPON.carpet]: ShotKind.Carpet,
};

/** How many more blocks this player has to break before they can use a weapon. */
export const blocksLeft = ({ broken }: Pick<Player, 'broken'>, weapon: number) => Math.max(0, blocksBefore(weapon) - broken);

/** Whether they can fire it: there is some of it, and they have broken enough blocks for it. */
export const isReady = (p: Pick<Player, 'ammo' | 'broken'>, weapon: number) => p.ammo[weapon] > 0 && blocksLeft(p, weapon) === 0;

function fire(arena: Arena, p: Player, view: number, act: Actions) {
  const gx = Math.round(p.x);
  const gy = Math.round(p.y);

  if (!isReady(p, p.weapon)) {
    act.sfx('weaponEmpty');
    return;
  }

  if (p.weapon === WEAPON.bomb) {
    let down = 0;
    for (const b of arena.bombs) if (b.owner === p.slot) down++;
    if (down >= p.ammo[WEAPON.bomb] || bombOn(arena.bombs, gx, gy)) return;
    act.sfx('placeBomb');
    act.bomb(gx, gy);
    return;
  }

  if (isAimed(p.weapon)) {
    if (!p.aiming) {
      p.aiming = true;
      p.ax = gx;
      p.ay = gy;
      return;
    }
    p.aiming = p.freeLook; // then the crosshair stays, for the next shot
    if (p.weapon === WEAPON.teleport) {
      if (!isWalkable(arena, p.ax, p.ay, view)) return; // blocked: nothing happens, nothing is spent
      p.aiming = false;
      act.sfx('teleport');
      act.warp(p.x, p.y, p.ax, p.ay);
      p.x = p.tx = p.ax;
      p.y = p.ty = p.ay;
      p.moving = false;
    } else if (p.weapon === WEAPON.flashbang) {
      if (arena.tiles[tileAt(arena, p.ax, p.ay)] !== FLOOR) return; // inside a block nobody would see it
      act.sfx('throw');
      act.strike(StrikeKind.Flash, p.x, p.y, p.ax, p.ay);
    } else if (p.weapon === WEAPON.airstrike) {
      act.sfx('airstrikeConfirm');
      act.strike(StrikeKind.Plane, p.x, p.y, p.ax, p.ay);
    } else {
      act.sfx('shootRocket');
      const kind = p.weapon === WEAPON.implosion ? StrikeKind.Implosion : StrikeKind.Fortify;
      act.strike(kind, p.x, p.y, p.ax, p.ay);
    }
  } else if (p.weapon === WEAPON.kamikaze) {
    act.kamikaze(gx, gy);
  } else if (p.weapon === WEAPON.satchel) {
    if (arena.charges.some((c) => c.owner === p.slot && c.x === gx && c.y === gy)) return;
    act.sfx('placeSatchel');
    act.charge(gx, gy);
  } else {
    act.sfx(p.weapon === WEAPON.gun ? 'shootGun' : 'shootRocket');
    // Shots always fly along the middle of a row or column, even when fired between two tiles.
    const across = DX[p.dir] !== 0;
    act.shot(SHOTS[p.weapon]!, across ? p.x + DX[p.dir] * 0.5 : gx, across ? gy : p.y + DY[p.dir] * 0.5, p.dir);
  }
  if (p.ammo[p.weapon] < INFINITE) p.ammo[p.weapon]--;
}

/** The fire button. Between two bullets the gun needs a moment, however fast somebody clicks. */
function pullTrigger(arena: Arena, p: Player, isPressed: boolean, view: number, act: Actions) {
  if (p.weapon !== WEAPON.gun) {
    p.wish = 0;
    if (isPressed) fire(arena, p, view, act);
    return;
  }
  if (isPressed) p.wish = GUN_EARLY;
  if (p.cool > 0 || p.wish === 0) return;
  p.wish = 0;
  if (isReady(p, p.weapon)) p.cool = GUN_PAUSE;
  fire(arena, p, view, act);
}

// --- Punishments -------------------------------------------------------------

/** What the wheel does to what somebody wants to do. */
export interface Curse {
  /** They cannot do anything at all. */
  isStuck: boolean;
  isMixed: boolean;
  isJammed: boolean;
  /** As times the usual speed. */
  pace: number;
}

const FREE: Curse = { isStuck: false, isMixed: false, isJammed: false, pace: 1 };
const STUCK = { ...FREE, isStuck: true };
const CURSES: Record<number, Curse | undefined> = {
  [FATE.frozen]: STUCK,
  [FATE.cage]: STUCK,
  [FATE.mixed]: { ...FREE, isMixed: true },
  [FATE.snail]: { ...FREE, pace: SNAIL_PACE },
  [FATE.jammed]: { ...FREE, isJammed: true },
};

/** One tick of the wheel, or of what it has brought them. */
export function sufferFate(p: Player, act: Actions): Curse {
  const { fate } = p;
  if (!fate) return FREE;
  if (fate.spin > 0) {
    fate.spin--;
    return STUCK;
  }
  const { ticks, every = Infinity } = FATES[fate.kind];
  const gone = ticks - fate.left;
  if (gone === 0 || gone % every === 0) act.punish(fate.kind);
  if (--fate.left <= 0) p.fate = null;
  return CURSES[fate.kind] ?? FREE;
}

const turnedAround = (dir: number) => (dir ? ((dir - 1) ^ 1) + 1 : 0) as Dir;

/** Their input, as far as they still have a say. */
function bent(btn: number, { isStuck, isMixed, isJammed }: Curse) {
  if (isStuck) return btn & BTN_FREE;
  if (isJammed) return btn & ~(BTN_FIRE | BTN_SECOND);
  if (!isMixed) return btn;
  return (btn & ~(7 | (7 << 11))) | turnedAround(btn & 7) | btnElse(turnedAround((btn >> 11) & 7));
}

/** `change` is 1 for the next weapon, 2 for the previous, and from 3 up a slot. */
function switchWeapon(p: Player, change: number, act: Actions) {
  const carried = p.loadout.filter((weapon) => weapon !== null);
  const at = carried.indexOf(p.weapon);
  const step = change === 1 ? 1 : carried.length - 1;
  const weapon = change < 3 ? carried[(at + step) % carried.length] : p.loadout[change - 3];
  if (weapon === undefined || weapon === null) return; // an empty slot, or nothing at all
  // Picking the weapon you already hold only puts the crosshair away.
  if (weapon === p.weapon && !p.aiming) return;
  p.weapon = weapon;
  p.aiming = false;
  act.sfx('weaponSwitch');
}

// --- Things on the floor ----------------------------------------------------

/** What lies where. */
export interface Floor extends Grid {
  items: Item[];
}

const distance = (grid: Grid, p: Player, { i }: Item) => Math.max(Math.abs(columnOf(grid, i) - p.x), Math.abs(rowOf(grid, i) - p.y));

/** Whether they have this without an end, so that more of it is no use to them. */
const hasPlenty = (p: Player, kind: number) => (kind === ITEM_FLAME ? p.flame : p.ammo[kind]) >= INFINITE;

/** Everything a player touches and can use, the closest first. On the same tile that is the oldest: whatever
 *  is put down for something comes last, so that the take key goes round them all. */
const inReach = (floor: Floor, p: Player) =>
  floor.items
    .filter((item) => distance(floor, p, item) < PICKUP_DISTANCE && !hasPlenty(p, item.kind))
    .sort((a, b) => distance(floor, p, a) - distance(floor, p, b));

/** The empty slot for something that has no place of its own: the last one, so that everything else stays
 *  where it is wanted. Not above 0 if there is none, because the very first one is only for the bomb. */
const emptySlot = (p: Player) => p.loadout.lastIndexOf(null);

/** Whether they get this without a key: a bigger blast, more of what they carry, or something for an empty slot. */
export const isFree = (p: Player, kind: number) =>
  kind === ITEM_FLAME || kind === WEAPON.bomb || p.loadout.includes(kind) || emptySlot(p) > 0;

/** Picks up everything a player touches, unless there is no slot for it. Returns what that was. */
export function collect(floor: Floor, p: Player) {
  const found: Item[] = [];
  for (const item of inReach(floor, p)) {
    if (!isFree(p, item.kind)) continue;
    found.push(item);
    if (item.kind === ITEM_FLAME) {
      p.flame += item.n;
      continue;
    }
    if (!p.loadout.includes(item.kind)) {
      // Into its own place from the buy menu, or else into the last empty slot.
      const own = p.chosen.indexOf(item.kind);
      p.loadout = p.loadout.with(own >= 0 && p.loadout[own] === null ? own : emptySlot(p), item.kind);
      if (!p.loadout.includes(p.weapon)) p.weapon = item.kind; // they had nothing at all
    }
    // Only what lies there without an end makes it endless, and nothing can add up to that.
    p.ammo[item.kind] = item.n >= INFINITE ? INFINITE : Math.min(INFINITE - 1, p.ammo[item.kind] + item.n);
  }
  return found;
}

/** What a player could swap one of their weapons for. The bomb always stays, so with a single slot there
 *  is nothing to swap. */
export const offered = (floor: Floor, p: Player) =>
  p.loadout.length > 1 ? inReach(floor, p).find((item) => !isFree(p, item.kind)) : undefined;

/** The slot for it: one whose weapon is used up, if there is any, starting from the last because the best
 *  weapons come first. Otherwise that of the weapon in hand, or the last one if that is the bomb. */
function slotFor(p: Player) {
  const last = p.loadout.length - 1;
  const inHand = p.weapon === WEAPON.bomb ? last : p.loadout.indexOf(p.weapon);
  if (p.ammo[p.loadout[inHand]!] === 0) return inHand;
  const usedUp = p.loadout.findLastIndex((weapon, slot) => slot > 0 && p.ammo[weapon!] === 0);
  return usedUp > 0 ? usedUp : inHand;
}

export interface Offer {
  /** The tile it lies on. */
  i: number;
  kind: number;
  /** The weapon that would be put down for it. Null if there is nothing left of that one. */
  instead: number | null;
}

/** What the take key would do right now. */
export function offerFor(floor: Floor, p: Player): Offer | null {
  const item = offered(floor, p);
  if (!item) return null;
  const old = p.loadout[slotFor(p)]!;
  return { i: item.i, kind: item.kind, instead: p.ammo[old] > 0 ? old : null };
}

/** Swaps a weapon for something from the floor. Returns what is left of the old one, if anything. */
export function takeItem(p: Player, { kind, n }: Pick<Item, 'kind' | 'n'>): Pick<Item, 'kind' | 'n'> | null {
  const slot = slotFor(p);
  const old = p.loadout[slot]!;
  const left = p.ammo[old];
  p.loadout = p.loadout.with(slot, kind);
  p.ammo[old] = 0;
  p.ammo[kind] = n;
  if (old === p.weapon) {
    p.weapon = kind;
    p.aiming = false;
  }
  return left > 0 ? { kind: old, n: left } : null;
}

export function stepPlayer(arena: Arena, p: Player, input: number, view: number, act: Actions) {
  const curse = sufferFate(p, act);
  const btn = bent(input, curse);
  // Somebody can put down the controller and go on with the keys. Silence says nothing about it.
  const freeLook = (btn & BTN_FREE) !== 0;
  if (btn && freeLook !== p.freeLook) {
    p.freeLook = freeLook;
    p.aiming = false;
  }
  const change = (btn >> 4) & 15;
  if (change) switchWeapon(p, change, act);
  if (btn & BTN_TAKE) act.take();
  if (btn & BTN_SECOND) act.detonate(); // whatever weapon is in hand
  if (p.cool > 0) p.cool--;
  if (p.wish > 0) p.wish--;
  if (curse.isStuck || curse.isJammed) p.wish = 0;
  const isPressed = (btn & BTN_FIRE) !== 0;
  if (!p.freeLook) pullTrigger(arena, p, isPressed, view, act);

  const pull = vortexPull(arena, p.x, p.y, view);
  if (pull) dragPlayer(arena, p, pull);

  const dir = (btn & 7) as Dir;
  const reach = stepLength(arena.rules, (btn & BTN_PACE) !== 0) * curse.pace;
  if (!p.freeLook) {
    if (p.aiming && btn & BTN_STEP) moveCrosshair(arena, p, dir);
    walk(arena, p, p.aiming ? 0 : dir, pull !== null, view, reach); // while aiming: only finish the current step
    return;
  }

  const way = stroll(arena, p, [dir, ((btn >> 11) & 7) as Dir], pull !== null, view, reach);

  // Weapons with a crosshair show it for as long as they are in hand. The mouse puts it where it
  // points, and the look keys move it on from there.
  const isAhead = (btn & (7 << 8)) === BTN_LOOK_AHEAD;
  const look = isAhead ? 0 : (((btn >> 8) & 7) as Dir);
  const tile = ((btn >>> 16) & 1023) - 1;
  const isMouse = tile >= 0 && tile < arena.tiles.length;
  if (isAimed(p.weapon) && isReady(p, p.weapon)) {
    if (isMouse) {
      p.ax = columnOf(arena, tile);
      p.ay = rowOf(arena, tile);
    } else if (!p.aiming) startAiming(arena, p);
    if (btn & BTN_STEP) moveCrosshair(arena, p, look);
    moveCrosshair(arena, p, ((btn >>> 26) & 7) as Dir);
    p.aiming = true;
  } else p.aiming = false;

  // Only looking turns this player, walking does not. Nor does moving a crosshair with the keys.
  if (look && (isMouse || !p.aiming)) p.dir = look;
  if (isAhead && way) p.dir = way; // unless they want it that way
  pullTrigger(arena, p, isPressed, view, act); // last, so that turning and firing at once works
}
