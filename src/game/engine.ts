// The whole simulation. No drawing, no sound, no network: it takes key presses, moves the
// world forward by one tick, and returns what happened.

import {
  AIRSTRIKE_RADIUS,
  BLOCKBUSTER_SPEED,
  BOMB_FUSE,
  BRICK_HP,
  BULLET_SPEED,
  BUY_TICKS,
  C4_RADIUS,
  CELLS,
  CHAIN_DELAY,
  CHAIN_REACTION,
  DEFAULT_ORDER,
  DT,
  EXPLOSION_DAMAGE,
  FLASHBANG_SPEED,
  FORT_HP,
  FORT_RADIUS,
  FORT_WALL,
  GRENADE_FUSE,
  GRID_H,
  GRID_W,
  HIT_DISTANCE,
  INFINITE,
  ITEM_FLAME,
  KAMIKAZE_RADIUS,
  LAYER_INTERVAL,
  LAYER_SPEED,
  LOADOUT_SIZE,
  PLANE_SPEED,
  RESPAWN_TICKS,
  ROCKET_RADIUS,
  ROCKET_SPEED,
  STRIKE_LAUNCH_TICKS,
  STRIKE_MISSILE_SPEED,
  TOUCH_DISTANCE,
  TPS,
  VORTEX_TICKS,
  WALK_SPEED,
  WEAPON,
  WEAPONS,
  blocksBefore,
  needsOwnScreen,
  pickupOf,
} from './constants';
import { MAPS, buildTiles, clearSpawn, isBorder } from './maps';
import type { LiveRules, Rules } from './modes';
import { bombOn, collect, dragBomb, isReady, offered, stepPlayer, strikePosition, takeItem, tileAt, vortexPull, type Actions } from './player';
import { canHurt, lineUp, teamsLeft } from './teams';
import {
  DX,
  DY,
  FLOOR,
  ShotKind,
  StrikeKind,
  WALL,
  brick,
  fort,
  hpOf,
  isBrick,
  isFort,
  type BlastKind,
  type Bomb,
  type Charge,
  type DeathCause,
  type GameEvent,
  type Item,
  type Player,
  type Shot,
  type Strike,
  type TickInput,
  type World,
} from './types';

/** How late a guest's screen may run before the host stops waiting for it, in ticks. */
export const MAX_LAG = 30;

export interface Seat {
  name: string;
  team?: number;
  /** All weapons, the ones they want most first. */
  order?: number[];
  freeLook?: boolean;
}

export const strikeSpeed = (kind: StrikeKind) =>
  kind === StrikeKind.Plane ? PLANE_SPEED : kind === StrikeKind.Flash ? FLASHBANG_SPEED : STRIKE_MISSILE_SPEED;

const SHOT_SPEEDS: Record<ShotKind, number> = {
  [ShotKind.Bullet]: BULLET_SPEED,
  [ShotKind.Rocket]: ROCKET_SPEED,
  [ShotKind.Blockbuster]: BLOCKBUSTER_SPEED,
  [ShotKind.BlockLayer]: LAYER_SPEED,
  [ShotKind.Carpet]: LAYER_SPEED,
};
export const shotSpeed = (kind: ShotKind) => SHOT_SPEEDS[kind];

