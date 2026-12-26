// Bomb plant mode: the big maps, moving and shooting in every direction, planting and defusing, money, and
// how rounds and matches end.

import { describe, expect, it } from 'vitest';
import { BOMB_FUSE, BULLET_SPEED, CHAIN_DELAY, ROCKET_SPEED, TPS, WEAPON } from '../src/game/constants';
import { buyItem, changeRules, createWorld, crossTiles, removePlayer, squareTiles, stepWorld } from '../src/game/engine';
import { MODES } from '../src/game/modes';
import {
  COUNTER,
  DEFUSE_TICKS,
  C4_TICKS,
  FRAG,
  GRENADE_SLOT,
  GUN_SLOT,
  KIT,
  KIT_TICKS,
  MARKET_TICKS,
  MAX_MONEY,
  MOST,
  PLANT_TICKS,
  RIFLE,
  ROUND_TICKS,
  SMOKE,
  SMOKE_TICKS,
  SPEED,
  START_MONEY,
  TERRORISTS,
  THROW_RANGE,
  WARES,
  addRecord,
  burstTiles,
  castRay,
  countRound,
  freshOutfit,
  gunOffer,
  halfOf,
  jobOf,
  newMatch,
  nextRound,
  outfitOf,
  outfitsAfter,
  refusal,
  richOutfit,
  siteName,
  wages,
  type Match,
  type Outfit,
} from '../src/game/plant';
import { BIG_MAPS, Zone, zoneAt } from '../src/game/sites';
import { BEFORE_START, FLOOR, ShotKind, WALL, brick, columnOf, isBorder, isBrick, packOrders, readOrders, rowOf, tileAt, type GameEvent, type Orders, type Player, type World } from '../src/game/types';
import { of } from './helpers';

const EAST = 0;
const SOUTH = Math.PI / 2;
const WEST = Math.PI;
const NORTH = -Math.PI / 2;
const NOTHING: Orders = { move: null, fire: false, second: false, use: false, pace: false, change: 0, aim: 0, reach: 6 };
const RULES = { ...MODES[0].rules, drops: 0, speed: 1, pace: 0.7 };

/** `sides` is one letter for each player: t or c. */
function battle(sides = 'tc', { map = 0, seed = 1, outfit = richOutfit, friendlyFire = false, online = true }: { map?: number; seed?: number; outfit?: (slot: number) => Outfit; friendlyFire?: boolean; online?: boolean } = {}) {
  const seats = [...sides].map((side, i) => ({ name: `P${i + 1}`, team: side === 't' ? TERRORISTS : COUNTER }));
  return createWorld(map, RULES, seats, seed, { teams: 2, friendlyFire, online, outfits: seats.map((_, slot) => outfit(slot)) });
}

/** Runs ticks. `orders(tick)` says what each player does, by slot. */
function run(w: World, ticks: number, orders: (t: number) => (Partial<Orders> | undefined)[] = () => []): GameEvent[] {
  const all: GameEvent[] = [];
  for (let t = 0; t < ticks; t++) {
    const now = orders(t);
    all.push(...stepWorld(w, w.players.map((p) => [{ btn: packOrders({ ...NOTHING, aim: p.soldier!.aim, ...now[p.slot] }), view: w.tick + 1 }])));
  }
  return all;
}

const put = (w: World, slot: number, x: number, y: number) => Object.assign(w.players[slot], { x, y, tx: x, ty: y });
/** An empty hall in the middle of the map, with walls only at its edges. */
function hall(sides = 'tc', options: Parameters<typeof battle>[1] = {}) {
  const w = battle(sides, options);
  for (let i = 0; i < w.tiles.length; i++) if (!isBorder(w, columnOf(w, i), rowOf(w, i))) w.tiles[i] = FLOOR;
  w.players.forEach((p, i) => put(w, p.slot, 20 + 4 * i, 40));
  return w;
}
const site = (map: number, name: 'A' | 'B') => {
  const big = BIG_MAPS[map];
  const zone = name === 'A' ? Zone.A : Zone.B;
  const i = big.tiles.findIndex((tile, i) => tile === FLOOR && big.zones[i] === zone);
  return { x: columnOf(big, i), y: rowOf(big, i) };
};
const give = (p: Player, weapon: number) => {
  p.ammo[weapon] = MOST[weapon];
  p.loadout = p.loadout.with(weapon === WEAPON.satchel ? 2 : [FRAG, SMOKE, WEAPON.flashbang].includes(weapon) ? GRENADE_SLOT : GUN_SLOT, weapon);
  p.weapon = weapon;
};

describe('the big maps', () => {
  it('there are two, wider than the screen, and everything can be reached without breaking a brick', () => {
    expect(BIG_MAPS).toHaveLength(2);
    for (const big of BIG_MAPS) {
      expect(big.width).toBeGreaterThan(60);
      expect(big.height).toBeGreaterThan(36);
      const free = [...big.tiles.keys()].filter((i) => big.tiles[i] === FLOOR);
      const found = new Set([free[0]]);
      for (const i of found) for (const n of [i - 1, i + 1, i - big.width, i + big.width]) if (big.tiles[n] === FLOOR) found.add(n);
      expect(found.size, big.name).toBe(free.length);
      for (const [i, tile] of big.tiles.entries()) if (isBorder(big, columnOf(big, i), rowOf(big, i))) expect(tile).toBe(WALL);
      expect(big.tiles.filter(isBrick).length).toBeGreaterThan(100);
    }
  });

  it('have wide streets: nearly everywhere there are at least five free tiles from wall to wall', () => {
    for (const big of BIG_MAPS) {
      const isFree = (x: number, y: number) => big.tiles[y * big.width + x] !== WALL;
      let narrow = 0;
      let all = 0;
      for (const [i, tile] of big.tiles.entries()) {
        if (tile === WALL) continue;
        const [x, y] = [columnOf(big, i), rowOf(big, i)];
        const span = (dx: number, dy: number) => {
          let n = 1;
          for (const s of [1, -1]) for (let k = 1; isFree(x + s * k * dx, y + s * k * dy); k++) n++;
          return n;
        };
        all++;
        if (Math.min(span(1, 0), span(0, 1)) < 5) narrow++;
      }
      expect(narrow / all, big.name).toBeLessThan(0.14);
    }
  });

  it('start both sides in their own zone, and the counter-terrorists are first at both sites', () => {
    for (const [map, big] of BIG_MAPS.entries()) {
      const { players } = battle('ttttcccc', { map });
      expect(new Set(players.map((p) => `${p.x} ${p.y}`)).size).toBe(8);
      expect(new Set(players.map((p) => p.color)).size).toBe(8);
      for (const p of players) {
        expect(big.tiles[tileAt(big, p.x, p.y)]).toBe(FLOOR);
        expect(zoneAt(big, p.x, p.y)).toBe(p.team === TERRORISTS ? Zone.Terrorists : Zone.Counter);
      }
      const steps = (from: Player) => {
        const seen = new Map([[tileAt(big, from.x, from.y), 0]]);
        for (const [i, n] of seen) for (const next of [i - 1, i + 1, i - big.width, i + big.width]) if (big.tiles[next] === FLOOR && !seen.has(next)) seen.set(next, n + 1);
        return (zone: number) => Math.min(...[...seen].flatMap(([i, n]) => (big.zones[i] === zone ? [n] : [])));
      };
      for (const zone of [Zone.A, Zone.B]) {
        expect(steps(players[4])(zone), `${big.name} ${zone}`).toBeLessThan(steps(players[0])(zone));
        expect(steps(players[0])(zone)).toBeGreaterThan(35);
      }
    }
  });
});

