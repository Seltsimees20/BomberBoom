// The whole simulation. No drawing, no sound, no network: it takes key presses, moves the
// world forward by one tick, and returns what happened.

import {
  AIRSTRIKE_RADIUS,
  BOMB_FUSE,
  BRICK_HP,
  BULLET_SPEED,
  CELLS,
  CHAIN_DELAY,
  CHAIN_REACTION,
  DEFAULT_ORDER,
  DT,
  EXPLOSION_DAMAGE,
  FORT_HP,
  FORT_RADIUS,
  FORT_WALL,
  GRID_H,
  GRID_W,
  HIT_DISTANCE,
  INFINITE,
  ITEM_CHANCE,
  ITEM_FLAME,
  ITEM_WEIGHTS,
  LAYER_INTERVAL,
  LAYER_SPEED,
  PLANE_SPEED,
  PLAYER_COLORS,
  RESPAWN_TICKS,
  ROCKET_RADIUS,
  ROCKET_SPEED,
  STRIKE_MISSILE_SPEED,
  VORTEX_TICKS,
  WALK_SPEED,
  WEAPON,
  WEAPONS,
} from './constants';
import { MAPS, buildTiles, clearSpawn, isBorder, spawnsFor } from './maps';
import { bombOn, dragBomb, stepPlayer, tileAt, vortexPull, type Actions } from './player';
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
  type DeathCause,
  type GameEvent,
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
  order?: number[];
}

export const strikeSpeed = (kind: StrikeKind) => (kind === StrikeKind.Plane ? PLANE_SPEED : STRIKE_MISSILE_SPEED);

export const shotSpeed = (kind: ShotKind) =>
  kind === ShotKind.Bullet ? BULLET_SPEED : kind >= ShotKind.BlockLayer ? LAYER_SPEED : ROCKET_SPEED;

