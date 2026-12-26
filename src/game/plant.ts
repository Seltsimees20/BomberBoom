// Bomb plant mode: terrorists against counter-terrorists on a big map with two bombsites. One of the
// terrorists has the C4 and has to plant it, and the others have to stop that, or to defuse it.
// Weapons cost money, which there is for every round.
//
// Everything that is different from the usual game is in here, and the engine asks for it.

import { BULLET_SPEED, FLASHBANG_SPEED, ITEM_FLAME, PICKUP_DISTANCE, ROCKET_SPEED, STRIKE_LAUNCH_TICKS, TPS, WEAPON, WEAPONS } from './constants';
import { isOpen, stepLength, strikePosition, type Actions, type Arena, type Floor, type Offer } from './player';
import { BIG_MAPS, Zone, zoneAt } from './sites';
import { canHurt } from './teams';
import {
  DX,
  DY,
  FLOOR,
  ShotKind,
  StrikeKind,
  WALL,
  columnOf,
  inGrid,
  readOrders,
  rowOf,
  tileAt,
  type Board,
  type Bomb,
  type Burst,
  type Charge,
  type Ending,
  type GameEvent,
  type Grid,
  type Item,
  type Plant,
  type Player,
  type Point,
  type Shot,
  type Soldier,
  type Strike,
  type World,
} from './types';

// --- The two sides ---------------------------------------------------------------

export const TERRORISTS = 0;
export const COUNTER = 1;

/** One shade for each player, so that you can tell them apart. */
export const SIDES = [
  { name: 'Terrorists', colors: ['#f59e0b', '#fcd34d', '#c2560c', '#fb923c'] },
  { name: 'Counter-terrorists', colors: ['#3b8ff3', '#93cdff', '#1d56c4', '#5fd4ee'] },
];

// --- Times -----------------------------------------------------------------------

export const PLANT_TICKS = 3 * TPS;
export const DEFUSE_TICKS = 10 * TPS;
/** With a defuse kit. */
export const KIT_TICKS = 5 * TPS;
/** Whoever plants it types in a code, one key after the other. */
const KEY_TICKS = 20;
/** From planting until it goes off. */
export const C4_TICKS = 40 * TPS;
/** How long a round lasts at most, if nothing is planted. */
export const ROUND_TICKS = 115 * TPS;
/** Everybody waits and buys before it begins, and can go on buying for a moment after that. */
export const FREEZE_TICKS = 10 * TPS;
export const MARKET_TICKS = 20 * TPS;
/** From the end of a round to the next one. */
export const REST_TICKS = 6 * TPS;
export const SMOKE_TICKS = 15 * TPS;

/** What it takes with it when it goes off, in tiles. */
const C4_RADIUS = 8;
export const FRAG_RADIUS = 2; // 5 x 5 tiles
export const SMOKE_RADIUS = 3; // 7 x 7 tiles
/** How far a grenade can be thrown, in tiles. */
export const THROW_RANGE = 10;
/** How close you have to be to defuse it, in tiles. */
const REACH = 1.3;

// --- Weapons ---------------------------------------------------------------------
//
// They are numbered like those of the usual game, and the new ones go on after its last item.

export const RIFLE = ITEM_FLAME + 1;
export const FRAG = RIFLE + 1;
export const SMOKE = RIFLE + 2;
export const KIT = RIFLE + 3;
const KINDS = KIT + 1;

const NAMES: Record<number, string> = {
  [WEAPON.gun]: 'Pistol',
  [WEAPON.rocket]: 'Rocket launcher',
  [RIFLE]: 'Rifle',
  [FRAG]: 'Frag grenade',
  [SMOKE]: 'Smoke grenade',
  [KIT]: 'Defuse kit',
};
export const armName = (kind: number) => NAMES[kind] ?? WEAPONS[kind].name;

/** The four slots: the bomb, a gun, satchels, and one of the grenades. */
export const GUN_SLOT = 1;
export const GRENADE_SLOT = 3;
export const GRENADES = [FRAG, SMOKE, WEAPON.flashbang];
const isGrenade = (kind: number) => GRENADES.includes(kind);
/** The pistol does not count. Everybody has one, and nobody has to pick one up. */
const isBigGun = (kind: number) => kind === RIFLE || kind === WEAPON.rocket;

/** How much of it you can have. A gun comes with that much. */
export const MOST: Record<number, number> = {
  [WEAPON.bomb]: 1,
  [WEAPON.gun]: 30,
  [RIFLE]: 90,
  [WEAPON.rocket]: 2,
  [WEAPON.satchel]: 2,
  [FRAG]: 1,
  [SMOKE]: 1,
  [WEAPON.flashbang]: 2,
  [KIT]: 1,
};
const BLAST_SIZE = 4;