describe('orders', () => {
  it('survive as one number, in every direction', () => {
    for (let n = 0; n < 400; n++) {
      const orders: Orders = {
        move: n % 5 === 0 ? null : (n % 48) * (Math.PI / 24), fire: n % 2 === 0, second: n % 3 === 0, use: n % 7 === 0, pace: n % 4 === 0, change: n % 7,
        aim: ((n * 37) % 1024) * (Math.PI / 512), reach: (n % 100) / 8,
      };
      const btn = packOrders(orders);
      expect(btn).toBe(btn | 0); // it has to fit into 32 bits
      const read = readOrders(btn)!;
      expect(read).toEqual({ ...orders, move: orders.move === null ? null : expect.closeTo(orders.move, 9), aim: expect.closeTo(orders.aim, 9) });
      const early = readOrders(btn & BEFORE_START)!;
      expect(early).toEqual({ ...read, move: null, fire: false, second: false, use: false, pace: false });
    }
    expect(readOrders(0)).toBeNull();
    expect(readOrders(packOrders({ ...NOTHING, aim: -Math.PI / 2, reach: 99 }))).toMatchObject({ aim: expect.closeTo(1.5 * Math.PI, 9), reach: 127 / 8 });
  });
});

describe('moving', () => {
  it('goes in every direction, always equally fast', () => {
    for (let n = 0; n < 48; n++) {
      const w = hall();
      const angle = n * (Math.PI / 24);
      run(w, 60, () => [{ move: angle }]);
      const [p] = w.players;
      expect(Math.hypot(p.x - 20, p.y - 40)).toBeCloseTo(8, 6);
      expect(Math.cos(Math.atan2(p.y - 40, p.x - 20) - angle)).toBeCloseTo(1, 9);
    }
  });

  it('is as fast as the host wants, and the walk button has a speed of its own', () => {
    const w = hall();
    changeRules(w, { ...RULES, speed: 1.5, pace: 0.5 });
    run(w, 30, () => [{ move: EAST }, { move: SOUTH, pace: true }]);
    expect(w.players[0].x).toBeCloseTo(26, 6);
    expect(w.players[1].y).toBeCloseTo(43, 6);
  });

  it('slides along walls and round corners, and never into them, however fast', () => {
    let seed = 3;
    const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    for (const [map, big] of BIG_MAPS.entries()) {
      for (const [speed, pace] of [[1, 1], [3, 3], [0.1, 0.1]]) {
        const w = battle('ttttcccc', { map });
        changeRules(w, { ...RULES, speed, pace });
        const ways = w.players.map(() => 0);
        const isFree = (x: number, y: number) => big.tiles[tileAt(big, x, y)] === FLOOR;
        let stuck = 0;
        for (let t = 0; t < 1500; t++) {
          run(w, 1, () => w.players.map((_, i) => ({ move: (ways[i] = rnd() < 0.03 ? rnd() * 7 : ways[i]), pace: rnd() < 0.5 })));
          for (const p of w.players) {
            // Their edge does not stick into the tiles beside them either.
            for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) if (!isFree(p.x + dx * 0.35, p.y + dy * 0.35)) stuck++;
          }
        }
        expect(stuck).toBe(0);
      }
    }
    const w = hall();
    for (let x = 1; x < 60; x++) w.tiles[tileAt(w, x, 38)] = WALL;
    put(w, 0, 20, 38.9);
    run(w, 60, () => [{ move: NORTH + Math.PI / 4 }]); // up and to the right, along the wall
    expect(w.players[0].y).toBeCloseTo(38.86, 2);
    expect(w.players[0].x).toBeCloseTo(20 + 8 * Math.SQRT1_2, 1);
  });

  it('fits through a gap of a single tile, and is not stopped by bombs', () => {
    const w = hall();
    for (let y = 1; y < 55; y++) if (y !== 40) w.tiles[tileAt(w, 23, y)] = WALL;
    w.bombs.push({ id: 900, x: 22, y: 40, range: 1, owner: 1, fuse: 999, hot: false, adrift: false });
    put(w, 0, 20, 40.3);
    run(w, 60, () => [{ move: EAST }]);
    expect(w.players[0].x).toBeGreaterThan(27);
  });

  it('stands still without orders', () => {
    const w = hall();
    for (let t = 0; t < 30; t++) stepWorld(w, [[{ btn: 0, view: w.tick + 1 }], []]);
    expect([w.players[0].x, w.players[0].moving]).toEqual([20, false]);
  });
});