function nextRandom(w: World) {
  // mulberry32: small, fast, and its whole state is one number
  w.rng = (w.rng + 0x6d2b79f5) | 0;
  let t = Math.imul(w.rng ^ (w.rng >>> 15), 1 | w.rng);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export function createWorld(map: number, infinite: boolean, seats: Seat[], seed: number): World {
  const w: World = {
    tick: 0,
    map,
    infinite,
    tiles: new Uint8Array(CELLS),
    players: [],
    bombs: [],
    shots: [],
    strikes: [],
    vortexes: [],
    items: [],
    hazards: [],
    opened: new Map(),
    winner: null,
    lastDeath: 0,
    nextId: 1,
    rng: seed | 0,
  };
  w.tiles = buildTiles(map, seats.length, () => nextRandom(w));
  const spawns = spawnsFor(map);
  w.players = seats.map((seat, slot) => ({
    slot,
    name: seat.name,
    color: PLAYER_COLORS[slot],
    alive: true,
    x: spawns[slot].x,
    y: spawns[slot].y,
    tx: spawns[slot].x,
    ty: spawns[slot].y,
    moving: false,
    dir: 2,
    turnWait: 0,
    aiming: false,
    ax: 0,
    ay: 0,
    aimWait: 0,
    weapon: WEAPON.bomb,
    // Bombs always start at one, even with infinite ammo.
    ammo: WEAPONS.map((weapon, i) => (infinite && i !== WEAPON.bomb ? INFINITE : weapon.start)),
    flame: infinite ? INFINITE : 1,
    order: seat.order ?? DEFAULT_ORDER,
    seen: 0,
    respawnAt: 0,
  }));
  return w;
}

/** A tile index for every tile a blast reaches, centre first. */
function crossTiles(w: World, cx: number, cy: number, range: number) {
  const out = [cy * GRID_W + cx];
  for (let d = 1; d <= 4; d++) {
    for (let n = 1; n <= range; n++) {
      const x = cx + DX[d] * n;
      const y = cy + DY[d] * n;
      if (x < 0 || y < 0 || x >= GRID_W || y >= GRID_H) break;
      const i = y * GRID_W + x;
      if (w.tiles[i] === WALL) break;
      out.push(i);
      if (isBrick(w.tiles[i])) break; // burns the first brick, then stops
    }
  }
  return out;
}

function squareTiles(cx: number, cy: number, radius: number) {
  const out: number[] = [];
  for (let y = Math.max(0, cy - radius); y <= Math.min(GRID_H - 1, cy + radius); y++) {
    for (let x = Math.max(0, cx - radius); x <= Math.min(GRID_W - 1, cx + radius); x++) out.push(y * GRID_W + x);
  }
  return out;
}

/** Runs one tick. `inputs[slot]` holds the key presses to apply for each player. */
export function stepWorld(w: World, inputs: (TickInput[] | undefined)[]): GameEvent[] {
  const events: GameEvent[] = [];
  const damage = new Map<number, number>();
  w.tick++;

  const setTile = (i: number, tile: number) => {
    if (tile === FLOOR) w.opened.set(i, w.tick);
    w.tiles[i] = tile;
    events.push(['tile', i, tile]);
  };

  const breakBrick = (i: number) => {
    setTile(i, FLOOR);
    if (nextRandom(w) >= ITEM_CHANCE) return;
    let roll = nextRandom(w) * ITEM_WEIGHTS.reduce((sum, [, weight]) => sum + weight, 0);
    const kind = ITEM_WEIGHTS.find(([, weight]) => (roll -= weight) < 0)?.[0] ?? WEAPON.bomb;
    // With infinite ammo only extra bombs do anything, so nothing else drops.
    if (w.infinite && kind !== WEAPON.bomb) return;
    const id = w.nextId++;
    w.items.push({ id, i, kind });
    events.push(['item', id, i, kind]);
  };

  const hurt = (tiles: number[], amount: number) => {
    for (const i of tiles) damage.set(i, (damage.get(i) ?? 0) + amount);
  };

  /** With one player left the round is decided, and whatever explodes after that does not count. */
  const decided = () => w.players.length > 1 && w.players.filter((p) => p.alive).length < 2;

  const kill = (p: Player, by: number, cause: DeathCause) => {
    if (!p.alive || w.winner !== null) return;
    p.alive = false;
    p.aiming = false;
    p.moving = false;
    p.respawnAt = w.tick + RESPAWN_TICKS;
    w.lastDeath = w.tick;
    events.push(['die', p.slot, by, cause, p.x, p.y]);
  };

  const blast = (kind: BlastKind, tiles: number[], by: number) => {
    events.push(['blast', kind, tiles, by]);
    const set = new Set(tiles);
    if (!decided()) w.hazards.push({ tick: w.tick, tiles: set, by, cause: kind });
    if (kind !== 'air') hurt(tiles, EXPLOSION_DAMAGE);
    const chains = { bomb: CHAIN_REACTION.bomb, rocket: CHAIN_REACTION.rocket, air: CHAIN_REACTION.airstrike };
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
      blast('bomb', crossTiles(w, Math.round(b.x), Math.round(b.y), b.range), b.owner);
    }
  };

  const rocketBlast = (x: number, y: number, by: number) =>
    blast('rocket', squareTiles(x, y, ROCKET_RADIUS).filter((i) => w.tiles[i] !== WALL), by);

  // --- 1. Bombs whose fuse ran out -----------------------------------------
  for (const b of w.bombs) b.fuse--;
  explodeBombs(w.bombs.filter((b) => b.fuse <= 0));

  // --- 2. Strikes that reached their target --------------------------------
  for (const s of w.strikes) {
    if (s.t1 !== w.tick) continue;
    if (s.kind === StrikeKind.Plane) {
      const tiles = squareTiles(s.ex, s.ey, AIRSTRIKE_RADIUS);
      for (const i of tiles) {
        if (w.tiles[i] === FLOOR || isBorder(i % GRID_W, Math.floor(i / GRID_W))) continue;
        if (isBrick(w.tiles[i])) breakBrick(i);
        else setTile(i, FLOOR); // the one weapon that removes solid walls
      }
      blast('air', tiles, s.owner);
    } else if (s.kind === StrikeKind.Implosion) {
      const vortex = { id: w.nextId++, x: s.ex, y: s.ey, t0: w.tick, t1: w.tick + VORTEX_TICKS };
      w.vortexes.push(vortex);
      events.push(['vortex', vortex], ['sfx', 'vortexAppear', -1]);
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
  const pierces = (s: Shot) => s.kind >= ShotKind.Blockbuster;
  const clashing = w.shots.filter((s) => !pierces(s));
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
        const chasing = bullet.dir === rocket.dir;
        const lead = (rocket.x - bullet.x) * DX[rocket.dir] + (rocket.y - bullet.y) * DY[rocket.dir];
        if (chasing && lead < 0) continue; // the faster bullet is already past it
        bullet.hp = 0;
        // Head-on, a rocket survives the first bullet. A bullet from behind sets it off at once,
        // and so does any bullet of whoever fired the rocket.
        rocket.hp -= chasing || bullet.owner === rocket.owner ? rocket.hp : 1;
      }
      const burst = [p, q].find((s) => s.kind === ShotKind.Rocket && s.hp <= 0);
      if (burst) rocketBlast(Math.round((p.x + q.x) / 2), Math.round((p.y + q.y) / 2), burst.owner);
    }
  }

  // --- 4. Projectiles move and hit things ----------------------------------
  const struck = new Set<Bomb>();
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
      hurt([i], isFort(tile) ? FORT_HP / 2 : hpOf(tile));
    } else if (s.kind === ShotKind.BlockLayer) {
      if (--s.wait > 0 || tile !== FLOOR) continue;
      s.wait = LAYER_INTERVAL;
      setTile(i, brick(BRICK_HP));
      events.push(['sfx', 'blockPlace', -1]);
    } else if (s.kind === ShotKind.Carpet) {
      if (--s.wait > 0 || bombOn(w.bombs, gx, gy)) continue;
      s.wait = LAYER_INTERVAL;
      addBomb(gx, gy, s.owner, w.players[s.owner].flame);
    } else {
      const bomb = bombOn(w.bombs, gx, gy);
      const victims = w.players.filter((p) => p.alive && p.slot !== s.owner && tileAt(p.x, p.y) === i);
      if (tile === FLOOR && !bomb && victims.length === 0) continue;
      s.hp = 0;
      if (tile === WALL) events.push(['sfx', 'projectileHit', -1]);
      if (bomb) struck.add(bomb);
      for (const p of victims) if (!decided()) kill(p, s.owner, s.kind === ShotKind.Bullet ? 'gun' : 'rocket');
      if (s.kind === ShotKind.Rocket) rocketBlast(gx, gy, s.owner);
      else if (isBrick(tile)) hurt([i], 1);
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

  // --- 6. Bombs that were hit directly -------------------------------------
  explodeBombs([...struck]);

  // --- 7. Bricks take the damage -------------------------------------------
  for (const [i, amount] of damage) {
    const tile = w.tiles[i];
    if (!isBrick(tile)) continue;
    const hp = hpOf(tile) - amount;
    if (hp > 0) setTile(i, isFort(tile) ? fort(hp) : brick(hp));
    else breakBrick(i);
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
      const hit = w.hazards.find((h) => h.tick > p.seen && h.tick <= view && h.tiles.has(here));
      p.seen = Math.max(p.seen, view);
      if (hit) kill(p, hit.by, hit.cause);
    };

    const act: Actions = {
      sfx: (name) => events.push(['sfx', name, p.slot]),
      bomb: (x, y) => addBomb(x, y, p.slot, p.flame),
      shot: (kind, x, y, dir) => {
        const id = w.nextId++;
        w.shots.push({ id, kind, x, y, dir, owner: p.slot, hp: kind === ShotKind.Bullet ? 1 : 2, wait: LAYER_INTERVAL, hit: [] });
        events.push(['shot', id, kind, x, y, dir, p.slot]);
      },
      strike: (kind, sx, sy, ex, ey) => {
        const distance = Math.sqrt((ex - sx) ** 2 + (ey - sy) ** 2);
        const flight = Math.max(1, Math.ceil(distance / (strikeSpeed(kind) * DT) - 1e-6));
        const strike: Strike = { id: w.nextId++, kind, sx, sy, ex, ey, owner: p.slot, t0: w.tick, t1: w.tick + flight };
        w.strikes.push(strike);
        events.push(['strike', strike]);
      },
      warp: (x0, y0, x1, y1) => events.push(['warp', p.slot, x0, y0, x1, y1]),
    };

    for (const input of inputs[p.slot] ?? []) {
      const view = Math.max(w.tick - MAX_LAG, Math.min(w.tick, input.view));
      checkBlasts(view);
      if (!p.alive) break;
      stepPlayer(w, p, input.btn, view, act);
    }
    if (p.alive && p.seen < w.tick - MAX_LAG) checkBlasts(w.tick - MAX_LAG);
    if (!p.alive) continue;

    const here = tileAt(p.x, p.y);
    for (const item of w.items.filter((it) => it.i === here)) {
      w.items = w.items.filter((it) => it !== item);
      events.push(['item-', item.id, p.slot, item.i, item.kind]);
      if (item.kind === ITEM_FLAME) p.flame++;
      else p.ammo[item.kind] += WEAPONS[item.kind].pickup;
    }
  }

  // --- 9. Forget what nobody can see any more ------------------------------
  const old = w.tick - MAX_LAG - 2;
  w.hazards = w.hazards.filter((h) => h.tick >= old);
  w.strikes = w.strikes.filter((s) => s.t1 >= old);
  w.vortexes = w.vortexes.filter((v) => v.t1 >= old);
  for (const [i, tick] of w.opened) if (tick < old) w.opened.delete(i);

  // --- 10. Is it over? -----------------------------------------------------
  if (w.winner === null && !alone) {
    const alive = w.players.filter((p) => p.alive);
    // The last one standing may not have seen the final blast yet: wait for their screen.
    if (alive.length === 0 || (alive.length === 1 && alive[0].seen >= w.lastDeath)) {
      w.winner = alive[0]?.slot ?? -1;
      events.push(['end', w.winner]);
    }
  }
  return events;
}

/** Practice mode: back to the start tile, with every weapon topped up. */
function respawn(w: World, p: Player, setTile: (i: number, tile: number) => void, events: GameEvent[]) {
  const at = spawnsFor(w.map)[p.slot];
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
  p.ammo = p.ammo.map((amount, i) => Math.max(amount, WEAPONS[i].start));
  events.push(['spawn', p.slot, at.x, at.y]);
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