/** What a bullet does to somebody. They have 100. */
export const DAMAGE: Record<number, number> = { [WEAPON.gun]: 25, [RIFLE]: 34 };
/** Ticks from one shot to the next. */
const PAUSE: Record<number, number> = { [WEAPON.gun]: 10, [RIFLE]: 6, [WEAPON.rocket]: 45, [WEAPON.bomb]: 8, [WEAPON.satchel]: 12 };
const PAUSE_ELSE = 24;
/** How much a rifle shakes, in radians. */
const SPREAD = 0.03;
/** A press of the fire button that comes a little too early still counts, for so many ticks. */
const PATIENCE = 12;

const STRIKES: Record<number, StrikeKind> = { [FRAG]: StrikeKind.Frag, [SMOKE]: StrikeKind.Smoke, [WEAPON.flashbang]: StrikeKind.Flash };
export const isThrown = (kind: StrikeKind) => kind >= StrikeKind.Flash;

// --- What somebody has -----------------------------------------------------------

/** What a player brings into a round. */
export interface Outfit {
  money: number;
  gun: number;
  /** Of the satchels and of each grenade, by its number. */
  extra: Record<number, number>;
  kit: boolean;
}

export const bareOutfit = (money: number): Outfit => ({ money, gun: WEAPON.gun, extra: {}, kit: false });

/** What a survivor takes into the next round. The guns are full again then. */
export const outfitOf = (p: Player): Outfit => ({
  money: p.soldier!.money,
  gun: p.loadout[GUN_SLOT] ?? WEAPON.gun,
  extra: Object.fromEntries([WEAPON.satchel, ...GRENADES].map((kind) => [kind, p.ammo[kind]])),
  kit: p.soldier!.kit,
});

export function dress(p: Player, { money, gun, extra, kit }: Outfit) {
  p.ammo = Array.from({ length: KINDS }, (_, kind) => extra[kind] ?? 0);
  p.ammo[WEAPON.bomb] = MOST[WEAPON.bomb];
  p.ammo[WEAPON.gun] = MOST[WEAPON.gun]; // it stays in the pocket when they have a better one
  p.ammo[gun] = MOST[gun];
  p.flame = BLAST_SIZE;
  p.loadout = [WEAPON.bomb, gun, null, null];
  tidy(p);
  p.weapon = gun;
  p.soldier = { health: 100, money, kit, wait: 0, wish: 0, firing: false, using: false, work: 0, isDone: false, aim: 0, reach: 0 };
}

/** Whatever is used up goes, and something else takes its place if there is anything. */
function tidy(p: Player) {
  const [, gun, , grenade] = p.loadout;
  const { ammo } = p;
  const inHand = p.loadout.indexOf(p.weapon);
  const next = grenade !== null && ammo[grenade] > 0 ? grenade : (GRENADES.find((kind) => ammo[kind] > 0) ?? null);
  p.loadout = [WEAPON.bomb, gun !== null && ammo[gun] > 0 ? gun : WEAPON.gun, ammo[WEAPON.satchel] > 0 ? WEAPON.satchel : null, next];
  if (p.loadout.includes(p.weapon)) return;
  p.weapon = p.loadout[inHand === GUN_SLOT ? inHand : GUN_SLOT]!;
  p.aiming = false;
}

// --- One tick of a player ----------------------------------------------------------
//
// Like stepPlayer, this runs on the host and also on the computer of every guest. Nobody walks from tile to
// tile here: they go in any direction, and slide along whatever is in their way.

/** How wide they are when they bump into something: this much to every side, in tiles. */
const RADIUS = 0.36;
/** Never further than this at once, so that nobody ever gets into a wall. */
const HOP = 0.2;
const AROUND = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

function slide(arena: Arena, p: Point, angle: number, distance: number, view: number) {
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  for (let left = distance; left > 1e-9; left -= HOP) {
    const hop = Math.min(HOP, left);
    p.x += cos * hop;
    p.y += sin * hop;
    const [gx, gy] = [Math.round(p.x), Math.round(p.y)];
    for (const [dx, dy] of AROUND) {
      if (isOpen(arena, gx + dx, gy + dy, view)) continue;
      // The point of that tile which is closest to them.
      const ox = p.x - Math.max(gx + dx - 0.5, Math.min(gx + dx + 0.5, p.x));
      const oy = p.y - Math.max(gy + dy - 0.5, Math.min(gy + dy + 0.5, p.y));
      const gap = Math.sqrt(ox * ox + oy * oy);
      if (gap >= RADIUS || gap === 0) continue;
      p.x += (ox / gap) * (RADIUS - gap);
      p.y += (oy / gap) * (RADIUS - gap);
    }
  }
}

export type Job = 'plant' | 'defuse';