describe('shooting', () => {
  it('a pistol needs four hits, and a rifle three', () => {
    for (const [gun, hits, cause] of [[WEAPON.gun, 4, 'gun'], [RIFLE, 3, 'rifle']] as const) {
      const w = hall();
      give(w.players[0], gun);
      put(w, 1, 26, 40);
      const events: GameEvent[] = [];
      while (w.players[1].alive && w.tick < 900) events.push(...run(w, 1, (t) => [{ aim: EAST, fire: gun === RIFLE || w.tick % 2 === t % 2 }]));
      expect(of(events, 'hurt')).toHaveLength(hits - 1);
      expect(of(events, 'die').map(([, slot, by, how]) => [slot, by, how])).toEqual([[1, 0, cause]]);
      expect(w.players[0].soldier!.money).toBe(MAX_MONEY); // there is no more than that
    }
  });

  it('works in every direction: whoever stands there is hit', () => {
    for (let n = 0; n < 72; n++) {
      const w = hall();
      const aim = n * (Math.PI / 36);
      put(w, 1, 20 + Math.cos(aim) * 9, 40 + Math.sin(aim) * 9);
      const events = run(w, 30, (t) => [{ aim, fire: t === 0 }]);
      expect(of(events, 'hurt').map(([, slot, by]) => [slot, by]), `${n}`).toEqual([[1, 0]]);
      expect(w.players[1].soldier!.health).toBe(75);
    }
  });

  it('is as fast as in the usual game', () => {
    const w = hall();
    put(w, 1, 40, 40);
    expect([SPEED[ShotKind.Bullet], SPEED[ShotKind.Rocket]]).toEqual([BULLET_SPEED, ROCKET_SPEED]);
    const hits = (events: GameEvent[]) => of(events, 'hurt').length;
    expect(hits(run(w, 58, (t) => [{ aim: EAST, fire: t === 0 }]))).toBe(0);
    expect(hits(run(w, 4))).toBe(1); // 20 tiles in a second
  });

  it('a rifle fires for as long as the button is held, a pistol once for every press', () => {
    const w = hall();
    give(w.players[0], RIFLE);
    put(w, 1, 20, 50);
    expect(of(run(w, 60, () => [{ aim: NORTH, fire: true }]), 'shot')).toHaveLength(10);
    expect(w.players[0].ammo[RIFLE]).toBe(80);
    give(w.players[0], WEAPON.gun);
    run(w, 10);
    expect(of(run(w, 60, () => [{ aim: NORTH, fire: true }]), 'shot')).toHaveLength(1);
    // However fast somebody clicks, there is a limit. A click that comes a little early still counts.
    run(w, 12);
    expect(of(run(w, 60, (t) => [{ aim: NORTH, fire: t % 2 === 0 }]), 'shot')).toHaveLength(6);
    run(w, 20);
    expect(of(run(w, 30, (t) => [{ aim: NORTH, fire: t === 0 || t === 5 }]), 'shot')).toHaveLength(2);
  });

  it('walls and bricks stop it, and five hits break a brick', () => {
    const w = hall();
    put(w, 1, 30, 40);
    w.tiles[tileAt(w, 25, 40)] = brick(5);
    const events = run(w, 90, (t) => [{ aim: EAST, fire: t % 12 === 0 && t < 60 }]);
    expect(of(events, 'hurt')).toHaveLength(0);
    expect(w.tiles[tileAt(w, 25, 40)]).toBe(FLOOR);
    expect(w.players[0].broken).toBe(1);
    expect(w.items).toHaveLength(0); // blocks drop nothing in this mode
    run(w, 30, (t) => [{ aim: EAST, fire: t === 0 }]);
    expect(w.players[1].soldier!.health).toBe(75);
    // A slanted shot does not slip through where two walls touch.
    w.tiles[tileAt(w, 23, 42)] = w.tiles[tileAt(w, 22, 43)] = WALL;
    expect(castRay(w, 20, 40, Math.PI / 4, 20).distance).toBeLessThan(4);
  });

  it('spares your own side without friendly fire, and flies on', () => {
    for (const friendlyFire of [false, true]) {
      const w = hall('ttc', { friendlyFire });
      put(w, 1, 23, 40);
      put(w, 2, 27, 40);
      run(w, 30, (t) => [{ aim: EAST, fire: t === 0 }]);
      expect(w.players.map((p) => p.soldier!.health)).toEqual(friendlyFire ? [100, 75, 100] : [100, 100, 75]);
    }
  });

  it('a rocket blows a hole of 7 x 7 tiles, and you get the pistol back when they are used up', () => {
    const w = hall();
    give(w.players[0], WEAPON.rocket);
    put(w, 1, 40, 43);
    w.tiles[tileAt(w, 41, 40)] = WALL;
    w.tiles[tileAt(w, 40, 38)] = brick(5);
    const events = run(w, 120, (t) => [{ aim: EAST, fire: t === 0 }]);
    expect(of(events, 'blast').map(([, kind, tiles, by]) => [kind, tiles.length, by])).toEqual([['rocket', 48, 0]]);
    expect(of(events, 'die').map(([, slot, by, how]) => [slot, by, how])).toEqual([[1, 0, 'rocket']]);
    expect(w.tiles[tileAt(w, 40, 38)]).toBe(FLOOR);
    expect(w.players[0].weapon).toBe(WEAPON.rocket);
    w.winner = null;
    run(w, 10, (t) => [{ aim: WEST, fire: t === 0 }]);
    expect([w.players[0].weapon, w.players[0].loadout[GUN_SLOT], w.players[0].ammo[WEAPON.gun]]).toEqual([WEAPON.gun, WEAPON.gun, 30]);
  });

  it('sets off rockets, satchels and bombs, and shoots down grenades', () => {
    const w = hall();
    put(w, 1, 60, 50);
    w.charges.push({ id: 900, x: 30, y: 40, owner: 1, fuse: Infinity });
    expect(of(run(w, 50, (t) => [{ aim: EAST, fire: t === 0 }]), 'blast').map(([, kind]) => kind)).toEqual(['satchel']);
    w.bombs.push({ id: 901, x: 32, y: 40, range: 2, owner: 1, fuse: 999, hot: false, adrift: false });
    expect(of(run(w, 50, (t) => [{ aim: EAST, fire: t === 0 }]), 'blast').map(([, kind]) => kind)).toEqual(['bomb']);
    give(w.players[1], FRAG);
    put(w, 1, 30, 44);
    const thrown = run(w, 60, (t) => [undefined, { aim: NORTH, reach: 4, fire: t === 0 }]);
    expect(of(thrown, 'strike').map(([, s]) => [s.ex, s.ey])).toEqual([[30, 40]]);
    put(w, 1, 60, 50);
    const shot = run(w, 150, (t) => [{ aim: EAST, fire: t === 0 }]);
    expect(of(shot, 'strike-')).toHaveLength(1);
    expect(of(shot, 'blast')).toHaveLength(0);
  });

  it('puts the others where they were on the screen of somebody who plays far away', () => {
    // The target runs down across the line of fire, and they aim well ahead of it. Their screen is `late` by so
    // many ticks, and the host has been told that it is `told`.
    for (const [late, told, isHit] of [[0, 0, true], [12, 12, true], [12, 0, false]] as const) {
      const w = hall();
      put(w, 1, 32, 31);
      let hits = 0;
      let isFired = false;
      for (let t = 0; t < 110; t++) {
        const seen = (w.trail.get(w.tick + 1 - late) ?? w.trail.get(w.tick))?.[1].y ?? 0;
        const fire: boolean = !isFired && seen + (8 / 60) * 36 > 40;
        isFired ||= fire;
        const events = stepWorld(w, [
          [{ btn: packOrders({ ...NOTHING, aim: EAST, fire }), view: w.tick + 1 - told }],
          [{ btn: packOrders({ ...NOTHING, move: SOUTH }), view: w.tick + 1 }],
        ]);
        hits += of(events, 'hurt').length;
      }
      expect([isFired, hits > 0], `${late} ${told}`).toEqual([true, isHit]);
    }
  });
});

