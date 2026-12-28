// The whole simulation. No drawing, no sound, no network: it takes key presses, moves the
// world forward by one tick, and returns what happened.

import {
  AIRSTRIKE_RADIUS,
  BLOCKBUSTER_SPEED,
  BOMB_FUSE,
  BRICK_HP,
  BULLET_SPEED,
  BUY_TICKS,
  SATCHEL_RADIUS,
  CHAIN_DELAY,
  CAGE_FUSE,
  CHAIN_REACTION,
  DEFAULT_ORDER,
  DT,
  EXPLOSION_DAMAGE,
  FATE,
  FATES,
  FLASHBANG_SPEED,
  FORT_HP,
  FORT_RADIUS,
  FORT_WALL,
  GRENADE_FUSE,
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
  SAFE_TICKS,
  STRIKE_LAUNCH_TICKS,
  STRIKE_MISSILE_SPEED,
  TOUCH_DISTANCE,
  TPS,
  VORTEX_TICKS,
  WALK_SPEED,
  WEAPON,
  WEAPONS,
  WHEEL_TICKS,
  blocksBefore,
  needsOwnScreen,
  pickupOf,
} from './constants';
import { MAPS, buildTiles, clearSpawn } from './maps';
import type { LiveRules, Rules } from './modes';
import {
  AMMO,
  AMMO_CHANCE,
  BLAST_RADIUS,
  BURN,
  C4_TICKS,
  FIRE_TICKS,
  FRAG_RADIUS,
  GUNS,
  HALF,
  PAY,
  SMOKE_TICKS,
  TERRORISTS,
  belongings,
  burstTiles,
  buy,
  dress,
  c4Tiles,
  emptyPockets,
  finder,
  fireAt,
  fireTiles,
  flyShots,
  isInstant,
  gather,
  giveBack,
  gridOf,
  gunOnFloor,
  isBurning,
  isCaught,
  isThrown,
  judge,
  keepTrail,
  lineUpSides,
  MOST_LAG,
  newPlant,
  pay,
  reveal,
  settled,
  smokeTiles,
  spotOf,
  stepSoldier,
  takeGun,
  type Outfit,
} from './plant';
import { bombOn, collect, dragBomb, isReady, offered, stepPlayer, strikePosition, takeItem, vortexPull, type Actions } from './player';
import { BIG_MAPS } from './sites';
import { backAfter, canHurt, isAwaited, lineUp, teamsLeft, teamsOnHill, punisherOf } from './teams';
import {
  DX,
  DY,
  FLOOR,
  ShotKind,
  StrikeKind,
  USUAL,
  WALL,
  block,
  brick,
  columnOf,
  fort,
  hpOf,
  inGrid,
  isBlock,
  isBorder,
  isBrick,
  isFort,
  rowOf,
  tileAt,
  type BlastKind,
  type Board,
  type Bomb,
  type Burst,
  type Charge,
  type DeathCause,
  type Ending,
  type GameEvent,
  type Grid,
  type Item,
  type Player,
  type Point,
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
  kind === StrikeKind.Plane ? PLANE_SPEED : isThrown(kind) ? FLASHBANG_SPEED : STRIKE_MISSILE_SPEED;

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
  isWipeout?: boolean;
  online?: boolean;
  ownScreens?: boolean;
  slots?: number;
  /** King of the hill: how many ticks a team has to be there, and after how many somebody is back. */
  hill?: { goal: number; back: number };
  /** Bomb plant mode, on one of the big maps: what every player brings along. */
  outfits?: Outfit[];
  /** The players that nobody plays. */
  bots?: { slot: number }[];
}

export function createWorld(
  map: number,
  { start, ...live }: Rules,
  seats: Seat[],
  seed: number,
  { teams = 0, friendlyFire = false, isWipeout = false, online = false, ownScreens = online, slots = LOADOUT_SIZE, hill, outfits, bots = [] }: GameOptions = {},
): World {
  const isOut = (item: number) => !ownScreens && needsOwnScreen(item);
  const rules = { ...live, start: start.map((amount, item) => (isOut(item) ? 0 : amount)) };
  const teamOf = seats.map((seat, slot) => (teams ? (seat.team ?? 0) : slot));
  const starts = outfits ? lineUpSides(map, teamOf) : lineUp(map, teams, teamOf);
  const w: World = {
    ...(outfits ? gridOf(map) : USUAL),
    tick: 0,
    map,
    rules,
    teams,
    friendlyFire,
    isWipeout,
    online,
    ownScreens,
    slots,
    tiles: new Uint8Array(),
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
    hill: hill ? { ...hill, area: MAPS[map].hill!, there: [], held: Array.from({ length: teams || seats.length }, () => 0) } : null,
    plant: null,
    trail: new Map(),
    winner: null,
    lastDeath: 0,
    nextId: 1,
    rng: seed | 0,
  };
  w.tiles = outfits ? BIG_MAPS[map].tiles.slice() : buildTiles(map, starts, () => nextRandom(w));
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
    order: seat.order ?? DEFAULT_ORDER,
    respawnAt: 0,
    safeUntil: 0,
    soldier: null,
    fate: null,
  }));
  if (outfits) {
    w.players.forEach((p, slot) => dress(p, outfits[slot]));
    w.plant = newPlant(w.players, () => nextRandom(w), bots.map(({ slot }) => slot));
  } else for (const p of w.players) equip(w, p);
  return w;
}