/** What the interact button does here if it is held. */
export function jobOf({ map, plant }: Pick<Arena, 'map' | 'plant'>, p: Pick<Player, 'slot' | 'team' | 'x' | 'y'>): Job | null {
  if (!plant || plant.isOver) return null;
  if (plant.end === null) {
    const zone = zoneAt(BIG_MAPS[map], p.x, p.y);
    return plant.carrier === p.slot && (zone === Zone.A || zone === Zone.B) ? 'plant' : null;
  }
  const isClose = Math.hypot(p.x - plant.x, p.y - plant.y) < REACH;
  return isClose && (p.team === COUNTER || plant.isPractice) ? 'defuse' : null;
}

/** How long it takes. */
export const ticksFor = (job: Job, kit: boolean) => (job === 'plant' ? PLANT_TICKS : kit ? KIT_TICKS : DEFUSE_TICKS);

export function stepSoldier(arena: Arena, p: Player, btn: number, view: number, act: Actions) {
  const s = p.soldier;
  if (!s) return;
  const orders = readOrders(btn);
  if (s.wait > 0) s.wait--;
  if (s.wish > 0) s.wish--;
  p.moving = false;
  const letGo = () => {
    if (s.work > 0 && arena.plant?.end === null) act.sfx('letGo');
    s.work = 0;
  };
  if (!orders) {
    s.firing = s.using = s.isDone = false;
    return letGo();
  }

  const { move, fire, second, use, pace, change, aim, reach } = orders;
  s.aim = aim;
  s.reach = Math.min(THROW_RANGE, reach);
  if (fire && !s.firing) s.wish = PATIENCE;
  s.firing = fire;
  const isNew = use && !s.using;
  s.using = use;
  if (!use) s.isDone = false;
  const job = use && !s.isDone ? jobOf(arena, p) : null;
  if (!job) letGo();
  else if (++s.work >= ticksFor(job, s.kit)) {
    s.work = 0;
    s.isDone = true;
    act.work(job);
  } else if (job === 'defuse') {
    if (s.work === 1) act.sfx('blockPlace'); // everybody close by hears that
  } else if (s.work === 1) act.sfx('planting'); // and only their own side hears this
  else if (s.work % KEY_TICKS === 1) act.sfx('keypad');
  if (isNew && !job) act.take();

  const isBusy = s.work > 0;
  if (change && !isBusy) switchArm(p, change, act);
  if (second && !isBusy) act.detonate(); // whatever weapon is in hand
  if (move !== null && !isBusy) {
    slide(arena, p, move, stepLength(arena.rules, pace), view);
    p.moving = true;
  }
  p.tx = p.x;
  p.ty = p.y;
  p.dir = Math.abs(Math.cos(aim)) > Math.SQRT1_2 ? (Math.cos(aim) > 0 ? 4 : 3) : Math.sin(aim) > 0 ? 2 : 1;
  p.aiming = isGrenade(p.weapon);
  if (p.aiming) ({ x: p.ax, y: p.ay } = landing(arena, p, p.x + Math.cos(aim) * s.reach, p.y + Math.sin(aim) * s.reach));
  // Last, so that they can turn and fire at once.
  if (!isBusy && s.wait === 0 && (s.wish > 0 || (fire && p.weapon === RIFLE))) shoot(arena, p, s, act);
}

/** The tile where a grenade comes down. What hits a block rolls back to where it came from. */
export function landing(board: Board, p: Point, x: number, y: number): Point {
  const steps = Math.ceil(Math.max(Math.abs(x - p.x), Math.abs(y - p.y)) * 2);
  for (let n = 0; n <= steps; n++) {
    const k = steps ? n / steps : 1;
    const at = { x: Math.round(x + (p.x - x) * k), y: Math.round(y + (p.y - y) * k) };
    if (inGrid(board, at.x, at.y) && board.tiles[tileAt(board, at.x, at.y)] === FLOOR) return at;
  }
  return { x: Math.round(p.x), y: Math.round(p.y) };
}

/** `change` is 1 for the next slot, 2 for the previous, and from 3 up a slot. */
function switchArm(p: Player, change: number, act: Actions) {
  const slots = p.loadout.flatMap((kind, slot) => (kind === null ? [] : [slot]));
  const at = slots.indexOf(p.loadout.indexOf(p.weapon));
  const slot = change < 3 ? slots[(at + (change === 1 ? 1 : slots.length - 1)) % slots.length] : change - 3;
  const kind = p.loadout[slot] ?? null;
  if (kind === null) return;
  if (kind === p.weapon) {
    // The same key again: the next kind of grenade.
    const had = GRENADES.filter((other) => p.ammo[other] > 0);
    if (change < 3 || !isGrenade(kind) || had.length < 2) return;
    p.loadout = p.loadout.with(slot, had[(had.indexOf(kind) + 1) % had.length]);
  }
  p.weapon = p.loadout[slot]!;
  act.sfx('weaponSwitch');
}

