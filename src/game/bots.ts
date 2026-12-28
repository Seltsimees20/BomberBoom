// Players without a person. A bot looks at the board like everybody else and presses the same buttons, so the
// usual rules count for everything it does. All of them think on the computer of the host.
//
// First it works out what is going to burn, and when. Then it takes the first of these that makes sense: get out
// of there, shoot at somebody, pick something up, blow up a block, go after somebody. How well it does all that
// depends on its level.

import {
  AIRSTRIKE_RADIUS, BOMB_FUSE, BULLET_SPEED, SATCHEL_RADIUS, CHAIN_DELAY, CHAIN_REACTION, FLASH_FAR, FLASH_TIME, INFINITE, ITEM_FLAME, LAYER_INTERVAL, PLANE_SPEED, ROCKET_RADIUS,
  ROCKET_SPEED, TPS, VORTEX_RADIUS, WEAPON,
} from './constants';
import { crossTiles, kamikazeTiles, squareTiles } from './engine';
import { isInside } from './maps';
import {
  AMMO, AUTO_PISTOL, AUTO_SHOTGUN, AUTO_SNIPER, BURST_PISTOL, COUNTER, DUALS, FIREBOMB, FRAG, FRAG_RADIUS, FREEZE_TICKS, GRENADE_SLOT, GUNS, KIT, LIGHT_RIFLE, MACHINE_GUN, MAIN_SLOT,
  PISTOL_SLOT, QUIET_RANGE, QUIET_RIFLE, QUIET_SMG, REVOLVER, RIFLE, SCOUT, SHOTGUN, SMG, SMOKE, SNIPER, TERRORISTS,
  THROW_RANGE, WARES, burstTiles, castRay, gunOnFloor, isInstant, isQuiet, paceWith, reaches, slotOf, ticksFor,
} from './plant';
import { isFree, isReady, stepLength } from './player';
import { BIG_MAPS, Zone } from './sites';
import { canHurt } from './teams';
import {
  BTN_FIRE, BTN_FREE, BTN_PACE, BTN_SECOND, DX, DY, FLOOR, ShotKind, StrikeKind, WALL, btnLook, btnTile, btnWeapon, columnOf, inGrid, isBlock, isBrick, packOrders, rowOf, tileAt,
  type Board, type Dir, type Grid, type Orders, type Player, type Point, type Soldier, type World,
} from './types';