describe('grenades', () => {
  const thrown = (kind: number, reach = 6) => {
    const w = hall();
    give(w.players[0], kind);
    put(w, 1, 60, 50);
    const events = run(w, 1, () => [{ aim: EAST, reach, fire: true }]);
    return { w, events };
  };

  it('all go off three seconds after they were thrown', () => {
    for (const [kind, what] of [[FRAG, 'blast'], [SMOKE, 'smoke'], [WEAPON.flashbang, 'flash']] as const) {
      const { w, events } = thrown(kind);
      expect(of(events, 'strike').map(([, s]) => [s.ex, s.ey])).toEqual([[26, 40]]);
      expect(of(run(w, 3 * TPS - 1), what)).toHaveLength(0);
      expect(of(run(w, 1), what)).toHaveLength(1);
    }
  });

  it('a frag grenade takes 5 x 5 tiles, and kills at once', () => {
    const { w } = thrown(FRAG);
    put(w, 1, 28.4, 42.4);
    const events = run(w, 180);
    expect(of(events, 'blast').map(([, kind, tiles]) => [kind, tiles.length])).toEqual([['frag', 25]]);
    expect(of(events, 'die').map(([, slot, by, how]) => [slot, by, how])).toEqual([[1, 0, 'frag']]);
  });

  it('smoke fills 7 x 7 tiles for 15 seconds, round corners but not through walls', () => {
    const { w } = thrown(SMOKE);
    const [[, smoke]] = of(run(w, 180), 'smoke');
    expect([smoke.tiles.length, smoke.t1 - smoke.t0]).toEqual([49, SMOKE_TICKS]);
    expect(w.plant!.smokes).toHaveLength(1);
    run(w, SMOKE_TICKS + 60);
    expect(w.plant!.smokes).toHaveLength(0);
    for (let y = 1; y < 55; y++) w.tiles[tileAt(w, 28, y)] = WALL;
    give(w.players[0], SMOKE);
    run(w, 1, () => [{ aim: EAST, reach: 6, fire: true }]);
    const [[, half]] = of(run(w, 180), 'smoke');
    expect(half.tiles.every((i) => columnOf(w, i) < 28)).toBe(true);
    expect(half.tiles).toHaveLength(5 * 7);
  });

  it('only fly so far, and roll back from a wall', () => {
    const { events } = thrown(FRAG, 99);
    expect(of(events, 'strike').map(([, s]) => s.ex)).toEqual([20 + THROW_RANGE]);
    const w = hall();
    give(w.players[0], FRAG);
    for (let x = 24; x < 40; x++) for (let y = 30; y < 50; y++) w.tiles[tileAt(w, x, y)] = WALL;
    const [[, s]] = of(run(w, 1, () => [{ aim: EAST, reach: 8, fire: true }]), 'strike');
    expect([s.ex, s.ey]).toEqual([23, 40]);
  });

  it('4 goes through all of them, and after a throw the gun is back in hand', () => {
    const w = hall();
    const [p] = w.players;
    for (const kind of [FRAG, SMOKE, WEAPON.flashbang]) p.ammo[kind] = 1;
    p.loadout = [WEAPON.bomb, RIFLE, null, FRAG];
    p.ammo[RIFLE] = 90;
    p.weapon = RIFLE;
    const four = (times: number) => run(w, 2 * times, (t) => [{ change: t % 2 ? 0 : 3 + GRENADE_SLOT }]);
    const seen = [1, 1, 1, 1].map((n) => (four(n), p.weapon));
    expect(seen).toEqual([FRAG, SMOKE, WEAPON.flashbang, FRAG]);
    run(w, 30, (t) => [{ aim: NORTH, fire: t === 0 }]);
    expect([p.weapon, p.loadout[GRENADE_SLOT], p.ammo[FRAG]]).toEqual([RIFLE, SMOKE, 0]);
    four(1);
    expect(p.weapon).toBe(SMOKE);
    run(w, 30, (t) => [{ aim: NORTH, fire: t === 0 }]);
    four(1);
    run(w, 30, (t) => [{ aim: NORTH, fire: t === 0 }]);
    expect([p.loadout[GRENADE_SLOT], p.weapon]).toEqual([null, RIFLE]);
    four(1);
    expect(p.weapon).toBe(RIFLE); // there is nothing in slot 4 any more
  });
});

describe('the other slots', () => {
  it('the bomb is there from the start, as often as you like, and satchels go off with secondary fire', () => {
    const w = hall();
    const [p] = w.players;
    expect(p.loadout).toEqual([WEAPON.bomb, WEAPON.gun, null, null]);
    run(w, 1, () => [{ change: 3 }]);
    expect(of(run(w, 1, () => [{ fire: true }]), 'bomb')).toHaveLength(1);
    expect(of(run(w, 20, (t) => [{ fire: t % 2 === 0, move: EAST }]), 'bomb')).toHaveLength(0); // one at a time
    put(w, 0, 40, 30);
    expect(of(run(w, BOMB_FUSE), 'blast').map(([, kind, tiles]) => [kind, tiles.length])).toEqual([['bomb', 17]]);
    run(w, 5);
    expect(of(run(w, 1, () => [{ fire: true }]), 'bomb')).toHaveLength(1);

    give(p, WEAPON.satchel);
    run(w, 10);
    expect(of(run(w, 1, () => [{ fire: true }]), 'satchel').map(([, , x, y]) => [x, y])).toEqual([[40, 30]]);
    put(w, 0, 50, 30);
    expect(of(run(w, 3, (t) => [{ second: t === 0 }]), 'blast').map(([, kind, tiles]) => [kind, tiles.length])).toEqual([['satchel', 25]]);
  });
});