/** Exactly where somebody stands. Hundredths of a tile are enough, and short to send. */
export const spotOf = ({ x, y }: Point): Point => ({ x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 });

/** So far from your own satchel there is space for another one, in tiles. A second press at the same place is only a mistake. */
const APART = 0.3;

function shoot(arena: Arena, p: Player, s: Soldier, act: Actions) {
  const { weapon } = p;
  const { x, y } = spotOf(p);
  s.wish = 0;
  if (!(p.ammo[weapon] > 0)) return act.sfx('weaponEmpty');
  if (weapon === WEAPON.bomb) {
    if (arena.bombs.filter((b) => b.owner === p.slot).length >= p.ammo[weapon]) return;
    act.sfx('placeBomb');
    act.bomb(x, y);
  } else if (weapon === WEAPON.satchel) {
    if (arena.charges.some((c) => c.owner === p.slot && Math.hypot(c.x - x, c.y - y) < APART)) return;
    act.sfx('placeSatchel');
    act.charge(x, y);
  } else if (isGrenade(weapon)) {
    act.sfx('throw');
    act.strike(STRIKES[weapon], p.x, p.y, p.ax, p.ay);
  } else {
    act.sfx(weapon === RIFLE ? 'shootRifle' : weapon === WEAPON.gun ? 'shootGun' : 'shootRocket');
    // Nobody holds a rifle perfectly still. It is the same on every computer, because it goes by the bullet.
    const shake = weapon === RIFLE ? (((p.ammo[weapon] * 0.618034) % 1) - 0.5) * 2 * SPREAD : 0;
    act.shot(weapon === WEAPON.rocket ? ShotKind.Rocket : ShotKind.Bullet, p.x, p.y, p.dir, s.aim + shake);
  }
  s.wait = PAUSE[weapon] ?? PAUSE_ELSE;
  if (weapon === WEAPON.bomb) return;
  p.ammo[weapon]--;
  if (isGrenade(weapon)) p.weapon = p.loadout[GUN_SLOT]!; // after a throw they have their gun in hand again
  tidy(p);
}

// --- Bullets and rockets ---------------------------------------------------------------

/** In tiles per second. */
export const SPEED: Partial<Record<ShotKind, number>> = { [ShotKind.Bullet]: BULLET_SPEED, [ShotKind.Rocket]: ROCKET_SPEED };
/** How close they have to get to a player, and to everything else that can be hit. */
const HIT = { [ShotKind.Bullet]: 0.45, [ShotKind.Rocket]: 0.6 } as Partial<Record<ShotKind, number>>;
const HIT_THING = 0.42;
/** How far back the others are put for somebody whose screen is late, in ticks. */
export const MOST_LAG = 15;

/** How far something gets from here until there is a wall or a brick in its way, and which tile that is. */
export function castRay(board: Board, x: number, y: number, angle: number, far: number): { distance: number; tile: number | null } {
  const [dx, dy] = [Math.cos(angle), Math.sin(angle)];
  let [gx, gy] = [Math.round(x), Math.round(y)];
  const [sx, sy] = [Math.sign(dx), Math.sign(dy)];
  // How far it is along the way to the next line between two tiles, upright and across.
  let nextX = sx ? (gx + sx / 2 - x) / dx : Infinity;
  let nextY = sy ? (gy + sy / 2 - y) / dy : Infinity;
  for (;;) {
    const distance = Math.min(nextX, nextY);
    if (distance >= far) return { distance: far, tile: null };
    if (nextX < nextY) {
      gx += sx;
      nextX += 1 / Math.abs(dx);
    } else {
      gy += sy;
      nextY += 1 / Math.abs(dy);
    }
    if (!inGrid(board, gx, gy)) return { distance, tile: null };
    if (board.tiles[tileAt(board, gx, gy)] !== FLOOR) return { distance, tile: tileAt(board, gx, gy) };
  }
}

/** How far along its way something first comes this close to a point, or null if it does not. */
export function reaches(from: Point, angle: number, to: Point, close: number) {
  const [dx, dy] = [to.x - from.x, to.y - from.y];
  const along = dx * Math.cos(angle) + dy * Math.sin(angle);
  const aside = dx * dx + dy * dy - along * along;
  if (aside > close * close) return null;
  const half = Math.sqrt(close * close - aside);
  return along + half < 0 ? null : Math.max(0, along - half);
}

/** What happens when something is hit. */
export interface Hits {
  player(p: Player, s: Shot): void;
  brick(i: number, s: Shot): void;
  bomb(b: Bomb): void;
  charge(c: Charge): void;
  grenade(m: Strike, at: Point): void;
  rocket(x: number, y: number, owner: number): void;
}