/** Numbers from 0 to 1 by chance, but always the same ones for the same seed. */
function dice(seed: number) {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Level {
  name: string;
  /** Ticks at the start of a round in which it leaves the others alone. */
  patience: number;
  /** Ticks until it has noticed something new: a bomb, a shot, or somebody in front of its gun. */
  reaction: number;
  /** How often it overlooks a bomb until it is nearly too late. */
  careless: number;
  /** Ticks from one shot to the next, at least and at most. */
  pause: [number, number];
  /** How far away somebody can be for it to shoot at them, in tiles. */
  sight: number;
  /** How often it uses a good moment for something else than the gun, 1 is always. */
  courage: number;
  /** How far from them its airstrikes come down, in tiles, at most. */
  miss: number;
  /** Ticks from one of the big weapons to the next: airstrikes, carpets of bombs, implosions and flashbangs. */
  breath: number;
  /** Ticks for which it stands around before it does the next thing, at most. */
  rest: number;
  /** It walks instead of running, for as long as nothing is about to go off. */
  isSlow: boolean;
  /** It aims at where somebody is going to be, and gets out of the way of what flies towards it. */
  isClever: boolean;
  weapons: number[];
}

const BASIC = [WEAPON.bomb, WEAPON.gun];
const MORE = [...BASIC, WEAPON.rocket, WEAPON.satchel, WEAPON.airstrike, WEAPON.carpet];

export const LEVELS: Level[] = [
  { name: 'Easy', patience: 12 * TPS, reaction: 48, careless: 0.12, pause: [80, 160], sight: 6, courage: 0.15, miss: 0, breath: Infinity, rest: 70, isSlow: true, isClever: false, weapons: BASIC },
  { name: 'Normal', patience: 7 * TPS, reaction: 26, careless: 0.02, pause: [36, 80], sight: 10, courage: 0.4, miss: 3, breath: 20 * TPS, rest: 20, isSlow: false, isClever: false, weapons: MORE },
  {
    name: 'Hard', patience: 3 * TPS, reaction: 12, careless: 0, pause: [14, 34], sight: 18, courage: 1, miss: 2, breath: 12 * TPS, rest: 0, isSlow: false, isClever: true,
    weapons: [...MORE, WEAPON.teleport, WEAPON.implosion, WEAPON.kamikaze, WEAPON.flashbang],
  },
];

/** What bots take along, the best first. They can do something with all of it. */
export const BOT_ORDER = [
  WEAPON.bomb, WEAPON.gun, WEAPON.rocket, WEAPON.satchel, WEAPON.airstrike, WEAPON.carpet, WEAPON.teleport, WEAPON.implosion, WEAPON.kamikaze, WEAPON.flashbang, WEAPON.blockbuster,
  WEAPON.fortify, WEAPON.blocklayer,
];

/** They hit more than a row of tiles. Where everybody comes back with all their weapons again, a bot only takes one of
 *  these now and then, or nobody would live for more than a few seconds. */
const BIG_ONES = [WEAPON.rocket, WEAPON.satchel, WEAPON.airstrike, WEAPON.carpet, WEAPON.implosion, WEAPON.kamikaze];

/** Something that is going to explode: in a cross with this range, or in a square with this radius. */
interface Blast extends Point {
  /** Ticks from now. */
  time: number;
  range?: number;
  radius?: number;
  /** It sets off the bombs that it reaches. */
  isChain: boolean;
}

/** For each tile that is going to burn: when that is, in ticks from now. */
type Danger = (number[] | undefined)[];

/** One after the other, in the order in which they go off. Every one of them makes way for the next. */
function foresee({ width, height, tiles: now }: World, blasts: Blast[]): Danger {
  const board = { width, height, tiles: now.slice() };
  const left = blasts.map((b) => ({ ...b }));
  const danger: Danger = [];
  for (;;) {
    const next = left.reduce<Blast | null>((first, b) => (first === null || b.time < first.time ? b : first), null);
    if (next === null || next.time === Infinity) return danger;
    left.splice(left.indexOf(next), 1);
    const [x, y] = [Math.round(next.x), Math.round(next.y)];
    const burning = next.radius === undefined ? crossTiles(board, x, y, next.range!) : squareTiles(board, x, y, next.radius).filter((i) => board.tiles[i] !== WALL);
    for (const i of burning) {
      (danger[i] ??= []).push(next.time);
      if (isBrick(board.tiles[i])) board.tiles[i] = FLOOR;
    }
    if (!next.isChain) continue;
    for (const b of left) if (burning.includes(tileAt(board, b.x, b.y))) b.time = Math.min(b.time, next.time + CHAIN_DELAY);
  }
}

/** A little earlier and a little later than it should burn, in ticks. */
const MARGIN = 4;

/** Everywhere they can walk to: how long it takes, and from which tile. */
interface Reach {
  time: number[];
  from: number[];
  /** The closest first. */
  order: number[];
}

/** They never enter a tile in the moment in which it burns. `step` is how many ticks one tile takes. */
function explore(w: World, start: number, step: number, danger: Danger): Reach {
  const blocked = new Set(w.bombs.map((b) => tileAt(w, b.x, b.y)));
  const reach: Reach = { time: [], from: [], order: [start] };
  reach.time[start] = 0;
  // This loop also goes over everything that is added on the way.
  for (const i of reach.order) {
    for (let d = 1; d <= 4; d++) {
      const j = i + DX[d] + DY[d] * w.width;
      if (reach.time[j] !== undefined || w.tiles[j] !== FLOOR || blocked.has(j)) continue;
      const time = reach.time[i] + step;
      if (danger[j]?.some((burns) => Math.abs(burns - time) <= step / 2 + MARGIN)) continue;
      reach.time[j] = time;
      reach.from[j] = i;
      reach.order.push(j);
    }
  }
  return reach;
}

/** Whether nothing burns there any more once they have got there. */
const isSafe = (danger: Danger, { time }: Reach, i: number, step: number) => !danger[i]?.some((burns) => burns >= time[i] - step / 2 - MARGIN);

function pathTo({ from }: Reach, to: number) {
  const path = [];
  for (let i = to; from[i] !== undefined; i = from[i]) path.unshift(i);
  return path;
}

const far = (w: World, i: number, p: Point) => Math.max(Math.abs(columnOf(w, i) - p.x), Math.abs(rowOf(w, i) - p.y));

/** What it is up to. hold: it is on the hill, or on the way there. */
interface Goal {
  kind: 'flee' | 'fetch' | 'mine' | 'hunt' | 'wander' | 'hold' | 'hide';
  path: number[];
}

/** After this many ticks around the same place it goes somewhere else. */
const BORED = 6 * TPS;

export class Bot {
  readonly level: Level;
  private goal: Goal | null = null;
  /** When it can shoot again, use something big again, plans anew, stops resting, and sees again. */
  private ready = 0;
  private rested = 0;
  private due = 0;
  private restUntil = 0;
  private blindUntil = 0;
  /** King of the hill: until when it stays on this tile. */
  private stayUntil = 0;
  /** When it has noticed each of the things that can hurt it, by their number. */
  private noticed = new Map<number, number>();
  /** Since when somebody has been in front of its gun. */
  private target = { slot: -1, since: 0, last: 0 };
  /** Where everybody was a tick ago. */
  private before: Point[] = [];
  private speeds: Point[] = [];
  /** Around where it has been for a while, since when, and how many blocks it had broken by then. */
  private spot = { x: 0, y: 0, since: 0, broken: 0 };
  private random: () => number;

  constructor(
    readonly slot: number,
    level: number,
    seed: number,
  ) {
    this.level = LEVELS[level] ?? LEVELS[1];
    this.random = dice(seed * 7919 + slot * 104729 + 1);
    this.rested = this.level.patience + this.level.breath * (0.5 + 0.5 * this.random());
  }

  /** Which buttons it presses in this tick. */
  think(w: World): number {
    const me = w.players[this.slot];
    this.watch(w);
    if (!me?.alive || w.winner !== null) return 0;
    const step = 1 / stepLength(w.rules, false);
    const here = tileAt(w, me.x, me.y);
    const danger = foresee(w, this.blasts(w, me));
    const isHot = danger[here] !== undefined;

    // It always goes all the way to the middle of a tile, or it would turn around at the edge again and again.
    const isThere = Math.abs(me.x - columnOf(w, here)) + Math.abs(me.y - rowOf(w, here)) < stepLength(w.rules, false);
    const isOnTheWay = this.goal !== null && this.goal.path.length > 0 && this.isOpen(w, danger, here, step, isThere);
    const isFine = isOnTheWay && (!isHot || this.goal!.kind === 'flee' || this.isClear(danger, step));
    const isDue = isThere && !isHot && w.tick >= this.due && this.goal?.kind !== 'wander';
    if (!isFine || isDue) this.plan(w, me, here, step, danger);
    // Most of them stand still while they aim.
    const isAiming = !this.level.isClever && !isHot && w.tick - this.target.last <= 1 && w.tick >= this.ready;
    let btn = BTN_FREE | (isAiming ? 0 : this.walk(w, me));
    if (this.level.isSlow && !isHot && w.rules.pace < 1) btn |= BTN_PACE;
    return w.tick < this.blindUntil ? btn : btn | this.act(w, me, here, step, danger);
  }

  // --- What it knows -----------------------------------------------------------------

  /** Looks around once per tick, also while it is dead. */
  private watch(w: World) {
    this.speeds = w.players.map(({ x, y }, slot) => {
      const old = this.before[slot];
      const isJump = !old || Math.abs(x - old.x) + Math.abs(y - old.y) > 0.6;
      return isJump ? { x: 0, y: 0 } : { x: x - old.x, y: y - old.y };
    });
    this.before = w.players.map(({ x, y }) => ({ x, y }));
    const flash = w.strikes.find((s) => s.kind === StrikeKind.Flash && s.t1 === w.tick);
    const me = w.players[this.slot];
    if (flash && me?.alive && Math.hypot(flash.ex - me.x, flash.ey - me.y) < 12) this.blindUntil = w.tick + FLASH_TIME.far * TPS;
  }

  /** It takes a moment to see something new, and now and then a lot longer. Its own things it knows at once. */
  private knows(w: World, id: number, owner: number) {
    if (owner === this.slot) return true;
    const known = this.noticed.get(id);
    if (known !== undefined) return w.tick >= known;
    const isOverlooked = this.random() < this.level.careless;
    this.noticed.set(id, Math.max(w.tick, this.blindUntil) + (isOverlooked ? BOMB_FUSE - 0.7 * TPS : this.level.reaction));
    return false;
  }

  private blasts(w: World, me: Player): Blast[] {
    const list: Blast[] = w.bombs.filter((b) => this.knows(w, b.id, b.owner)).map((b) => ({ x: b.x, y: b.y, time: b.fuse, range: b.range, isChain: true }));
    // Its own satchels go off as soon as it is out of the way. Those of the others are hard to see.
    for (const c of w.charges) {
      if (c.owner !== this.slot && c.fuse === Infinity) continue;
      list.push({ x: c.x, y: c.y, time: Math.min(c.fuse, 1.5 * TPS), radius: SATCHEL_RADIUS, isChain: true });
    }
    for (const s of w.strikes) {
      if (s.kind !== StrikeKind.Plane || s.t1 <= w.tick || !this.knows(w, s.id, s.owner)) continue;
      list.push({ x: s.ex, y: s.ey, time: s.t1 - w.tick, radius: AIRSTRIKE_RADIUS, isChain: CHAIN_REACTION.airstrike });
    }
    for (const s of w.shots) {
      if (s.kind === ShotKind.Rocket && (s.owner === this.slot || this.level.isClever) && this.knows(w, s.id, s.owner)) {
        const distance = this.flight(w, s, s.dir, 30);
        list.push({ x: s.x + DX[s.dir] * distance, y: s.y + DY[s.dir] * distance, time: (distance / ROCKET_SPEED) * TPS, radius: ROCKET_RADIUS, isChain: CHAIN_REACTION.rocket });
      } else if (s.kind === ShotKind.Bullet && this.level.isClever && s.owner !== this.slot && canHurt(w, s.owner, me.slot) && this.knows(w, s.id, s.owner)) {
        // A bullet only counts for the tile that they are on, and only if it comes straight at them.
        const ahead = (me.x - s.x) * DX[s.dir] + (me.y - s.y) * DY[s.dir];
        const isInLine = Math.round(DX[s.dir] ? s.y : s.x) === Math.round(DX[s.dir] ? me.y : me.x);
        if (isInLine && ahead > 0 && ahead <= this.flight(w, s, s.dir, 30)) list.push({ x: me.x, y: me.y, time: (ahead / BULLET_SPEED) * TPS, range: 0, isChain: false });
      } else if (s.kind === ShotKind.Carpet && this.knows(w, s.id, s.owner)) {
        const { flame } = w.players[s.owner];
        for (let n = 1; n <= 4; n++) list.push({ x: s.x + DX[s.dir] * n, y: s.y + DY[s.dir] * n, time: BOMB_FUSE + n * LAYER_INTERVAL, range: flame, isChain: true });
      }
    }
    return list.filter(({ x, y }) => x > 0 && y > 0 && x < w.width - 1 && y < w.height - 1);
  }

  /** How far something gets until there is a block in its way, in tiles. */
  private flight(w: World, from: Point, dir: Dir, most: number) {
    let [x, y] = [Math.round(from.x), Math.round(from.y)];
    for (let n = 0; n < most; n++) {
      x += DX[dir];
      y += DY[dir];
      if (w.tiles[tileAt(w, x, y)] !== FLOOR) return n + 1;
    }
    return most;
  }

  private enemies(w: World) {
    return w.players.filter((p) => p.alive && p.slot !== this.slot && p.team !== w.players[this.slot].team);
  }

  // --- Where it goes -------------------------------------------------------------------

  /** The next tile of the way is still free, and does not burn right now. */
  private isOpen(w: World, danger: Danger, here: number, step: number, isThere: boolean) {
    const { path } = this.goal!;
    if (isThere && path[0] === here) path.shift();
    const [next] = path;
    if (next === undefined) return false;
    if (next === here) return true;
    const isNext = Math.abs(columnOf(w, next) - columnOf(w, here)) + Math.abs(rowOf(w, next) - rowOf(w, here)) === 1;
    const isFree = w.tiles[next] === FLOOR && !w.bombs.some((b) => tileAt(w, b.x, b.y) === next);
    return isNext && isFree && !danger[next]?.some((burns) => burns <= 1.5 * step + MARGIN);
  }

  /** Nothing burns at the end of the way, and it gets past everything that burns before. */
  private isClear(danger: Danger, step: number) {
    const { path } = this.goal!;
    return danger[path[path.length - 1]] === undefined && path.every((i, n) => !danger[i]?.some((burns) => Math.abs(burns - (n + 1) * step) <= step / 2 + MARGIN));
  }

  private walk(w: World, me: Player): Dir {
    const next = this.goal?.path[0];
    if (next === undefined) return 0;
    const [dx, dy] = [columnOf(w, next) - me.x, rowOf(w, next) - me.y];
    if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? 4 : 3;
    return dy > 0 ? 2 : dy < 0 ? 1 : 0;
  }

  private plan(w: World, me: Player, here: number, step: number, danger: Danger) {
    this.due = w.tick + (this.level.isClever ? 10 : 16);
    const reach = explore(w, here, step, danger);
    const go = (kind: Goal['kind'], to: number) => {
      this.goal = { kind, path: pathTo(reach, to) };
    };
    if (danger[here]) return this.flee(w, reach, danger, step, go);
    if (w.tick < this.restUntil) return void (this.goal = null);
    if (far(w, here, this.spot) > 2 || this.spot.broken !== me.broken) this.spot = { x: columnOf(w, here), y: rowOf(w, here), since: w.tick, broken: me.broken };

    const isQuiet = (i: number) => danger[i] === undefined;
    const item = this.bestItem(w, me, reach.order.filter(isQuiet), reach);
    const post = w.hill ? this.post(w, me, reach, isQuiet) : null;
    // Whoever is needed on the hill only picks up what is on the way.
    if (item !== null && (post === null || reach.time[item] < 3.5 * step)) return go('fetch', item);
    if (post !== null) return go('hold', post);
    if (this.isLastOne(w, me)) {
      const shelter = this.shelter(w, reach, isQuiet);
      if (shelter !== null) return go('hide', shelter);
    }
    if (w.tick - this.spot.since > BORED) {
      this.spot.since = w.tick;
      const elsewhere = reach.order.filter((i) => isQuiet(i) && far(w, i, me) >= 4);
      if (elsewhere.length > 0) return go('wander', elsewhere[Math.floor(this.random() * elsewhere.length)]);
    }

    const hasBomb = me.ammo[WEAPON.bomb] > w.bombs.filter((b) => b.owner === this.slot).length;
    const spots = hasBomb ? this.miningSpots(w, me, reach, isQuiet) : [];
    const prey = this.closest(w, me);
    // The hill is walled in: straight through that.
    if (w.hill && !this.canReachHill(w, reach)) {
      const { left, top, right, bottom } = w.hill.area;
      const to = this.approach(w, me, { x: Math.round((left + right) / 2), y: Math.round((top + bottom) / 2) }, reach, isQuiet);
      if (to !== null && to !== here) return go('hunt', to);
      if (to === here && hasBomb && this.canPlace(w, me, here)) return void (this.goal = null);
    }
    // The closer somebody is, the more it goes after them instead of the blocks. Later on it comes from further away.
    const distance = prey ? Math.abs(prey.x - me.x) + Math.abs(prey.y - me.y) : Infinity;
    const isHunting = prey && (spots.length === 0 || distance < (this.level.isClever ? 9 + 0.5 * (w.tick / TPS) : 5 + 0.3 * (w.tick / TPS)));
    if (isHunting) {
      const to = this.approach(w, me, prey, reach, isQuiet);
      if (to !== null && to !== here) return go('hunt', to);
      // The first block on the way to them is right here: it puts down its bomb, see act.
      if (to === here && hasBomb && this.canPlace(w, me, here)) return void (this.goal = null);
    }
    const [spot] = spots;
    if (spot === here) return void (this.goal = null);
    if (spot !== undefined) return go('mine', spot);
    // Nothing to do: now and then a few steps somewhere.
    const near = reach.order.filter((i) => isQuiet(i) && reach.time[i] < 6 * step);
    if (near.length > 1 && this.random() < 0.5) go('hunt', near[Math.floor(this.random() * near.length)]);
    else this.goal = null;
    this.restUntil = w.tick + (this.level.isClever ? 15 : 40) + Math.floor(this.random() * 30);
  }

  private canReachHill = (w: World, reach: Reach) => reach.order.some((i) => isInside(w.hill!.area, { x: columnOf(w, i), y: rowOf(w, i) }));

  /** King of the hill: the tile there that it should go to, or stay on. Null if the others in its team are enough. */
  private post(w: World, me: Player, reach: Reach, isQuiet: (i: number) => boolean): number | null {
    const isThere = (p: Point) => isInside(w.hill!.area, p);
    const team = w.players.filter((p) => p.alive && p.team === me.team && p.slot !== this.slot);
    const friends = team.filter(isThere);
    const isFought = this.enemies(w).some(isThere);
    // One of them is enough to keep it. The more there are, the more a single bomb gets.
    const enough = this.level.isSlow ? 1 : isFought ? 3 : Math.ceil((team.length + 1) / 2);
    if (friends.length >= enough && (!isThere(me) || friends.length > enough)) return null;
    const tiles = reach.order.filter((i) => isQuiet(i) && isThere({ x: columnOf(w, i), y: rowOf(w, i) }));
    const [closest] = tiles;
    if (closest === undefined || !isThere(me)) return closest ?? null;
    // Whoever stands still is easy to hit.
    if (w.tick < this.stayUntil && isQuiet(reach.order[0])) return reach.order[0];
    this.stayUntil = w.tick + (this.level.isClever ? 25 : 50) + Math.floor(this.random() * 60);
    const near = tiles.filter((i) => far(w, i, me) <= 3 && !friends.some((p) => far(w, i, p) < 2));
    return near.length > 0 ? near[Math.floor(this.random() * near.length)] : reach.order[0];
  }

  /** Team wipeout: everybody else in its team is waiting to come back. If it dies now, they are out. */
  private isLastOne(w: World, me: Player) {
    const team = w.players.filter((p) => p.team === me.team && p.slot !== this.slot);
    return w.isWipeout && !this.level.isSlow && team.length > 0 && team.every((p) => !p.alive) && team.some((p) => p.respawnAt < Infinity);
  }

  /** Somewhere far away from the others, and out of their sight. */
  private shelter(w: World, reach: Reach, isQuiet: (i: number) => boolean): number | null {
    const enemies = this.enemies(w);
    const distance = (i: number) => Math.min(...enemies.map((p) => far(w, i, p)));
    const most = 12 / stepLength(w.rules, false);
    const tiles = reach.order.filter((i) => isQuiet(i) && reach.time[i] < most && !this.isInSight(w, i));
    if (tiles.length === 0) return null;
    const score = (i: number) => Math.min(14, distance(i)) - (0.25 * reach.time[i] * stepLength(w.rules, false)) + 0.4 * this.exits(w, i);
    return tiles.reduce((best, i) => (score(i) > score(best) ? i : best));
  }

  private flee(w: World, reach: Reach, danger: Danger, step: number, go: (kind: Goal['kind'], to: number) => void) {
    const safe = reach.order.filter((i) => isSafe(danger, reach, i, step) && !this.isPulled(w, i));
    if (safe.length > 0) {
      // Not far, but where there is a way on, and nobody has it in front of their gun.
      const nearest = reach.time[safe[0]];
      const good = safe.filter((i) => reach.time[i] <= nearest + (this.level.isClever ? 3 : 1) * step);
      const score = (i: number) => reach.time[i] / step - 0.6 * this.exits(w, i) + (this.level.isClever && this.isInSight(w, i) ? 2 : 0);
      return go('flee', good.reduce((best, i) => (score(i) < score(best) ? i : best)));
    }
    // There is no way out. Whatever burns last gives it the most time.
    const last = (i: number) => Math.min(...danger[i]!.filter((burns) => burns >= reach.time[i] - step));
    go('flee', reach.order.filter((i) => danger[i]).reduce((best, i) => (last(i) > last(best) ? i : best)));
  }

  private exits(w: World, i: number) {
    return [1, -1, w.width, -w.width].filter((n) => w.tiles[i + n] === FLOOR).length;
  }

  private isPulled(w: World, i: number) {
    return w.vortexes.some((v) => v.t1 > w.tick && Math.hypot(columnOf(w, i) - v.x, rowOf(w, i) - v.y) < VORTEX_RADIUS);
  }

  /** Somebody could shoot at them there. */
  private isInSight(w: World, i: number) {
    const [x, y] = [columnOf(w, i), rowOf(w, i)];
    return this.enemies(w).some((p) => {
      const [px, py] = [Math.round(p.x), Math.round(p.y)];
      if (px !== x && py !== y) return false;
      const dir: Dir = px === x ? (py < y ? 2 : 1) : px < x ? 4 : 3;
      return this.flight(w, p, dir, 30) > Math.abs(px - x) + Math.abs(py - y);
    });
  }

  private bestItem(w: World, me: Player, tiles: number[], reach: Reach) {
    const most = (this.level.isSlow ? 6 : 11) * (1 / stepLength(w.rules, false));
    const worth = (kind: number) => (kind === ITEM_FLAME ? (me.flame < 6 ? 3 : 1) : kind === WEAPON.bomb ? 3 : this.level.weapons.includes(kind) ? 2 : 0.5);
    let best: number | null = null;
    let top = 0;
    for (const { i, kind } of w.items) {
      if (!tiles.includes(i) || reach.time[i] > most || !isFree(me, kind) || me.ammo[kind] >= INFINITE) continue;
      const score = worth(kind) / (reach.time[i] + 30);
      if (score > top) [best, top] = [i, score];
    }
    return best;
  }

  /** Where a bomb would break the most blocks for the way there, and it can get away from it. The best first. */
  private miningSpots(w: World, me: Player, reach: Reach, isQuiet: (i: number) => boolean) {
    const most = (this.level.isSlow ? 9 : 14) / stepLength(w.rules, false);
    const spots = reach.order
      .filter((i) => reach.time[i] < most && isQuiet(i))
      .map((i) => ({ i, blocks: crossTiles(w, columnOf(w, i), rowOf(w, i), me.flame).filter((j) => isBrick(w.tiles[j])).length }))
      .filter(({ blocks }) => blocks > 0)
      .sort((a, b) => b.blocks / (reach.time[b.i] + 40) - a.blocks / (reach.time[a.i] + 40));
    return spots
      .slice(0, 6)
      .filter(({ i }) => this.canPlace(w, me, i))
      .map(({ i }) => i);
  }

  /** Whether it can still get away from a bomb that it puts down there, or from whatever this is. */
  private canPlace(w: World, me: Player, i: number, blasts: Blast[] = [{ x: columnOf(w, i), y: rowOf(w, i), time: BOMB_FUSE, range: me.flame, isChain: true }]) {
    const step = 1 / stepLength(w.rules, false);
    const danger = foresee(w, [...this.blasts(w, me), ...blasts]);
    const reach = explore(w, i, step, danger);
    const enough = Math.min(...blasts.map((b) => b.time)) - (this.level.isClever ? 0.2 : 0.7) * TPS;
    return reach.order.some((j) => reach.time[j] < enough && isSafe(danger, reach, j, step));
  }

  private closest(w: World, me: Player): Player | null {
    const distance = (p: Player) => Math.abs(p.x - me.x) + Math.abs(p.y - me.y);
    return this.enemies(w).reduce<Player | null>((best, p) => (best === null || distance(p) < distance(best) ? p : best), null);
  }

  /** The way to somebody, straight through the blocks if there is no other. Up to the first of them, or until they
   *  are close enough. */
  private approach(w: World, me: Player, prey: Point, reach: Reach, isQuiet: (i: number) => boolean) {
    const goal = tileAt(w, prey.x, prey.y);
    const start = tileAt(w, me.x, me.y);
    const cost: number[] = [];
    const from: number[] = [];
    cost[start] = 0;
    const open = [start];
    const BLOCK = 12;
    while (open.length > 0) {
      let at = 0;
      for (let n = 1; n < open.length; n++) if (cost[open[n]] < cost[open[at]]) at = n;
      const [i] = open.splice(at, 1);
      if (i === goal) break;
      for (let d = 1; d <= 4; d++) {
        const j = i + DX[d] + DY[d] * w.width;
        if (w.tiles[j] === WALL || w.tiles[j] === undefined) continue;
        const next = cost[i] + (isBrick(w.tiles[j]) ? BLOCK : 1);
        if (next >= (cost[j] ?? Infinity)) continue;
        cost[j] = next;
        from[j] = i;
        open.push(j);
      }
    }
    const way = [];
    for (let i = goal; from[i] !== undefined; i = from[i]) way.unshift(i);
    const block = way.findIndex((j) => isBrick(w.tiles[j]));
    // Not right next to them: from a little further away it can still get out of the way.
    const until = block >= 0 ? block : Math.max(0, way.length - (this.level.isClever ? 3 : 2));
    const last = [start, ...way.slice(0, until)].findLast((j) => reach.time[j] !== undefined && isQuiet(j));
    if (last !== undefined && (last !== start || block >= 0)) return last;
    // Close enough: some other place around them, so that it does not stand still.
    const around = reach.order.filter((j) => isQuiet(j) && j !== start && far(w, j, prey) >= 2 && far(w, j, prey) <= 6 && far(w, j, me) <= 4);
    return block < 0 && around.length > 0 ? around[Math.floor(this.random() * around.length)] : null;
  }

  // --- What it does ----------------------------------------------------------------------

  /** Weapons: which one, in which direction or on which tile, and fire. 0 if there is nothing to do. */
  private act(w: World, me: Player, here: number, step: number, danger: Danger): number {
    const { level } = this;
    const [x, y] = [columnOf(w, here), rowOf(w, here)];
    const enemies = w.tick < level.patience ? [] : this.enemies(w);
    const isScarce = (weapon: number) => (w.isWipeout || w.hill !== null) && BIG_ONES.includes(weapon);
    const has = (weapon: number) =>
      level.weapons.includes(weapon) && me.loadout.includes(weapon) && isReady(me, weapon) && !(isScarce(weapon) && w.tick < this.rested);
    const use = (weapon: number, more: number, isBig = false) => {
      const [least, most] = level.pause;
      this.ready = w.tick + (isBig ? TPS : 0) + least + Math.floor(this.random() * (most - least));
      if (isBig || isScarce(weapon)) this.rested = w.tick + level.breath * (isScarce(weapon) ? 2 : 1) * (0.7 + 0.6 * this.random());
      return btnWeapon(me.loadout.indexOf(weapon)) | BTN_FIRE | more;
    };
    const isMine = (p: Player) => !canHurt(w, this.slot, p.slot) || p.team === me.team;

    // Its own satchel: as soon as it is out of the way itself, and it is worth it.
    const charges = w.charges.filter((c) => c.owner === this.slot && c.fuse === Infinity);
    const isIn = (c: Point, p: Point) => Math.max(Math.abs(Math.round(p.x) - c.x), Math.abs(Math.round(p.y) - c.y)) <= SATCHEL_RADIUS;
    if (charges.length > 0 && !charges.some((c) => isIn(c, me)) && !w.players.some((p) => p !== me && p.alive && isMine(p) && charges.some((c) => isIn(c, p)))) return BTN_SECOND;

    if (w.tick < this.ready) return 0;
    if (has(WEAPON.kamikaze) && enemies.length > 0) {
      const { all } = kamikazeTiles(w, x, y);
      if (enemies.every((p) => all.includes(tileAt(w, p.x, p.y)))) return use(WEAPON.kamikaze, 0);
    }
    if (danger[here] && has(WEAPON.teleport) && Math.min(...danger[here]) < 0.5 * TPS) {
      const reach = explore(w, here, step, danger);
      const safe = [...w.tiles.keys()].filter((i) => w.tiles[i] === FLOOR && !danger[i] && !this.isInSight(w, i) && !w.bombs.some((b) => tileAt(w, b.x, b.y) === i));
      if (!reach.order.some((i) => isSafe(danger, reach, i, step)) && safe.length > 0) return use(WEAPON.teleport, btnTile(safe[Math.floor(this.random() * safe.length)]));
    }

    const shot = this.shootAt(w, me, x, y, enemies, has);
    if (shot) return use(shot.weapon, btnLook(shot.dir));

    const isBrave = this.random() < level.courage / 20; // it looks for a chance in every tick
    const isRested = isBrave && w.tick >= this.rested;
    const isFriendIn = (tiles: number[]) => w.friendlyFire && w.players.some((p) => p !== me && p.alive && p.team === me.team && tiles.includes(tileAt(w, p.x, p.y)));
    const [prey] = enemies.toSorted((a, b) => far(w, here, a) - far(w, here, b));
    if (isRested && prey) {
      const distance = far(w, here, prey);
      const [px, py] = [Math.round(prey.x), Math.round(prey.y)];
      if (has(WEAPON.airstrike) && distance > AIRSTRIKE_RADIUS + 1) {
        const time = (Math.hypot(prey.x - me.x, prey.y - me.y) / PLANE_SPEED) * TPS;
        const lead = level.isClever ? time : 0;
        const miss = () => (this.random() * 2 - 1) * level.miss;
        const at = this.onBoard(w, prey.x + this.speeds[prey.slot].x * lead + miss(), prey.y + this.speeds[prey.slot].y * lead + miss());
        const hit = squareTiles(w, columnOf(w, at), rowOf(w, at), AIRSTRIKE_RADIUS + 1);
        if (far(w, at, me) > AIRSTRIKE_RADIUS + 1 && !isFriendIn(hit)) return use(WEAPON.airstrike, btnTile(at), true);
      }
      if (has(WEAPON.implosion) && distance > VORTEX_RADIUS + 1 && distance < 12) return use(WEAPON.implosion, btnTile(tileAt(w, px, py)), true);
      if (has(WEAPON.flashbang) && distance > 5 && distance < 14 && w.tiles[tileAt(w, px, py)] === FLOOR) return use(WEAPON.flashbang, btnTile(tileAt(w, px, py)), true);
    }
    if (danger[here]) return 0;
    return this.layDown(w, me, here, enemies, has, use, isBrave, isRested, isFriendIn);
  }

  private onBoard(w: World, x: number, y: number) {
    return tileAt(w, Math.max(1, Math.min(w.width - 2, x)), Math.max(1, Math.min(w.height - 2, y)));
  }

  /** Somebody in front of the gun, or close to where a rocket would go off. */
  private shootAt(w: World, me: Player, x: number, y: number, enemies: Player[], has: (weapon: number) => boolean): { weapon: number; dir: Dir } | null {
    const { sight, isClever, reaction } = this.level;
    if (!has(WEAPON.gun) && !has(WEAPON.rocket)) return null;
    for (const dir of [1, 2, 3, 4] as Dir[]) {
      const most = this.flight(w, { x, y }, dir, sight);
      const bomb = w.bombs.find((b) => (Math.round(b.x) - x) * DX[dir] + (Math.round(b.y) - y) * DY[dir] > 0 && (DX[dir] ? Math.round(b.y) === y : Math.round(b.x) === x));
      const reached = bomb ? Math.min(most, Math.abs(bomb.x - x) + Math.abs(bomb.y - y)) : most;
      const friend = (n: number) => w.players.some((p) => p !== me && p.alive && p.team === me.team && Math.round(p.x) === x + DX[dir] * n && Math.round(p.y) === y + DY[dir] * n);
      for (let n = 1; n < reached; n++) {
        if (w.friendlyFire && friend(n)) break;
        const time = isClever ? ((n - 0.5) / BULLET_SPEED) * TPS : 0;
        const prey = enemies.find((p) => {
          const speed = this.speeds[p.slot];
          return Math.round(p.x + speed.x * time) === x + DX[dir] * n && Math.round(p.y + speed.y * time) === y + DY[dir] * n;
        });
        if (!prey) continue;
        // It takes a moment to see somebody, and to turn around.
        const { target } = this;
        if (target.slot !== prey.slot || w.tick - target.last > 0.5 * TPS) this.target = { slot: prey.slot, since: w.tick, last: w.tick };
        this.target.last = w.tick;
        if (w.tick - this.target.since < reaction) return null;
        if (has(WEAPON.rocket) && n > ROCKET_RADIUS + 1 && this.random() < 0.35) return { weapon: WEAPON.rocket, dir };
        return has(WEAPON.gun) ? { weapon: WEAPON.gun, dir } : null;
      }
      // Around a corner: the rocket goes off at the block behind them.
      if (!has(WEAPON.rocket) || !isClever || most <= ROCKET_RADIUS + 1 || bomb) continue;
      const end = { x: x + DX[dir] * most, y: y + DY[dir] * most };
      const isHit = (p: Player) => Math.max(Math.abs(p.x - end.x), Math.abs(p.y - end.y)) <= ROCKET_RADIUS - 0.5;
      if (enemies.some(isHit) && !w.players.some((p) => p !== me && p.alive && p.team === me.team && isHit(p)) && this.random() < 0.02) return { weapon: WEAPON.rocket, dir };
    }
    return null;
  }

  /** Bombs and satchels, next to blocks and next to other players. */
  private layDown(w: World, me: Player, here: number, enemies: Player[], has: (weapon: number) => boolean, use: (weapon: number, more: number, isBig?: boolean) => number, isBrave: boolean, isRested: boolean, isFriendIn: (tiles: number[]) => boolean): number {
    const [x, y] = [columnOf(w, here), rowOf(w, here)];
    if (Math.abs(me.x - x) + Math.abs(me.y - y) > 0.35 || w.bombs.some((b) => tileAt(w, b.x, b.y) === here)) return 0;
    const cross = crossTiles(w, x, y, me.flame);
    const square = squareTiles(w, x, y, SATCHEL_RADIUS);
    const isReached = (tiles: number[]) => enemies.some((p) => tiles.includes(tileAt(w, p.x, p.y)));
    const bricks = (tiles: number[]) => tiles.filter((i) => isBrick(w.tiles[i])).length;
    const isDown = w.bombs.filter((b) => b.owner === this.slot).length;
    // On the hill there are better things to do than breaking blocks.
    const isAtWork = this.goal === null || (this.goal.path.length === 0 && this.goal.kind !== 'hold');

    if (has(WEAPON.satchel) && w.charges.every((c) => c.owner !== this.slot) && ((isAtWork && bricks(square) >= 5) || (isBrave && isReached(square)))) {
      const satchel = { x, y, time: 1.5 * TPS, radius: SATCHEL_RADIUS, isChain: true };
      if (this.canPlace(w, me, here, [satchel])) return this.after(w, use(WEAPON.satchel, 0));
    }
    const isWorthIt = (isAtWork && bricks(cross) > 0) || (isReached(cross) && (isBrave || this.random() < this.level.courage / 12));
    if (has(WEAPON.bomb) && isDown < me.ammo[WEAPON.bomb] && isWorthIt && !isFriendIn(cross) && this.canPlace(w, me, here)) return this.after(w, use(WEAPON.bomb, 0));
    if (!isRested || !has(WEAPON.carpet)) return 0;
    // A carpet of bombs along a row with many blocks, or with somebody in it.
    for (const dir of [1, 2, 3, 4] as Dir[]) {
      const way = Array.from({ length: 12 }, (_, n) => ({ x: x + DX[dir] * (n + 1), y: y + DY[dir] * (n + 1) })).filter((at) => at.x > 0 && at.y > 0 && at.x < w.width - 1 && at.y < w.height - 1);
      const tiles = way.map((at) => tileAt(w, at.x, at.y));
      if ((bricks(tiles) < 4 && !isReached(tiles.slice(3))) || isFriendIn(tiles)) continue;
      const blasts = way.map((at, n) => ({ ...at, time: BOMB_FUSE + n * LAYER_INTERVAL, range: me.flame, isChain: true }));
      if (this.canPlace(w, me, here, blasts)) return this.after(w, use(WEAPON.carpet, btnLook(dir), true));
    }
    return 0;
  }

  /** What it has put down changes everything, so it thinks again at once. Some of them take a break first. */
  private after(w: World, btn: number) {
    this.due = w.tick + 1;
    this.goal = null;
    this.restUntil = w.tick + BOMB_FUSE * 0.4 + Math.floor(this.random() * this.level.rest);
    return btn;
  }
}

// --- Bomb plant mode -----------------------------------------------------------------------------
//
// There the bots are soldiers. They move and aim in every direction, buy their weapons, and have more to do than to shoot:
// one side plants the C4, and the other one stops that. They know what a person in their place would know: who is on their
// screen, whom they can hear, and what others of their side have seen.

interface Skill {
  /** Ticks until it has noticed somebody, and from how far away it finds somebody who hides, in tiles. */
  reaction: number;
  finds: number;
  /** How far off it aims, in radians, how far it turns in a tick, and how well it knows where somebody is going to be, from
   *  0 to 1. */
  wobble: number;
  turn: number;
  lead: number;
  /** So many shots one after the other, and then so many ticks without any. */
  burst: number;
  rest: number;
  /** How often it throws a grenade when there is a good moment for it. */
  throws: number;
  /** How often it hides while it waits somewhere, and goes to meet the others instead of waiting for them. */
  hides: number;
  bold: number;
  /** It stands still while it shoots. */
  isSlow: boolean;
  /** It gets out of the way of bullets, and does not waste its money or its life. */
  isClever: boolean;
}

const SKILLS: Skill[] = [
  { reaction: 44, finds: 2, wobble: 0.22, turn: 0.07, lead: 0.2, burst: 2, rest: 46, throws: 0, hides: 0, bold: 0, isSlow: true, isClever: false },
  { reaction: 23, finds: 3, wobble: 0.11, turn: 0.14, lead: 0.7, burst: 4, rest: 18, throws: 0.3, hides: 0.25, bold: 0.3, isSlow: false, isClever: false },
  { reaction: 11, finds: 5, wobble: 0.05, turn: 0.3, lead: 1, burst: 9, rest: 6, throws: 0.8, hides: 0.7, bold: 0.4, isSlow: false, isClever: true },
];

/** How far away it likes to be with this in its hands, in tiles. */
const COMFORT: Record<number, number> = {
  [AUTO_SHOTGUN]: 3, [SHOTGUN]: 3, [AUTO_PISTOL]: 5, [SMG]: 5, [QUIET_SMG]: 6, [REVOLVER]: 7, [RIFLE]: 8, [LIGHT_RIFLE]: 8, [WEAPON.rocket]: 8, [QUIET_RIFLE]: 9, [MACHINE_GUN]: 9,
  [SCOUT]: 11, [AUTO_SNIPER]: 11, [SNIPER]: 12,
};
/** Half of what is on a screen, in tiles. */
const SCREEN = { x: 14.5, y: 8.5 };
/** For how long it remembers where somebody was, in ticks. */
const MEMORY = 5 * TPS;
/** So far away nobody is hurt by the C4, in tiles. */
const FAR_FROM_C4 = 10.5;
/** What somebody has put in the way takes as long as going around it for so many tenths of a tile. */
const BREAKING = 45;
const NEVER = 65535;

const between = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const angleTo = (a: Point, b: Point) => Math.atan2(b.y - a.y, b.x - a.x);
/** From one angle to another one, the short way round. */
const turnTo = (from: number, to: number) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

/** How far it is to `goal` from every tile, in tenths of a tile, around everything that is in the way. */
function survey({ width, tiles }: Board, goal: number, hot: Set<number>) {
  const far = new Uint16Array(tiles.length).fill(NEVER);
  // One list for every distance. They are used again and again, because no step is longer than 10 + BREAKING.
  const lists: number[][] = Array.from({ length: 64 }, () => []);
  const isFree = (i: number) => tiles[i] === FLOOR && !hot.has(i);
  far[goal] = 0;
  lists[0].push(goal);
  for (let cost = 0, left = 1; left > 0; cost++) {
    const list = lists[cost & 63];
    for (const i of list.splice(0)) {
      left--;
      if (far[i] !== cost) continue;
      const reach = (j: number, step: number) => {
        if (cost + step >= far[j]) return;
        far[j] = cost + step;
        lists[(cost + step) & 63].push(j);
        left++;
      };
      const straight = (j: number) => {
        const isWay = isFree(j);
        if (isWay) reach(j, 10);
        else if (isBlock(tiles[j])) reach(j, 10 + BREAKING);
        return isWay;
      };
      const [r, l, d, u] = [straight(i + 1), straight(i - 1), straight(i + width), straight(i - width)];
      // Not around a corner that they would get stuck on.
      if (r && d && isFree(i + 1 + width)) reach(i + 1 + width, 14);
      if (l && d && isFree(i - 1 + width)) reach(i - 1 + width, 14);
      if (r && u && isFree(i + 1 - width)) reach(i + 1 - width, 14);
      if (l && u && isFree(i - 1 - width)) reach(i - 1 - width, 14);
    }
  }
  return far;
}

/** The closest tile, step by step, for which something is true. `canBreak`: also through what somebody has put in the way. */
function nearest({ width, tiles }: Board, start: number, isGood: (i: number) => boolean, canBreak = false) {
  const found = new Set([start]);
  for (const i of found) {
    if (tiles[i] === FLOOR && isGood(i)) return i;
    for (const j of [i + 1, i - 1, i + width, i - width]) if (tiles[j] === FLOOR || (canBreak && isBlock(tiles[j]))) found.add(j);
  }
  return null;
}

const around = ({ width }: Grid, i: number) => [i + 1, i - 1, i + width, i - width, i + 1 + width, i - 1 + width, i + 1 - width, i - 1 - width];
/** One step closer to where `far` is 0, but not straight around a corner. */
function closer({ width, tiles }: Board, far: Uint16Array, i: number) {
  let best = i;
  for (const x of [0, 1, -1]) {
    for (const y of [0, width, -width]) {
      if (far[i + x + y] < far[best] && (x === 0 || y === 0 || (tiles[i + x] === FLOOR && tiles[i + y] === FLOOR))) best = i + x + y;
    }
  }
  return best;
}
const pointAt = (w: Grid, i: number): Point => ({ x: columnOf(w, i), y: rowOf(w, i) });

/** So far from the bombsite the terrorists wait for each other, on the way that they walk, in tenths of a tile. */
const GATE = 150;

/** What the bots of one side know together, and what they are up to in this round. */
class Squad {
  /** Where the others were when somebody last saw them, by their slot. */
  readonly seen = new Map<number, Point & { tick: number }>();
  /** Where each of them waits, so that they do not all stand in the same place. */
  readonly posts = new Map<number, Point>();
  /** Where the terrorists want to plant, by its number. */
  site: number;
  /** The way there, which is not always the shortest one, and since when some of them are at the end of it. */
  private route: { site: number; via: number; gate: number; since: number; isOver: boolean } | null = null;
  /** For how long they wait there once everybody has come. In some rounds they do not wait at all. */
  private readonly patience: number;
  /** When they went in together. */
  wentIn = Infinity;
  /** Those who have been where the way takes its turn. */
  private passed = new Set<number>();
  /** Where somebody who leads them stood, and since when. */
  private leader = { x: 0, y: 0, since: 0, isLost: false };
  /** How far it is from everywhere to the places that they go to, by tile. */
  private fields = new Map<number, { far: Uint16Array; made: number }>();
  private hearts: number[] = [];
  private random: () => number;

  constructor(
    readonly bots: number[],
    readonly side: number,
    seed: number,
  ) {
    this.random = dice(seed * 31 + 17);
    this.site = this.random() < 0.5 ? 0 : 1;
    this.patience = Math.max(0, 15 * this.random() - 4) * TPS;
  }

  /** How far it is to this tile from every other one. Bricks do break, so it looks again now and then. */
  field(w: World, goal: number): Uint16Array {
    const old = this.fields.get(goal);
    if (old && w.tick - old.made < 2 * TPS) return old.far;
    for (const [i, { made }] of this.fields) if (w.tick - made > 10 * TPS) this.fields.delete(i);
    const far = survey(w, goal, new Set());
    this.fields.set(goal, { far, made: w.tick });
    return far;
  }

  start(w: World, side: number) {
    const [start] = BIG_MAPS[w.map].starts[side];
    return tileAt(w, start.x, start.y);
  }

  /** The middle of a bombsite, or as close to that as they can stand. */
  heart(w: World, site: number): Point {
    if (this.hearts[site] === undefined) {
      const { middles, zones } = BIG_MAPS[w.map];
      const zone = site === 0 ? Zone.A : Zone.B;
      const far = this.field(w, this.start(w, this.side));
      const off = (i: number) => (zones[i] === zone && far[i] < NEVER ? between(pointAt(w, i), middles[site]) : Infinity);
      this.hearts[site] = [...zones.keys()].reduce((best, i) => (off(i) < off(best) ? i : best));
    }
    return pointAt(w, this.hearts[site]);
  }

  /** A place on their way to a bombsite, a good bit before it. */
  outpost(w: World, site: number): Point {
    const far = this.field(w, this.start(w, 1 - this.side));
    const heart = this.heart(w, site);
    let i = tileAt(w, heart.x, heart.y);
    for (let n = 0; n < 13; n++) i = closer(w, far, i);
    return pointAt(w, i);
  }

  /** From which direction the others come to this place: as far as it can be seen from there. */
  entrance(w: World, at: Point): Point {
    const far = this.field(w, this.start(w, 1 - this.side));
    let i = tileAt(w, at.x, at.y);
    let last = at;
    for (let n = 0; n < 16; n++) {
      i = closer(w, far, i);
      const next = pointAt(w, i);
      if (!isClear(w, at, next)) break;
      last = next;
    }
    return last;
  }

  /** Whether they go with this person, who has the C4. They do not wait forever for somebody who stands around. */
  follows(w: World, person: Player) {
    if (between(person, this.leader) > 3) Object.assign(this.leader, { x: person.x, y: person.y, since: Math.max(0, w.tick) });
    this.leader.isLost ||= w.tick - this.leader.since > 8 * TPS;
    return !this.leader.isLost;
  }

  /** The terrorists: where to go next, until they are all there and go in together. Null once they do. */
  approach(w: World, me: Player): Point | null {
    const heart = tileAt(w, this.heart(w, this.site).x, this.heart(w, this.site).y);
    const far = this.field(w, heart);
    if (this.route?.site !== this.site) {
      // Anywhere on a way that is not much longer than the shortest one.
      const from = this.field(w, this.start(w, this.side));
      const least = from[heart];
      const isOnTheWay = (i: number) => from[i] < NEVER && from[i] + far[i] < 1.3 * least && from[i] > 0.35 * least && far[i] > 0.35 * least;
      const vias = w.plant!.end === null && w.tick < 40 * TPS ? [...far.keys()].filter(isOnTheWay) : [];
      const via = vias[Math.floor(this.random() * vias.length)] ?? tileAt(w, me.x, me.y);
      let gate = via;
      while (far[gate] > GATE && far[gate] < NEVER) gate = closer(w, far, gate);
      this.route = { site: this.site, via, gate, since: Infinity, isOver: false };
      this.wentIn = Infinity;
      this.passed.clear();
    }
    const { route } = this;
    if (route.isOver) return null;
    const here = tileAt(w, me.x, me.y);
    const [via, gate] = [pointAt(w, route.via), pointAt(w, route.gate)];
    if (between(me, via) < 3 || far[here] < far[route.via]) this.passed.add(me.slot);
    const isThere = (p: Player) => between(p, gate) < 5 || far[tileAt(w, p.x, p.y)] <= GATE;
    if (route.since === Infinity && isThere(me)) route.since = w.tick;
    const isMet = [...this.seen.values()].some((p) => between(p, gate) < 12);
    const all = w.players.filter((p) => p.alive && this.bots.includes(p.slot));
    const since = w.tick - route.since;
    route.isOver = isThere(me) && (isMet || (all.every(isThere) && since > this.patience) || since > this.patience + 6 * TPS);
    if (!route.isOver) return this.passed.has(me.slot) ? gate : via;
    this.wentIn = w.tick;
    return null;
  }
}

const isClear = (w: World, from: Point, to: Point) => {
  const distance = between(from, to);
  return castRay(w, from.x, from.y, angleTo(from, to), distance).distance >= distance;
};

/** What a soldier is up to if nobody disturbs it. */
interface Plan {
  /** Where to, and how close to that is close enough, in tiles. */
  to: Point;
  near: number;
  /** Once it is there, it holds the interact button. */
  use?: boolean;
  /** Smoke would help there. */
  isOpen?: boolean;
  /** Once it is there, it waits for somebody to come from there. */
  watch?: Point;
}

export class SoldierBot {
  private skill: Skill;
  private random: () => number;
  /** Since when the others are on its screen, by their slot, when they were there last, and since when nothing is in between. */
  private noticed = new Map<number, { since: number; last: number; clear: number }>();
  private blindUntil = 0;
  /** Where everybody was a tick ago, and how fast they are, in tiles per tick. */
  private before: Point[] = [];
  private speeds: Point[] = [];
  /** How far it is to where it wants to go, from everywhere, around what burns. */
  private way: { goal: number; far: Uint16Array; made: number } | null = null;
  /** Tiles that burn, or are just about to. */
  private hot = new Set<number>();
  /** Where it waits, for what, and until when. */
  private post: { reason: string; at: Point; until: number; isHiding: boolean } | null = null;
  /** The bombsite that a counter-terrorist looks after, whether it goes to meet them there, and when it may change its mind. */
  private site: number;
  private isBold: boolean;
  private settled = 0;
  /** It never aims perfectly: how far off it is now, where that goes, and until when. */
  private sway = { now: 0, to: 0, until: 0 };
  /** Which way it steps aside, 1 or -1, and until when. */
  private side = { way: 1, until: 0 };
  /** Shots in this burst, and when the next one can begin. */
  private shots = 0;
  private ready = 0;
  /** The grenade that it is going to throw, and where to. */
  private toss: { kind: number; at: Point; until: number } | null = null;
  /** Where it was a while ago. If it wants to walk and is still there, it is stuck. */
  private mark = { x: 0, y: 0, tick: 0 };
  private detour = { angle: 0, until: 0 };
  /** The gun on the floor that it wants to have, since when, and those that it has given up. */
  private fetching = { id: -1, since: 0 };
  private given = new Set<number>();
  /** When it goes shopping, and what kind of guns it likes. */
  private shopping: number;
  private taste: number;
  private health = 100;
  /** When somebody has last hit it. */
  private hitAt = -Infinity;

  constructor(
    readonly slot: number,
    level: number,
    seed: number,
    private squad: Squad,
  ) {
    this.skill = SKILLS[level] ?? SKILLS[1];
    this.random = dice(seed * 7919 + slot * 104729 + 5);
    this.taste = this.random();
    this.shopping = -FREEZE_TICKS + Math.round((0.8 + 3.5 * this.random()) * TPS);
    this.site = (squad.bots.indexOf(slot) + (seed & 1)) % 2;
    this.isBold = this.random() < this.skill.bold;
  }

  /** What it buys at this moment. Only once in a round. */
  shop(w: World): number[] {
    if (w.tick < this.shopping) return [];
    this.shopping = Infinity;
    const me = w.players[this.slot];
    if (!me?.soldier) return [];
    const list: number[] = [];
    let { money } = me.soldier;
    const buy = (item: number, spare = 0) => {
      const { price } = WARES.find((ware) => ware.item === item)!;
      if (money < price + spare) return false;
      money -= price;
      list.push(item);
      return true;
    };
    const { isSlow, isClever, throws } = this.skill;
    const isCounter = me.team === COUNTER;
    let isArmed = me.loadout[MAIN_SLOT] !== null;
    if (!isArmed) {
      // One that it would like to have, one that will do, and one that it can nearly always pay for.
      const pick = (...kinds: number[]) => kinds[Math.floor(this.random() * kinds.length)];
      const dream = this.taste < 0.12 ? SNIPER : this.taste < 0.17 ? AUTO_SNIPER : this.taste < 0.24 ? MACHINE_GUN : this.taste < 0.3 ? WEAPON.rocket : this.taste < 0.55 ? QUIET_RIFLE : RIFLE;
      const middling = this.taste < 0.17 ? SCOUT : pick(LIGHT_RIFLE, LIGHT_RIFLE, AUTO_SHOTGUN, QUIET_SMG);
      const cheap = this.taste < 0.62 ? SMG : SHOTGUN;
      // Whoever thinks ahead waits a round for a good gun.
      const isSaving = isClever && money > 1300 && money < 2400 && this.random() < 0.6;
      isArmed = buy(dream, 200) || buy(RIFLE) || (!isSaving && (buy(middling) || buy(cheap)));
      if (!isArmed && !isSaving && this.random() < 0.6) buy(pick(DUALS, BURST_PISTOL, AUTO_PISTOL, REVOLVER));
    }
    if (isCounter && !me.soldier.kit && (isArmed || !isSlow)) buy(KIT, isArmed ? 0 : 200);
    const grenades = [FRAG, FIREBOMB, SMOKE, WEAPON.flashbang].filter((kind) => me.ammo[kind] === 0 && (kind !== WEAPON.flashbang || w.ownScreens));
    for (const kind of grenades) if (isArmed && this.random() < throws) buy(kind);
    return list;
  }

  think(w: World): number {
    const me = w.players[this.slot];
    this.watch(w, me);
    const s = me?.soldier;
    if (!s || !me.alive || w.winner !== null) return 0;
    const o: Orders = { move: null, fire: false, second: false, use: false, pace: false, change: 0, aim: s.aim, reach: 6 };
    this.hot = this.findHot(w, me);
    const isArmed = this.loaded(me, MAIN_SLOT) !== null || this.loaded(me, PISTOL_SLOT) !== null;
    const prey = isArmed && w.tick >= this.blindUntil ? this.findPrey(w, me) : null;
    const plan = this.plan(w, me, s, prey);
    const isThere = between(me, plan.to) <= plan.near;
    const isBusy = isThere && plan.use === true;
    const block = isThere || prey ? null : this.blockAhead(w, me, plan.to);

    // Its hands.
    if (isBusy) o.use = true;
    else if (prey) this.fight(w, me, s, prey, o);
    else if (!this.throwIt(w, me, s, plan, o)) {
      if (block) this.breakIt(w, me, s, block, o);
      else this.look(w, me, s, plan, isThere, o);
    }

    // Its feet.
    const here = tileAt(w, me.x, me.y);
    const refuge = this.hot.has(here) ? nearest(w, here, (i) => !this.hot.has(i)) : null;
    if (refuge !== null) {
      o.move = this.walk(w, me, pointAt(w, refuge));
      o.use = false;
    } else if (!isBusy && prey) o.move = this.dance(w, me, prey, plan);
    else if (!isThere) o.move = this.walk(w, me, plan.to);
    // Right in front of a block it stands still until that is gone.
    if (o.move !== null) o.move = block && refuge === null && between(me, block) < 1.3 ? null : this.unstick(w, me, o.move);
    // Whoever waits can also hide.
    if (o.move === null && this.post?.isHiding && !o.fire) o.pace = true;
    return packOrders(o);
  }

  /** The gun in this slot, if there is anything left in it. */
  private loaded({ loadout, ammo }: Player, slot: number) {
    const gun = loadout[slot];
    return gun !== null && ammo[gun] > 0 ? gun : null;
  }

  // --- What it knows ---

  private watch(w: World, me: Player | undefined) {
    this.speeds = w.players.map(({ x, y }, slot) => {
      const [old, speed] = [this.before[slot], this.speeds[slot]];
      if (!old || !speed || Math.abs(x - old.x) + Math.abs(y - old.y) > 1) return { x: 0, y: 0 };
      return { x: speed.x + (x - old.x - speed.x) * 0.3, y: speed.y + (y - old.y - speed.y) * 0.3 };
    });
    this.before = w.players.map(({ x, y }) => ({ x, y }));
    if (!me?.alive || !me.soldier) return;
    if (me.soldier.health < this.health) {
      this.hitAt = w.tick;
      // It does not stay where somebody has just hit it.
      if (this.post && !this.skill.isSlow) this.post.until = Math.min(this.post.until, w.tick + 8);
    }
    this.health = me.soldier.health;

    const flash = w.strikes.find((s) => s.kind === StrikeKind.Flash && s.t1 === w.tick); // also one from its own side
    if (flash && isClear(w, me, { x: flash.ex, y: flash.ey })) {
      const { near, far } = FLASH_TIME;
      this.blindUntil = w.tick + TPS * (near + (far - near) * Math.min(1, between(me, { x: flash.ex, y: flash.ey }) / FLASH_FAR));
    }
    const isBlind = w.tick < this.blindUntil;
    for (const p of this.enemies(w)) {
      const old = this.noticed.get(p.slot);
      if (!isBlind && this.isInSight(w, me, p)) {
        const since = old && w.tick - old.last < TPS ? old.since : w.tick;
        const clear = isClear(w, me, p) ? Math.min(old?.clear ?? Infinity, w.tick) : Infinity;
        this.noticed.set(p.slot, { since, last: w.tick, clear });
        if (w.tick - since >= this.skill.reaction) this.squad.seen.set(p.slot, { x: p.x, y: p.y, tick: w.tick });
      } else if (this.canHear(w, me, p) && w.tick - (this.squad.seen.get(p.slot)?.tick ?? -Infinity) > TPS) {
        // Only about where that was.
        const off = () => (this.random() * 2 - 1) * 0.2 * between(me, p);
        this.squad.seen.set(p.slot, { x: p.x + off(), y: p.y + off(), tick: w.tick - TPS });
      }
    }
    for (const [slot, { tick }] of this.squad.seen) if (!w.players[slot].alive || w.tick - tick > MEMORY) this.squad.seen.delete(slot);
  }

  private enemies(w: World) {
    return w.players.filter((p) => p.alive && p.team !== w.players[this.slot].team);
  }

  /** Whether somebody is on its screen, and not in smoke or hiding. */
  private isInSight(w: World, me: Player, p: Player) {
    if (Math.abs(p.x - me.x) > SCREEN.x || Math.abs(p.y - me.y) > SCREEN.y) return false;
    const i = tileAt(w, p.x, p.y);
    if (w.plant!.smokes.some((s) => w.tick >= s.t0 && w.tick < s.t1 && s.tiles.includes(i))) return false;
    if (p.soldier!.shown === 0 && between(me, p) > this.skill.finds) return false;
    // A beginner only looks at what is right in front of them.
    return !this.skill.isSlow || isClear(w, me, p);
  }

  private canHear(w: World, me: Player, p: Player) {
    const distance = between(me, p);
    const speed = this.speeds[p.slot];
    const hasFired = p.soldier!.wait > 0 && p.soldier!.wait === (GUNS[p.weapon]?.pause ?? -1);
    return hasFired ? distance < (isQuiet(p.weapon) ? QUIET_RANGE : 24) : distance < 10 && Math.hypot(speed.x, speed.y) > 0.85 * stepLength(w.rules, false);
  }

  /** Whom it shoots at: the closest one that it can hit from here. Also somebody that it has been waiting for takes it a
   *  moment, when they come around a corner. */
  private findPrey(w: World, me: Player): Player | null {
    const { reaction } = this.skill;
    return this.enemies(w).reduce<Player | null>((best, p) => {
      const seen = this.noticed.get(p.slot);
      if (seen?.last !== w.tick || w.tick - seen.since < reaction || w.tick - seen.clear < 0.35 * reaction) return best;
      return best && between(me, best) <= between(me, p) ? best : p;
    }, null);
  }

  /** Fires, and what is about to be blown up, as far as it has noticed that. */
  private findHot(w: World, me: Player) {
    const hot = new Set<number>();
    const add = (tiles: Iterable<number>) => {
      for (const i of tiles) hot.add(i);
    };
    for (const f of w.plant!.fires) if (w.tick < f.t1 && canHurt(w, f.by, this.slot)) add(f.tiles);
    for (const s of w.strikes) {
      if ((s.kind !== StrikeKind.Frag && s.kind !== StrikeKind.Fire) || s.t1 <= w.tick || !canHurt(w, s.owner, this.slot)) continue;
      if (s.owner !== this.slot && w.tick - s.t0 < this.skill.reaction) continue;
      add(squareTiles(w, s.ex, s.ey, FRAG_RADIUS + 1));
    }
    for (const b of w.bombs) {
      if (b.fuse > 2.2 * TPS || !canHurt(w, b.owner, this.slot) || between(me, b) > 9) continue;
      add(burstTiles(w, { x: b.x, y: b.y, reach: b.range, isCross: true }));
    }
    return hot;
  }

  // --- What it wants ---

  private plan(w: World, me: Player, s: Soldier, prey: Player | null): Plan {
    const gun = this.loaded(me, MAIN_SLOT) === null && w.plant!.end === null ? this.gunNear(w, me) : null;
    if (gun) return { to: gun, near: 0.3 };
    return me.team === TERRORISTS ? this.attack(w, me, prey) : this.defend(w, me, s, prey);
  }

  /** Whoever has no big gun takes one that lies close by, and whoever has an empty one looks for ammo as well. If that does not work
   *  out, it forgets about it. */
  private gunNear(w: World, me: Player): Point | null {
    const far = (i: number) => between(pointAt(w, i), me);
    const isWanted = (kind: number) => (kind === AMMO ? me.loadout[MAIN_SLOT] !== null || this.loaded(me, PISTOL_SLOT) === null : GUNS[kind] !== undefined && slotOf(kind) === MAIN_SLOT);
    const isGood = (id: number, i: number, kind: number, n: number) => n > 0 && isWanted(kind) && !this.given.has(id) && !this.hot.has(i) && far(i) < 7;
    const [gun] = w.items.filter(({ id, i, kind, n }) => isGood(id, i, kind, n) && isClear(w, me, pointAt(w, i))).sort((a, b) => far(a.i) - far(b.i));
    if (!gun) return null;
    if (this.fetching.id !== gun.id) this.fetching = { id: gun.id, since: w.tick };
    if (w.tick - this.fetching.since > 3 * TPS) this.given.add(gun.id);
    return pointAt(w, gun.i);
  }

  private attack(w: World, me: Player, prey: Player | null): Plan {
    const plant = w.plant!;
    if (plant.end !== null) return this.guard(w, me, plant.end);
    const mates = w.players.filter((p) => p.alive && p.team === me.team && p !== me);
    if (plant.carrier === null) {
      const isClosest = mates.every((p) => !this.squad.bots.includes(p.slot) || between(p, plant) > between(me, plant));
      return isClosest ? { to: plant, near: 0.3 } : this.waitNear(w, me, 'fallen', plant, 2, 6);
    }
    if (plant.carrier !== this.slot) {
      const carrier = w.players[plant.carrier];
      const isLed = !this.squad.bots.includes(carrier.slot);
      const [a, b] = [0, 1].map((site) => between(carrier, this.squad.heart(w, site)));
      const isNear = isLed && Math.min(a, b) < 20;
      // Somebody who is not a bot decides where they go.
      if (isNear) this.squad.site = a < b ? 0 : 1;
      else if (isLed && this.squad.follows(w, carrier)) return { to: carrier, near: 2.5 + 0.7 * this.squad.bots.indexOf(this.slot) };
      const next = isNear ? null : this.squad.approach(w, me);
      if (next) return { to: next, near: 1.2 + 0.5 * this.squad.bots.indexOf(this.slot), watch: this.squad.heart(w, this.squad.site) };
      return this.waitNear(w, me, `site ${this.squad.site}`, this.squad.heart(w, this.squad.site), 2, 9);
    }
    const site = this.squad.heart(w, this.squad.site);
    const spot = this.spotToPlant(w, this.squad.site);
    const isHere = between(me, spot) < 0.5;
    // Not in front of somebody who shoots.
    if (isHere && !(prey && !this.skill.isSlow) && !(this.skill.isClever && w.tick - this.hitAt < 0.5 * TPS)) return { to: spot, near: 0.5, use: true };
    if (isHere) return { to: spot, near: 0.5 };
    // They wait for each other, and then the others go first.
    const next = this.squad.approach(w, me);
    if (next) return { to: next, near: 1.2, watch: site };
    const isFirst = mates.length > 0 && mates.every((p) => between(p, site) > between(me, site) - 4);
    if (isFirst && !this.skill.isSlow && between(me, site) > 11 && w.tick - this.squad.wentIn < 4 * TPS) return { to: me, near: 1, watch: site };
    return { to: spot, near: 0.4, isOpen: true };
  }

  /** Somewhere on the bombsite, the same place for the whole round. */
  private spotToPlant(w: World, site: number): Point {
    const reason = `plant ${site}`;
    if (this.post?.reason === reason && w.tiles[tileAt(w, this.post.at.x, this.post.at.y)] === FLOOR) return this.post.at;
    const big = BIG_MAPS[w.map];
    const zone = site === 0 ? Zone.A : Zone.B;
    const tiles = [...big.zones.keys()].filter((i) => big.zones[i] === zone && w.tiles[i] === FLOOR && !this.hot.has(i));
    const i = tiles[Math.floor(this.random() * tiles.length)];
    const at = i === undefined ? this.squad.heart(w, site) : pointAt(w, i);
    this.post = { reason, at, until: Infinity, isHiding: false };
    return at;
  }

  /** The terrorists, once it is planted: nobody gets to it, and they are gone when it goes off. */
  private guard(w: World, me: Player, end: number): Plan {
    const plant = w.plant!;
    const at = { x: plant.x, y: plant.y };
    const left = end - w.tick;
    const isDefusing = this.enemies(w).some((p) => p.soldier!.work > 0 && between(p, plant) < 3);
    if (left < (this.skill.isSlow ? 4 : 6) * TPS && !(isDefusing && left > 1.5 * TPS)) return this.leave(w, me, at);
    if (isDefusing) return { to: at, near: 3 };
    return this.waitNear(w, me, 'guard', at, 3, 9);
  }

  private leave(w: World, me: Player, at: Point): Plan {
    const i = nearest(w, tileAt(w, me.x, me.y), (i) => between(pointAt(w, i), at) > FAR_FROM_C4, true);
    return { to: i === null ? me : pointAt(w, i), near: 0.4 };
  }

  private defend(w: World, me: Player, s: Soldier, prey: Player | null): Plan {
    const plant = w.plant!;
    if (plant.end === null) {
      this.listen(w);
      if (this.isBold && w.tick < 45 * TPS) return this.waitNear(w, me, `outpost ${this.site}`, this.squad.outpost(w, this.site), 0, 5);
      return this.waitNear(w, me, `site ${this.site}`, this.squad.heart(w, this.site), 1, 8);
    }
    const at = { x: plant.x, y: plant.y };
    const left = plant.end - w.tick;
    const needed = ticksFor('defuse', s.kit) - s.work;
    const way = this.squad.field(w, tileAt(w, at.x, at.y));
    const far = (p: Player) => Math.min(way[tileAt(w, p.x, p.y)], 2000) / 10;
    const time = (1.1 * Math.max(0, far(me) - 1)) / stepLength(w.rules, false);
    if (left < needed + time && !this.skill.isSlow) return this.leave(w, me, at);
    // Whoever is the first to be done with it does it, and the others keep watch.
    const others = w.players.filter((p) => p.alive && p.team === me.team && p !== me);
    const effort = (p: Player) => far(p) / stepLength(w.rules, false) + ticksFor('defuse', p.soldier!.kit) - 2 * p.soldier!.work;
    const isMine = others.every((p) => (this.squad.bots.includes(p.slot) ? effort(p) > effort(me) || (effort(p) === effort(me) && p.slot > this.slot) : p.soldier!.work === 0));
    if (!isMine) return this.waitNear(w, me, 'cover', at, 2, 7);
    // First the one who shoots, if there is time for that.
    const isDisturbed = prey !== null && left > needed + 4 * TPS && !this.skill.isSlow;
    return { to: at, near: 1, use: !isDisturbed, isOpen: true };
  }

  /** A counter-terrorist goes to the other bombsite if more of them have been seen there. */
  private listen(w: World) {
    if (w.tick < this.settled) return;
    const count = (site: number) => [...this.squad.seen.values()].filter((p) => between(p, this.squad.heart(w, site)) < 17).length;
    const [mine, other] = [count(this.site), count(1 - this.site)];
    this.settled = w.tick + TPS * (1 + 2 * this.random());
    if (other <= mine || this.random() < 0.35) return;
    this.site = 1 - this.site;
    this.isBold = false;
    this.settled = w.tick + 12 * TPS;
  }

  /** A place with something to hide behind, from where it can see `at`. After a while it takes another one. */
  private waitNear(w: World, me: Player, reason: string, at: Point, least: number, most: number): Plan {
    const isGood = this.post?.reason === reason && w.tick < this.post.until && w.tiles[tileAt(w, this.post.at.x, this.post.at.y)] === FLOOR;
    if (!isGood) {
      const taken = [...this.squad.posts].filter(([slot]) => slot !== this.slot && w.players[slot].alive).map(([, post]) => post);
      const rivals = w.tick - this.hitAt < TPS ? [...this.squad.seen.values()] : [];
      let best = { x: Math.round(at.x), y: Math.round(at.y) };
      let top = -Infinity;
      for (let y = Math.ceil(at.y - most); y <= at.y + most; y++) {
        for (let x = Math.ceil(at.x - most); x <= at.x + most; x++) {
          const i = tileAt(w, x, y);
          const p = { x, y };
          if (!inGrid(w, x, y) || w.tiles[i] !== FLOOR || this.hot.has(i) || between(p, at) < least || between(p, at) > most) continue;
          const cover = around(w, i).filter((j) => w.tiles[j] !== FLOOR).length;
          const isOpen = rivals.some((rival) => isClear(w, rival, p));
          const score = Math.min(3, cover) - (taken.some((post) => between(post, p) < 2.5) ? 6 : 0) - (isOpen ? 4 : 0) - 0.04 * between(me, p) + 3 * this.random();
          if (score > top && isClear(w, p, at)) [best, top] = [p, score];
        }
      }
      this.post = { reason, at: best, until: w.tick + TPS * (9 + 12 * this.random()), isHiding: this.random() < this.skill.hides };
      this.squad.posts.set(this.slot, best);
    }
    const { at: post } = this.post!;
    return { to: post, near: 0.4, watch: this.squad.entrance(w, post) };
  }

  // --- What it does ---

  /** The angle to walk in, or null if it is there. */
  private walk(w: World, me: Player, to: Point): number | null {
    const goal = tileAt(w, to.x, to.y);
    let here = tileAt(w, me.x, me.y);
    if (here === goal) return between(me, to) < 0.12 ? null : angleTo(me, to);
    // Straight out of whatever is about to burn, and otherwise around that.
    const isHot = this.hot.size > 0 && !this.hot.has(here) && !this.hot.has(goal);
    if (!isHot) this.way = null;
    else if (this.way?.goal !== goal || w.tick - this.way.made > 8) this.way = { goal, far: survey(w, goal, this.hot), made: w.tick };
    const far = this.way?.far ?? this.squad.field(w, goal);
    let next: Point | null = null;
    // The furthest place on the way that it can go straight to.
    for (let n = 0; n < 14 && here !== goal; n++) {
      const step = closer(w, far, here);
      if (step === here) break;
      const p = pointAt(w, step);
      if (next && !this.isFree(w, me, angleTo(me, p), between(me, p))) break;
      next = p;
      here = step;
    }
    return angleTo(me, next ?? to);
  }

  /** Whether there is space for it to go this far. */
  private isFree(w: World, me: Point, angle: number, distance: number) {
    const [x, y] = [-Math.sin(angle) * 0.35, Math.cos(angle) * 0.35];
    return [-1, 1].every((side) => castRay(w, me.x + side * x, me.y + side * y, angle, distance).distance >= distance);
  }

  private unstick(w: World, me: Player, angle: number) {
    if (w.tick < this.detour.until) return this.detour.angle;
    if (between(me, this.mark) > 0.5 || w.tick - this.mark.tick > TPS) this.mark = { x: me.x, y: me.y, tick: w.tick };
    else if (w.tick - this.mark.tick > 0.7 * TPS) {
      this.detour = { angle: angle + (this.random() < 0.5 ? 1 : -1) * (1.2 + this.random()), until: w.tick + 16 };
      this.mark.tick = w.tick;
    }
    return angle;
  }

  /** The next block on its way that somebody has put there, if nothing else is in between. */
  private blockAhead(w: World, me: Player, to: Point): Point | null {
    const goal = tileAt(w, to.x, to.y);
    const far = this.way?.goal === goal ? this.way.far : this.squad.field(w, goal);
    let here = tileAt(w, me.x, me.y);
    for (let n = 0; n < 7; n++) {
      const step = closer(w, far, here);
      if (step === here) return null;
      if (isBlock(w.tiles[step])) {
        const at = pointAt(w, step);
        const { tile } = castRay(w, me.x, me.y, angleTo(me, at), 9);
        return tile !== null && isBlock(w.tiles[tile]) ? at : null;
      }
      here = step;
    }
    return null;
  }

  /** Shoots at a block until it is gone, with the gun that does that the fastest. Without any bullets it takes a bomb. */
  private breakIt(w: World, me: Player, s: Soldier, at: Point, o: Orders) {
    const [main, pistol] = [this.loaded(me, MAIN_SLOT), this.loaded(me, PISTOL_SLOT)];
    const distance = between(me, at);
    const isQuick = main !== null && (GUNS[main].pause < 20 || GUNS[main].pellets > 1) && distance < GUNS[main].range;
    const weapon = (isQuick ? main : pistol) ?? main ?? WEAPON.bomb;
    if (me.weapon !== weapon) o.change = slotOf(weapon) + 3;
    const wanted = angleTo(me, at);
    o.aim = s.aim + Math.max(-this.skill.turn, Math.min(this.skill.turn, turnTo(s.aim, wanted)));
    if (me.weapon !== weapon || Math.abs(turnTo(o.aim, wanted)) > 0.3 / Math.max(1, distance)) return;
    if (w.friendlyFire && w.players.some((p) => p.alive && p !== me && p.team === me.team && (reaches(me, o.aim, p, 0.6) ?? Infinity) < distance)) return;
    // A rocket or a bomb takes everything around it as well.
    const isSafe = weapon === WEAPON.rocket ? distance > 4 : weapon !== WEAPON.bomb || distance < 1.3;
    o.fire = isSafe && (GUNS[weapon]?.isAutomatic === true || !s.firing);
  }

  /** What it does with its eyes while there is nobody. */
  private look(w: World, me: Player, s: Soldier, plan: Plan, isThere: boolean, o: Orders) {
    const main = this.loaded(me, MAIN_SLOT);
    const rivals = [...this.squad.seen.values()].filter((p) => between(me, p) < 18).sort((a, b) => between(me, a) - between(me, b));
    // Something heavy slows it down.
    const isHeavy = main !== null && paceWith(main) < 1 && !isThere && rivals.length === 0 && this.skill.isClever;
    const weapon = main === null || isHeavy ? (this.loaded(me, PISTOL_SLOT) ?? me.weapon) : main;
    if (me.weapon !== weapon) o.change = slotOf(weapon) + 3;
    const speed = this.speeds[this.slot];
    const [rival] = rivals;
    const to = rival ?? (isThere ? plan.watch : undefined);
    const wanted = to ? angleTo(me, to) + (rival ? 0 : 0.5 * Math.sin(w.tick / 50 + this.slot)) : Math.hypot(speed.x, speed.y) > 0.01 ? Math.atan2(speed.y, speed.x) : s.aim;
    o.aim = s.aim + Math.max(-this.skill.turn, Math.min(this.skill.turn, turnTo(s.aim, wanted)));
    // A better gun on the floor.
    const other = main === null ? gunOnFloor(w, me) : undefined;
    if (other && other.n > 0 && (slotOf(other.kind) === MAIN_SLOT || me.loadout[PISTOL_SLOT] === WEAPON.gun)) o.use = !s.using;
  }

  private armFor(w: World, me: Player, s: Soldier, prey: Player) {
    const main = this.loaded(me, MAIN_SLOT);
    const pistol = this.loaded(me, PISTOL_SLOT) ?? main!;
    const distance = between(me, prey);
    if (main === null) return pistol;
    const isHeld = me.weapon === main;
    const { range, hasScope, isAutomatic } = GUNS[main];
    if (range < 12) return distance < range - (isHeld ? 1 : 3) ? main : pistol;
    if (hasScope && !isAutomatic) return distance > (isHeld ? 3 : 4) && s.cool < 40 ? main : pistol;
    if (main === WEAPON.rocket) {
      const isSafe = distance > (isHeld ? 5 : 6) && !w.players.some((p) => p.alive && p !== prey && canHurt(w, this.slot, p.slot) && p.team === me.team && between(p, prey) < 3.5);
      return isSafe && s.cool < 20 ? main : pistol;
    }
    return main;
  }

  private fight(w: World, me: Player, s: Soldier, prey: Player, o: Orders) {
    const { wobble, turn, lead, burst, rest } = this.skill;
    const weapon = this.armFor(w, me, s, prey);
    if (me.weapon !== weapon) o.change = slotOf(weapon) + 3;
    const distance = between(me, prey);
    const time = isInstant(weapon) ? 0 : (distance / (weapon === WEAPON.rocket ? ROCKET_SPEED : BULLET_SPEED)) * TPS;
    const speed = this.speeds[prey.slot];
    const exact = Math.atan2(prey.y + speed.y * time * lead - me.y, prey.x + speed.x * time * lead - me.x);
    if (w.tick >= this.sway.until) {
      // It gets better the longer it looks at them.
      const calm = 1 + Math.max(0, 1 - (w.tick - this.noticed.get(prey.slot)!.since) / (2 * TPS));
      this.sway = { ...this.sway, to: (this.random() * 2 - 1) * wobble * calm, until: w.tick + 8 + Math.floor(this.random() * 16) };
    }
    this.sway.now += (this.sway.to - this.sway.now) * 0.25;
    const wanted = exact + this.sway.now;
    o.aim = s.aim + Math.max(-turn, Math.min(turn, turnTo(s.aim, wanted)));
    o.reach = Math.min(THROW_RANGE, distance);
    if (me.weapon !== weapon || w.tick < this.ready || Math.abs(turnTo(o.aim, wanted)) > Math.max(0.05, 0.4 / distance)) return;
    if (w.friendlyFire && w.players.some((p) => p.alive && p !== me && p.team === me.team && (reaches(me, o.aim, p, 0.6) ?? Infinity) < distance)) return;
    if (weapon === WEAPON.rocket && castRay(w, me.x, me.y, o.aim, 5.5).tile !== null) return; // it would go off right in front of it
    const isReady = s.wait === 0 && (s.cool === 0 || slotOf(weapon) !== MAIN_SLOT);
    const gun = GUNS[weapon];
    o.fire = gun.isAutomatic || !s.firing;
    if (!isReady || !o.fire) return;
    this.shots++;
    if (this.shots < (gun.isAutomatic ? burst : gun.pause > 20 ? 1 : Math.ceil(burst / 2))) return;
    this.shots = 0;
    this.ready = w.tick + gun.pause + Math.round(rest * (0.6 + 0.8 * this.random()));
  }

  /** Its feet while it fights: from side to side, and to where its gun is best. */
  private dance(w: World, me: Player, prey: Player, plan: Plan): number | null {
    if (this.skill.isSlow) return null;
    const distance = between(me, prey);
    const comfort = COMFORT[me.weapon] ?? 6;
    if (w.tick >= this.side.until) this.side = { way: this.random() < 0.5 ? 1 : -1, until: w.tick + 16 + Math.floor(this.random() * 34) };
    if (this.skill.isClever) {
      // Away from the line of the first bullet that would hit.
      const close = w.shots
        .filter((shot) => shot.angle !== undefined && canHurt(w, shot.owner, this.slot) && shot.owner !== this.slot)
        .map((shot) => ({ shot, far: reaches(shot, shot.angle!, me, 0.8) ?? Infinity }))
        .filter(({ far }) => far < 7)
        .sort((a, b) => a.far - b.far)[0];
      if (close) {
        const { x, y, angle } = close.shot;
        const beside = (me.x - x) * -Math.sin(angle!) + (me.y - y) * Math.cos(angle!);
        const away = angle! + (beside >= 0 ? 1 : -1) * (Math.PI / 2);
        for (const way of [away, away + Math.PI]) if (this.isFree(w, me, way, 0.9)) return way;
      }
    }
    const toward = angleTo(me, prey);
    // Whoever keeps watch somewhere stays there.
    const isHome = !plan.watch || between(me, plan.to) < 3;
    const turned = distance > 1.35 * comfort && isHome ? 0.9 : distance < 0.5 * comfort ? 2.2 : Math.PI / 2;
    const wanted = isHome ? toward + this.side.way * turned : angleTo(me, plan.to);
    for (const more of [0, 0.5, -0.5, 1, -1]) {
      const angle = wanted + more;
      if (this.isFree(w, me, angle, 0.9)) return angle;
    }
    this.side.way *= -1;
    return null;
  }

  /** Grenades go to where somebody is that it cannot shoot at, and smoke to where it has to stand still for a while. */
  private throwIt(w: World, me: Player, s: Soldier, plan: Plan, o: Orders): boolean {
    if (this.toss && w.tick >= this.toss.until) this.toss = null;
    if (!this.toss) {
      if (this.skill.throws === 0 || w.tick % 20 !== this.slot || this.random() > this.skill.throws * 0.5) return false;
      const way = between(me, plan.to);
      if (plan.isOpen && me.ammo[SMOKE] > 0 && way > 2 && way < THROW_RANGE && this.squad.seen.size > 0 && isClear(w, me, plan.to)) {
        this.toss = { kind: SMOKE, at: plan.to, until: w.tick + 70 };
      }
    }
    if (!this.toss) {
      const [rival] = [...this.squad.seen.values()]
        .filter((p) => w.tick - p.tick < 1.5 * TPS && between(me, p) > 4.5 && between(me, p) < THROW_RANGE)
        .filter((p) => !w.friendlyFire || !w.players.some((q) => q.alive && q.team === me.team && between(q, p) < 4))
        .sort((a, b) => between(me, a) - between(me, b));
      if (!rival) return false;
      // A flashbang would blind everybody on its own side who can see that place.
      const isSeen = w.players.some((q) => q.alive && q.team === me.team && isClear(w, q, rival));
      const kinds = [FRAG, FIREBOMB, WEAPON.flashbang].filter((kind) => me.ammo[kind] > 0 && !(kind === WEAPON.flashbang && isSeen));
      if (kinds.length === 0) return false;
      this.toss = { kind: kinds[Math.floor(this.random() * kinds.length)], at: { x: rival.x, y: rival.y }, until: w.tick + 70 };
    }
    const { kind, at } = this.toss;
    if (!(me.ammo[kind] > 0)) {
      this.toss = null;
      return false;
    }
    const wanted = angleTo(me, at);
    o.aim = s.aim + Math.max(-this.skill.turn, Math.min(this.skill.turn, turnTo(s.aim, wanted)));
    o.reach = Math.min(THROW_RANGE, between(me, at));
    if (me.weapon !== kind) o.change = GRENADE_SLOT + 3;
    else if (s.wait === 0 && Math.abs(turnTo(o.aim, wanted)) < 0.08) o.fire = !s.firing;
    return true;
  }
}

/** The bots of a round. Those of one side tell each other what they see. */
export function recruit(bots: { slot: number; level: number; team: number }[], seed: number): SoldierBot[] {
  const squads = [TERRORISTS, COUNTER].map((side) => new Squad(bots.filter((bot) => bot.team === side).map(({ slot }) => slot), side, seed));
  return bots.map(({ slot, level, team }) => new SoldierBot(slot, level, seed, squads[team]));
}