describe('bombs and satchels lie anywhere, also between two tiles', () => {
  /** The first player puts something down here, and everybody else is far away. */
  const lay = (weapon: number, x: number, y: number, sides = 'tc') => {
    const w = hall(sides);
    w.players.forEach((_, slot) => put(w, slot, 60 + slot, 50));
    give(w.players[0], weapon);
    put(w, 0, x, y);
    run(w, 1, () => [{ fire: true }]);
    put(w, 0, 60, 50);
    return w;
  };
  const explode = (w: World) => run(w, BOMB_FUSE + CHAIN_DELAY, () => [{ second: w.bombs.length === 0 }]);
  /** Who of these is hit, each of them alone in the way. */
  const hits = (weapon: number, x: number, y: number, places: [number, number][], prepare = (_: World) => {}) =>
    places.map(([px, py]) => {
      const w = lay(weapon, x, y);
      prepare(w);
      put(w, 1, px, py);
      explode(w);
      return !w.players[1].alive;
    });
  const at = (w: World, x: number, y: number) => w.tiles[tileAt(w, x, y)];

  it('exactly where somebody stands', () => {
    for (const [x, y] of [[30, 30], [30.5, 30], [30.5, 30.5], [30.123456, 29.87]]) {
      const spot = [Math.round(x * 100) / 100, Math.round(y * 100) / 100];
      expect(lay(WEAPON.bomb, x, y).bombs.map((b) => [b.x, b.y])).toEqual([spot]);
      expect(lay(WEAPON.satchel, x, y).charges.map((c) => [c.x, c.y])).toEqual([spot]);
    }
    // Also where one of somebody else is already.
    const w = lay(WEAPON.bomb, 30.5, 30);
    put(w, 1, 30.6, 30);
    w.players[1].weapon = WEAPON.bomb;
    run(w, 1, () => [undefined, { fire: true }]);
    expect(w.bombs.map((b) => [b.x, b.y])).toEqual([[30.5, 30], [30.6, 30]]);
  });

  it('but nobody loses a satchel by pressing twice at the same place', () => {
    const w = hall();
    const [p] = w.players;
    give(p, WEAPON.satchel);
    put(w, 0, 30.5, 30.5);
    run(w, 60, (t) => [{ fire: t % 5 === 0 }]);
    expect([w.charges.length, p.ammo[WEAPON.satchel]]).toEqual([1, 1]);
    put(w, 0, 30.5, 30.9);
    run(w, 1, () => [{ fire: false }]);
    run(w, 20, (t) => [{ fire: t === 0 }]);
    expect(w.charges.map((c) => [c.x, c.y])).toEqual([[30.5, 30.5], [30.5, 30.9]]);
  });

  it('a bomb goes off right there: as wide as a tile, and four tiles far', () => {
    // It is at 30.5: half on one row and half on the next.
    expect(hits(WEAPON.bomb, 40, 30.5, [[43, 30.1], [43, 30.9], [43, 29.9], [43, 31.1]])).toEqual([true, true, false, false]);
    expect(hits(WEAPON.bomb, 40.3, 30, [[44.7, 30], [44.9, 30], [35.9, 30], [35.7, 30]])).toEqual([true, false, true, false]);
    expect(hits(WEAPON.bomb, 40.3, 30.2, [[40.7, 34], [39.9, 26], [40.9, 34], [39.7, 26], [42, 32]])).toEqual([true, true, false, false, false]);
  });

  it('a wall stops only that half of it which it is in the way of', () => {
    const wall = (w: World) => (w.tiles[tileAt(w, 42, 30)] = WALL);
    expect(hits(WEAPON.bomb, 40, 30.5, [[41, 30.2], [43, 30.2], [43, 30.8]], wall)).toEqual([true, false, true]);
    // In the middle of the row there is no other half.
    expect(hits(WEAPON.bomb, 40, 30, [[41, 30.2], [43, 30.2]], wall)).toEqual([true, false]);
  });

  it('it breaks the bricks of both rows, if at least a quarter of them is in it', () => {
    for (const [y, broken] of [[30, [true, false]], [30.2, [true, false]], [30.3, [true, true]], [30.5, [true, true]], [30.7, [true, true]], [30.8, [false, true]]] as const) {
      const w = lay(WEAPON.bomb, 40, y);
      for (const row of [30, 31]) w.tiles[tileAt(w, 42, row)] = brick(5);
      explode(w);
      expect([at(w, 42, 30) === FLOOR, at(w, 42, 31) === FLOOR], `at ${y}`).toEqual(broken);
      if (!broken[1]) expect(at(w, 42, 31)).toBe(brick(5));
    }
  });

  it('a satchel takes 5 x 5 tiles around exactly that place', () => {
    expect(hits(WEAPON.satchel, 40.5, 30.5, [[42.9, 32.9], [43.1, 30], [38.1, 28.1], [37.9, 30]])).toEqual([true, false, true, false]);
    const w = lay(WEAPON.satchel, 40.4, 30);
    const row = [37, 38, 39, 42, 43];
    for (const x of row) w.tiles[tileAt(w, x, 31)] = brick(1);
    explode(w);
    expect(row.map((x) => at(w, x, 31) === FLOOR)).toEqual([false, true, true, true, true]); // from 37.9 to 42.9
  });

  it('sets off what it touches, and burns what lies on the floor', () => {
    for (const [y, isHit] of [[30.7, true], [30.8, false]] as const) {
      const w = lay(WEAPON.bomb, 40, 30);
      w.charges.push({ id: 900, x: 43, y, owner: 1, fuse: Infinity });
      w.bombs.push({ id: 901, x: 37, y, range: 4, owner: 1, fuse: 9999, hot: false, adrift: false });
      const kinds = of(explode(w), 'blast').map(([, kind]) => kind).sort();
      expect(kinds, `at ${y}`).toEqual(isHit ? ['bomb', 'bomb', 'satchel'] : ['bomb']);
    }
    for (const [y, isHit] of [[30.3, true], [30.2, false]] as const) {
      const w = lay(WEAPON.bomb, 40, y);
      w.items.push({ id: 0, i: tileAt(w, 42, 31), kind: RIFLE, n: 90 });
      explode(w);
      expect(w.items.length, `at ${y}`).toBe(isHit ? 0 : 1);
    }
  });

  it('in the middle of a tile everything is as in the usual game', () => {
    const w = hall();
    let seed = 7;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    for (let i = 0; i < w.tiles.length; i++) if (!isBorder(w, columnOf(w, i), rowOf(w, i))) w.tiles[i] = [FLOOR, FLOOR, FLOOR, WALL, brick(1), brick(5)][Math.floor(random() * 6)];
    const sorted = (tiles: number[]) => [...tiles].sort((a, b) => a - b);
    for (const i of w.tiles.keys()) {
      const [x, y] = [columnOf(w, i), rowOf(w, i)];
      if (w.tiles[i] !== FLOOR || x < 5 || y < 5 || x > w.width - 6 || y > w.height - 6) continue;
      expect(sorted(burstTiles(w, { x, y, reach: 4, isCross: true }))).toEqual(sorted(crossTiles(w, x, y, 4)));
      expect(sorted(burstTiles(w, { x, y, reach: 2, isCross: false }))).toEqual(sorted(squareTiles(w, x, y, 2).filter((j) => w.tiles[j] !== WALL)));
    }
  });

  it('nobody has to walk around them, and they are not in the way later either', () => {
    const w = lay(WEAPON.bomb, 40.5, 30);
    put(w, 1, 36, 30);
    w.players[1].alive = true;
    run(w, 30, () => [undefined, { move: EAST }]);
    const { x } = w.players[1];
    expect(x).toBeGreaterThan(38);
    expect(w.players[1].y).toBe(30);
  });
});