/** One tick for everything that has been fired. Whoever plays far away from the host sees the others a moment
 *  late. For their shots everybody is where they were on that screen, so that they hit what they aim at. */
export function flyShots(w: World, on: Hits) {
  for (const s of w.shots) {
    if (s.hp <= 0) continue;
    const angle = s.angle ?? 0;
    const wall = castRay(w, s.x, s.y, angle, SPEED[s.kind]! / TPS);
    let best = wall.distance;
    let hit = wall.tile === null ? null : () => w.tiles[wall.tile!] !== WALL && s.kind === ShotKind.Bullet && on.brick(wall.tile!, s);
    const consider = (at: Point, close: number, then: () => void) => {
      const distance = reaches(s, angle, at, close);
      if (distance === null || distance > best) return;
      best = distance;
      hit = then;
    };
    for (const b of w.bombs) consider(b, HIT_THING, () => on.bomb(b));
    for (const c of w.charges) consider(c, HIT_THING, () => on.charge(c));
    for (const m of w.strikes) {
      if (m.t1 <= w.tick || w.tick < m.t0 + STRIKE_LAUNCH_TICKS || m.owner === s.owner) continue;
      const at = strikePosition(m, w.tick, FLASHBANG_SPEED);
      consider(at, HIT_THING, () => on.grenade(m, at));
    }
    for (const other of w.shots) {
      if (other.kind !== ShotKind.Rocket || other === s || other.hp <= 0) continue;
      consider(other, HIT_THING, () => {
        other.hp = 0;
        on.rocket(other.x, other.y, other.owner);
      });
    }
    const then = w.trail.get(w.tick - (s.lag ?? 0));
    for (const p of w.players) {
      if (p.alive && p.slot !== s.owner && canHurt(w, s.owner, p.slot)) consider(then?.[p.slot] ?? p, HIT[s.kind]!, () => on.player(p, s));
    }
    const isHit = hit !== null;
    const way = isHit ? Math.max(0, best - 0.05) : best; // still in front of what it has hit
    s.x += Math.cos(angle) * way;
    s.y += Math.sin(angle) * way;
    s.flown = (s.flown ?? 0) + way;
    if (!isHit) continue;
    s.hp = 0;
    (hit as () => void)();
    if (s.kind === ShotKind.Rocket) on.rocket(s.x, s.y, s.owner);
  }
}

/** Remembers where everybody is after this tick. */
export function keepTrail({ trail, tick, players }: World) {
  trail.set(tick, players.map(({ x, y }) => ({ x, y })));
  trail.delete(tick - MOST_LAG - 2);
}

// --- Explosions ------------------------------------------------------------------------
//
// Bombs and satchels lie exactly where somebody has put them, and that is where their explosions begin. They are as
// wide and as long as in the usual game, but do not have to be in line with the tiles.

type Box = [left: number, top: number, right: number, bottom: number];

/** What an explosion covers if nothing is in its way. */
export function partsOf({ x, y, reach, isCross }: Burst): Box[] {
  const far = reach + 0.5;
  const box = (dx: number, dy: number): Box => [x - dx, y - dy, x + dx, y + dy];
  return isCross ? [box(far, 0.5), box(0.5, far)] : [box(far, far)];
}

/** How much of something as big as a tile is in there, from 0 to 1 and on the side where it is less. */
const covered = ([left, top, right, bottom]: Box, { x, y }: Point) =>
  Math.min(Math.min(right, x + 0.5) - Math.max(left, x - 0.5), Math.min(bottom, y + 0.5) - Math.max(top, y - 0.5));

/** So much of a brick has to be in there, or else it stays. The same goes for everything on the floor. */
const LEAST = 0.25;
/** Whoever stands in there with the middle of their body is hit. */
export const HALF = 0.5;

/** The tiles with fire on them, the one in the middle first. Walls and bricks stop the arms of a cross. If one of them
 *  is on two rows of tiles, it can go on along the other one. */
export function burstTiles(board: Board, burst: Burst) {
  const found = new Set([tileAt(board, burst.x, burst.y)]);
  /** Returns whether it goes on from there. */
  const burn = (box: Box, x: number, y: number) => {
    const part = covered(box, { x, y });
    if (part < 1e-6 || !inGrid(board, x, y)) return false;
    const i = tileAt(board, x, y);
    const isFree = board.tiles[i] === FLOOR;
    if (isFree || (board.tiles[i] !== WALL && part >= LEAST)) found.add(i);
    return isFree;
  };
  const [flat, upright] = partsOf(burst);
  if (!burst.isCross) {
    const [left, top, right, bottom] = flat.map(Math.round);
    for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) burn(flat, x, y);
    return [...found];
  }
  for (let d = 1; d <= 4; d++) {
    const isFlat = DX[d] !== 0;
    for (const side of [-0.499, 0.499]) {
      let x = Math.round(burst.x + (isFlat ? 0 : side));
      let y = Math.round(burst.y + (isFlat ? side : 0));
      while (burn(isFlat ? flat : upright, x, y)) {
        x += DX[d];
        y += DY[d];
      }
    }
  }
  return [...found];
}