/** What somebody wants in their slots: the bomb, and then as many others as fit, the ones they want most. */
export const loadoutFor = (order: number[], { slots, ownScreens }: Pick<World, 'slots' | 'ownScreens'>) => {
  const isChoice = (weapon: number) => weapon !== WEAPON.bomb && (ownScreens || !needsOwnScreen(weapon));
  return [WEAPON.bomb, ...order.filter(isChoice)].slice(0, slots);
};

/** Gives a player what everybody starts with. A slot stays empty if they have to find its weapon first. */
function equip(w: World, p: Player) {
  const { start } = w.rules;
  p.chosen = loadoutFor(p.order, w);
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
export function crossTiles(board: Board, cx: number, cy: number, range: number, through = false) {
  const { tiles } = board;
  const out = [tileAt(board, cx, cy)];
  for (let d = 1; d <= 4; d++) {
    for (let n = 1; n <= range; n++) {
      const x = cx + DX[d] * n;
      const y = cy + DY[d] * n;
      if (!inGrid(board, x, y)) break;
      const i = tileAt(board, x, y);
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

export function squareTiles(grid: Grid, cx: number, cy: number, radius: number) {
  const out: number[] = [];
  for (let y = Math.max(0, cy - radius); y <= Math.min(grid.height - 1, cy + radius); y++) {
    for (let x = Math.max(0, cx - radius); x <= Math.min(grid.width - 1, cx + radius); x++) out.push(tileAt(grid, x, y));
  }
  return out;
}

/** Every free tile, the closest first: step by step wherever you can walk to from here, and then the rest. */
function freeTiles(board: Board, x: number, y: number) {
  const { tiles, width } = board;
  const found = new Set([tileAt(board, x, y)]);
  for (const i of found) {
    // This loop also goes over everything that is added on the way.
    for (let d = 1; d <= 4; d++) if (tiles[i + DX[d] + DY[d] * width] === FLOOR) found.add(i + DX[d] + DY[d] * width);
  }
  const distance = (i: number) => Math.hypot(columnOf(board, i) - x, rowOf(board, i) - y);
  const rest = [...tiles.keys()].filter((i) => !found.has(i)).sort((a, b) => distance(a) - distance(b));
  return [...found, ...rest].filter((i) => tiles[i] === FLOOR);
}

/** Puts things on the floor, each on a tile of its own. Where something lies already, it goes to the next one,
 *  and nothing gets lost under a bomb. `isFar`: they fly in all directions, too far to pick them up again at once. */
function spread(w: World, { x, y }: Point, things: [kind: number, n: number][], chain?: number, isFar = false): GameEvent[] {
  const taken = new Set([...w.items.map((item) => item.i), ...w.bombs.map((b) => tileAt(w, b.x, b.y)), ...(w.plant?.blocks ?? []).map(({ i }) => i)]);
  let free = freeTiles(w, Math.round(x), Math.round(y)).filter((i) => !taken.has(i));
  if (isFar) {
    const distance = (i: number) => Math.hypot(columnOf(w, i) - x, rowOf(w, i) - y);
    const order = new Map(free.map((i) => [i, nextRandom(w) + (distance(i) < 4 || distance(i) > 9 ? 1 : 0)]));
    free = free.sort((a, b) => order.get(a)! - order.get(b)!);
  }
  return things.map(([kind, n], nth) => {
    const item = { id: w.nextId++, i: free[nth] ?? tileAt(w, x, y), kind, n, chain };
    w.items.push(item);
    return ['item', item.id, item.i, kind, n];
  });
}

/** What somebody has besides what everybody starts with: that would be gone with empty pockets. */
function pocketsOf(w: World, p: Player): [kind: number, n: number][] {
  if (p.soldier) return belongings(p);
  const { start } = w.rules;
  const extra = (n: number, least: number) => (n < INFINITE ? n - Math.max(1, least) : 0);
  const weapons = p.loadout.flatMap((weapon): [number, number][] => (weapon === null || weapon === WEAPON.bomb ? [] : [[weapon, p.ammo[weapon]]]));
  const rest: [number, number][] = [[WEAPON.bomb, extra(p.ammo[WEAPON.bomb], start[WEAPON.bomb])], [ITEM_FLAME, extra(p.flame, start[ITEM_FLAME])]];
  return [...weapons, ...rest].filter(([, n]) => n > 0);
}

/** They lose all of that. */
function turnOut(w: World, p: Player) {
  const lost = pocketsOf(w, p);
  if (p.soldier) emptyPockets(p);
  else {
    for (const [kind, n] of lost) {
      if (kind === ITEM_FLAME) p.flame -= n;
      else p.ammo[kind] = kind === WEAPON.bomb ? p.ammo[kind] - n : 0;
    }
    p.loadout = p.loadout.map((weapon) => (weapon === WEAPON.bomb ? weapon : null));
    p.weapon = WEAPON.bomb;
    p.aiming = false;
  }
  return lost;
}

/** Somebody has let a program click for them. The wheel decides what they get for it, and in this moment it is already
 *  clear what that is. From here on their own steps go on with it, see sufferFate. */
export function punish(w: World, slot: number, wanted?: number): GameEvent[] {
  const p = w.players[slot];
  if (!p?.alive || p.fate || w.winner !== null || w.tick < 0) return [];
  // Whoever has nothing cannot lose it.
  const kinds = [...FATES.keys()].filter((kind) => kind !== FATE.pockets || pocketsOf(w, p).length > 0);
  const kind = wanted ?? kinds[Math.floor(nextRandom(w) * kinds.length)];
  p.fate = { kind, spin: WHEEL_TICKS, left: FATES[kind].ticks };
  return [['fate', slot, kind]];
}

/** Around somebody, and right where they are. */
const NINE = [0, 1, -1].flatMap((dy) => [0, 1, -1].map((dx) => [dx, dy]));

/** What a kamikaze reaches: everything close by, and without an end in all four directions. */
export function kamikazeTiles({ width, height, tiles }: Board, x: number, y: number) {
  const cleared = { width, height, tiles: tiles.slice() };
  const around = squareTiles(cleared, x, y, KAMIKAZE_RADIUS).filter((i) => !isBorder(cleared, columnOf(cleared, i), rowOf(cleared, i)));
  for (const i of around) cleared.tiles[i] = FLOOR; // even solid walls, so what is behind them is reached too
  return { around, all: [...new Set([...crossTiles(cleared, x, y, Infinity, true), ...around])] };
}

/** Runs one tick. `inputs[slot]` holds the key presses to apply for each player. */
export function stepWorld(w: World, inputs: (TickInput[] | undefined)[]): GameEvent[] {
  const events: GameEvent[] = [];
  /** What bricks have to take in this tick, and whose doing it is. */
  const damage = new Map<number, { amount: number; by: number; chain?: number }>();
  /** Who has died in this tick, and in which chain of explosions. */
  const fallen: { p: Player; chain?: number }[] = [];
  const firstNewId = w.nextId;
  w.tick++;

  const setTile = (i: number, tile: number) => {
    if (tile === FLOOR) w.opened.set(i, w.tick);
    if (w.plant) w.plant.blocks = w.plant.blocks.filter((fresh) => fresh.i !== i);
    w.tiles[i] = tile;
    events.push(['tile', i, tile]);
  };

  const putDown = (i: number, kind: number, n: number, chain?: number) => {
    const item = { id: w.nextId++, i, kind, n, chain };
    w.items.push(item);
    events.push(['item', item.id, i, kind, n]);
  };
  /** Somebody has picked something up, or a blast has destroyed it: then `slot` is -1. */
  const takeAway = (item: Item, slot: number) => {
    w.items = w.items.filter((other) => other !== item);
    events.push(['item-', item.id, slot, item.i, item.kind, item.n]);
  };

  const breakBrick = (i: number, by: number, chain?: number) => {
    const p = w.players[by];
    const isEmpty = isBlock(w.tiles[i]); // somebody has put it there
    setTile(i, FLOOR);
    if (!p) return; // the C4 is nobody's
    p.broken++;
    if (w.plant) {
      if (!isEmpty && nextRandom(w) < AMMO_CHANCE) putDown(i, AMMO, 1, chain);
      return;
    }
    if (nextRandom(w) * 100 >= w.rules.drops) return;
    const weights = w.rules.weights.map((weight, kind) => (canDrop(w, p, kind) ? weight : 0));
    let roll = nextRandom(w) * weights.reduce((sum, weight) => sum + weight, 0);
    const found = weights.findIndex((weight) => (roll -= weight) < 0);
    if (found >= 0) putDown(i, found, w.rules.start[found] < INFINITE ? pickupOf(found) : INFINITE, chain);
  };

  /** Removes everything on these tiles, even solid walls, but not the outer ones. */
  const flatten = (tiles: number[], by: number, chain: number) => {
    for (const i of tiles) {
      if (w.tiles[i] === FLOOR || isBorder(w, columnOf(w, i), rowOf(w, i))) continue;
      if (isBrick(w.tiles[i])) breakBrick(i, by, chain);
      else setTile(i, FLOOR);
    }
  };

  const hurt = (tiles: number[], amount: number, by: number, chain?: number) => {
    for (const i of tiles) damage.set(i, { amount: (damage.get(i)?.amount ?? 0) + amount, by, chain });
  };

  /** With one team left the round is decided, and whatever explodes after that does not count. With the C4
   *  there is more to it, see judge. And in King of the hill they all come back. */
  const decided = () => !w.plant && !w.hill && w.players.length > 1 && teamsLeft(w.players) < 2;

  /** `tick` is when they were hit, `all` is everybody who hit them then, and `chain` is that of the explosion. */
  const kill = (p: Player, by: number, cause: DeathCause, { tick = w.tick, all = [by], chain }: { tick?: number; all?: number[]; chain?: number } = {}) => {
    if (!p.alive || w.winner !== null || (tick < p.safeUntil && cause !== 'kamikaze')) return;
    p.alive = false;
    p.aiming = false;
    p.moving = false;
    p.respawnAt = w.tick + (w.hill?.back ?? (w.isWipeout ? backAfter(w.players, p.slot) : RESPAWN_TICKS));
    w.lastDeath = w.tick;
    if (tick > w.lastBlow.tick) w.lastBlow = { tick, deaths: [] };
    if (tick === w.lastBlow.tick) w.lastBlow.deaths.push({ slot: p.slot, by: all });
    events.push(['die', p.slot, by, cause, p.x, p.y]);
    fallen.push({ p, chain });
    const killer = w.plant && w.players[by];
    if (killer && killer !== p) pay(killer, killer.team === p.team ? -PAY.kill : PAY.kill);
  };

  /** Bullets and fire in bomb plant mode take some of somebody's health. In the usual game one bullet is enough. */
  const wound = (p: Player, amount: number, by: number, cause: DeathCause) => {
    const { soldier } = p;
    if (!soldier || !p.alive || w.winner !== null) return;
    soldier.health -= amount;
    reveal(soldier);
    if (soldier.health <= 0) kill(p, by, cause);
    else events.push(['hurt', p.slot, by, p.x, p.y]);
  };

  /** The round is over. */
  const end = (winner: number, how?: Ending) => {
    w.winner = winner;
    events.push(how ? ['end', winner, how] : ['end', winner]);
  };

  /** Everything they still had falls to the floor. */
  const dropAll = (p: Player, chain?: number) => {
    const carried = p.loadout.flatMap((weapon): [number, number][] => (weapon === null ? [] : [[weapon, p.ammo[weapon]]]));
    const all: [number, number][] = [...carried, [ITEM_FLAME, p.flame % INFINITE]];
    events.push(...spread(w, p, p.soldier ? belongings(p) : all.filter(([, n]) => n > 0), chain));
  };

  /** Something that was flying is gone, without an explosion. */
  const fizzle = (x: number, y: number) => events.push(['sfx', 'projectileHit', -1], ['fizzle', x, y]);

  /** Bombs that go off one after the other do not destroy what they have just brought to light: `chain` is the same
   *  for all of them. `burst` is for those that did not lie in the middle of a tile. */
  const blast = (kind: BlastKind, tiles: number[], by: number, chain = w.nextId++, burst?: Burst) => {
    events.push(burst ? ['blast', kind, tiles, by, burst] : ['blast', kind, tiles, by]);
    const set = new Set(tiles);
    const isHit = (at: Point) => isCaught(w, { tiles: set, burst }, at);
    // A carpet bomb does not survive an explosion, not even one of the bombs it has just laid.
    for (const s of w.shots) {
      if (s.kind !== ShotKind.Carpet || s.hp <= 0 || !set.has(tileAt(w, s.x, s.y))) continue;
      s.hp = 0;
      fizzle(s.x, s.y);
    }
    // Nor does anything on the floor, apart from what has fallen out of a block in this very tick.
    for (const item of w.items) {
      if (item.id < firstNewId && item.chain !== chain && isHit({ x: columnOf(w, item.i), y: rowOf(w, item.i) })) takeAway(item, -1);
    }
    if (!decided()) w.hazards.push({ tick: w.tick, tiles: set, burst, by, cause: kind, chain });
    if (kind !== 'air') hurt(tiles, EXPLOSION_DAMAGE, by, chain);
    for (const c of w.charges) if (isHit(c)) Object.assign(c, { fuse: Math.min(c.fuse, CHAIN_DELAY), chain });
    const { bomb, satchel, kamikaze, rocket, airstrike } = CHAIN_REACTION;
    const chains = { bomb, satchel, kamikaze, rocket, air: airstrike, frag: true, c4: true };
    if (!chains[kind]) return;
    for (const b of w.bombs) {
      if (!isHit(b)) continue;
      b.chain = chain;
      if (b.fuse <= CHAIN_DELAY) continue;
      b.fuse = CHAIN_DELAY;
      b.hot = true;
      events.push(['hot', b.id, b.fuse]);
    }
  };

  const addBomb = (x: number, y: number, owner: number, range: number, chain = w.nextId, fuse = BOMB_FUSE) => {
    const bomb: Bomb = { id: w.nextId++, x, y, range, owner, fuse, hot: false, adrift: false, chain };
    w.bombs.push(bomb);
    events.push(['bomb', bomb.id, x, y, owner, bomb.fuse]);
  };

  const launch = (kind: StrikeKind, sx: number, sy: number, ex: number, ey: number, owner: number) => {
    const distance = Math.sqrt((ex - sx) ** 2 + (ey - sy) ** 2);
    const flight = Math.max(1, Math.ceil(distance / (strikeSpeed(kind) * DT) - 1e-6));
    const time = isThrown(kind) ? flight + GRENADE_FUSE : flight;
    const strike: Strike = { id: w.nextId++, kind, sx, sy, ex, ey, owner, t0: w.tick, t1: w.tick + time };
    w.strikes.push(strike);
    events.push(['strike', strike]);
  };

  /** What the wheel has brought somebody, see FATES. It can hurt nobody else. */
  const carryOut = (p: Player, kind: number) => {
    const by = punisherOf(p.slot);
    const at = w.plant ? spotOf(p) : { x: Math.round(p.x), y: Math.round(p.y) };
    const [x, y] = [Math.round(p.x), Math.round(p.y)];
    if (kind === FATE.cage) {
      const chain = w.nextId;
      for (const [dx, dy] of NINE) {
        if (!inGrid(w, x + dx, y + dy) || w.tiles[tileAt(w, x + dx, y + dy)] !== FLOOR || bombOn(w.bombs, x + dx, y + dy)) continue;
        addBomb(at.x + dx, at.y + dy, by, 1, chain, CAGE_FUSE);
      }
      events.push(['sfx', 'placeBomb', by]);
    } else if (kind === FATE.hiccups) {
      if (!bombOn(w.bombs, x, y)) addBomb(at.x, at.y, by, p.flame);
      events.push(['sfx', 'placeBomb', by]);
    } else if (kind === FATE.strike) {
      // It comes from the side where there is more space, and is there in about a second.
      const strike = w.plant ? StrikeKind.Frag : StrikeKind.Plane;
      const far = strikeSpeed(strike) * (w.plant ? 0.6 : 0.9);
      launch(strike, x + (x < w.width / 2 ? far : -far), y, x, y, by);
      events.push(['sfx', w.plant ? 'throw' : 'airstrikeConfirm', by]);
    } else if (kind === FATE.pockets) {
      events.push(...spread(w, p, turnOut(w, p), undefined, true), ['sfx', 'throw', by]);
    }
  };

  /** For what lies exactly where somebody has put it, as everything does in bomb plant mode. */
  const burst = (kind: BlastKind, from: Burst, by: number, chain?: number) => blast(kind, burstTiles(w, from), by, chain, from);

  const explodeBombs = (going: Bomb[]) => {
    if (going.length === 0) return;
    w.bombs = w.bombs.filter((b) => !going.includes(b));
    for (const { id, x, y, range, owner, chain } of going) {
      events.push(['bomb-', id]);
      if (w.plant) {
        burst('bomb', { x, y, reach: range, isCross: true }, owner, chain);
        continue;
      }
      w.opened.set(tileAt(w, x, y), w.tick); // it was in the way until now
      blast('bomb', crossTiles(w, Math.round(x), Math.round(y), range), owner, chain);
    }
  };

  const squareBlast = (kind: BlastKind, x: number, y: number, radius: number, by: number, chain?: number) =>
    blast(kind, squareTiles(w, x, y, radius).filter((i) => w.tiles[i] !== WALL), by, chain);

  const rocketBlast = (x: number, y: number, by: number) => squareBlast('rocket', x, y, w.plant ? BLAST_RADIUS : ROCKET_RADIUS, by);

  const explodeCharges = (going: Charge[]) => {
    w.charges = w.charges.filter((c) => !going.includes(c));
    for (const { id, x, y, owner, chain } of going) {
      events.push(['satchel-', id]);
      if (w.plant) burst('satchel', { x, y, reach: SATCHEL_RADIUS, isCross: false }, owner, chain);
      else squareBlast('satchel', x, y, SATCHEL_RADIUS, owner, chain);
    }
  };

  // --- 1. Bombs whose fuse ran out, satchels that were set off, and players who blow themselves up
  for (const b of w.bombs) b.fuse--;
  for (const c of w.charges) c.fuse--;
  explodeBombs(w.bombs.filter((b) => b.fuse <= 0));
  explodeCharges(w.charges.filter((c) => c.fuse <= 0));
  for (const { slot, x, y } of w.leaps.splice(0)) {
    const p = w.players[slot];
    if (!p.alive || decided()) continue;
    const { around, all } = kamikazeTiles(w, x, y);
    const chain = w.nextId++;
    flatten(around, slot, chain);
    blast('kamikaze', all, slot, chain);
    kill(p, slot, 'kamikaze', { chain });
  }

  // The C4 takes everybody with it who is still close.
  if (w.plant?.end === w.tick && !w.plant.isOver && w.winner === null) {
    w.plant.isOver = true;
    const tiles = c4Tiles(w, w.plant);
    blast('c4', tiles, -1);
    for (const p of w.players) if (tiles.includes(tileAt(w, p.x, p.y))) kill(p, -1, 'c4');
    end(TERRORISTS, 'exploded');
  }

  // --- 2. Strikes that reached their target --------------------------------
  for (const s of w.strikes) {
    if (s.t1 !== w.tick) continue;
    if (s.kind === StrikeKind.Plane) {
      const tiles = squareTiles(w, s.ex, s.ey, AIRSTRIKE_RADIUS);
      flatten(tiles, s.owner, s.id);
      blast('air', tiles, s.owner, s.id);
    } else if (s.kind === StrikeKind.Implosion) {
      const vortex = { id: w.nextId++, x: s.ex, y: s.ey, t0: w.tick, t1: w.tick + VORTEX_TICKS };
      w.vortexes.push(vortex);
      events.push(['vortex', vortex], ['sfx', 'vortexAppear', -1]);
    } else if (s.kind === StrikeKind.Flash) {
      events.push(['flash', s.ex, s.ey, s.owner]);
    } else if (s.kind === StrikeKind.Frag) {
      squareBlast('frag', s.ex, s.ey, FRAG_RADIUS, s.owner);
    } else if (s.kind === StrikeKind.Smoke) {
      const smoke = { id: w.nextId++, x: s.ex, y: s.ey, tiles: smokeTiles(w, s.ex, s.ey), t0: w.tick, t1: w.tick + SMOKE_TICKS };
      w.plant?.smokes.push(smoke);
      events.push(['smoke', smoke]);
    } else if (s.kind === StrikeKind.Fire) {
      const fire = { id: w.nextId++, x: s.ex, y: s.ey, tiles: fireTiles(w, s.ex, s.ey), t0: w.tick, t1: w.tick + FIRE_TICKS, by: s.owner };
      w.plant?.fires.push(fire);
      events.push(['fire', fire]);
    } else {
      events.push(['sfx', 'fortify', -1]);
      const open = FORT_RADIUS - FORT_WALL;
      for (const i of squareTiles(w, s.ex, s.ey, FORT_RADIUS)) {
        const x = columnOf(w, i);
        const y = rowOf(w, i);
        if (Math.abs(x - s.ex) <= open && Math.abs(y - s.ey) <= open) continue;
        if (w.tiles[i] !== WALL && !isBorder(w, x, y)) setTile(i, fort(FORT_HP));
      }
    }
  }

  // --- 3. Projectiles against each other -----------------------------------
  /** Flies through walls and bricks, but anybody can shoot it down. */
  const isMissile = (s: Shot) => s.kind >= ShotKind.Blockbuster;
  /** Whether a shot flies the same way as another one, and is already past it. */
  const isPast = (s: Shot, other: Shot) =>
    s.dir === other.dir && (other.x - s.x) * DX[s.dir] + (other.y - s.y) * DY[s.dir] < 0;

  // In bomb plant mode everything that has been fired flies in its own way, see flyShots.
  const clashing = w.plant ? [] : w.shots.filter((s) => !isMissile(s));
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
  for (const m of w.plant ? [] : w.strikes) {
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
  if (w.plant) {
    flyShots(w, {
      player: (p, s) => {
        const { damage, cause } = GUNS[s.weapon!];
        if (s.kind === ShotKind.Bullet) wound(p, damage, s.owner, cause);
      },
      brick: (i, s) => hurt([i], 1, s.owner),
      bomb: (b) => struck.add(b),
      charge: (c) => struckCharges.add(c),
      grenade: (m, at) => {
        m.t1 = w.tick;
        events.push(['strike-', m.id]);
        fizzle(at.x, at.y);
      },
      rocket: (x, y, owner) => rocketBlast(Math.round(x), Math.round(y), owner),
      ray: (s, from) => events.push(['ray', s.owner, from.x, from.y, s.x, s.y, s.weapon!]),
    });
  }
  for (const s of w.plant ? [] : w.shots) {
    if (s.hp <= 0) continue;
    s.x += DX[s.dir] * shotSpeed(s.kind) * DT;
    s.y += DY[s.dir] * shotSpeed(s.kind) * DT;
    const gx = Math.round(s.x);
    const gy = Math.round(s.y);
    if (!inGrid(w, gx, gy)) {
      s.hp = 0;
      continue;
    }
    const i = tileAt(w, gx, gy);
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
      if (--s.wait > 0 || bombOn(w.bombs, gx, gy) || isBorder(w, gx, gy)) continue;
      s.wait = LAYER_INTERVAL;
      addBomb(gx, gy, s.owner, w.players[s.owner].flame, s.id);
    } else {
      // A missile in the same tile counts before what it has just laid there.
      const missile = w.shots.find((m) => isMissile(m) && m.hp > 0 && tileAt(w, m.x, m.y) === i && !isPast(s, m));
      if (missile) {
        s.hp = missile.hp = 0;
        fizzle(missile.x, missile.y);
        if (s.kind === ShotKind.Rocket) rocketBlast(gx, gy, s.owner);
        continue;
      }
      const bomb = bombOn(w.bombs, gx, gy);
      const charges = tile === FLOOR ? w.charges.filter((c) => tileAt(w, c.x, c.y) === i) : [];
      const victims =
        s.kind === ShotKind.Rocket
          ? touching(s)
          : w.players.filter((p) => p.alive && p.slot !== s.owner && tileAt(w, p.x, p.y) === i && canHurt(w, s.owner, p.slot));
      if (tile === FLOOR && !bomb && charges.length === 0 && victims.length === 0) continue;
      s.hp = 0;
      if (tile === WALL) events.push(['sfx', 'projectileHit', -1]);
      if (bomb) struck.add(bomb);
      for (const c of charges) struckCharges.add(c);
      for (const p of victims) {
        if (!decided()) kill(p, s.owner, s.kind === ShotKind.Bullet ? 'gun' : 'rocket');
      }
      if (s.kind === ShotKind.Rocket) rocketBlast(gx, gy, s.owner);
      else if (isBrick(tile)) hurt([i], 1, s.owner);
    }
  }
  for (const s of w.shots) if (s.hp <= 0 && !isInstant(s.weapon)) events.push(['shot-', s.id]);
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

  // --- 6. Bombs and satchels that were hit directly ------------------------
  explodeBombs([...struck]);
  explodeCharges([...struckCharges]);

  // --- 7. Bricks take the damage -------------------------------------------
  for (const [i, { amount, by, chain }] of damage) {
    const tile = w.tiles[i];
    if (!isBrick(tile)) continue;
    if (hpOf(tile) > amount) setTile(i, tile - amount);
    else breakBrick(i, by, chain);
  }
  if (w.plant) {
    // A block that is not solid yet does not survive an explosion.
    const lost = w.plant.blocks.filter(({ i }) => damage.has(i));
    w.plant.blocks = w.plant.blocks.filter((fresh) => !lost.includes(fresh));
    for (const { i } of lost) events.push(['block', i, -1]);
  }

  // --- 8. Players ----------------------------------------------------------
  const alone = w.players.length === 1;
  for (const p of w.players) {
    if (!p.alive) {
      if (((alone && !w.hill) || isAwaited(w, p.team)) && w.tick >= p.respawnAt) respawn(w, p, setTile, events);
      continue;
    }

    // Blasts are checked when the player's own screen shows them. A guest sees the world a
    // moment late, so checking right away would kill people who had already got clear.
    const checkBlasts = (view: number) => {
      const hits = w.hazards.filter((h) => h.tick > p.seen && h.tick <= view && h.tick >= p.safeUntil && isCaught(w, h, p, HALF) && canHurt(w, h.by, p.slot));
      p.seen = Math.max(p.seen, view);
      const [hit] = hits;
      if (hit) kill(p, hit.by, hit.cause, { tick: hit.tick, all: hits.filter((h) => h.tick === hit.tick).map((h) => h.by), chain: hit.chain });
    };

    /** What this player sees at the moment. */
    let now = w.tick;
    const act: Actions = {
      sfx: (name) => events.push(['sfx', name, p.slot]),
      bomb: (x, y) => addBomb(x, y, p.slot, p.flame),
      shot: (kind, x, y, dir, angle) => {
        const shot: Shot = { id: w.nextId++, kind, x, y, dir, owner: p.slot, hp: kind === ShotKind.Bullet ? 1 : 2, clear: false, wait: LAYER_INTERVAL, hit: [] };
        const free = angle === undefined ? {} : { angle, weapon: p.weapon, lag: Math.max(0, Math.min(MOST_LAG, w.tick - now)) };
        w.shots.push({ ...shot, ...free });
        if (angle !== undefined && isInstant(p.weapon)) return; // there is nothing to see until it has got there
        events.push(angle === undefined ? ['shot', shot.id, kind, x, y, dir, p.slot] : ['shot', shot.id, kind, x, y, dir, p.slot, angle, p.weapon]);
      },
      strike: (kind, sx, sy, ex, ey) => launch(kind, sx, sy, ex, ey, p.slot),
      warp: (x0, y0, x1, y1) => events.push(['warp', p.slot, x0, y0, x1, y1]),
      kamikaze: (x, y) => w.leaps.push({ slot: p.slot, x, y }),
      charge: (x, y) => {
        const charge = { id: w.nextId, x, y, owner: p.slot, fuse: Infinity, chain: w.nextId++ };
        w.charges.push(charge);
        events.push(['satchel', charge.id, x, y, p.slot]);
      },
      detonate: () => {
        for (const c of w.charges) if (c.owner === p.slot) c.fuse = Math.min(c.fuse, 1);
      },
      take: () => {
        const item = p.soldier ? gunOnFloor(w, p) : offered(w, p);
        if (!item) return;
        takeAway(item, p.slot);
        const old = p.soldier ? takeGun(p, item) : takeItem(p, item);
        if (old) putDown(item.i, old.kind, old.n);
      },
      work: (job) => {
        const { plant } = w;
        if (!plant || w.winner !== null) return;
        if (job === 'plant') {
          Object.assign(plant, { carrier: null, ...spotOf(p), end: w.tick + C4_TICKS });
          pay(p, PAY.plant);
          events.push(['planted', p.slot, plant.x, plant.y]);
        } else {
          plant.isOver = true;
          pay(p, PAY.defuse);
          events.push(['defused', p.slot]);
          end(p.team, 'defused');
        }
      },
      punish: (kind) => carryOut(p, kind),
      block: (i) => {
        w.plant?.blocks.push({ i, by: p.slot });
        events.push(['block', i, p.slot]);
      },
    };

    for (const input of inputs[p.slot] ?? []) {
      const view = Math.max(w.tick - MAX_LAG, Math.min(w.tick, input.view));
      now = view;
      checkBlasts(view);
      if (!p.alive) break;
      (w.plant ? stepSoldier : stepPlayer)(w, p, input.btn, view, act);
    }
    if (p.alive && p.seen < w.tick - MAX_LAG) checkBlasts(w.tick - MAX_LAG);
    const fire = w.plant && fireAt(w.plant, tileAt(w, p.x, p.y), w.tick);
    if (fire && isBurning(fire, w.tick) && canHurt(w, fire.by, p.slot)) wound(p, BURN, fire.by, 'fire');
    if (!p.alive) continue;

    for (const item of w.plant ? gather(w, p) : collect(w, p)) takeAway(item, p.slot);
  }

  // In practice they come back at once, and still have everything.
  if (!alone) for (const { p, chain } of fallen) dropAll(p, chain);

  const { plant } = w;
  if (plant) keepTrail(w);
  if (plant) for (const i of settled(w)) setTile(i, block(BRICK_HP));
  if (plant && plant.end === null) {
    const carrier = plant.carrier === null ? undefined : w.players[plant.carrier];
    if (carrier && !carrier.alive && !alone) {
      Object.assign(plant, { carrier: null, ...spotOf(carrier) });
      events.push(['c4', null, plant.x, plant.y]);
    }
    const next = plant.carrier === null ? finder(w) : undefined;
    if (next) {
      plant.carrier = next.slot;
      events.push(['c4', next.slot, next.x, next.y]);
    }
  }

  // --- 9. Forget what nobody can see any more ------------------------------
  const old = w.tick - MAX_LAG - 2;
  w.hazards = w.hazards.filter((h) => h.tick >= old);
  w.strikes = w.strikes.filter((s) => s.t1 >= old);
  w.vortexes = w.vortexes.filter((v) => v.t1 >= old);
  for (const [i, tick] of w.opened) if (tick < old) w.opened.delete(i);
  if (plant) {
    plant.smokes = plant.smokes.filter((s) => s.t1 >= old);
    plant.fires = plant.fires.filter((f) => f.t1 >= old);
  }

  // --- 10. Is it over? -----------------------------------------------------
  if (plant) {
    const verdict = w.winner === null && judge(w, () => lastLaugh(w));
    if (verdict) end(...verdict);
  } else if (w.hill && w.winner === null) {
    const { hill } = w;
    const there = teamsOnHill(hill.area, w.players);
    const [team, ...others] = there;
    const isAlone = team !== undefined && others.length === 0;
    if (isAlone) hill.held[team]++;
    if (there.join() !== hill.there.join()) {
      hill.there = there;
      events.push(['hill', there, hill.held.slice()]);
    }
    // Everybody comes back, unless they have left.
    const teams = new Set(w.players.filter((p) => p.alive || p.respawnAt < Infinity).map((p) => p.team));
    if (isAlone && hill.held[team] >= hill.goal) end(team);
    else if (!alone && teams.size < 2) end([...teams][0] ?? -1);
  } else if (w.winner === null && !alone && teamsLeft(w.players) < 2) {
    const alive = w.players.filter((p) => p.alive);
    // The last ones standing may not have seen the final blast yet: wait for their screens.
    if (alive.every((p) => p.seen >= w.lastDeath)) {
      end(alive[0]?.team ?? lastLaugh(w));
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

/** Where somebody comes back in Team wipeout: right where a teammate is. If there are several, with the one who is
 *  furthest away from the others. */
function besideFriend(w: World, p: Player): Point {
  const alive = w.players.filter((q) => q.alive);
  const distance = (at: Point) => Math.min(...alive.filter((q) => q.team !== p.team).map((q) => Math.hypot(q.x - at.x, q.y - at.y)));
  const friend = alive.filter((q) => q.team === p.team).reduce((best, q) => (distance(q) > distance(best) ? q : best));
  // Usually that is the very same tile. But a vortex can have pulled them into a block.
  const [i = tileAt(w, friend.x, friend.y)] = freeTiles(w, Math.round(friend.x), Math.round(friend.y));
  return { x: columnOf(w, i), y: rowOf(w, i) };
}

/** In practice: back to the start tile, with every weapon topped up. In Team wipeout they start over with what
 *  everybody has at the beginning, and with a teammate. In King of the hill too, but where they have started. */
function respawn(w: World, p: Player, setTile: (i: number, tile: number) => void, events: GameEvent[]) {
  const isJoining = w.isWipeout && w.players.length > 1;
  const [at] = isJoining
    ? [besideFriend(w, p)]
    : w.plant
      ? lineUpSides(w.map, [p.team])
      : w.hill
        ? [lineUp(w.map, w.teams, w.players.map((q) => q.team))[p.slot]]
        : lineUp(w.map, w.teams, [p.team]);
  if (!isJoining) {
    clearSpawn(w, at, (i) => setTile(i, FLOOR));
    for (const b of w.bombs.filter((b) => tileAt(w, b.x, b.y) === tileAt(w, at.x, at.y))) {
      w.bombs.splice(w.bombs.indexOf(b), 1);
      events.push(['bomb-', b.id]);
    }
  }
  p.alive = true;
  p.x = p.tx = at.x;
  p.y = p.ty = at.y;
  p.dir = 2;
  p.fate = null;
  p.seen = w.tick;
  if (p.soldier) p.soldier.health = 100;
  else if (w.players.length > 1) {
    p.safeUntil = w.tick + SAFE_TICKS;
    p.flame = w.rules.start[ITEM_FLAME];
    p.weapon = -1;
    equip(w, p);
  } else for (const weapon of p.loadout) if (weapon !== null) p.ammo[weapon] = Math.max(p.ammo[weapon], w.rules.start[weapon]);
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
  p.order = order;
  if (w.players.length === 1 && loadoutFor(order, w).some((weapon) => !p.chosen.includes(weapon))) return equip(w, p);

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

/** Bomb plant mode: a player buys something, if they can. */
export function buyItem(w: World, slot: number, item: number): GameEvent[] {
  const old: GameEvent[] = [];
  const events = buy(w, slot, item, (p, kind, n) => old.push(...spread(w, p, [[kind, n]])));
  return [...events, ...old];
}

/** And if they do not want it after all, they give it back. */
export const sellItem = giveBack;

/** The host has changed how fast everybody is, or how often blocks drop something. */
export function changeRules(w: World, rules: LiveRules) {
  w.rules = { ...rules, start: w.rules.start };
}

/** Takes a player out of the round, for example because they left. */
export function removePlayer(w: World, slot: number): GameEvent[] {
  const p = w.players[slot];
  if (p) p.respawnAt = Infinity;
  if (!p?.alive || w.winner !== null) return [];
  p.alive = false;
  p.aiming = false;
  w.lastDeath = w.tick;
  return [['die', slot, -1, 'left', p.x, p.y]];
}

export const mapName = (map: number) => MAPS[map].name;