describe('the C4', () => {
  /** Everybody far apart, and the terrorist on a bombsite with the C4. */
  const ready = (name: 'A' | 'B' = 'A', sides = 'tc', map = 0) => {
    const w = battle(sides, { map });
    const at = site(map, name);
    put(w, 0, at.x, at.y);
    w.plant!.carrier = 0;
    return { w, at };
  };
  const hold = () => [{ use: true }, { use: true }];

  it('one of the terrorists has it, and not always the same', () => {
    const carriers = new Set(Array.from({ length: 40 }, (_, seed) => battle('ctcttt', { seed }).plant!.carrier));
    expect([...carriers].sort()).toEqual([1, 3, 4, 5]);
  });

  it('takes three seconds to plant, at both sites of both maps, and only there', () => {
    for (const map of [0, 1]) {
      for (const name of ['A', 'B'] as const) {
        const { w, at } = ready(name, 'tc', map);
        expect(jobOf(w, w.players[0])).toBe('plant');
        expect(of(run(w, PLANT_TICKS - 1, hold), 'planted')).toHaveLength(0);
        expect(of(run(w, 1, hold), 'planted')).toEqual([['planted', 0, at.x, at.y]]);
        expect(w.plant).toMatchObject({ carrier: null, x: at.x, y: at.y, end: w.tick + C4_TICKS });
        expect(siteName(map, at.x, at.y)).toBe(name);
      }
      const { w } = ready('A', 'tc', map);
      const [start] = BIG_MAPS[map].starts[TERRORISTS];
      put(w, 0, start.x, start.y);
      expect(of(run(w, 2 * PLANT_TICKS, hold), 'planted')).toHaveLength(0);
    }
  });

  it('lies exactly where they stand, also between two tiles, and falls down there too', () => {
    const { w, at } = ready('A', 'ttc');
    put(w, 0, at.x + 0.5, at.y + 0.44);
    expect(of(run(w, PLANT_TICKS, hold), 'planted')).toEqual([['planted', 0, at.x + 0.5, at.y + 0.44]]);
    // Close enough counts from there.
    for (const [dx, job] of [[1.7, 'defuse'], [1.9, null], [-0.7, 'defuse'], [-0.9, null]] as const) {
      put(w, 2, at.x + dx, at.y + 0.44);
      expect(jobOf(w, w.players[2])).toBe(job);
    }
    const other = ready('A', 'ttc');
    put(other.w, 0, other.at.x + 0.31, other.at.y);
    put(other.w, 1, 5, 45);
    removePlayer(other.w, 0);
    expect(of(run(other.w, 1), 'c4')).toEqual([['c4', null, other.at.x + 0.31, other.at.y]]);
  });

  it('nobody moves or shoots while they plant, and letting go starts it over', () => {
    const { w, at } = ready();
    const events = run(w, PLANT_TICKS - 5, () => [{ use: true, move: EAST, fire: true, aim: NORTH }]);
    expect([w.players[0].x, w.players[0].y]).toEqual([at.x, at.y]);
    expect(of(events, 'shot')).toHaveLength(0);
    run(w, 2);
    expect(of(run(w, PLANT_TICKS - 1, hold), 'planted')).toHaveLength(0);
    expect(of(run(w, 1, hold), 'planted')).toHaveLength(1);
  });

  it('can be heard: a voice and the keys of the code while they plant, and for the other side only the defusing', () => {
    const { w } = ready();
    const sounds = (ticks: number, orders?: () => Partial<Orders>[]) => of(run(w, ticks, orders), 'sfx').map(([, name, slot]) => `${name} ${slot}`);
    expect(sounds(PLANT_TICKS - 1, hold)).toEqual(['planting 0', ...Array(8).fill('keypad 0')]);
    expect(sounds(5)).toEqual(['letGo 0']);
    expect(sounds(30, hold)).toEqual(['planting 0', 'keypad 0']);
    run(w, PLANT_TICKS - 30, hold);
    expect(w.plant!.end).not.toBeNull();
    put(w, 0, 5, 45);
    put(w, 1, w.plant!.x, w.plant!.y);
    run(w, 1);
    expect(sounds(100, hold)).toEqual(['blockPlace 1']);
  });

  it('whoever already holds the button when they get there starts at once, but has to let go before the next thing', () => {
    const { w, at } = ready('A', 't');
    put(w, 0, 5, 45);
    run(w, 5, hold);
    put(w, 0, at.x, at.y);
    expect(of(run(w, PLANT_TICKS - 1, hold), 'planted')).toHaveLength(0);
    expect(of(run(w, 1, hold), 'planted')).toHaveLength(1);
    // Alone, in practice, they could defuse it right away.
    expect(jobOf(w, w.players[0])).toBe('defuse');
    expect(of(run(w, DEFUSE_TICKS + 60, hold), 'defused')).toHaveLength(0);
    run(w, 1);
    expect(of(run(w, DEFUSE_TICKS, hold), 'defused')).toHaveLength(1);
  });

  it('goes off after 40 seconds and takes everybody close by with it: the terrorists win', () => {
    const { w, at } = ready('A', 'ttcc');
    run(w, PLANT_TICKS, hold);
    put(w, 2, at.x + 3, at.y);
    const events = run(w, C4_TICKS - 1);
    expect(of(events, 'end')).toHaveLength(0);
    const last = run(w, 1);
    expect(of(last, 'end')).toEqual([['end', TERRORISTS, 'exploded']]);
    expect(of(last, 'die').map(([, slot, , how]) => [slot, how]).sort()).toEqual([[0, 'c4'], [2, 'c4']]);
    expect(w.players.map((p) => p.alive)).toEqual([false, true, false, true]);
    run(w, 100);
    expect(w.winner).toBe(TERRORISTS);
  });

  it('takes ten seconds to defuse, and five with a kit: the counter-terrorists win', () => {
    for (const [kit, ticks] of [[false, DEFUSE_TICKS], [true, KIT_TICKS]] as const) {
      const { w, at } = ready();
      run(w, PLANT_TICKS, hold);
      w.players[1].soldier!.kit = kit;
      put(w, 1, at.x + 0.9, at.y + 0.4);
      expect(jobOf(w, w.players[1])).toBe('defuse');
      const soldier = w.players[1].soldier!;
      run(w, 1); // the button has been down since before
      run(w, 60, hold);
      expect(soldier.work).toBe(60);
      run(w, 1);
      expect(soldier.work).toBe(0);
      expect(of(run(w, ticks - 1, hold), 'defused')).toHaveLength(0);
      const last = run(w, 1, hold);
      expect(of(last, 'defused')).toEqual([['defused', 1]]);
      expect(of(last, 'end')).toEqual([['end', COUNTER, 'defused']]);
      expect(of(run(w, C4_TICKS), 'blast')).toHaveLength(0);
    }
  });

  it('falls down when its carrier dies or leaves, and only a terrorist picks it up again', () => {
    for (const leaves of [true, false]) {
      const { w, at } = ready('A', 'ttc');
      put(w, 1, 5, 45);
      put(w, 2, at.x + 1.5, at.y);
      if (leaves) removePlayer(w, 0);
      else w.players[0].soldier!.health = 1;
      const events = run(w, 30, (t) => [undefined, undefined, { aim: WEST, fire: t === 0 }]);
      expect(of(events, 'c4').map(([, slot]) => slot)).toEqual([null]);
      expect(w.plant).toMatchObject({ carrier: null, end: null });
      put(w, 2, w.plant!.x, w.plant!.y);
      expect(of(run(w, 10), 'c4')).toHaveLength(0);
      put(w, 1, w.plant!.x, w.plant!.y);
      expect(of(run(w, 2), 'c4').map(([, slot]) => slot)).toEqual([1]);
      expect(w.plant!.carrier).toBe(1);
    }
  });

  it('somebody alone plants and defuses, comes back at once, and has no time limit', () => {
    const { w } = ready('B', 't');
    run(w, ROUND_TICKS + 100);
    expect(w.winner).toBeNull();
    run(w, PLANT_TICKS + 50, () => [{ use: true }]);
    expect([w.plant!.end !== null, w.winner]).toEqual([true, null]); // still holding it does not defuse it
    run(w, 1);
    expect(of(run(w, DEFUSE_TICKS, () => [{ use: true }]), 'end')).toEqual([['end', TERRORISTS, 'defused']]);
    const other = ready('B', 't').w;
    other.players[0].soldier!.health = 0;
    other.players[0].alive = false;
    run(other, 3);
    expect([other.players[0].alive, other.players[0].soldier!.health, other.plant!.carrier]).toEqual([true, 100, 0]);
  });
});

describe('how a round ends', () => {
  const kill = (w: World, ...slots: number[]) => {
    w.hazards.push({ tick: w.tick + 1, tiles: new Set(slots.map((slot) => tileAt(w, w.players[slot].x, w.players[slot].y))), by: -1, cause: 'bomb' });
    return of(run(w, 2), 'end');
  };

  it('when one side is out, the others win', () => {
    expect(kill(battle('ttcc'), 2, 3)).toEqual([['end', TERRORISTS, 'dead']]);
    expect(kill(battle('ttcc'), 0, 1)).toEqual([['end', COUNTER, 'dead']]);
    expect(kill(battle('ttcc'), 0, 2)).toEqual([]);
    expect(kill(battle('ttcc'), 0, 1, 2, 3)).toEqual([['end', COUNTER, 'dead']]);
  });

  it('but once it is planted, somebody has to defuse it', () => {
    const planted = () => {
      const w = battle('tcc');
      Object.assign(w.plant!, { carrier: null, ...site(0, 'A'), end: 2400 });
      return w;
    };
    const w = planted();
    expect(kill(w, 0)).toEqual([]);
    run(w, 1);
    put(w, 1, w.plant!.x, w.plant!.y);
    expect(of(run(w, DEFUSE_TICKS, () => [undefined, { use: true }]), 'end')).toEqual([['end', COUNTER, 'defused']]);
    const late = planted();
    kill(late, 0);
    expect(of(run(late, 2400), 'end')).toEqual([['end', TERRORISTS, 'exploded']]);
    expect(kill(planted(), 1, 2)).toEqual([['end', TERRORISTS, 'dead']]);
    expect(kill(planted(), 0, 1, 2)).toEqual([['end', TERRORISTS, 'dead']]);
  });

  it('when the time is up and nothing is planted, the counter-terrorists win', () => {
    const w = battle('tc');
    expect(of(run(w, ROUND_TICKS - 1), 'end')).toEqual([]);
    expect(of(run(w, 1), 'end')).toEqual([['end', COUNTER, 'time']]);
    // After that nobody can die any more, or everything they have would be gone.
    expect(kill(w, 0)).toEqual([]);
    expect(w.players[0].alive).toBe(true);
  });
});