/** Whether an explosion gets to what is there. */
export function isCaught(grid: Grid, { tiles, burst }: { tiles: Set<number>; burst?: Burst }, at: Point, least = LEAST) {
  if (!burst) return tiles.has(tileAt(grid, at.x, at.y));
  return partsOf(burst).some((box) => {
    // There has to be fire at the closest point of it. Otherwise something is in between.
    const [left, top, right, bottom] = box;
    const x = Math.max(left + 0.001, Math.min(right - 0.001, at.x));
    const y = Math.max(top + 0.001, Math.min(bottom - 0.001, at.y));
    return covered(box, at) >= least && tiles.has(tileAt(grid, x, y));
  });
}

// --- Things on the floor -------------------------------------------------------------

const touched = (floor: Floor, p: Player) =>
  floor.items.filter(({ i }) => Math.max(Math.abs(columnOf(floor, i) - p.x), Math.abs(rowOf(floor, i) - p.y)) < PICKUP_DISTANCE);

/** Picks up everything a player touches and has space for. Returns what that was. A gun waits for the interact
 *  button, because somebody has to put down their own for it. */
export function gather(floor: Floor, p: Player) {
  const s = p.soldier!;
  const found = touched(floor, p).filter(({ kind }) => {
    if (isBigGun(kind)) return false;
    if (kind === KIT) {
      if (s.kit || p.team !== COUNTER) return false;
      s.kit = true;
      return true;
    }
    if (p.ammo[kind] >= MOST[kind]) return false;
    p.ammo[kind]++;
    return true;
  });
  if (found.length > 0) tidy(p);
  return found;
}

/** The gun that the interact button would pick up. */
export const gunOnFloor = (floor: Floor, p: Player) => touched(floor, p).findLast(({ kind }) => isBigGun(kind));

export function gunOffer(floor: Floor, p: Player): Offer | null {
  const item = gunOnFloor(floor, p);
  const old = p.loadout[GUN_SLOT]!;
  return item ? { i: item.i, kind: item.kind, instead: isBigGun(old) ? old : null } : null;
}

/** Takes a gun into the hands. Returns the old one, to put down, unless it was only the pistol. */
export function takeGun(p: Player, { kind, n }: Pick<Item, 'kind' | 'n'>): Pick<Item, 'kind' | 'n'> | null {
  const old = p.loadout[GUN_SLOT]!;
  const left = p.ammo[old];
  if (isBigGun(old)) p.ammo[old] = 0;
  p.ammo[kind] = n;
  p.loadout = p.loadout.with(GUN_SLOT, kind);
  p.weapon = kind;
  p.aiming = false;
  return isBigGun(old) && left > 0 ? { kind: old, n: left } : null;
}

/** What falls to the floor when somebody dies, each thing on a tile of its own. */
export function belongings(p: Player): [kind: number, n: number][] {
  const gun = p.loadout[GUN_SLOT]!;
  const single = [WEAPON.satchel, ...GRENADES].flatMap((kind) => Array.from({ length: p.ammo[kind] }, (): [number, number] => [kind, 1]));
  return [...(isBigGun(gun) ? [[gun, p.ammo[gun]] as [number, number]] : []), ...single, ...(p.soldier!.kit ? [[KIT, 1] as [number, number]] : [])];
}

// --- Money ---------------------------------------------------------------------------

export const START_MONEY = 800;
export const MAX_MONEY = 16_000;
export const PAY = { kill: 300, plant: 300, defuse: 300 };

export function pay(p: Player, amount: number) {
  const s = p.soldier!;
  s.money = Math.max(0, Math.min(MAX_MONEY, s.money + amount));
}

export interface Ware {
  item: number;
  price: number;
  about: string;
  /** Only for this side. */
  side?: number;
}

export const WARES: Ware[] = [
  { item: RIFLE, price: 2700, about: 'Keeps firing for as long as you hold the button. 3 hits, and 90 bullets.' },
  { item: WEAPON.rocket, price: 3500, about: '2 rockets. Each of them blows a 7 x 7 hole where it hits something.' },
  { item: WEAPON.satchel, price: 600, about: 'Barely visible on the floor. Secondary fire sets it off, and so does any shot. 5 x 5 tiles.' },
  { item: FRAG, price: 300, about: 'Goes off 3 seconds after you throw it. 5 x 5 tiles.' },
  { item: SMOKE, price: 300, about: 'After 3 seconds nobody sees what is in 7 x 7 tiles, for 15 seconds.' },
  { item: WEAPON.flashbang, price: 200, about: 'After 3 seconds it blinds everybody who can see it.' },
  { item: KIT, price: 400, about: 'You defuse in 5 seconds instead of 10.', side: COUNTER },
];

