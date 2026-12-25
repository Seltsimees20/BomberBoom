// One player's tick: weapon switching, firing, aiming, walking and being dragged by a vortex.
//
// This exact function runs in two places: on the host, where it is the truth, and on each
// guest's own computer, where it predicts the result so that controls feel instant. Because
// both run the same code on the same key presses, they agree.

import {
  AIM_AHEAD,
  AIM_REPEAT,
  CELLS,
  DT,
  GRID_H,
  GRID_W,
  IMPLOSION_ARM_TICKS,
  INFINITE,
  ITEM_FLAME,
  TURN_DELAY,
  VORTEX_PULL,
  VORTEX_RADIUS,
  WALK_SPEED,
  WEAPON,
  isAimed,
} from './constants';
import { isBorder } from './maps';
import {
  BTN_FIRE,
  BTN_SECOND,
  BTN_STEP,
  BTN_TAKE,
  DX,
  DY,
  FLOOR,
  ShotKind,
  StrikeKind,
  WALL,
  isBrick,
  type Bomb,
  type Charge,
  type Dir,
  type Item,
  type Player,
  type Strike,
  type Vortex,
} from './types';
import type { SfxName } from '../audio/names';

/** The part of the world a player can bump into or be moved by. */
export interface Arena {
  tiles: Uint8Array;
  bombs: Pick<Bomb, 'x' | 'y' | 'owner'>[];
  charges: Pick<Charge, 'x' | 'y' | 'owner'>[];
  strikes: Strike[];
  vortexes: Vortex[];
  /** Host only: when each recently cleared tile became free. */
  opened?: Map<number, number>;
}

/** Where a player's actions go: into the world on the host, into a prediction on a guest. */
export interface Actions {
  sfx(name: SfxName): void;
  bomb(x: number, y: number): void;
  shot(kind: ShotKind, x: number, y: number, dir: Dir): void;
  strike(kind: StrikeKind, sx: number, sy: number, ex: number, ey: number): void;
  warp(x0: number, y0: number, x1: number, y1: number): void;
  kamikaze(x: number, y: number): void;
  charge(x: number, y: number): void;
  /** Secondary fire. */
  detonate(): void;
  /** Take what lies here and does not go into the loadout by itself, see offered. */
  take(): void;
}

export const tileAt = (x: number, y: number) => Math.round(y) * GRID_W + Math.round(x);
const inGrid = (x: number, y: number) => x >= 0 && y >= 0 && x < GRID_W && y < GRID_H;

export const bombOn = <B extends { x: number; y: number }>(bombs: B[], gx: number, gy: number) =>
  bombs.find((b) => Math.round(b.x) === gx && Math.round(b.y) === gy);

/**
 * A guest's screen runs slightly behind the host. If a brick broke a moment ago, it opens up
 * for that guest when their own screen (`view`) shows it, so both computers agree on the move.
 */
export function isWalkable(arena: Arena, x: number, y: number, view: number) {
  const gx = Math.round(x);
  const gy = Math.round(y);
  if (!inGrid(gx, gy)) return false;
  const i = gy * GRID_W + gx;
  return arena.tiles[i] === FLOOR && !((arena.opened?.get(i) ?? view) > view) && !bombOn(arena.bombs, gx, gy);
}

const isWallAt = (arena: Arena, x: number, y: number) =>
  !inGrid(Math.round(x), Math.round(y)) || arena.tiles[tileAt(x, y)] === WALL;

const isSolidAt = (arena: Arena, x: number, y: number) =>
  isWallAt(arena, x, y) || isBrick(arena.tiles[tileAt(x, y)]);

export function strikePosition(s: Strike, tick: number, speed: number) {
  const dx = s.ex - s.sx;
  const dy = s.ey - s.sy;
  const length = Math.sqrt(dx * dx + dy * dy);
  const travelled = Math.min(length, Math.max(0, tick - s.t0) * speed * DT);
  const k = length > 0 ? travelled / length : 1;
  return { x: s.sx + dx * k, y: s.sy + dy * k };
}