describe('money', () => {
  const poor = (money: number) => () => ({ ...freshOutfit(), money });
  const has = (w: World, slot = 0) => w.players[slot].soldier!.money;

  it('everything has its price, and everybody begins with 800 dollars, a bomb and a pistol', () => {
    const w = battle('tc', { outfit: freshOutfit });
    expect(w.players.map((p) => [p.soldier!.money, p.soldier!.kit, p.loadout, p.weapon])).toEqual([
      [START_MONEY, false, [WEAPON.bomb, WEAPON.gun, null, null], WEAPON.gun],
      [START_MONEY, false, [WEAPON.bomb, WEAPON.gun, null, null], WEAPON.gun],
    ]);
    for (const { item, price } of WARES) {
      const rich = battle('tc');
      expect(of(buyItem(rich, 1, item), 'bought'), `${item}`).toEqual([['bought', 1, item]]);
      expect(has(rich, 1)).toBe(MAX_MONEY - price);
      const [p, short] = [battle('tc', { outfit: poor(price) }), battle('tc', { outfit: poor(price - 1) })];
      expect([buyItem(p, 1, item).length > 0, buyItem(short, 1, item).length, has(short, 1)]).toEqual([true, 0, price - 1]);
    }
  });

  it('puts what you buy into its slot', () => {
    const w = battle('tc');
    const [p, q] = w.players;
    for (const item of [RIFLE, WEAPON.satchel, WEAPON.satchel, SMOKE, FRAG, WEAPON.flashbang, WEAPON.flashbang]) expect(buyItem(w, 0, item)).toHaveLength(1);
    expect(p.loadout).toEqual([WEAPON.bomb, RIFLE, WEAPON.satchel, SMOKE]);
    expect([p.weapon, p.ammo[RIFLE], p.ammo[WEAPON.satchel], p.ammo[FRAG], p.ammo[SMOKE], p.ammo[WEAPON.flashbang]]).toEqual([RIFLE, 90, 2, 1, 1, 2]);
    const money = has(w);
    for (const item of [RIFLE, WEAPON.satchel, FRAG, SMOKE, WEAPON.flashbang, KIT]) expect(buyItem(w, 0, item)).toHaveLength(0); // full, and the kit is for the others
    expect(has(w)).toBe(money);
    buyItem(w, 1, KIT);
    expect([q.soldier!.kit, buyItem(w, 1, KIT).length]).toEqual([true, 0]);
  });

  it('a second gun replaces the first one, which is there for a friend', () => {
    const w = battle('ttc');
    buyItem(w, 0, RIFLE);
    w.players[0].ammo[RIFLE] = 55;
    const events = buyItem(w, 0, WEAPON.rocket);
    expect(of(events, 'item').map(([, , , kind, n]) => [kind, n])).toEqual([[RIFLE, 55]]);
    const [item] = w.items;
    put(w, 1, columnOf(w, item.i), rowOf(w, item.i));
    expect(gunOffer(w, w.players[1])).toEqual({ i: item.i, kind: RIFLE, instead: null });
    run(w, 3);
    expect(w.players[1].weapon).toBe(WEAPON.gun); // not without the button
    run(w, 1, () => [undefined, { use: true }]);
    expect([w.players[1].weapon, w.players[1].ammo[RIFLE], w.items.length]).toEqual([RIFLE, 55, 0]);
  });

  it('is only spent at home, in the first 20 seconds, and never on what does not work', () => {
    const w = battle('tc');
    const [p] = w.players;
    const why = (item: number, slot = 0, ownScreens = true) => refusal({ tick: w.tick, map: w.map, ownScreens }, w.players[slot], WARES.find((ware) => ware.item === item)!);
    expect([why(RIFLE), why(KIT), why(KIT, 1), why(WEAPON.flashbang), why(WEAPON.flashbang, 0, false)]).toEqual([null, 'side', null, null, 'screen']);
    const { x, y } = p;
    put(w, 0, 40, 30);
    expect([why(RIFLE), buyItem(w, 0, RIFLE).length]).toEqual(['place', 0]);
    put(w, 0, x, y);
    p.soldier!.money = 100;
    expect(why(RIFLE)).toBe('money');
    p.soldier!.money = 9000;
    w.tick = MARKET_TICKS - 1;
    expect(why(RIFLE)).toBeNull();
    w.tick = MARKET_TICKS;
    expect([why(RIFLE), buyItem(w, 0, RIFLE).length]).toEqual(['time', 0]);
  });

  it('comes for kills, planting and defusing', () => {
    const w = battle('ttcc', { outfit: poor(1000), friendlyFire: true });
    w.players.forEach((_, slot) => put(w, slot, 14 + 2 * slot, 46));
    for (const slot of [1, 2]) w.players[slot].soldier!.health = 1;
    run(w, 10, (t) => [{ aim: EAST, fire: t === 0 }]);
    expect([w.players[1].alive, has(w)]).toEqual([false, 700]); // one of their own
    run(w, 20, (t) => [{ aim: EAST, fire: t === 0 }]);
    expect([w.players[2].alive, has(w)]).toEqual([false, 1000]);
    const at = site(0, 'B');
    put(w, 0, at.x, at.y);
    w.plant!.carrier = 0;
    run(w, PLANT_TICKS + 1, (t) => [{ use: t > 0 }]);
    expect(has(w)).toBe(1300);
    put(w, 3, at.x, at.y);
    run(w, DEFUSE_TICKS + 1, (t) => [undefined, undefined, undefined, { use: t > 0 }]);
    expect(has(w, 3)).toBe(1300);
  });

  it('what somebody had lies there for the others when they are dead', () => {
    const w = hall('tct');
    for (const item of [RIFLE, WEAPON.satchel, FRAG, KIT, WEAPON.flashbang]) {
      if (item === KIT) w.players[1].soldier!.kit = true;
      else give(w.players[1], item);
    }
    w.players[1].loadout[GUN_SLOT] = RIFLE;
    w.players[1].soldier!.health = 1;
    put(w, 1, 24, 40);
    run(w, 20, (t) => [{ aim: EAST, fire: t === 0 }]);
    w.winner = null;
    expect(w.items.map(({ kind, n }) => [kind, n])).toEqual([[RIFLE, 90], [WEAPON.satchel, 1], [WEAPON.satchel, 1], [FRAG, 1], [WEAPON.flashbang, 1], [WEAPON.flashbang, 1], [KIT, 1]]);
    const [p] = w.players;
    for (const { i } of [...w.items]) {
      put(w, 0, columnOf(w, i), rowOf(w, i));
      run(w, 1);
      w.winner = null;
    }
    expect([p.ammo[WEAPON.satchel], p.ammo[FRAG], p.ammo[WEAPON.flashbang], p.soldier!.kit, p.weapon]).toEqual([2, 1, 2, false, WEAPON.gun]);
    expect(w.items.map(({ kind }) => kind)).toEqual([RIFLE, KIT]); // a gun takes a key, and a kit is no use to them
  });
});