export type Refusal = 'side' | 'screen' | 'full' | 'time' | 'place' | 'money';

/** Whether somebody can buy anything at all right now, and if not why. */
export function isClosed(world: { tick: number; map: number }, p: Pick<Player, 'team' | 'x' | 'y' | 'alive'>): 'time' | 'place' | null {
  if (world.tick >= MARKET_TICKS || !p.alive) return 'time';
  return zoneAt(BIG_MAPS[world.map], p.x, p.y) === (p.team === TERRORISTS ? Zone.Terrorists : Zone.Counter) ? null : 'place';
}

type Buyer = Pick<Player, 'team' | 'x' | 'y' | 'alive' | 'ammo' | 'loadout' | 'soldier'>;

/** Why somebody cannot buy this, or null if they can. */
export function refusal(world: { tick: number; map: number; ownScreens: boolean }, p: Buyer, { item, price, side }: Ware): Refusal | null {
  const { soldier, ammo, loadout } = p;
  if (!soldier) return 'time';
  if (side !== undefined && side !== p.team) return 'side';
  if (item === WEAPON.flashbang && !world.ownScreens) return 'screen';
  const has = item === KIT ? soldier.kit : isBigGun(item) ? loadout[GUN_SLOT] === item && ammo[item] >= MOST[item] : ammo[item] >= MOST[item];
  if (has) return 'full';
  return isClosed(world, p) ?? (soldier.money < price ? 'money' : null);
}

/** Returns what happens, or nothing if it is not possible. `putDown` is for a gun that they do not need any more. */
export function buy(w: World, slot: number, item: number, putDown: (p: Player, kind: number, n: number) => void): GameEvent[] {
  const p = w.players[slot];
  const ware = WARES.find((other) => other.item === item);
  if (!p?.soldier || !ware || w.winner !== null || refusal(w, p, ware)) return [];
  pay(p, -ware.price);
  if (item === KIT) p.soldier.kit = true;
  else if (isBigGun(item)) {
    const old = takeGun(p, { kind: item, n: MOST[item] });
    if (old && old.kind !== item) putDown(p, old.kind, old.n);
  } else {
    p.ammo[item]++;
    tidy(p);
  }
  return [['bought', slot, item]];
}

// --- The round -----------------------------------------------------------------------

/** One of the terrorists has the C4, by chance. */
export function newPlant(players: Player[], random: () => number): Plant {
  const candidates = players.filter((p) => p.team === TERRORISTS);
  const carrier = candidates[Math.floor(random() * candidates.length)]?.slot ?? 0;
  return { carrier, x: 0, y: 0, end: null, isOver: false, isPractice: players.length === 1, smokes: [] };
}

/** A terrorist who can pick up the C4 from the floor. */
export const finder = ({ plant, players }: World) =>
  players.find((p) => p.alive && p.team === TERRORISTS && Math.max(Math.abs(p.x - plant!.x), Math.abs(p.y - plant!.y)) < PICKUP_DISTANCE);

export const siteName = (map: number, x: number, y: number) => (zoneAt(BIG_MAPS[map], x, y) === Zone.A ? 'A' : 'B');

/** Everything around the C4. Only solid walls stay. */
export function c4Tiles(board: Board, { x, y }: Point) {
  return [...board.tiles.keys()].filter((i) => board.tiles[i] !== WALL && Math.hypot(columnOf(board, i) - x, rowOf(board, i) - y) <= C4_RADIUS);
}

/** Smoke spreads around corners, but not through solid walls. */
export function smokeTiles(board: Board, x: number, y: number) {
  const found = new Set([tileAt(board, x, y)]);
  for (const i of found) {
    for (let d = 1; d <= 4; d++) {
      const [nx, ny] = [columnOf(board, i) + DX[d], rowOf(board, i) + DY[d]];
      const isFar = Math.max(Math.abs(nx - x), Math.abs(ny - y)) > SMOKE_RADIUS;
      if (!isFar && inGrid(board, nx, ny) && board.tiles[tileAt(board, nx, ny)] !== WALL) found.add(tileAt(board, nx, ny));
    }
  }
  return [...found];
}

/** Who has won, and why, if that is clear by now. Whether it has gone off or was defused is not asked here.
 *  `draw` is who wins when nobody is left at all. */
export function judge({ plant, players, tick }: World, draw: () => number): [side: number, how: Ending] | null {
  if (plant!.isPractice) return null;
  const has = (side: number) => players.some((p) => p.alive && p.team === side);
  const isPlanted = plant!.end !== null;
  if (!has(COUNTER)) return has(TERRORISTS) || isPlanted ? [TERRORISTS, 'dead'] : [draw() === TERRORISTS ? TERRORISTS : COUNTER, 'dead'];
  if (isPlanted) return null; // somebody still has to defuse it
  if (!has(TERRORISTS)) return [COUNTER, 'dead'];
  return tick >= ROUND_TICKS ? [COUNTER, 'time'] : null;
}