function nextRandom(w: World) {
  // mulberry32: small, fast, and its whole state is one number
  w.rng = (w.rng + 0x6d2b79f5) | 0;
  let t = Math.imul(w.rng ^ (w.rng >>> 15), 1 | w.rng);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export interface GameOptions {
  teams?: number;
  friendlyFire?: boolean;
  online?: boolean;
  ownScreens?: boolean;
  slots?: number;
}

export function createWorld(
  map: number,
  { start, ...live }: Rules,
  seats: Seat[],
  seed: number,
  { teams = 0, friendlyFire = false, online = false, ownScreens = online, slots = LOADOUT_SIZE }: GameOptions = {},
): World {
  const isOut = (item: number) => !ownScreens && needsOwnScreen(item);
  const rules = { ...live, start: start.map((amount, item) => (isOut(item) ? 0 : amount)) };
  const teamOf = seats.map((seat, slot) => (teams ? (seat.team ?? 0) : slot));
  const starts = lineUp(map, teams, teamOf);
  const w: World = {
    tick: 0,
    map,
    rules,
    teams,
    friendlyFire,
    online,
    ownScreens,
    slots,
    tiles: new Uint8Array(CELLS),
    players: [],
    bombs: [],
    charges: [],
    shots: [],
    strikes: [],
    vortexes: [],
    items: [],
    hazards: [],
    leaps: [],
    lastBlow: { tick: 0, deaths: [] },
    opened: new Map(),
    winner: null,
    lastDeath: 0,
    nextId: 1,
    rng: seed | 0,
  };
  w.tiles = buildTiles(map, starts, () => nextRandom(w));
  w.players = seats.map((seat, slot) => ({
    slot,
    team: teamOf[slot],
    name: seat.name,
    color: starts[slot].color,
    alive: true,
    x: starts[slot].x,
    y: starts[slot].y,
    tx: starts[slot].x,
    ty: starts[slot].y,
    moving: false,
    dir: 2,
    freeLook: seat.freeLook ?? false,
    turnWait: 0,
    aiming: false,
    ax: 0,
    ay: 0,
    weapon: -1,
    ammo: [],
    flame: rules.start[ITEM_FLAME],
    loadout: [],
    chosen: [],
    broken: 0,
    seen: 0,
    respawnAt: 0,
  }));
  w.players.forEach((p, slot) => equip(w, p, seats[slot].order ?? DEFAULT_ORDER));
  return w;
}

/** What somebody wants in their slots: the bomb, and then as many others as fit, the ones they want most. */
export const loadoutFor = (order: number[], { slots, ownScreens }: Pick<World, 'slots' | 'ownScreens'>) => {
  const isChoice = (weapon: number) => weapon !== WEAPON.bomb && (ownScreens || !needsOwnScreen(weapon));
  return [WEAPON.bomb, ...order.filter(isChoice)].slice(0, slots);
};

/** Gives a player what everybody starts with. A slot stays empty if they have to find its weapon first. */
function equip(w: World, p: Player, order: number[]) {
  const { start } = w.rules;
  p.chosen = loadoutFor(order, w);
  const ready = p.chosen.filter((weapon) => start[weapon] > 0);
  p.ammo = WEAPONS.map((_, weapon) => (ready.includes(weapon) ? start[weapon] : 0));
  fillSlots(w, p, ready);
}

/** Puts the weapons that a player has into their slots: each into its own place from the buy menu, and
 *  whatever else they have found into those that are left. */
function fillSlots(w: World, p: Player, carried: number[]) {
  const size = Math.min(w.slots, WEAPONS.filter((_, weapon) => w.ownScreens || !needsOwnScreen(weapon)).length);
  p.loadout = Array.from({ length: size }, (_, i) => (carried.includes(p.chosen[i]) ? p.chosen[i] : null));
  for (const weapon of carried) if (!p.loadout.includes(weapon)) p.loadout[p.loadout.lastIndexOf(null)] = weapon;
  if (carried.includes(p.weapon)) return;
  // Bombs, or else the first weapon they can use, or at least have. The kamikaze only if there is nothing
  // else: whoever presses fire without looking should not be dead at once.
  const armed = p.loadout.filter((weapon) => weapon !== null).filter((weapon) => p.ammo[weapon] > 0);
  const harmless = armed.filter((weapon) => weapon !== WEAPON.kamikaze);
  p.weapon = armed.find((weapon) => weapon === WEAPON.bomb) ?? harmless.find((weapon) => isReady(p, weapon)) ?? harmless[0] ?? armed[0] ?? WEAPON.bomb;
  p.aiming = false;
}

/** A tile index for every tile a blast reaches, centre first. Bricks stop it, unless it goes `through`. */
function crossTiles(tiles: Uint8Array, cx: number, cy: number, range: number, through = false) {
  const out = [cy * GRID_W + cx];
  for (let d = 1; d <= 4; d++) {
    for (let n = 1; n <= range; n++) {
      const x = cx + DX[d] * n;
      const y = cy + DY[d] * n;
      if (x < 0 || y < 0 || x >= GRID_W || y >= GRID_H) break;
      const i = y * GRID_W + x;
      if (tiles[i] === WALL) break;
      out.push(i);
      if (isBrick(tiles[i]) && !through) break; // burns the first brick, then stops
    }
  }
  return out;
}

/** Whether blocks drop this at all in such a game: nothing that nobody could use. */
export const isDropped = ({ rules: { start }, slots, ownScreens }: Pick<World, 'rules' | 'slots' | 'ownScreens'>, item: number) =>
  (item === ITEM_FLAME ? start[item] < INFINITE : slots > 1 || item === WEAPON.bomb) && (ownScreens || !needsOwnScreen(item));

/** Whether a block that this player breaks can drop it. Of what never runs out only the weapons that they do
 *  not have. */
const canDrop = (w: World, p: Player, item: number) =>
  isDropped(w, item) && (w.rules.start[item] < INFINITE || !p.loadout.includes(item)) && p.broken > blocksBefore(item);

function squareTiles(cx: number, cy: number, radius: number) {
  const out: number[] = [];
  for (let y = Math.max(0, cy - radius); y <= Math.min(GRID_H - 1, cy + radius); y++) {
    for (let x = Math.max(0, cx - radius); x <= Math.min(GRID_W - 1, cx + radius); x++) out.push(y * GRID_W + x);
  }
  return out;
}

/** Every free tile, the closest first: step by step wherever you can walk to from here, and then the rest. */
function freeTiles(tiles: Uint8Array, x: number, y: number) {
  const found = new Set([y * GRID_W + x]);
  for (const i of found) {
    // This loop also goes over everything that is added on the way.
    for (let d = 1; d <= 4; d++) if (tiles[i + DX[d] + DY[d] * GRID_W] === FLOOR) found.add(i + DX[d] + DY[d] * GRID_W);
  }
  const distance = (i: number) => Math.hypot((i % GRID_W) - x, Math.floor(i / GRID_W) - y);
  const rest = [...tiles.keys()].filter((i) => !found.has(i)).sort((a, b) => distance(a) - distance(b));
  return [...found, ...rest].filter((i) => tiles[i] === FLOOR);
}

/** What a kamikaze reaches: everything close by, and without an end in all four directions. */
export function kamikazeTiles(tiles: Uint8Array, x: number, y: number) {
  const around = squareTiles(x, y, KAMIKAZE_RADIUS).filter((i) => !isBorder(i % GRID_W, Math.floor(i / GRID_W)));
  const cleared = tiles.slice();
  for (const i of around) cleared[i] = FLOOR; // even solid walls, so what is behind them is reached too
  return { around, all: [...new Set([...crossTiles(cleared, x, y, Infinity, true), ...around])] };
}

/** Runs one tick. `inputs[slot]` holds the key presses to apply for each player. */
export function stepWorld(w: World, inputs: (TickInput[] | undefined)[]): GameEvent[] {
  const events: GameEvent[] = [];
  /** What bricks have to take in this tick, and whose doing it is. */
  const damage = new Map<number, { amount: number; by: number }>();
  /** Who has died in this tick. */
  const fallen: Player[] = [];
  const firstNewId = w.nextId;
  w.tick++;

  const setTile = (i: number, tile: number) => {
    if (tile === FLOOR) w.opened.set(i, w.tick);
    w.tiles[i] = tile;
    events.push(['tile', i, tile]);
  };

  const putDown = (i: number, kind: number, n: number) => {
    const item = { id: w.nextId++, i, kind, n };
    w.items.push(item);
    events.push(['item', item.id, i, kind, n]);
  };
  /** Somebody has picked something up, or a blast has destroyed it: then `slot` is -1. */
  const takeAway = (item: Item, slot: number) => {
    w.items = w.items.filter((other) => other !== item);
    events.push(['item-', item.id, slot, item.i, item.kind, item.n]);
  };

  const breakBrick = (i: number, by: number) => {
    const p = w.players[by];
    p.broken++;
    setTile(i, FLOOR);
    if (nextRandom(w) * 100 >= w.rules.drops) return;
    const weights = w.rules.weights.map((weight, kind) => (canDrop(w, p, kind) ? weight : 0));
    let roll = nextRandom(w) * weights.reduce((sum, weight) => sum + weight, 0);
    const found = weights.findIndex((weight) => (roll -= weight) < 0);
    if (found >= 0) putDown(i, found, w.rules.start[found] < INFINITE ? pickupOf(found) : INFINITE);
  };

  /** Removes everything on these tiles, even solid walls, but not the outer ones. */
  const flatten = (tiles: number[], by: number) => {
    for (const i of tiles) {
      if (w.tiles[i] === FLOOR || isBorder(i % GRID_W, Math.floor(i / GRID_W))) continue;
      if (isBrick(w.tiles[i])) breakBrick(i, by);
      else setTile(i, FLOOR);
    }
  };

  const hurt = (tiles: number[], amount: number, by: number) => {
    for (const i of tiles) damage.set(i, { amount: (damage.get(i)?.amount ?? 0) + amount, by });
  };

  /** With one team left the round is decided, and whatever explodes after that does not count. */
  const decided = () => w.players.length > 1 && teamsLeft(w.players) < 2;

  /** `tick` is when they were hit, and `all` is everybody who hit them then. */
  const kill = (p: Player, by: number, cause: DeathCause, tick = w.tick, all = [by]) => {
    if (!p.alive || w.winner !== null) return;
    p.alive = false;
    p.aiming = false;
    p.moving = false;
    p.respawnAt = w.tick + RESPAWN_TICKS;
    w.lastDeath = w.tick;
    if (tick > w.lastBlow.tick) w.lastBlow = { tick, deaths: [] };
    if (tick === w.lastBlow.tick) w.lastBlow.deaths.push({ slot: p.slot, by: all });
    events.push(['die', p.slot, by, cause, p.x, p.y]);
    fallen.push(p);
  };

  /** Everything they still had falls to the floor, each thing on a tile of its own. Where something lies
   *  already, it goes to the next one, and nothing gets lost under a bomb. */
  const dropAll = (p: Player) => {
    const taken = new Set([...w.items.map((item) => item.i), ...w.bombs.map((b) => tileAt(b.x, b.y))]);
    const free = freeTiles(w.tiles, Math.round(p.x), Math.round(p.y)).filter((i) => !taken.has(i));
    const things = [...p.loadout.flatMap((weapon) => (weapon === null ? [] : [[weapon, p.ammo[weapon]]])), [ITEM_FLAME, p.flame % INFINITE]];
    things.filter(([, n]) => n > 0).forEach(([kind, n], nth) => putDown(free[nth] ?? tileAt(p.x, p.y), kind, n));
  };

  /** Something that was flying is gone, without an explosion. */
  const fizzle = (x: number, y: number) => events.push(['sfx', 'projectileHit', -1], ['fizzle', x, y]);

  const blast = (kind: BlastKind, tiles: number[], by: number) => {
    events.push(['blast', kind, tiles, by]);
    const set = new Set(tiles);
    // A carpet bomb does not survive an explosion, not even one of the bombs it has just laid.
    for (const s of w.shots) {
      if (s.kind !== ShotKind.Carpet || s.hp <= 0 || !set.has(tileAt(s.x, s.y))) continue;
      s.hp = 0;
      fizzle(s.x, s.y);
    }
    // Nor does anything on the floor, apart from what has fallen out of a block in this very tick.
    for (const item of w.items) if (item.id < firstNewId && set.has(item.i)) takeAway(item, -1);
    if (!decided()) w.hazards.push({ tick: w.tick, tiles: set, by, cause: kind });
    if (kind !== 'air') hurt(tiles, EXPLOSION_DAMAGE, by);
    for (const c of w.charges) if (set.has(tileAt(c.x, c.y))) c.fuse = Math.min(c.fuse, CHAIN_DELAY);
    const { bomb, c4, kamikaze, rocket, airstrike } = CHAIN_REACTION;
    const chains = { bomb, c4, kamikaze, rocket, air: airstrike };
    if (!chains[kind]) return;
    for (const b of w.bombs) {
      if (b.fuse <= CHAIN_DELAY || !set.has(tileAt(b.x, b.y))) continue;
      b.fuse = CHAIN_DELAY;
      b.hot = true;
      events.push(['hot', b.id, b.fuse]);
    }
  };

  const addBomb = (x: number, y: number, owner: number, range: number) => {
    const bomb: Bomb = { id: w.nextId++, x, y, range, owner, fuse: BOMB_FUSE, hot: false, adrift: false };
    w.bombs.push(bomb);
    events.push(['bomb', bomb.id, x, y, owner, bomb.fuse]);
  };

  const explodeBombs = (going: Bomb[]) => {
    if (going.length === 0) return;
    w.bombs = w.bombs.filter((b) => !going.includes(b));
    for (const b of going) {
      w.opened.set(tileAt(b.x, b.y), w.tick);
      events.push(['bomb-', b.id]);
      blast('bomb', crossTiles(w.tiles, Math.round(b.x), Math.round(b.y), b.range), b.owner);
    }
  };

  const squareBlast = (kind: BlastKind, x: number, y: number, radius: number, by: number) =>
    blast(kind, squareTiles(x, y, radius).filter((i) => w.tiles[i] !== WALL), by);

  const rocketBlast = (x: number, y: number, by: number) => squareBlast('rocket', x, y, ROCKET_RADIUS, by);

  const explodeCharges = (going: Charge[]) => {
    w.charges = w.charges.filter((c) => !going.includes(c));
    for (const c of going) {
      events.push(['c4-', c.id]);
      squareBlast('c4', c.x, c.y, C4_RADIUS, c.owner);
    }
  };

  // --- 1. Bombs whose fuse ran out, C4 that was set off, and players who blow themselves up
  for (const b of w.bombs) b.fuse--;
  for (const c of w.charges) c.fuse--;
  explodeBombs(w.bombs.filter((b) => b.fuse <= 0));
  explodeCharges(w.charges.filter((c) => c.fuse <= 0));
  for (const { slot, x, y } of w.leaps.splice(0)) {
    const p = w.players[slot];
    if (!p.alive || decided()) continue;
    const { around, all } = kamikazeTiles(w.tiles, x, y);
    flatten(around, slot);
    blast('kamikaze', all, slot);
    kill(p, slot, 'kamikaze');
  }

  // --- 2. Strikes that reached their target --------------------------------
  for (const s of w.strikes) {
    if (s.t1 !== w.tick) continue;
    if (s.kind === StrikeKind.Plane) {
      const tiles = squareTiles(s.ex, s.ey, AIRSTRIKE_RADIUS);
      flatten(tiles, s.owner);
      blast('air', tiles, s.owner);
    } else if (s.kind === StrikeKind.Implosion) {
      const vortex = { id: w.nextId++, x: s.ex, y: s.ey, t0: w.tick, t1: w.tick + VORTEX_TICKS };
      w.vortexes.push(vortex);
      events.push(['vortex', vortex], ['sfx', 'vortexAppear', -1]);
    } else if (s.kind === StrikeKind.Flash) {
      events.push(['flash', s.ex, s.ey, s.owner]);
    } else {
      events.push(['sfx', 'fortify', -1]);
      const open = FORT_RADIUS - FORT_WALL;
      for (const i of squareTiles(s.ex, s.ey, FORT_RADIUS)) {
        const x = i % GRID_W;
        const y = Math.floor(i / GRID_W);
        if (Math.abs(x - s.ex) <= open && Math.abs(y - s.ey) <= open) continue;
        if (w.tiles[i] !== WALL && !isBorder(x, y)) setTile(i, fort(FORT_HP));
      }
    }
  }

  // --- 3. Projectiles against each other -----------------------------------
  /** Flies through walls and bricks, but anybody can shoot it down. */
  const isMissile = (s: Shot) => s.kind >= ShotKind.Blockbuster;
  /** Whether a shot flies the same way as another one, and is already past it. */
  const isPast = (s: Shot, other: Shot) =>
    s.dir === other.dir && (other.x - s.x) * DX[s.dir] + (other.y - s.y) * DY[s.dir] < 0;

  const clashing = w.shots.filter((s) => !isMissile(s));
  for (let a = 0; a < clashing.length; a++) {
    for (let b = a + 1; b < clashing.length; b++) {
      const p = clashing[a];
      const q = clashing[b];
      if (p.hp <= 0 || q.hp <= 0) continue;
      // Shots of the same kind that you fire in a row never collide, so you can fire on the run.
      if (p.kind === q.kind && p.owner === q.owner && p.dir === q.dir) continue;
      const dx = p.x - q.x;
      const dy = p.y - q.y;
      if (dx * dx + dy * dy >= HIT_DISTANCE * HIT_DISTANCE) continue;
      if (p.kind === q.kind) p.hp = q.hp = 0;
      else {
        const [rocket, bullet] = p.kind === ShotKind.Rocket ? [p, q] : [q, p];
        if (isPast(bullet, rocket)) continue;
        bullet.hp = 0;
        // Head-on, a rocket survives the first bullet. A bullet from behind sets it off at once,
        // and so does any bullet of whoever fired the rocket.
        rocket.hp -= bullet.dir === rocket.dir || bullet.owner === rocket.owner ? rocket.hp : 1;
      }
      const burst = [p, q].find((s) => s.kind === ShotKind.Rocket && s.hp <= 0);
      if (burst) rocketBlast(Math.round((p.x + q.x) / 2), Math.round((p.y + q.y) / 2), burst.owner);
    }
  }
  // Missiles on their way to a target can be shot down too, once they are off. Planes fly too high.
  for (const m of w.strikes) {
    if (m.kind === StrikeKind.Plane || m.t1 <= w.tick || w.tick < m.t0 + STRIKE_LAUNCH_TICKS) continue;
    const at = strikePosition(m, w.tick - 1, strikeSpeed(m.kind));
    const hit = w.shots.find((s) => s.hp > 0 && !isMissile(s) && (s.x - at.x) ** 2 + (s.y - at.y) ** 2 < HIT_DISTANCE ** 2);
    if (!hit) continue;
    hit.hp = 0;
    m.t1 = w.tick; // it ends here, without doing anything
    events.push(['strike-', m.id]);
    fizzle(at.x, at.y);
    if (hit.kind === ShotKind.Rocket) rocketBlast(Math.round(at.x), Math.round(at.y), hit.owner);
  }

  // --- 4. Projectiles move and hit things ----------------------------------
  const struck = new Set<Bomb>();
  const struckCharges = new Set<Charge>();
  /** Players a rocket or carpet bomb runs into. It flies past those it cannot hurt, and touches its
   *  own shooter only once it got away from them. */
  const touching = (s: Shot) => {
    const isTouched = (p: Player) => Math.abs(p.x - s.x) < TOUCH_DISTANCE && Math.abs(p.y - s.y) < TOUCH_DISTANCE;
    const shooter = w.players[s.owner];
    s.clear ||= !isTouched(shooter);
    // Running after your own shot is safe. Getting in its way is not.
    const inTheWay = s.clear && (shooter.x - s.x) * DX[s.dir] + (shooter.y - s.y) * DY[s.dir] > 0;
    return w.players.filter((p) => p.alive && isTouched(p) && (p === shooter ? inTheWay : canHurt(w, s.owner, p.slot)));
  };
  for (const s of w.shots) {
    if (s.hp <= 0) continue;
    s.x += DX[s.dir] * shotSpeed(s.kind) * DT;
    s.y += DY[s.dir] * shotSpeed(s.kind) * DT;
    const gx = Math.round(s.x);
    const gy = Math.round(s.y);
    if (gx < 0 || gy < 0 || gx >= GRID_W || gy >= GRID_H) {
      s.hp = 0;
      continue;
    }
    const i = gy * GRID_W + gx;
    const tile = w.tiles[i];

    if (s.kind === ShotKind.Blockbuster) {
      if (!isBrick(tile) || s.hit.includes(i)) continue;
      s.hit.push(i);
      hurt([i], isFort(tile) ? FORT_HP / 2 : hpOf(tile), s.owner);
    } else if (s.kind === ShotKind.BlockLayer) {
      if (--s.wait > 0 || tile !== FLOOR) continue;
      s.wait = LAYER_INTERVAL;
      setTile(i, brick(BRICK_HP));
      events.push(['sfx', 'blockPlace', -1]);
    } else if (s.kind === ShotKind.Carpet) {
      if (touching(s).length > 0) {
        s.hp = 0;
        fizzle(s.x, s.y);
        continue;
      }
      if (--s.wait > 0 || bombOn(w.bombs, gx, gy)) continue;
      s.wait = LAYER_INTERVAL;
      addBomb(gx, gy, s.owner, w.players[s.owner].flame);
    } else {
      // A missile in the same tile counts before what it has just laid there.
      const missile = w.shots.find((m) => isMissile(m) && m.hp > 0 && tileAt(m.x, m.y) === i && !isPast(s, m));
      if (missile) {
        s.hp = missile.hp = 0;
        fizzle(missile.x, missile.y);
        if (s.kind === ShotKind.Rocket) rocketBlast(gx, gy, s.owner);
        continue;
      }
      const bomb = bombOn(w.bombs, gx, gy);
      const charges = tile === FLOOR ? w.charges.filter((c) => tileAt(c.x, c.y) === i) : [];
      const victims =
        s.kind === ShotKind.Rocket
          ? touching(s)
          : w.players.filter((p) => p.alive && p.slot !== s.owner && tileAt(p.x, p.y) === i && canHurt(w, s.owner, p.slot));
      if (tile === FLOOR && !bomb && charges.length === 0 && victims.length === 0) continue;
      s.hp = 0;
      if (tile === WALL) events.push(['sfx', 'projectileHit', -1]);
      if (bomb) struck.add(bomb);
      for (const c of charges) struckCharges.add(c);
      for (const p of victims) if (!decided()) kill(p, s.owner, s.kind === ShotKind.Bullet ? 'gun' : 'rocket');
      if (s.kind === ShotKind.Rocket) rocketBlast(gx, gy, s.owner);
      else if (isBrick(tile)) hurt([i], 1, s.owner);
    }
  }
  for (const s of w.shots) if (s.hp <= 0) events.push(['shot-', s.id]);
  w.shots = w.shots.filter((s) => s.hp > 0);

  // --- 5. Bombs drift: dragged by vortexes, or sliding back onto the grid --
  for (const b of w.bombs) {
    const pull = vortexPull(w, b.x, b.y, w.tick);
    if (pull) {
      dragBomb(w, b, pull);
      b.adrift = true;
    } else if (b.adrift) {
      const dx = Math.round(b.x) - b.x;
      const dy = Math.round(b.y) - b.y;
      const distance = Math.sqrt(dx * dx + dy * dy);
      const step = (WALK_SPEED / 2) * DT;
      if (distance <= step) {
        b.x = Math.round(b.x);
        b.y = Math.round(b.y);
        b.adrift = false;
        events.push(['rest', b.id, b.x, b.y]);
      } else {
        b.x += (dx / distance) * step;
        b.y += (dy / distance) * step;
      }
    }
  }

  // --- 6. Bombs and C4 that were hit directly ------------------------------
  explodeBombs([...struck]);
  explodeCharges([...struckCharges]);

  // --- 7. Bricks take the damage -------------------------------------------
  for (const [i, { amount, by }] of damage) {
    const tile = w.tiles[i];
    if (!isBrick(tile)) continue;
    const hp = hpOf(tile) - amount;
    if (hp > 0) setTile(i, isFort(tile) ? fort(hp) : brick(hp));
    else breakBrick(i, by);
  }

  // --- 8. Players ----------------------------------------------------------
  const alone = w.players.length === 1;
  for (const p of w.players) {
    if (!p.alive) {
      if (alone && w.tick >= p.respawnAt) respawn(w, p, setTile, events);
      continue;
    }

    // Blasts are checked when the player's own screen shows them. A guest sees the world a
    // moment late, so checking right away would kill people who had already got clear.
    const checkBlasts = (view: number) => {
      const here = tileAt(p.x, p.y);
      const hits = w.hazards.filter((h) => h.tick > p.seen && h.tick <= view && h.tiles.has(here) && canHurt(w, h.by, p.slot));
      p.seen = Math.max(p.seen, view);
      const [hit] = hits;
      if (hit) kill(p, hit.by, hit.cause, hit.tick, hits.filter((h) => h.tick === hit.tick).map((h) => h.by));
    };

    const act: Actions = {
      sfx: (name) => events.push(['sfx', name, p.slot]),
      bomb: (x, y) => addBomb(x, y, p.slot, p.flame),
      shot: (kind, x, y, dir) => {
        const id = w.nextId++;
        w.shots.push({ id, kind, x, y, dir, owner: p.slot, hp: kind === ShotKind.Bullet ? 1 : 2, clear: false, wait: LAYER_INTERVAL, hit: [] });
        events.push(['shot', id, kind, x, y, dir, p.slot]);
      },
      strike: (kind, sx, sy, ex, ey) => {
        const distance = Math.sqrt((ex - sx) ** 2 + (ey - sy) ** 2);
        const flight = Math.max(1, Math.ceil(distance / (strikeSpeed(kind) * DT) - 1e-6));
        const time = kind === StrikeKind.Flash ? GRENADE_FUSE : flight; // which is longer than any throw takes
        const strike: Strike = { id: w.nextId++, kind, sx, sy, ex, ey, owner: p.slot, t0: w.tick, t1: w.tick + time };
        w.strikes.push(strike);
        events.push(['strike', strike]);
      },
      warp: (x0, y0, x1, y1) => events.push(['warp', p.slot, x0, y0, x1, y1]),
      kamikaze: (x, y) => w.leaps.push({ slot: p.slot, x, y }),
      charge: (x, y) => {
        const charge = { id: w.nextId++, x, y, owner: p.slot, fuse: Infinity };
        w.charges.push(charge);
        events.push(['c4', charge.id, x, y, p.slot]);
      },
      detonate: () => {
        for (const c of w.charges) if (c.owner === p.slot) c.fuse = Math.min(c.fuse, 1);
      },
      take: () => {
        const item = offered(p, w.items);
        if (!item) return;
        takeAway(item, p.slot);
        const old = takeItem(p, item);
        if (old) putDown(item.i, old.kind, old.n);
      },
    };

    for (const input of inputs[p.slot] ?? []) {
      const view = Math.max(w.tick - MAX_LAG, Math.min(w.tick, input.view));
      checkBlasts(view);
      if (!p.alive) break;
      stepPlayer(w, p, input.btn, view, act);
    }
    if (p.alive && p.seen < w.tick - MAX_LAG) checkBlasts(w.tick - MAX_LAG);
    if (!p.alive) continue;

    for (const item of collect(p, w.items)) takeAway(item, p.slot);
  }

  // In practice they come back at once, and still have everything.
  if (!alone) for (const p of fallen) dropAll(p);

  // --- 9. Forget what nobody can see any more ------------------------------
  const old = w.tick - MAX_LAG - 2;
  w.hazards = w.hazards.filter((h) => h.tick >= old);
  w.strikes = w.strikes.filter((s) => s.t1 >= old);
  w.vortexes = w.vortexes.filter((v) => v.t1 >= old);
  for (const [i, tick] of w.opened) if (tick < old) w.opened.delete(i);

  // --- 10. Is it over? -----------------------------------------------------
  if (w.winner === null && !alone && teamsLeft(w.players) < 2) {
    const alive = w.players.filter((p) => p.alive);
    // The last ones standing may not have seen the final blast yet: wait for their screens.
    if (alive.every((p) => p.seen >= w.lastDeath)) {
      w.winner = alive[0]?.team ?? lastLaugh(w);
      events.push(['end', w.winner]);
    }
  }
  return events;
}

/** Nobody is left. The team that wins is that of whoever has blown up themselves and with them everybody else
 *  who was still there, whatever they did it with. If more than one team has done that, it is a draw: -1. */
function lastLaugh({ players, lastBlow: { deaths } }: World) {
  const winners = deaths.filter(({ slot }) => deaths.every(({ by }) => by.includes(slot))).map(({ slot }) => players[slot].team);
  return new Set(winners).size === 1 ? winners[0] : -1;
}

/** Practice mode: back to the start tile, with every weapon topped up. */
function respawn(w: World, p: Player, setTile: (i: number, tile: number) => void, events: GameEvent[]) {
  const [at] = lineUp(w.map, w.teams, [p.team]);
  clearSpawn(w.tiles, at, (i) => setTile(i, FLOOR));
  for (const b of w.bombs.filter((b) => tileAt(b.x, b.y) === tileAt(at.x, at.y))) {
    w.bombs.splice(w.bombs.indexOf(b), 1);
    events.push(['bomb-', b.id]);
  }
  p.alive = true;
  p.x = p.tx = at.x;
  p.y = p.ty = at.y;
  p.dir = 2;
  p.seen = w.tick;
  for (const weapon of p.loadout) if (weapon !== null) p.ammo[weapon] = Math.max(p.ammo[weapon], w.rules.start[weapon]);
  events.push(['spawn', p.slot, at.x, at.y]);
}

/** Seconds of buy time left. It only ends in online games. */
export const buyTime = (online: boolean, tick: number) => (online ? Math.max(0, (BUY_TICKS - tick) / TPS) : Infinity);

/**
 * Gives a player another loadout in the middle of a round, if there is still buy time. Each weapon they
 * do not want any more is traded in for a new one, which they get as much of as everybody starts with.
 * What they have already used or put down cannot be traded. Another order is always fine.
 */
export function changeLoadout(w: World, slot: number, order: number[]) {
  const p = w.players[slot];
  if (!p) return;
  if (w.players.length === 1 && loadoutFor(order, w).some((weapon) => !p.chosen.includes(weapon))) return equip(w, p, order);

  const { start } = w.rules;
  let chosen = loadoutFor(order, w);
  const added = chosen.filter((weapon) => !p.chosen.includes(weapon));
  const carried = new Set(p.loadout.filter((weapon) => weapon !== null));
  const hasSpace = () => [...carried].filter((weapon) => weapon !== WEAPON.bomb).length < p.loadout.length - 1;
  p.chosen
    .filter((old) => !chosen.includes(old))
    .forEach((old, i) => {
      const isThere = carried.has(old) && p.ammo[old] >= start[old];
      const isEmpty = !carried.has(old) && start[old] === 0 && hasSpace();
      if (buyTime(w.online, w.tick) === 0 || !(isThere || isEmpty)) {
        chosen = chosen.map((weapon) => (weapon === added[i] ? old : weapon));
        return;
      }
      carried.delete(old);
      p.ammo[old] = 0;
      if (start[added[i]] === 0) return;
      carried.add(added[i]);
      p.ammo[added[i]] += start[added[i]];
    });
  p.chosen = chosen;
  fillSlots(w, p, [...carried]);
}

/** The host has changed how fast everybody is, or how often blocks drop something. */
export function changeRules(w: World, rules: LiveRules) {
  w.rules = { ...rules, start: w.rules.start };
}

/** Takes a player out of the round, for example because they left. */
export function removePlayer(w: World, slot: number): GameEvent[] {
  const p = w.players[slot];
  if (!p?.alive || w.winner !== null) return [];
  p.alive = false;
  p.aiming = false;
  w.lastDeath = w.tick;
  return [['die', slot, -1, 'left', p.x, p.y]];
}

export const mapName = (map: number) => MAPS[map].name;