describe('a match', () => {
  const play = (match: Match, winner: number): Match => {
    const next = countRound(match, winner);
    return next.winner === null ? nextRound(next) : next;
  };

  it('goes to whoever wins 13 rounds first, and the sides change places after 12', () => {
    let match = newMatch(13);
    expect(halfOf(13)).toBe(12);
    for (let n = 0; n < 12; n++) {
      expect(match.isHalfTime).toBe(false);
      match = play(match, TERRORISTS);
    }
    expect([match.round, match.score, match.losses, match.winner]).toEqual([13, [0, 12], [1, 1], null]); // who had won is on the other side now
    expect(play(match, COUNTER)).toMatchObject({ winner: COUNTER, score: [0, 13], round: 13 });
    for (let n = 0; n < 11; n++) match = play(match, TERRORISTS);
    expect([match.round, match.score, match.winner]).toEqual([24, [11, 12], null]);
    expect(play(match, TERRORISTS)).toMatchObject({ winner: -1, score: [12, 12] });
    expect(play(match, COUNTER)).toMatchObject({ winner: COUNTER, score: [11, 13] });
  });

  it('can be shorter', () => {
    let match = newMatch(3);
    match = play(play(match, COUNTER), COUNTER);
    expect([match.round, match.score]).toEqual([3, [2, 0]]);
    expect(play(match, TERRORISTS).winner).toBe(TERRORISTS);
  });

  it('pays the winners, and the others the more the longer they lose', () => {
    let match = newMatch(13);
    expect(wages(match, TERRORISTS, 'dead', false)).toEqual([3250, 1900]);
    expect(wages(match, TERRORISTS, 'exploded', true)).toEqual([3500, 1900]);
    expect(wages(match, COUNTER, 'time', false)).toEqual([1900, 3250]);
    expect(wages(match, COUNTER, 'defused', true)).toEqual([2700, 3500]);
    const lost = [];
    for (let n = 0; n < 6; n++) {
      lost.push(wages(match, COUNTER, 'dead', false)[TERRORISTS]);
      match = play(match, COUNTER);
    }
    expect(lost).toEqual([1900, 2400, 2900, 3400, 3400, 3400]);
    match = play(match, TERRORISTS);
    expect(wages(match, COUNTER, 'dead', false)[TERRORISTS]).toBe(2900);
  });

  it('whoever survives keeps what they have, with full guns, and everybody else starts over', () => {
    const w = battle('ttc', { outfit: () => ({ ...freshOutfit(), money: 5000 }) });
    for (const slot of [0, 1]) for (const item of [RIFLE, FRAG]) buyItem(w, slot, item);
    buyItem(w, 2, KIT);
    w.players[0].ammo[RIFLE] = 3;
    w.players[1].alive = false;
    const next = outfitsAfter(w, newMatch(13), COUNTER, 'time');
    expect(next.map(({ money }) => money)).toEqual([2000 + 1900, 2000 + 1900, 4600 + 3250]);
    expect(next.map(({ gun, kit }) => [gun, kit])).toEqual([[RIFLE, false], [WEAPON.gun, false], [WEAPON.gun, true]]);
    const again = battle('ttc', { outfit: (slot) => next[slot] });
    expect(again.players.map((p) => [p.weapon, p.ammo[p.weapon], p.ammo[FRAG], p.soldier!.health])).toEqual([[RIFLE, 90, 1, 100], [WEAPON.gun, 30, 0, 100], [WEAPON.gun, 30, 0, 100]]);
    expect(outfitOf(again.players[0])).toEqual(next[0]);
  });

  it('counts kills and deaths', () => {
    let match = addRecord(newMatch(13), 7, { kills: 1 });
    match = addRecord(addRecord(match, 7, { kills: 1 }), 9, { deaths: 1 });
    expect(match.records).toEqual({ 7: { kills: 2, deaths: 0 }, 9: { kills: 0, deaths: 1 } });
  });
});

describe('a whole round', () => {
  it('with eight players who do anything at all, on both maps: it always ends, and nothing breaks', () => {
    const endings = new Set<string>();
    for (let game = 0; game < 14; game++) {
      const map = game % 2;
      const w = battle('ttttcccc', { map, seed: game + 1, friendlyFire: game % 3 === 0 });
      let seed = game + 11;
      const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
      const goals = w.players.map((p) => (p.team === TERRORISTS || rnd() < 0.5 ? (rnd() < 0.5 ? 'A' : 'B') : rnd() < 0.5 ? 'A' : 'B') as 'A' | 'B');
      w.players.forEach((p) => WARES.forEach(({ item }) => rnd() < 0.5 && buyItem(w, p.slot, item)));
      // Everybody runs to one of the sites on the shortest way.
      const ways = (['A', 'B'] as const).map((name) => {
        const big = BIG_MAPS[map];
        const at = site(map, name);
        const far = new Map([[tileAt(big, at.x, at.y), 0]]);
        for (const [i, n] of far) for (const next of [i - 1, i + 1, i - big.width, i + big.width]) if (big.tiles[next] === FLOOR && !far.has(next)) far.set(next, n + 1);
        return far;
      });
      let ended: GameEvent | undefined;
      const isRight = (p: Player) =>
        Number.isFinite(p.x + p.y + p.soldier!.money) &&
        (!p.alive || w.tiles[tileAt(w, p.x, p.y)] === FLOOR) &&
        p.loadout.length === 4 &&
        p.loadout.includes(p.weapon) &&
        Object.entries(MOST).every(([kind, most]) => (p.ammo[Number(kind)] ?? 0) <= most);
      let wrong = 0;
      for (let t = 0; t < ROUND_TICKS + C4_TICKS + 10 && !ended; t++) {
        const events = run(w, 1, () =>
          w.players.map((p) => {
            const far = ways[goals[p.slot] === 'A' ? 0 : 1];
            const here = tileAt(w, p.x, p.y);
            const next = [here - 1, here + 1, here - w.width, here + w.width].filter((i) => far.has(i)).sort((a, b) => far.get(a)! - far.get(b)!)[0] ?? here;
            const move = far.get(here) === 0 ? null : Math.atan2(rowOf(w, next) - p.y, columnOf(w, next) - p.x);
            const enemy = w.players.find((q) => q.alive && q.team !== p.team && Math.hypot(q.x - p.x, q.y - p.y) < 14);
            const aim = enemy ? Math.atan2(enemy.y - p.y, enemy.x - p.x) + (rnd() - 0.5) * 0.4 : (move ?? 0);
            const job = jobOf(w, p);
            return { move, aim, fire: enemy !== undefined && t % 5 < 3, use: job !== null, change: rnd() < 0.01 ? 3 + Math.floor(rnd() * 4) : 0, reach: rnd() * 9, second: rnd() < 0.01 };
          }),
        );
        [ended] = of(events, 'end');
        wrong += w.players.filter((p) => !isRight(p)).length;
      }
      expect(wrong).toBe(0);
      expect(ended, `game ${game}`).toBeDefined();
      endings.add(`${ended![1]} ${ended![2]}`);
    }
    expect(endings.size).toBeGreaterThanOrEqual(2);
  });
});
