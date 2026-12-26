// Players without a person. A bot looks at the board like everybody else and presses the same buttons, so the
// usual rules count for everything it does. All of them think on the computer of the host.
//
// First it works out what is going to burn, and when. Then it takes the first of these that makes sense: get out
// of there, shoot at somebody, pick something up, blow up a block, go after somebody. How well it does all that
// depends on its level.

import {
  AIRSTRIKE_RADIUS, BOMB_FUSE, BULLET_SPEED, SATCHEL_RADIUS, CHAIN_DELAY, CHAIN_REACTION, FLASH_TIME, INFINITE, ITEM_FLAME, LAYER_INTERVAL, PLANE_SPEED, ROCKET_RADIUS,
  ROCKET_SPEED, TPS, VORTEX_RADIUS, WEAPON,
} from './constants';
import { crossTiles, kamikazeTiles, squareTiles } from './engine';
import { isFree, isReady, stepLength } from './player';
import { canHurt } from './teams';
import {
  BTN_FIRE, BTN_FREE, BTN_PACE, BTN_SECOND, DX, DY, FLOOR, ShotKind, StrikeKind, WALL, btnLook, btnTile, btnWeapon, columnOf, isBrick, rowOf, tileAt,
  type Dir, type Player, type Point, type World,
} from './types';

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

/** What it is up to. */
interface Goal {
  kind: 'flee' | 'fetch' | 'mine' | 'hunt' | 'wander';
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
  /** When it has noticed each of the things that can hurt it, by their number. */
  private noticed = new Map<number, number>();
  /** Since when somebody has been in front of its gun. */
  private target = { slot: -1, since: 0, last: 0 };
  /** Where everybody was a tick ago. */
  private before: Point[] = [];
  private speeds: Point[] = [];
  /** Around where it has been for a while, since when, and how many blocks it had broken by then. */
  private spot = { x: 0, y: 0, since: 0, broken: 0 };
  private rng: number;

  constructor(
    readonly slot: number,
    level: number,
    seed: number,
  ) {
    this.level = LEVELS[level] ?? LEVELS[1];
    this.rng = (seed * 7919 + slot * 104729 + 1) | 0;
    this.rested = this.level.patience + this.level.breath * (0.5 + 0.5 * this.random());
  }

  private random() {
    this.rng = (this.rng + 0x6d2b79f5) | 0;
    let t = Math.imul(this.rng ^ (this.rng >>> 15), 1 | this.rng);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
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
    if (item !== null) return go('fetch', item);
    if (w.tick - this.spot.since > BORED) {
      this.spot.since = w.tick;
      const elsewhere = reach.order.filter((i) => isQuiet(i) && far(w, i, me) >= 4);
      if (elsewhere.length > 0) return go('wander', elsewhere[Math.floor(this.random() * elsewhere.length)]);
    }

    const hasBomb = me.ammo[WEAPON.bomb] > w.bombs.filter((b) => b.owner === this.slot).length;
    const spots = hasBomb ? this.miningSpots(w, me, reach, isQuiet) : [];
    const prey = this.closest(w, me);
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
  private approach(w: World, me: Player, prey: Player, reach: Reach, isQuiet: (i: number) => boolean) {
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
    const has = (weapon: number) => level.weapons.includes(weapon) && me.loadout.includes(weapon) && isReady(me, weapon);
    const use = (weapon: number, more: number, isBig = false) => {
      const [least, most] = level.pause;
      this.ready = w.tick + (isBig ? TPS : 0) + least + Math.floor(this.random() * (most - least));
      if (isBig) this.rested = w.tick + level.breath * (0.7 + 0.6 * this.random());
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
    const isAtWork = this.goal === null || this.goal.path.length === 0;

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