/** Where everybody starts, and in which colour. */
export function lineUpSides(map: number, sideOf: number[]) {
  const { starts } = BIG_MAPS[map];
  return sideOf.map((side, slot) => {
    const nth = sideOf.slice(0, slot).filter((other) => other === side).length;
    return { ...starts[side][nth], color: SIDES[side].colors[nth] };
  });
}

export const gridOf = (map: number): Grid => ({ width: BIG_MAPS[map].width, height: BIG_MAPS[map].height });

// --- The match -----------------------------------------------------------------------
//
// From the first round to the last: the score, everybody's money, what they take into the next round, and when
// the two sides change places. Only the host counts all of this.

/** So many rounds to win. The sides change places in the middle, and with so many rounds each it is a draw. */
export const TARGETS = [3, 5, 8, 13];
export const USUAL_TARGET = 13;

export interface Tally {
  kills: number;
  deaths: number;
}

export interface Match {
  /** Counting from 1. */
  round: number;
  target: number;
  /** Rounds won by those who are terrorists now, and by those who are counter-terrorists now. */
  score: [number, number];
  /** What each of them gets for a lost round goes up with this. */
  losses: [number, number];
  /** The next round is the first one after the sides have changed places. */
  isHalfTime: boolean;
  /** Which side has won the match, -1 for a draw. Null while it goes on. */
  winner: number | null;
  /** By the id of the seat. */
  records: { [seat: number]: Tally };
}

/** How many rounds each side is played, at most. */
export const halfOf = (target: number) => target - 1;

export const newMatch = (target: number): Match => ({
  round: 1,
  target,
  score: [0, 0],
  losses: [1, 1],
  isHalfTime: false,
  winner: null,
  records: {},
});

const WIN = { dead: 3250, time: 3250, exploded: 3500, defused: 3500 };
const LOSS = 1400;
const MORE_LOSS = 500;
const MOST_LOSSES = 4;
/** For the terrorists, when they have at least planted it. */
const PLANTED = 800;

/** What everybody gets for a round, by side. */
export function wages({ losses }: Match, winner: number, how: Ending, isPlanted: boolean): [number, number] {
  const loss = (side: number) => LOSS + MORE_LOSS * Math.min(MOST_LOSSES, losses[side]) + (side === TERRORISTS && isPlanted ? PLANTED : 0);
  const pay = (side: number) => (side === winner ? WIN[how] : loss(side));
  return [pay(TERRORISTS), pay(COUNTER)];
}

export const addRecord = (match: Match, seat: number, change: Partial<Tally>): Match => {
  const { kills, deaths } = match.records[seat] ?? { kills: 0, deaths: 0 };
  return { ...match, records: { ...match.records, [seat]: { kills: kills + (change.kills ?? 0), deaths: deaths + (change.deaths ?? 0) } } };
};

/** The score after a round. The sides have not changed places yet, see changeSides. */
export function countRound(match: Match, winner: number): Match {
  const { target, round, losses } = match;
  const score = match.score.map((wins, side) => (side === winner ? wins + 1 : wins)) as [number, number];
  const isLast = round >= 2 * halfOf(target);
  return {
    ...match,
    score,
    losses: losses.map((n, side) => (side === winner ? Math.max(0, n - 1) : Math.min(MOST_LOSSES, n + 1))) as [number, number],
    isHalfTime: round === halfOf(target),
    winner: score[winner] >= target ? winner : isLast ? (score[0] === score[1] ? -1 : score[0] > score[1] ? 0 : 1) : null,
  };
}

/** On to the next round. After the first half everybody starts over on the other side. */
export function nextRound(match: Match): Match {
  const next = { ...match, round: match.round + 1, isHalfTime: false };
  return match.isHalfTime ? { ...next, score: [match.score[1], match.score[0]], losses: [1, 1] } : next;
}

/** What the players of this round bring into the next one, by slot: their money, and if they have survived also
 *  their weapons. */
export function outfitsAfter(world: World, match: Match, winner: number, how: Ending): Outfit[] {
  const paid = wages(match, winner, how, world.plant?.end !== null);
  return world.players.map((p) => {
    const money = Math.min(MAX_MONEY, p.soldier!.money + paid[p.team]);
    return p.alive ? { ...outfitOf(p), money } : bareOutfit(money);
  });
}

export const freshOutfit = () => bareOutfit(START_MONEY);
/** Somebody who only tries everything out. */
export const richOutfit = () => bareOutfit(MAX_MONEY);