/** Combined drag of every vortex at a point, or null when nothing pulls there. */
export function vortexPull(arena: Pick<Arena, 'strikes' | 'vortexes'>, x: number, y: number, tick: number) {
  let px = 0;
  let py = 0;
  let pulled = false;
  const add = (cx: number, cy: number) => {
    const dx = cx - x;
    const dy = cy - y;
    const distance = Math.sqrt(dx * dx + dy * dy);
    if (distance <= 0.01 || distance > VORTEX_RADIUS) return;
    const k = Math.min(1, (VORTEX_PULL * DT) / distance);
    px += dx * k;
    py += dy * k;
    pulled = true;
  };
  for (const v of arena.vortexes) if (tick >= v.t0 && tick <= v.t1) add(v.x, v.y);
  for (const s of arena.strikes) {
    if (s.kind !== StrikeKind.Implosion || tick < s.t0 + IMPLOSION_ARM_TICKS || tick >= s.t1) continue;
    const at = strikePosition(s, tick, VORTEX_PULL);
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

function walk(arena: Arena, p: Player, dir: Dir, dragged: boolean, view: number) {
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

  let budget = WALK_SPEED * DT;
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
 * smoothly round corners. `ways` are the directions held, the most wanted one first.
 */
function stroll(arena: Arena, p: Player, ways: Dir[], dragged: boolean, view: number) {
  let budget = WALK_SPEED * DT;
  while (budget > 1e-9) {
    const near = { x: Math.round(p.x), y: Math.round(p.y) };
    let to: Tile | null = null;
    for (const way of ways) {
      if (!way) continue;
      if (!dragged) to = towards(arena, p, way, view);
      else if (isWalkable(arena, near.x + DX[way], near.y + DY[way], view)) to = { x: near.x + DX[way], y: near.y + DY[way] };
      if (to) break;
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
}

function moveCrosshair(p: Player, dir: Dir) {
  p.ax = Math.max(0, Math.min(GRID_W - 1, p.ax + DX[dir]));
  p.ay = Math.max(0, Math.min(GRID_H - 1, p.ay + DY[dir]));
}

/** Where a crosshair first appears: some way ahead, or in another direction if there is no room. */
function startAiming(p: Player) {
  const gx = Math.round(p.x);
  const gy = Math.round(p.y);
  const hasRoom = (d: Dir) => !isBorder(gx + DX[d] * AIM_AHEAD, gy + DY[d] * AIM_AHEAD);
  const dir = ([p.dir, 1, 2, 3, 4] as Dir[]).find(hasRoom) ?? 0;
  p.ax = gx + DX[dir] * AIM_AHEAD;
  p.ay = gy + DY[dir] * AIM_AHEAD;
}

function aim(p: Player, dir: Dir) {
  if (p.aimWait > 0) p.aimWait--;
  if (!dir || p.aimWait > 0) return;
  moveCrosshair(p, dir);
  p.aimWait = AIM_REPEAT;
}

/** What comes out of each weapon that shoots straight ahead. */
export const SHOTS: Record<number, ShotKind | undefined> = {
  [WEAPON.gun]: ShotKind.Bullet,
  [WEAPON.rocket]: ShotKind.Rocket,
  [WEAPON.blockbuster]: ShotKind.Blockbuster,
  [WEAPON.blocklayer]: ShotKind.BlockLayer,
  [WEAPON.carpet]: ShotKind.Carpet,
};

function fire(arena: Arena, p: Player, view: number, act: Actions) {
  const gx = Math.round(p.x);
  const gy = Math.round(p.y);

  if (p.ammo[p.weapon] <= 0) {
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
      p.aimWait = 0;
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
      if (arena.tiles[p.ay * GRID_W + p.ax] !== FLOOR) return; // inside a block nobody would see it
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
  } else if (p.weapon === WEAPON.c4) {
    if (arena.charges.some((c) => c.owner === p.slot && c.x === gx && c.y === gy)) return;
    act.sfx('placeC4');
    act.charge(gx, gy);
  } else {
    act.sfx(p.weapon === WEAPON.gun ? 'shootGun' : 'shootRocket');
    // Shots always fly along the middle of a row or column, even when fired between two tiles.
    const across = DX[p.dir] !== 0;
    act.shot(SHOTS[p.weapon]!, across ? p.x + DX[p.dir] * 0.5 : gx, across ? gy : p.y + DY[p.dir] * 0.5, p.dir);
  }
  if (p.ammo[p.weapon] < INFINITE) p.ammo[p.weapon]--;
}

/** `change` is 1 for the next weapon, 2 for the previous, and from 3 up a place in the loadout. */
function switchWeapon(p: Player, change: number, act: Actions) {
  if (change > p.loadout.length + 2) return; // no such slot
  const at = p.loadout.indexOf(p.weapon);
  const to = change === 1 ? at + 1 : change === 2 ? at - 1 : change - 3;
  const weapon = p.loadout[(to + p.loadout.length) % p.loadout.length];
  // Picking the weapon you already hold only puts the crosshair away.
  if (weapon === p.weapon && !p.aiming) return;
  p.weapon = weapon;
  p.aiming = false;
  act.sfx('weaponSwitch');
}

// --- Things on the floor ----------------------------------------------------

/** Whether a player picks this up just by walking over it: more of what they carry, or a bigger blast. */
export const isPickedUp = (p: Pick<Player, 'loadout'>, kind: number) => kind === ITEM_FLAME || p.loadout.includes(kind);

/** What else lies where a player stands. If there is more than one thing, the oldest: whatever is put
 *  down for it comes last, so that the take key goes round them all. */
export const offered = (p: Player, items: Item[]) =>
  items.find((item) => item.i === tileAt(p.x, p.y) && !isPickedUp(p, item.kind));

/**
 * The place in the loadout where something from the floor goes: a slot with nothing in it, starting
 * from the last one because the best weapons come first. Otherwise that of the weapon in hand.
 */
function placeFor(p: Player, slots: number) {
  if (p.loadout.length < slots) return p.loadout.length;
  const inHand = p.loadout.indexOf(p.weapon);
  if (p.ammo[p.weapon] === 0) return inHand;
  const empty = p.loadout.findLastIndex((weapon) => p.ammo[weapon] === 0);
  return empty >= 0 ? empty : inHand;
}

export interface Offer {
  /** The tile it lies on. */
  i: number;
  kind: number;
  /** The weapon that would be put down for it. Null if there is space for both. */
  instead: number | null;
}

/** What the take key would do right now. */
export function offerFor(p: Player, items: Item[], slots: number): Offer | null {
  const item = offered(p, items);
  if (!item) return null;
  const old = p.loadout.at(placeFor(p, slots));
  return { i: item.i, kind: item.kind, instead: old !== undefined && p.ammo[old] > 0 ? old : null };
}

/** Puts something from the floor into the loadout. Returns what had to go for it, if there was any left. */
export function takeItem(p: Player, { kind, n }: Pick<Item, 'kind' | 'n'>, slots: number): Pick<Item, 'kind' | 'n'> | null {
  const place = placeFor(p, slots);
  const old = p.loadout.at(place);
  p.loadout = p.loadout.toSpliced(place, 1, kind);
  p.ammo[kind] = n;
  p.swapped = true;
  if (old === undefined) return null;
  if (old === p.weapon) {
    p.weapon = kind;
    p.aiming = false;
  }
  const left = p.ammo[old];
  p.ammo[old] = 0;
  return left > 0 ? { kind: old, n: left } : null;
}

export function stepPlayer(arena: Arena, p: Player, btn: number, view: number, act: Actions) {
  const change = (btn >> 4) & 15;
  if (change) switchWeapon(p, change, act);
  if (btn & BTN_TAKE) act.take();
  if (btn & BTN_SECOND) act.detonate(); // whatever weapon is in hand
  if (btn & BTN_FIRE && !p.freeLook) fire(arena, p, view, act);

  const pull = vortexPull(arena, p.x, p.y, view);
  if (pull) dragPlayer(arena, p, pull);

  const dir = (btn & 7) as Dir;
  if (!p.freeLook) {
    if (p.aiming) aim(p, dir);
    walk(arena, p, p.aiming ? 0 : dir, pull !== null, view); // while aiming: only finish the current step
    return;
  }

  stroll(arena, p, [dir, ((btn >> 11) & 7) as Dir], pull !== null, view);

  // Weapons with a crosshair show it for as long as they are in hand. The mouse puts it where it
  // points, and the look keys move it on from there.
  const look = ((btn >> 8) & 7) as Dir;
  const tile = ((btn >>> 16) & 1023) - 1;
  const isMouse = tile >= 0 && tile < CELLS;
  if (isAimed(p.weapon) && p.ammo[p.weapon] > 0) {
    if (isMouse) {
      p.ax = tile % GRID_W;
      p.ay = Math.floor(tile / GRID_W);
    } else if (!p.aiming) startAiming(p);
    if (btn & BTN_STEP) moveCrosshair(p, look);
    moveCrosshair(p, ((btn >>> 26) & 7) as Dir);
    p.aiming = true;
  } else p.aiming = false;

  // Only looking turns this player, walking does not. Nor does moving a crosshair with the keys.
  if (look && (isMouse || !p.aiming)) p.dir = look;
  if (btn & BTN_FIRE) fire(arena, p, view, act); // last, so that turning and firing at once works
}
