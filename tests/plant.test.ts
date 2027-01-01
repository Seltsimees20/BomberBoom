import { describe, expect, it, afterEach, vi } from 'vitest';
import {
  changePadMap, changePads, padMapOf, settings, withButton, DEFAULT_CONTROLS, allSlots, isOrder, keyAt, readControls, readSettings, rebind,
} from '../src/app/settings';
import { OWN_SHOTS, addressesOf, soundOf } from '../src/audio/audio';
import { GUNSHOTS, gunshot } from '../src/audio/effects';
import { SONGS, edgesOf, songOf } from '../src/audio/music';
import type { SfxName } from '../src/audio/names';
import { recruit } from '../src/game/bots';
import {
  BOMB_FUSE, BULLET_SPEED, CHAIN_DELAY, FLASHBANG_SPEED, ROCKET_SPEED, TPS, WEAPON, GRID_H, GRID_W, WEAPONS, DEFAULT_ORDER, INFINITE,
  CAGE_FUSE, FATE, SNAIL_PACE, WHEEL_TICKS,
} from '../src/game/constants';
import { buyItem, changeRules, createWorld, crossTiles, punish, removePlayer, sellItem, squareTiles, stepWorld } from '../src/game/engine';
import { MAPS } from '../src/game/maps';
import { MODES, HILL_MAPS } from '../src/game/modes';
import {
  AMMO, AUTO_PISTOL, AUTO_SNIPER, BLOCK, BOMB_SLOT, BURN, BURST_PISTOL, COLUMNS, COUNTER, DEFUSE_TICKS, C4_TICKS, DUALS, FADE_TICKS, FIREBOMB, FIRE_TICKS, FRAG,
  FREEZE_TICKS, GEAR_SLOT, GRENADES, GRENADE_SLOT, GUNS, KIT, KIT_TICKS, LIGHT_RIFLE, MACHINE_GUN, MAIN_SLOT, MARKET_TICKS, MAX_MONEY, MOST, PISTOLS,
  PISTOL_SLOT, PLANT_TICKS, QUIET_RIFLE, QUIET_SMG, REVOLVER, RIFLE, ROUND_TICKS, SCOUT, SHOTGUN, SMG, SMOKE, SMOKE_TICKS, SNIPER, SPEED,
  START_MONEY, TERRORISTS, THROW_RANGE, WARES, addRecord, bareOutfit, burstTiles, castRay, countRound, freshOutfit, gunOffer, halfOf, jobOf,
  isGun, newMatch, nextRound, outfitOf, outfitsAfter, refillOf, refusal, richOutfit, siteName, slotOf, wages, type Match, type Outfit,
} from '../src/game/plant';
import { BIG_MAPS, Zone, zoneAt } from '../src/game/sites';
import { punisherOf } from '../src/game/teams';
import {
  BEFORE_START, FLOOR, ShotKind, StrikeKind, WALL, block, brick, columnOf, isBorder, isBrick, packOrders, readOrders, rowOf, tileAt, isFort,
  BTN_FIRE, BTN_FREE, BTN_NEXT, BTN_PACE, BTN_PREV, BTN_SECOND, BTN_STEP, BTN_TAKE, DX, DY, btnElse, btnLook, btnTile, mergeInput,
  BTN_LOOK_AHEAD, btnWeapon, type GameEvent, type Orders, type Player, type World,
} from '../src/game/types';
import { DEFAULT_PAD, Pad, Pads, buttonName, padLabel, padName, stickName, PAD_ACTIONS, type PadMap } from '../src/input/gamepad';
import { Hands, atKeyboard, describePad, findWishes, type ChosenPad } from '../src/input/hands';
import { ClickGuard, Keyboard, MouseClock, keyName } from '../src/input/keyboard';
import { addressOf, isValidName } from '../src/net/mailbox';
import { Film, SCENES, type SceneName } from '../src/play/scenes';
import type { FramePlayer } from '../src/play/session';
import { blinded, clarityOf } from '../src/play/sight';
import { DEFAULT_TOUCH, THUMB_BUTTONS, readTouch, type Place } from '../src/input/touch';
import { arrange, fromEdges, placesOf, spaceBelow, usualPlaces, type Situation } from '../src/ui/layout';
import { of, DOWN, LEFT, RIGHT, UP, place, run as playOn, world } from './helpers';

// --- Bomb plant ----------------------------------------------------------------------------------

// Bomb plant mode: the big maps, moving and shooting in every direction, planting and defusing, money, and
// how rounds and matches end.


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
  p.loadout = p.loadout.with(slotOf(weapon), weapon);
  p.weapon = weapon;
  if (slotOf(weapon) === PISTOL_SLOT) p.soldier!.pistol = weapon;
};

describe('the big maps', () => {
  it('there are six, wider than the screen, and everything can be reached without breaking a brick', () => {
    expect(new Set(BIG_MAPS.map(({ name }) => name)).size).toBe(6);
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
  /** Fires as fast as it goes, until the other one is dead. */
  const duel = (gun: number, far: number) => {
    const w = hall();
    give(w.players[0], gun);
    put(w, 1, 20 + far, 40);
    const events: GameEvent[] = [];
    while (w.players[1].alive && w.tick < 900) events.push(...run(w, 1, () => [{ aim: EAST, fire: w.tick % 2 === 0 }]));
    return { w, events };
  };

  it('after a shot with the sniper rifle the pistol is ready soon, but the rifle needs as long as ever', () => {
    const w = hall('tc');
    const [p] = w.players;
    give(p, SNIPER);
    const fired: [tick: number, weapon: number | undefined][] = [];
    const tick = (orders: Partial<Orders>) => {
      for (const e of run(w, 1, () => [{ aim: NORTH, ...orders }])) {
        if (e[0] === 'shot') fired.push([w.tick, e[8]]);
        if (e[0] === 'ray') fired.push([w.tick, SNIPER]);
      }
    };
    const press = (count: number) => {
      for (let t = 0; t < 200 && fired.length < count; t++) tick({ fire: t % 2 === 0 });
    };
    press(1);
    tick({ change: PISTOL_SLOT + 3 });
    press(2);
    tick({ change: MAIN_SLOT + 3 });
    press(3);
    const [first, second, third] = fired;
    expect(fired.map(([, weapon]) => weapon)).toEqual([SNIPER, WEAPON.gun, SNIPER]);
    expect(second[0] - first[0]).toBeLessThan(20);
    expect(third[0] - first[0]).toBe(GUNS[SNIPER].pause);
  });

  it('every gun needs so many hits: four with the pistol, and only one with the sniper rifle', () => {
    for (const [gun, hits, cause] of [
      [WEAPON.gun, 4, 'gun'], [DUALS, 5, 'duals'], [BURST_PISTOL, 4, 'burst'], [AUTO_PISTOL, 5, 'autopistol'], [REVOLVER, 2, 'revolver'],
      [SMG, 5, 'smg'], [QUIET_SMG, 4, 'quietsmg'], [MACHINE_GUN, 4, 'machinegun'],
      [SCOUT, 2, 'scout'], [LIGHT_RIFLE, 4, 'lightrifle'], [RIFLE, 3, 'rifle'], [QUIET_RIFLE, 3, 'quietrifle'], [SNIPER, 1, 'sniper'], [AUTO_SNIPER, 2, 'autosniper'],
    ] as const) {
      // What the buy menu says about it is true.
      const about = WARES.find((ware) => ware.item === gun)?.about;
      if (about) expect(about, cause).toMatch(hits === 1 ? /One hit is enough/ : new RegExp(`\\b${hits} hits`));
      if (about) expect(about, cause).toContain(`${GUNS[gun].bullets} bullets`);
      const { w, events } = duel(gun, 3);
      expect(of(events, 'hurt'), cause).toHaveLength(hits - 1);
      expect(of(events, 'die').map(([, slot, by, how]) => [slot, by, how])).toEqual([[1, 0, cause]]);
      expect(w.players[0].soldier!.money).toBe(MAX_MONEY); // there is no more than that
    }
  });

  it('a shotgun fires seven bullets at once: deadly right in front of somebody, and hardly anything from far away', () => {
    const shots = ({ events }: ReturnType<typeof duel>) => of(events, 'sfx').filter(([, name]) => name === 'shootShotgun').length;
    expect(of(duel(SHOTGUN, 1.5).events, 'die').map(([, , , how]) => how)).toEqual(['shotgun']);
    expect([1.5, 4, 8].map((far) => shots(duel(SHOTGUN, far)))).toEqual([1, 2, expect.any(Number)]);
    expect(shots(duel(SHOTGUN, 8))).toBeGreaterThan(2);
    const w = hall();
    give(w.players[0], SHOTGUN);
    put(w, 1, 20, 50);
    const [first, ...others] = of(run(w, 1, () => [{ aim: EAST, fire: true }]), 'shot');
    expect([first, ...others].map(([, , , x, y, , slot, , weapon]) => [x, y, slot, weapon])).toEqual(Array.from({ length: 7 }, () => [20, 40, 0, SHOTGUN]));
    const angles = [first, ...others].map(([, , , , , , , angle]) => angle!);
    expect(angles).toEqual(angles.toSorted((a, b) => a - b)); // side by side
    expect(Math.max(...angles) - Math.min(...angles)).toBeGreaterThan(0.28);
    expect(w.players[0].ammo[SHOTGUN]).toBe(23); // that was a single shot
    // They get 10 tiles far, and then they are gone.
    run(w, 29);
    expect(w.shots.map((s) => s.flown)).toEqual(Array.from({ length: 7 }, () => expect.closeTo(10, 0)));
    run(w, 2);
    expect(w.shots).toHaveLength(0);
    put(w, 1, 30.6, 40);
    run(w, 20);
    expect(of(run(w, 60, (t) => [{ aim: EAST, fire: t === 0 }]), 'hurt')).toHaveLength(0);
  });

  describe('a bullet from the sniper rifle is there at once', () => {
    const aimed = (sides = 'tc', options: Parameters<typeof hall>[1] = {}) => {
      const w = hall(sides, options);
      give(w.players[0], SNIPER);
      put(w, 0, 10, 40);
      return w;
    };
    const fire = (w: World, ticks = 2, aim = EAST) => run(w, ticks, (t) => [{ aim, fire: t === 0 }]);

    it('all across the map, and no bullet flies anywhere', () => {
      const w = aimed();
      put(w, 1, 75, 40);
      const events = fire(w);
      expect(of(events, 'die').map(([, slot, by, how]) => [slot, by, how])).toEqual([[1, 0, 'sniper']]);
      expect(of(events, 'ray')).toEqual([['ray', 0, 10, 40, expect.closeTo(75 - 0.45 - 0.05, 5), 40, SNIPER]]);
      expect([of(events, 'shot').length, of(events, 'shot-').length, w.shots.length]).toEqual([0, 0, 0]);
      // The others still take their time.
      const slow = aimed();
      give(slow.players[0], RIFLE);
      put(slow, 1, 75, 40);
      expect(of(fire(slow, 60), 'hurt')).toHaveLength(0);
    });

    it('in every direction, up to the first wall, brick or player', () => {
      for (let n = 0; n < 24; n++) {
        const w = aimed();
        const aim = (n * Math.PI) / 12;
        put(w, 0, 42, 28);
        put(w, 1, 42 + Math.cos(aim) * 20, 28 + Math.sin(aim) * 20);
        expect(of(fire(w, 2, aim), 'die'), `${n}`).toHaveLength(1);
      }
      const w = aimed('tcc');
      put(w, 1, 30, 40);
      put(w, 2, 40, 40);
      expect(of(fire(w), 'die').map((e) => e[1])).toEqual([1]);
      const walled = aimed();
      put(walled, 1, 40, 40);
      walled.tiles[tileAt(walled, 30, 40)] = brick(1);
      expect(of(fire(walled), 'ray')[0][4]).toBeCloseTo(29.45, 5);
      expect([walled.players[1].alive, walled.tiles[tileAt(walled, 30, 40)]]).toEqual([true, FLOOR]);
      run(walled, 90);
      expect(of(fire(walled), 'die')).toHaveLength(1); // now the way is free
    });

    it('goes past the own side, and sets off what lies in its way', () => {
      const w = aimed('ttc');
      put(w, 1, 20, 40);
      put(w, 2, 60, 40);
      expect(of(fire(w), 'die').map((e) => e[1])).toEqual([2]);
      const dangerous = aimed('ttc', { friendlyFire: true });
      put(dangerous, 1, 20, 40);
      put(dangerous, 2, 60, 40);
      expect(of(fire(dangerous), 'die').map((e) => e[1])).toEqual([1]);
      const trap = aimed();
      put(trap, 1, 70, 20);
      trap.charges.push({ id: trap.nextId++, x: 50, y: 40, owner: 1, fuse: Infinity, chain: 0 });
      const events = fire(trap, 4);
      expect(of(events, 'blast').length).toBeGreaterThan(0);
      expect(of(events, 'ray')[0][4]).toBeLessThan(50);
    });
  });

  it('heavy guns slow you down, but only while they are in your hands', () => {
    const w = hall();
    const distance = (weapon: number) => {
      give(w.players[0], weapon);
      put(w, 0, 20, 40);
      run(w, 60, () => [{ move: EAST }]);
      return w.players[0].x - 20;
    };
    for (const [weapon, tiles] of [[WEAPON.gun, 8], [SMG, 8], [MACHINE_GUN, 6], [SNIPER, 6.4], [WEAPON.bomb, 8]] as const) expect(distance(weapon), `${weapon}`).toBeCloseTo(tiles, 6);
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

  it('fires for as long as the button is held, or once for every press', () => {
    for (const [weapon, { pause, isAutomatic, bullets, burst }] of Object.entries(GUNS)) {
      const w = hall();
      give(w.players[0], Number(weapon));
      w.players[0].ammo[Number(weapon)] = Math.max(2, bullets);
      put(w, 1, 20, 50);
      const sounds = of(run(w, 60, () => [{ aim: NORTH, fire: true }]), 'sfx').length;
      expect(sounds, weapon).toBe(isAutomatic ? Math.ceil(60 / pause) : burst);
    }
  });

  describe('the burst pistol', () => {
    const armed = () => {
      const w = hall('tc');
      give(w.players[0], BURST_PISTOL);
      put(w, 1, 20, 50);
      return w;
    };
    /** At which ticks it fires while somebody does this. */
    const shots = (w: World, ticks: number, orders: (t: number) => Partial<Orders>) => {
      const found: number[] = [];
      for (let t = 0; t < ticks; t++) if (of(run(w, 1, () => [{ aim: NORTH, ...orders(t) }]), 'shot').some((e) => e[8] === BURST_PISTOL)) found.push(t);
      return found;
    };

    it('fires three bullets for one press, one right after the other, and then it needs a moment', () => {
      const w = armed();
      expect(shots(w, 60, (t) => ({ fire: t === 0 }))).toEqual([0, 3, 6]); // nobody has to hold the button
      expect(w.players[0].ammo[BURST_PISTOL]).toBe(33);
      expect(shots(w, 60, () => ({ fire: true }))).toEqual([0, 3, 6]); // and that does not give any more
      run(w, 1);
      expect(shots(w, 40, (t) => ({ fire: t % 2 === 0 }))).toEqual([0, 3, 6, 24, 27, 30]);
      // In all it has a whole number of bursts, like every gun that has them.
      for (const { bullets, burst } of Object.values(GUNS)) expect(bullets % burst).toBe(0);
      expect(shots(w, 900, (t) => ({ fire: t % 2 === 0 }))).toHaveLength(24); // all that is left
      expect([w.players[0].weapon, w.players[0].loadout[PISTOL_SLOT]]).toEqual([WEAPON.gun, WEAPON.gun]);
    });

    it('whoever changes the weapon in the middle of it does not fire the rest, not even later', () => {
      const w = armed();
      expect(shots(w, 60, (t) => ({ fire: t === 0, change: t === 4 ? BOMB_SLOT + 3 : 0 }))).toEqual([0, 3]);
      expect([w.players[0].weapon, w.players[0].ammo[BURST_PISTOL]]).toEqual([WEAPON.bomb, 33]);
      expect(shots(w, 60, (t) => ({ change: t === 0 ? PISTOL_SLOT + 3 : 0 }))).toEqual([]);
      expect(w.players[0].weapon).toBe(BURST_PISTOL);
    });

    it('nor does whoever picks it up from somebody who died while they were firing it', () => {
      const w = armed();
      shots(w, 2, (t) => ({ fire: t === 0 }));
      w.hazards.push({ tick: w.tick + 1, tiles: new Set([tileAt(w, 20, 40)]), by: -1, cause: 'bomb' });
      run(w, 20);
      expect(w.players[0].alive).toBe(false);
      expect(w.items.filter((item) => item.kind === BURST_PISTOL).map((item) => item.n)).toEqual([33]);
    });
  });

  it('a silenced gun does not give somebody away for long who hides', () => {
    for (const [gun, isLong] of [[RIFLE, true], [WEAPON.gun, true], [QUIET_RIFLE, false], [QUIET_SMG, false]] as const) {
      const w = hall('tc');
      const [p] = w.players;
      give(p, gun);
      put(w, 1, 20, 50);
      run(w, 60, () => [{ aim: NORTH, pace: true }]);
      expect(p.soldier!.shown).toBe(0);
      run(w, 1, () => [{ aim: NORTH, pace: true, fire: true }]);
      expect(p.soldier!.shown).toBeGreaterThan(20); // everybody sees them at first
      run(w, FADE_TICKS + 2, () => [{ aim: NORTH, pace: true }]);
      expect(p.soldier!.shown > 0, `${gun}`).toBe(isLong);
    }
  });

  it('all three sniper rifles hit at once, and see further. Nothing else does', () => {
    for (const [kind, { isInstant, hasScope }] of Object.entries(GUNS)) {
      expect([isInstant, hasScope], kind).toEqual(Array(2).fill([SCOUT, SNIPER, AUTO_SNIPER].includes(Number(kind))));
      if (!isInstant) continue;
      const w = hall('tc');
      give(w.players[0], Number(kind));
      put(w, 0, 10, 40);
      put(w, 1, 70, 40);
      const events = run(w, 2, (t) => [{ aim: EAST, fire: t === 0 }]);
      expect(of(events, 'ray').map((e) => e[6])).toEqual([Number(kind)]);
      expect(w.players[1].soldier!.health <= 100 - Math.min(100, GUNS[Number(kind)].damage), kind).toBe(true);
    }
  });

  it('a rifle fires 10 times in a second, and however fast somebody clicks, there is a limit', () => {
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
    expect(w.items.every(({ kind }) => kind === AMMO)).toBe(true); // there is nothing else in a brick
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

  it('a rocket blows a hole of 5 x 5 tiles, and you have the pistol in your hand when they are used up', () => {
    const w = hall();
    give(w.players[0], WEAPON.rocket);
    put(w, 1, 40, 42);
    w.tiles[tileAt(w, 41, 40)] = WALL;
    w.tiles[tileAt(w, 40, 38)] = brick(5);
    const events = run(w, 120, (t) => [{ aim: EAST, fire: t === 0 }]);
    expect(of(events, 'blast').map(([, kind, tiles, by]) => [kind, tiles.length, by])).toEqual([['rocket', 24, 0]]);
    expect(of(events, 'die').map(([, slot, by, how]) => [slot, by, how])).toEqual([[1, 0, 'rocket']]);
    expect(w.tiles[tileAt(w, 40, 38)]).toBe(FLOOR);
    expect(w.players[0].weapon).toBe(WEAPON.rocket);
    w.winner = null;
    run(w, 10, (t) => [{ aim: WEST, fire: t === 0 }]);
    expect([w.players[0].weapon, w.players[0].loadout, w.players[0].ammo[WEAPON.gun]]).toEqual([WEAPON.gun, [WEAPON.rocket, WEAPON.gun, WEAPON.bomb, null, null], 30]);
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
    const thrown = run(w, 25, (t) => [undefined, { aim: NORTH, reach: 4, fire: t === 0 }]);
    expect(of(thrown, 'strike').map(([, s]) => [s.ex, s.ey])).toEqual([[30, 40]]);
    put(w, 1, 60, 50);
    put(w, 0, 26, 40);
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

  it('all go off half a second after they have landed, near or far', () => {
    for (const [kind, what] of [[FRAG, 'blast'], [SMOKE, 'smoke'], [WEAPON.flashbang, 'flash']] as const) {
      for (const reach of [1, 6, 10]) {
        const { w, events } = thrown(kind, reach);
        expect(of(events, 'strike').map(([, s]) => [s.ex, s.ey])).toEqual([[20 + reach, 40]]);
        const flight = (reach / FLASHBANG_SPEED) * TPS;
        expect(of(run(w, flight + 0.5 * TPS - 1), what)).toHaveLength(0);
        expect(of(run(w, 1), what)).toHaveLength(1);
      }
    }
  });

  it('a frag grenade takes 5 x 5 tiles, and kills at once', () => {
    const { w } = thrown(FRAG);
    put(w, 1, 28.4, 42.4);
    const events = run(w, 180);
    expect(of(events, 'blast').map(([, kind, tiles]) => [kind, tiles.length])).toEqual([['frag', 25]]);
    expect(of(events, 'die').map(([, slot, by, how]) => [slot, by, how])).toEqual([[1, 0, 'frag']]);
  });

  it('a flashbang blinds everybody who can see it, also those on the same side', () => {
    const w = hall('tcttc');
    w.players.forEach((p) => put(w, p.slot, 20 + 3 * p.slot, 40));
    put(w, 3, 40, 40);
    for (let y = 1; y < 55; y++) w.tiles[tileAt(w, 37, y)] = WALL; // the fourth one is behind that
    put(w, 4, 30, 44);
    const frame = { ...w, friendlyFire: false } as unknown as Parameters<typeof blinded>[0];
    expect([...blinded(frame, 26, 42, 0).keys()]).toEqual([0, 1, 2, 4]);
    expect([...blinded(frame, 26, 42, 1).keys()]).toEqual([0, 1, 2, 4]);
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

  it('a fire grenade sets 5 x 5 tiles on fire for 7 seconds, but nothing behind walls and bricks', () => {
    const { w } = thrown(FIREBOMB);
    const [[, fire]] = of(run(w, 180), 'fire');
    expect([fire.tiles.length, fire.t1 - fire.t0, fire.by]).toEqual([25, FIRE_TICKS, 0]);
    run(w, FIRE_TICKS + 60);
    expect(w.plant!.fires).toHaveLength(0);
    for (const [x, tile] of [[24, WALL], [27, brick(5)]] as const) for (let y = 1; y < 55; y++) w.tiles[tileAt(w, x, y)] = tile;
    put(w, 0, 25.5, 40);
    give(w.players[0], FIREBOMB);
    run(w, 1, () => [{ aim: EAST, reach: 0, fire: true }]);
    const [[, small]] = of(run(w, 60), 'fire');
    expect(new Set(small.tiles.map((i) => columnOf(w, i)))).toEqual(new Set([25, 26]));
    expect(w.tiles[tileAt(w, 27, 40)]).toBe(brick(5));
  });

  it('whoever stands in the fire loses 40 every second, and nobody of your own side without friendly fire', () => {
    const burn = (friendlyFire: boolean) => {
      const w = hall('ttcc', { friendlyFire });
      give(w.players[0], FIREBOMB);
      for (const [slot, x] of [[1, 27], [2, 25], [3, 29.6]]) put(w, slot, x, 41);
      const events = run(w, 1, () => [{ aim: EAST, reach: 6, fire: true }]);
      while (of(events, 'fire').length === 0) events.push(...run(w, 1));
      events.push(...run(w, 60));
      return { w, events, health: w.players.map((p) => p.soldier!.health) };
    };
    const { w, health } = burn(false);
    expect(health).toEqual([100, 100, 60, 100]);
    expect(burn(true).health).toEqual([100, 60, 60, 100]);
    const events = run(w, 100);
    expect(of(events, 'die').map(([, slot, by, how]) => [slot, by, how])).toEqual([[2, 0, 'fire']]);
    // Walking through it costs less.
    put(w, 3, 22, 40);
    const before = w.players[3].soldier!.health;
    run(w, 60, () => [undefined, undefined, undefined, { move: EAST }]);
    expect([w.players[3].x > 28.5, before - w.players[3].soldier!.health]).toEqual([true, 2 * BURN + BURN * Number(w.players[3].soldier!.health < before - 2 * BURN)]);
  });

  it('smoke puts a fire out', () => {
    const w = hall();
    const { x, y } = { x: 26, y: 40 };
    give(w.players[0], FIREBOMB);
    run(w, 70, (t) => [{ aim: EAST, reach: 6, fire: t === 0 }]);
    expect(w.plant!.fires).toHaveLength(1);
    put(w, 1, x, y);
    run(w, 30);
    const left = w.players[1].soldier!.health;
    expect(left).toBeLessThan(100);
    give(w.players[0], SMOKE);
    const events = run(w, 61, (t) => [{ aim: EAST, reach: 6, fire: t === 0 }]);
    expect(of(events, 'smoke')).toHaveLength(1);
    const then = w.players[1].soldier!.health;
    run(w, 120);
    expect(w.players[1].soldier!.health).toBe(then);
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
    for (const kind of [FRAG, SMOKE, WEAPON.flashbang, FIREBOMB]) p.ammo[kind] = 1;
    p.loadout = [RIFLE, WEAPON.gun, WEAPON.bomb, FRAG, null];
    p.ammo[RIFLE] = 90;
    p.weapon = RIFLE;
    const four = (times: number) => run(w, 2 * times, (t) => [{ change: t % 2 ? 0 : 3 + GRENADE_SLOT }]);
    const seen = [1, 1, 1, 1, 1].map((n) => (four(n), p.weapon));
    expect(seen).toEqual([FRAG, SMOKE, WEAPON.flashbang, FIREBOMB, FRAG]);
    run(w, 30, (t) => [{ aim: NORTH, fire: t === 0 }]);
    expect([p.weapon, p.loadout[GRENADE_SLOT], p.ammo[FRAG]]).toEqual([RIFLE, SMOKE, 0]);
    four(1);
    expect(p.weapon).toBe(SMOKE);
    run(w, 30, (t) => [{ aim: NORTH, fire: t === 0 }]);
    for (let n = 0; n < 2; n++) {
      four(1);
      run(w, 30, (t) => [{ aim: NORTH, fire: t === 0 }]);
    }
    expect([p.loadout[GRENADE_SLOT], p.weapon]).toEqual([null, RIFLE]);
    four(1);
    expect(p.weapon).toBe(RIFLE); // there is nothing in slot 4 any more
  });
});

describe('the other slots', () => {
  it('the bomb is there from the start, as often as you like, and satchels go off with secondary fire', () => {
    const w = hall();
    const [p] = w.players;
    expect(p.loadout).toEqual([null, WEAPON.gun, WEAPON.bomb, null, null]);
    run(w, 1, () => [{ change: BOMB_SLOT + 3 }]);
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

  it('takes three seconds to plant, at both sites of every map, and only there', () => {
    for (const map of BIG_MAPS.keys()) {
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

  it('can be heard: a voice and the keys of the code while they plant, and another voice and the tools while they defuse', () => {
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
    expect(sounds(100, hold)).toEqual(['defusing 1', ...Array(3).fill('tools 1')]);
    expect(sounds(5)).toEqual(['letGo 1']);
    expect(sounds(20, hold)).toEqual(['defusing 1']);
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

describe('hiding', () => {
  const shown = (w: World, ticks: number, orders: Partial<Orders> | undefined) => {
    run(w, ticks, () => [orders]);
    return w.players[0].soldier!.shown;
  };

  it('whoever stands still and holds the walk button is hardly there after a moment', () => {
    const w = hall();
    expect(w.players[0].soldier!.shown).toBe(FADE_TICKS);
    expect(shown(w, 60, {})).toBe(FADE_TICKS); // only standing still is not enough
    expect(shown(w, 60, { move: EAST, pace: true })).toBe(FADE_TICKS); // nor only the button
    expect(shown(w, 12, { pace: true })).toBe(FADE_TICKS - 12);
    expect(shown(w, 60, { pace: true, aim: NORTH })).toBe(0); // looking around is fine
    expect(shown(w, 1, { pace: true, move: WEST })).toBe(FADE_TICKS);
    expect(shown(w, 60, { pace: true })).toBe(0);
    expect(shown(w, 1, {})).toBe(FADE_TICKS); // let go
  });

  it('a shot, a hit, and working on the C4 show them for longer', () => {
    const w = hall();
    shown(w, 60, { pace: true });
    expect(shown(w, 1, { pace: true, fire: true, aim: NORTH })).toBeGreaterThan(2 * FADE_TICKS);
    expect(shown(w, 40, { pace: true })).toBeGreaterThan(FADE_TICKS);
    expect(shown(w, 60, { pace: true })).toBe(0);
    put(w, 1, 24, 40);
    run(w, 20, (t) => [{ pace: true }, { aim: WEST, fire: t === 0 }]);
    expect([w.players[0].soldier!.health, w.players[0].soldier!.shown > FADE_TICKS]).toEqual([75, true]);
    const b = battle('tc');
    const at = site(0, 'A');
    b.plant!.carrier = 0;
    put(b, 0, at.x, at.y);
    expect(shown(b, 100, { pace: true, use: true })).toBeGreaterThan(FADE_TICKS);
  });

  it('their own side still sees them, and the others only as well as a satchel', () => {
    const frame = (mine: number) => ({
      players: ['a', 'b', 'c'].map((name, slot) => ({ name, slot, team: slot === 2 ? 1 : 0, mine: slot === mine, soldier: { shown: slot === 0 ? 0 : FADE_TICKS } })) as unknown as FramePlayer[],
    });
    const seen = (mine: number, slot = 0) => clarityOf(frame(mine), frame(mine).players[slot]);
    expect([seen(0), seen(1), seen(2)]).toEqual([0.5, 0.7, 0.13]);
    expect([seen(0, 1), seen(2, 1), seen(0, 2)]).toEqual([1, 1, 1]);
  });
});

describe('the wheel for auto clickers in Bomb plant', () => {
  const caught = (kind: number, sides = 'tct') => {
    const w = hall(sides);
    punish(w, 0, kind);
    const spinning = run(w, WHEEL_TICKS, () => [{ move: EAST, fire: true, second: true, change: 2 }]);
    expect([w.players[0].x, w.players[0].y, spinning]).toEqual([20, 40, []]);
    return { w, p: w.players[0] };
  };

  it('bomb cage: takes all of their health, and nobody else is hurt', () => {
    const { w } = caught(FATE.cage);
    put(w, 0, 20.3, 40.4);
    put(w, 1, 21.2, 40);
    put(w, 2, 19, 40.2);
    const events = run(w, CAGE_FUSE + 10, () => [{ move: EAST }]);
    expect(of(events, 'bomb')).toHaveLength(9);
    expect(of(events, 'die').map((e) => e.slice(1, 4))).toEqual([[0, punisherOf(0), 'bomb']]);
    expect(w.players.map((p) => p.soldier!.health)).toEqual([100, 100, 100]);
    expect([w.players[1].soldier!.money, w.players[2].soldier!.money]).toEqual([hall('tct').players[1].soldier!.money, hall('tct').players[2].soldier!.money]);
  });

  it('grenades instead of an airstrike, one after the other, and running helps', () => {
    const { w } = caught(FATE.strike);
    const walls = w.tiles.slice();
    const events = run(w, 90);
    expect(of(events, 'strike').map(([, s]) => [s.kind, s.ex, s.ey])).toEqual([[StrikeKind.Frag, 20, 40], [StrikeKind.Frag, 20, 40]]);
    expect(of(events, 'die').map((e) => e.slice(1, 4))).toEqual([[0, punisherOf(0), 'frag']]);
    expect(w.tiles).toEqual(walls); // no walls are gone after that
    const quick = caught(FATE.strike);
    put(quick.w, 1, 21, 40);
    const run1 = run(quick.w, 7 * TPS, () => [{ move: quick.p.x > 60 ? WEST : EAST }]);
    expect(of(run1, 'strike')).toHaveLength(5);
    expect([quick.p.alive, quick.w.players[1].alive, quick.p.fate]).toEqual([true, true, null]);
  });

  it('empty pockets: the guns and grenades are gone, but not the bomb, the first pistol and the C4', () => {
    const w = hall('ttc');
    const [p] = w.players;
    for (const kind of [RIFLE, REVOLVER, FRAG, SMOKE]) give(p, kind);
    w.plant!.carrier = 0;
    const [money, bombs] = [p.soldier!.money, p.ammo[WEAPON.bomb]];
    punish(w, 0, FATE.pockets);
    run(w, WHEEL_TICKS);
    const events = run(w, 1);
    const lost = of(events, 'item').map((e) => e[3]);
    for (const kind of [RIFLE, REVOLVER, FRAG, SMOKE]) expect(lost).toContain(kind);
    expect(p.loadout).toEqual([null, WEAPON.gun, WEAPON.bomb, null, null]);
    expect([p.weapon, p.soldier!.pistol, p.soldier!.bought, p.soldier!.money, p.ammo[WEAPON.bomb], w.plant!.carrier]).toEqual([WEAPON.gun, WEAPON.gun, [], money, bombs, 0]);
    for (const { i } of w.items) expect(Math.hypot(columnOf(w, i) - 20, rowOf(w, i) - 40)).toBeGreaterThanOrEqual(4);
    expect(of(run(w, 20, () => [{ fire: true }]), 'shot').length).toBeGreaterThan(0); // the pistol works
  });

  it('mixed-up keys, a snail, and weapons that are jammed', () => {
    const mixed = caught(FATE.mixed);
    run(mixed.w, 30, () => [{ move: SOUTH, aim: EAST }]);
    expect([mixed.p.x, mixed.p.y < 39, mixed.p.soldier!.aim]).toEqual([20, true, EAST]);
    const usual = hall('tct');
    const snail = caught(FATE.snail);
    for (const w of [usual, snail.w]) run(w, 60, () => [{ move: EAST }]);
    expect((snail.p.x - 20) / (usual.players[0].x - 20)).toBeCloseTo(SNAIL_PACE, 2);
    const jammed = caught(FATE.jammed);
    const events = run(jammed.w, 8 * TPS, (t) => [{ move: EAST, fire: t % 20 < 10, second: t % 20 === 0 }]);
    expect([...of(events, 'shot'), ...of(events, 'bomb'), ...of(events, 'ray')]).toEqual([]);
    expect(jammed.p.x).toBeGreaterThan(30);
    expect(of(run(jammed.w, 40, (t) => [{ fire: t % 20 < 10 }]), 'shot').length).toBeGreaterThan(0);
  });

  it('nobody can go on with planting while it spins', () => {
    const w = battle('tc');
    const at = site(0, 'A');
    put(w, 0, at.x, at.y);
    w.plant!.carrier = 0;
    run(w, 100, () => [{ use: true }]);
    expect(w.players[0].soldier!.work).toBe(100);
    punish(w, 0, FATE.frozen);
    run(w, WHEEL_TICKS + 2.5 * TPS, () => [{ use: true }]);
    expect([w.players[0].soldier!.work, w.plant!.end, w.players[0].fate]).toEqual([0, null, null]);
  });

  it('hiccups: bombs that do not count as their own', () => {
    const { w, p } = caught(FATE.hiccups);
    put(w, 1, 20, 40);
    const events = run(w, 9 * TPS, () => [{ move: EAST }]);
    expect(of(events, 'bomb').map((e) => e[4])).toEqual(Array(6).fill(punisherOf(0)));
    expect([p.alive, w.players[1].alive]).toEqual([true, true]);
  });
});

describe('money', () => {
  const poor = (money: number) => () => ({ ...freshOutfit(), money });
  const has = (w: World, slot = 0) => w.players[slot].soldier!.money;

  it('everything has its price, and everybody begins with 800 dollars, a bomb and a pistol', () => {
    const w = battle('tc', { outfit: freshOutfit });
    expect(w.players.map((p) => [p.soldier!.money, p.soldier!.kit, p.loadout, p.weapon])).toEqual([
      [START_MONEY, false, [null, WEAPON.gun, WEAPON.bomb, null, null], WEAPON.gun],
      [START_MONEY, false, [null, WEAPON.gun, WEAPON.bomb, null, null], WEAPON.gun],
    ]);
    for (const { item, price } of WARES) {
      const rich = battle('tc');
      expect(of(buyItem(rich, 1, item), 'bought'), `${item}`).toEqual([['bought', 1, item]]);
      expect(has(rich, 1)).toBe(MAX_MONEY - price);
      const [p, short] = [battle('tc', { outfit: poor(price) }), battle('tc', { outfit: poor(price - 1) })];
      expect([buyItem(p, 1, item).length > 0, buyItem(short, 1, item).length, has(short, 1)]).toEqual([true, 0, price - 1]);
    }
  });

  it('there are five columns like in CS2, and what is cheap is at the top', () => {
    expect(COLUMNS.map(({ name }) => name)).toEqual(['Equipment', 'Pistols', 'Mid-tier', 'Rifles', 'Grenades']);
    for (const { name, wares } of COLUMNS) {
      expect(wares.length, name).toBeLessThan(7); // or it would not fit on a phone
      expect(wares.map(({ price }) => price), name).toEqual(wares.map(({ price }) => price).toSorted((a, b) => a - b));
    }
    const [equipment, pistols, middle, rifles, grenades] = COLUMNS.map(({ wares }) => wares.map(({ item }) => item));
    expect([equipment, grenades.toSorted()]).toEqual([[KIT, BLOCK, WEAPON.satchel], GRENADES.toSorted()]);
    expect([WEAPON.gun, ...pistols].toSorted()).toEqual(PISTOLS.toSorted());
    expect([...middle, ...rifles].every((item) => slotOf(item) === MAIN_SLOT)).toBe(true);
    // Every gun is in there once, except for the pistol that everybody has.
    expect([WEAPON.gun, ...pistols, ...middle, ...rifles].toSorted((a, b) => a - b)).toEqual(Object.keys(GUNS).map(Number).toSorted((a, b) => a - b));
  });

  it('puts what you buy into its slot', () => {
    const w = battle('tc');
    const [p, q] = w.players;
    for (const item of [RIFLE, WEAPON.satchel, WEAPON.satchel, SMOKE, FRAG, WEAPON.flashbang, WEAPON.flashbang]) expect(buyItem(w, 0, item)).toHaveLength(1);
    expect(p.loadout).toEqual([RIFLE, WEAPON.gun, WEAPON.bomb, SMOKE, WEAPON.satchel]);
    expect([p.weapon, p.ammo[RIFLE], p.ammo[WEAPON.satchel], p.ammo[FRAG], p.ammo[SMOKE], p.ammo[WEAPON.flashbang]]).toEqual([RIFLE, 90, 2, 1, 1, 2]);
    const money = has(w);
    for (const item of [RIFLE, WEAPON.satchel, FRAG, SMOKE, WEAPON.flashbang, KIT]) expect(buyItem(w, 0, item)).toHaveLength(0); // full, and the kit is for the others
    expect(has(w)).toBe(money);
    buyItem(w, 1, KIT);
    expect([q.soldier!.kit, buyItem(w, 1, KIT).length]).toEqual([true, 0]);
  });

  it('a big gun and a pistol have slots of their own, so you carry both', () => {
    const w = battle('tc');
    const [p] = w.players;
    const press = (slot: number) => (run(w, 2, (t) => [{ change: t === 0 ? 3 + slot : 0 }]), p.weapon);
    expect(p.loadout).toEqual([null, WEAPON.gun, WEAPON.bomb, null, null]);
    expect(press(MAIN_SLOT)).toBe(WEAPON.gun); // there is nothing there yet
    for (const item of [SNIPER, REVOLVER, FIREBOMB, WEAPON.satchel]) buyItem(w, 0, item);
    expect(p.loadout).toEqual([SNIPER, REVOLVER, WEAPON.bomb, FIREBOMB, WEAPON.satchel]);
    expect([0, 1, 2, 3, 4].map(press)).toEqual([SNIPER, REVOLVER, WEAPON.bomb, FIREBOMB, WEAPON.satchel]);
    expect([[PISTOL_SLOT, REVOLVER], [MAIN_SLOT, SNIPER], [GRENADE_SLOT, FIREBOMB]].map(([slot, item]) => slotOf(item) === slot)).toEqual([true, true, true]);
    // Next and previous go through all of them.
    p.weapon = WEAPON.bomb;
    expect([1, 1, 1, 1, 1].map((change) => (run(w, 2, (t) => [{ change: t === 0 ? change : 0 }]), p.weapon))).toEqual([FIREBOMB, WEAPON.satchel, SNIPER, REVOLVER, WEAPON.bomb]);
    // A revolver that is used up makes way for the pistol, which was in the pocket all the time.
    p.weapon = REVOLVER;
    p.ammo[REVOLVER] = 1;
    run(w, 30, (t) => [{ aim: NORTH, fire: t === 0 }]);
    expect([p.loadout[PISTOL_SLOT], p.weapon, p.ammo[WEAPON.gun]]).toEqual([WEAPON.gun, SNIPER, 30]);
    p.ammo[SNIPER] = 1;
    run(w, 90, (t) => [{ aim: NORTH, fire: t === 0 }]);
    expect([p.loadout[MAIN_SLOT], p.ammo[SNIPER], p.weapon]).toEqual([SNIPER, 0, WEAPON.gun]);
  });

  it('a gun is yours until you die, also without bullets: in the next round it is full again', () => {
    const w = battle('tc');
    const [p] = w.players;
    const press = (change: number) => (run(w, 2, (t) => [{ change: t === 0 ? change : 0 }]), p.weapon);
    for (const item of [WEAPON.rocket, REVOLVER]) buyItem(w, 0, item);
    Object.assign(p.ammo, { [WEAPON.rocket]: 0, [REVOLVER]: 1 });
    p.weapon = REVOLVER;
    run(w, 30, (t) => [{ aim: NORTH, fire: t === 0 }]);
    // The first pistol takes the place of the revolver. The launcher stays, but there is nothing in it.
    expect([p.loadout, p.weapon]).toEqual([[WEAPON.rocket, WEAPON.gun, WEAPON.bomb, null, null], WEAPON.gun]);
    expect(press(MAIN_SLOT + 3)).toBe(WEAPON.gun);
    expect([1, 1, 2].map(press)).toEqual([WEAPON.bomb, WEAPON.gun, WEAPON.bomb]); // next and previous leave it out
    const next = outfitOf(p);
    expect([next.gun, next.pistol]).toEqual([WEAPON.rocket, REVOLVER]);
    const [q] = battle('tc', { outfit: () => next }).players;
    expect([q.loadout, q.weapon, q.ammo[WEAPON.rocket], q.ammo[REVOLVER]]).toEqual([[WEAPON.rocket, REVOLVER, WEAPON.bomb, null, null], WEAPON.rocket, 2, 12]);
  });

  it('whoever takes the gun of somebody else has it from then on, even if it is empty', () => {
    const w = battle('tc');
    const [p, q] = w.players;
    for (const item of [SMG, DUALS]) buyItem(w, 0, item);
    for (const item of [AUTO_SNIPER, REVOLVER]) buyItem(w, 1, item);
    q.ammo[AUTO_SNIPER] = 0;
    q.ammo[REVOLVER] = 3;
    w.hazards.push({ tick: w.tick + 1, tiles: new Set([tileAt(w, q.x, q.y)]), by: 0, cause: 'bomb' });
    run(w, 5);
    expect(q.alive).toBe(false);
    const lying = () => new Map(w.items.map((item) => [item.kind, item]));
    expect([lying().get(AUTO_SNIPER)?.n, lying().get(REVOLVER)?.n]).toEqual([0, 3]);
    for (const kind of [AUTO_SNIPER, REVOLVER]) {
      const { i } = lying().get(kind)!;
      put(w, 0, columnOf(w, i), rowOf(w, i));
      run(w, 2, (t) => [{ use: t === 0 }]);
    }
    // Their own ones are on the floor now, with all of their bullets.
    expect([lying().get(SMG)?.n, lying().get(DUALS)?.n, lying().has(AUTO_SNIPER), lying().has(REVOLVER)]).toEqual([120, 40, false, false]);
    expect([p.loadout.slice(0, 2), p.ammo[AUTO_SNIPER], p.ammo[REVOLVER], p.weapon]).toEqual([[AUTO_SNIPER, REVOLVER], 0, 3, REVOLVER]);
    const outfit = outfitOf(p);
    const [again] = battle('tc', { outfit: () => outfit }).players;
    expect([again.weapon, again.ammo[AUTO_SNIPER], again.ammo[REVOLVER]]).toEqual([AUTO_SNIPER, 20, 12]);
    // And whoever gives back what they have bought does not have it any more.
    const rich = battle('tc');
    for (const item of [SNIPER, REVOLVER]) {
      buyItem(rich, 0, item);
      sellItem(rich, 0, item);
    }
    expect([outfitOf(rich.players[0]).gun, outfitOf(rich.players[0]).pistol, rich.players[0].loadout]).toEqual([null, WEAPON.gun, [null, WEAPON.gun, WEAPON.bomb, null, null]]);
  });

  it('E takes a gun into its own slot, and only what was in there falls down', () => {
    const w = hall('tc');
    const [p] = w.players;
    give(p, RIFLE);
    w.items = [{ id: 900, i: tileAt(w, 20, 40), kind: REVOLVER, n: 7 }];
    expect(gunOffer(w, p)).toEqual({ i: tileAt(w, 20, 40), kind: REVOLVER, instead: null });
    run(w, 1, () => [{ use: true }]);
    expect([p.loadout.slice(0, 3), p.weapon, p.ammo[REVOLVER], w.items]).toEqual([[RIFLE, REVOLVER, WEAPON.bomb], REVOLVER, 7, []]);
    w.items = [{ id: 901, i: tileAt(w, 20, 40), kind: SMG, n: 50 }];
    expect(gunOffer(w, p)).toMatchObject({ kind: SMG, instead: RIFLE });
    run(w, 2, (t) => [{ use: t === 1 }]);
    expect([p.loadout.slice(0, 3), p.weapon, p.ammo[SMG], w.items.map(({ kind, n }) => [kind, n])]).toEqual([[SMG, REVOLVER, WEAPON.bomb], SMG, 50, [[RIFLE, 90]]]);
    // Both are there for the others when they are dead.
    w.items = [];
    p.soldier!.health = 1;
    give(w.players[1], WEAPON.gun);
    put(w, 1, 24, 40);
    run(w, 20, (t) => [undefined, { aim: WEST, fire: t === 0 }]);
    expect(w.items.map(({ kind, n }) => [kind, n])).toEqual([[SMG, 50], [REVOLVER, 7]]);
  });

  it('what you have just bought you can give back, for all of the money', () => {
    const w = battle('tc', { outfit: () => ({ ...freshOutfit(), money: 9000, extra: { [FRAG]: 1 } }) });
    const [p, q] = w.players;
    for (const item of [RIFLE, REVOLVER, SMOKE, WEAPON.flashbang, WEAPON.flashbang, WEAPON.satchel]) buyItem(w, 0, item);
    buyItem(w, 1, KIT);
    expect(sellItem(w, 0, FRAG)).toEqual([]); // that one is from the last round
    expect(sellItem(w, 0, SNIPER)).toEqual([]);
    for (const item of [RIFLE, REVOLVER, SMOKE, WEAPON.flashbang, WEAPON.flashbang, WEAPON.satchel]) expect(sellItem(w, 0, item)).toEqual([['refund', 0, item]]);
    expect(sellItem(w, 0, WEAPON.flashbang)).toEqual([]); // there were only two
    expect(sellItem(w, 1, KIT)).toHaveLength(1);
    expect([has(w), has(w, 1), q.soldier!.kit]).toEqual([9000, 9000, false]);
    expect([p.loadout, p.weapon, p.ammo[RIFLE], p.ammo[WEAPON.gun]]).toEqual([[null, WEAPON.gun, WEAPON.bomb, FRAG, null], WEAPON.gun, 0, 30]);
  });

  it('but not once you have used it, put it down, left your start, or run out of time', () => {
    const w = battle('tc');
    const [p] = w.players;
    const { x, y } = p;
    const give = (item: number) => sellItem(w, 0, item).length;
    buyItem(w, 0, RIFLE);
    run(w, 3, (t) => [{ aim: NORTH, fire: t === 0 }]);
    expect([p.ammo[RIFLE], give(RIFLE)]).toEqual([89, 0]);
    buyItem(w, 0, RIFLE); // only new bullets
    expect([p.ammo[RIFLE], give(RIFLE)]).toEqual([90, 0]);
    buyItem(w, 0, SMG);
    buyItem(w, 0, SHOTGUN); // now the other one lies on the floor
    expect([give(SMG), give(SHOTGUN), give(SHOTGUN)]).toEqual([0, 1, 0]);
    // One of two flashbangs is gone.
    p.soldier!.money = 5000;
    buyItem(w, 0, WEAPON.flashbang);
    buyItem(w, 0, WEAPON.flashbang);
    p.weapon = WEAPON.flashbang;
    run(w, 30, (t) => [{ aim: NORTH, fire: t === 20 }]);
    expect([give(WEAPON.flashbang), give(WEAPON.flashbang), p.ammo[WEAPON.flashbang], has(w)]).toEqual([1, 0, 0, 4800]);
    buyItem(w, 0, SMOKE);
    put(w, 0, 40, 30);
    expect(give(SMOKE)).toBe(0);
    put(w, 0, x, y);
    w.tick = MARKET_TICKS;
    expect(give(SMOKE)).toBe(0);
    w.tick = MARKET_TICKS - 1;
    expect(give(SMOKE)).toBe(1);
    // In the next round nothing can be given back any more.
    buyItem(w, 0, SNIPER);
    const next = battle('tc', { outfit: (slot) => outfitsAfter(w, newMatch(13), COUNTER, 'time')[slot] });
    expect([next.players[0].loadout[MAIN_SLOT], sellItem(next, 0, SNIPER)]).toEqual([SNIPER, []]);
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

describe('blocks', () => {
  const at = (w: World, x: number, y: number) => w.tiles[tileAt(w, x, y)];
  /** Somebody at 20, 40 with a pack of them in their hands, and somebody else at 26, 40 with a rifle. */
  function yard(sides = 'tc') {
    const w = hall(sides);
    give(w.players[0], BLOCK);
    give(w.players[1], RIFLE);
    put(w, 1, 26, 40);
    return w;
  }

  it('fire puts one down where somebody stands, and it is solid as soon as they are out of it', () => {
    const w = yard();
    const [p, q] = w.players;
    put(w, 0, 20.3, 40.2);
    const i = tileAt(w, 20, 40);
    const events = run(w, 1, () => [{ fire: true }]);
    expect([of(events, 'block'), of(events, 'sfx').map(([, name]) => name)]).toEqual([[['block', i, 0]], ['putBlock']]);
    expect([p.ammo[BLOCK], w.plant!.blocks, w.tiles[i]]).toEqual([7, [{ i, by: 0 }], FLOOR]);
    // There is only space for one.
    run(w, 40, (t) => [{ fire: t % 10 === 5 }]);
    expect([p.ammo[BLOCK], w.plant!.blocks.length]).toEqual([7, 1]);
    // For as long as they stand in there, bullets go through.
    run(w, 20, (t) => [undefined, { aim: WEST, fire: t === 0 }]);
    expect(p.soldier!.health).toBe(66);
    // They walk out of it, and only when nothing of them is in there any more it is in the way.
    for (let t = 0; t < 60 && at(w, 20, 40) === FLOOR; t++) {
      expect(p.x).toBeGreaterThan(20.5 - 1 - 0.37);
      run(w, 1, () => [{ move: WEST }]);
    }
    expect(p.x).toBeCloseTo(19.14, 1);
    expect([at(w, 20, 40), w.plant!.blocks]).toEqual([block(5), []]);
    // Nobody gets back in, and no bullet through. The fifth one breaks it.
    run(w, 30, () => [{ move: EAST }]);
    expect(p.x).toBeCloseTo(19.14, 2);
    run(w, 60, (t) => [undefined, { aim: WEST, fire: t < 20 }]); // four bullets
    expect([p.soldier!.health, at(w, 20, 40)]).toEqual([66, block(1)]);
    run(w, 60, (t) => [undefined, { aim: WEST, fire: t === 0 }]);
    expect([at(w, 20, 40), w.items, q.broken]).toEqual([FLOOR, [], 1]);
  });

  it('waits for everybody who stands in it, but not for the dead', () => {
    const w = yard('tct');
    const i = tileAt(w, 20, 40);
    put(w, 2, 20.6, 40.4); // only a bit of them
    run(w, 1, () => [{ fire: true }]);
    run(w, 60, () => [{ move: WEST }]);
    expect([w.players[0].x < 19, w.tiles[i], w.plant!.blocks.length]).toEqual([true, FLOOR, 1]);
    w.players[2].soldier!.health = 1;
    run(w, 30, (t) => [undefined, { aim: Math.atan2(0.4, -5.4), fire: t === 0 }]);
    expect([w.players[2].alive, w.tiles[i], w.plant!.blocks.length]).toEqual([false, block(5), 0]);
    // What the dead have dropped lies beside it, not in it.
    expect(w.items.map((item) => item.i)).not.toContain(i);
  });

  it('an explosion breaks it, solid or not, and nothing comes out of it', () => {
    for (const isSolid of [true, false]) {
      const w = yard();
      const i = tileAt(w, 20, 40);
      run(w, 1, () => [{ fire: true }]);
      if (isSolid) run(w, 40, () => [{ move: WEST }]);
      expect(w.tiles[i]).toBe(isSolid ? block(5) : FLOOR);
      w.players[0].soldier!.health = 100;
      w.strikes.push({ id: w.nextId++, kind: StrikeKind.Frag, sx: 22, sy: 42, ex: 21, ey: 41, owner: 1, t0: w.tick, t1: w.tick + 1 });
      const events = run(w, 3);
      expect([w.tiles[i], w.plant!.blocks]).toEqual([FLOOR, []]);
      expect(of(events, 'block')).toEqual(isSolid ? [] : [['block', i, -1]]);
      expect(w.items.filter(({ kind }) => kind === AMMO)).toEqual([]);
    }
  });

  it('a wall of them, one after the other, while walking', () => {
    const w = yard();
    const [p] = w.players;
    put(w, 1, 40, 50);
    let last = -1;
    run(w, 140, () => {
      const here = tileAt(w, p.x, p.y);
      const isNew = here !== last;
      last = here;
      return [{ move: SOUTH, fire: isNew }];
    });
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8].map((n) => at(w, 20, 40 + n))).toEqual([...Array(8).fill(block(5)), FLOOR]);
    // Then there are none left, and they have a gun in their hands again.
    expect([p.ammo[BLOCK], p.loadout[GEAR_SLOT], p.weapon]).toEqual([0, null, WEAPON.gun]);
  });

  it('does not go on top of another block, and a bomb below one goes off as always', () => {
    const w = yard();
    const [p] = w.players;
    p.weapon = WEAPON.bomb;
    run(w, 1, () => [{ fire: true }]);
    run(w, 12, (t) => [{ change: t === 0 ? GEAR_SLOT + 3 : 0, fire: t === 11 }]);
    expect([p.ammo[BLOCK], w.bombs.length, w.plant!.blocks.length]).toEqual([7, 1, 1]);
    run(w, 60, () => [{ move: SOUTH }]);
    expect(at(w, 20, 40)).toBe(block(5));
    const tiles = of(run(w, BOMB_FUSE), 'blast')[0][2];
    expect([tiles.length, at(w, 20, 40)]).toEqual([17, FLOOR]);
  });

  it('protects the C4, but whoever stands next to it can still defuse it', () => {
    const w = yard();
    Object.assign(w.plant!, { carrier: null, x: 20, y: 40, end: w.tick + C4_TICKS });
    run(w, 1, () => [{ fire: true }]);
    run(w, 60, () => [{ move: WEST }]);
    expect(at(w, 20, 40)).toBe(block(5));
    for (const [x, y] of [[20.86, 40], [20, 39.14], [20.76, 40.76]]) expect(jobOf(w, { slot: 1, team: COUNTER, x, y })).toBe('defuse');
    w.players[1].soldier!.kit = true;
    put(w, 1, 20.86, 40);
    expect(of(run(w, KIT_TICKS + 1, () => [undefined, { use: true }]), 'defused')).toHaveLength(1);
  });

  it('a fire goes around it', () => {
    const w = yard();
    const i = tileAt(w, 20, 40);
    run(w, 1, () => [{ fire: true }]);
    run(w, 40, () => [{ move: WEST }]);
    w.strikes.push({ id: w.nextId++, kind: StrikeKind.Fire, sx: 22, sy: 40, ex: 21, ey: 40, owner: 1, t0: w.tick, t1: w.tick + 1 });
    const [[, fire]] = of(run(w, 1), 'fire');
    expect([fire.tiles.includes(i), fire.tiles.length]).toEqual([false, 24]);
  });

  it('are in slot 5 like the satchels: the same key again changes between them, and so do next and previous', () => {
    const w = battle('tc');
    const [p] = w.players;
    const press = (change: number) => (run(w, 2, (t) => [{ change: t === 0 ? change : 0 }]), p.weapon);
    for (const item of [RIFLE, WEAPON.satchel, BLOCK, FRAG, SMOKE]) expect(buyItem(w, 0, item)).toHaveLength(1);
    expect([p.loadout, p.ammo[BLOCK], p.ammo[WEAPON.satchel]]).toEqual([[RIFLE, WEAPON.gun, WEAPON.bomb, FRAG, WEAPON.satchel], 8, 1]);
    expect([1, 2, 3].map((n) => (press(GEAR_SLOT + 3), [n, p.weapon, p.loadout[GEAR_SLOT]]))).toEqual([[1, WEAPON.satchel, WEAPON.satchel], [2, BLOCK, BLOCK], [3, WEAPON.satchel, WEAPON.satchel]]);
    // Whoever comes back to the slot has the same in their hands as before.
    expect([press(GEAR_SLOT + 3), press(MAIN_SLOT + 3), press(GEAR_SLOT + 3)]).toEqual([BLOCK, RIFLE, BLOCK]);
    expect([1, 1, 1, 1, 1, 1, 1].map(press)).toEqual([RIFLE, WEAPON.gun, WEAPON.bomb, FRAG, SMOKE, WEAPON.satchel, BLOCK]);
    expect([2, 2, 2, 2, 2, 2, 2].map(press)).toEqual([WEAPON.satchel, SMOKE, FRAG, WEAPON.bomb, WEAPON.gun, RIFLE, BLOCK]);
  });

  it('come as a pack of eight, and only a whole one can be given back', () => {
    const w = battle('tc', { outfit: () => ({ ...freshOutfit(), money: 2000 }) });
    const [p] = w.players;
    const { price } = WARES.find(({ item }) => item === BLOCK)!;
    const money = () => p.soldier!.money;
    expect([buyItem(w, 0, BLOCK).length, buyItem(w, 0, BLOCK).length, p.ammo[BLOCK], money()]).toEqual([1, 0, 8, 2000 - price]);
    expect([sellItem(w, 0, BLOCK), p.ammo[BLOCK], p.loadout[GEAR_SLOT], money()]).toEqual([[['refund', 0, BLOCK]], 0, null, 2000]);
    buyItem(w, 0, BLOCK);
    run(w, 1, () => [{ change: GEAR_SLOT + 3 }]);
    run(w, 30, (t) => [{ fire: t === 20 }]);
    expect([p.ammo[BLOCK], sellItem(w, 0, BLOCK)]).toEqual([7, []]);
    // Another pack fills it up again, and there is no money back for that.
    expect([buyItem(w, 0, BLOCK).length, p.ammo[BLOCK], sellItem(w, 0, BLOCK), money()]).toEqual([1, 8, [], 2000 - 2 * price]);
  });

  it('whoever survives keeps them, and the dead leave them behind in one piece', () => {
    const w = yard();
    const [p, q] = w.players;
    p.ammo[BLOCK] = 5;
    q.ammo[BLOCK] = 6;
    const outfit = outfitOf(p);
    expect(battle('tc', { outfit: () => outfit }).players[0].ammo[BLOCK]).toBe(5);
    p.soldier!.health = 1;
    run(w, 20, (t) => [undefined, { aim: WEST, fire: t === 0 }]);
    const [pack, ...others] = w.items.filter(({ kind }) => kind === BLOCK);
    expect([pack.n, others]).toEqual([5, []]);
    put(w, 1, columnOf(w, pack.i), rowOf(w, pack.i));
    const taken = of(run(w, 1), 'item-');
    expect([q.ammo[BLOCK], taken.map(([, , slot, , kind, n]) => [slot, kind, n])]).toEqual([8, [[1, BLOCK, 2]]]); // nobody has more than eight
  });
});

describe('ammo in the bricks', () => {
  /** Breaks many bricks, and says how many of them had something in them. */
  function mine(slot = 0) {
    const w = hall();
    put(w, 1, 60, 50);
    const all = Array.from({ length: 200 }, (_, n) => tileAt(w, 8 + (n % 40), 8 + 2 * Math.floor(n / 40)));
    for (const i of all) w.tiles[i] = brick(1);
    w.hazards = [];
    let nth = 0;
    const events: GameEvent[] = [];
    // One shot for each of them.
    for (const i of all) {
      w.shots.push({ id: w.nextId++, kind: ShotKind.Bullet, x: columnOf(w, i), y: rowOf(w, i) + 0.9, dir: 1, owner: slot, hp: 1, clear: true, wait: 0, hit: [], angle: NORTH, weapon: RIFLE });
      if (++nth % 20 === 0) events.push(...run(w, 4));
    }
    return { w, all, events };
  }

  it('is in about half of them, and nothing else is', () => {
    const { w, all, events } = mine();
    expect(all.every((i) => w.tiles[i] === FLOOR)).toBe(true);
    const found = of(events, 'item');
    expect(new Set(found.map(([, , , kind, n]) => `${kind} ${n}`))).toEqual(new Set([`${AMMO} 1`]));
    expect(found.length / all.length).toBeGreaterThan(0.38);
    expect(found.length / all.length).toBeLessThan(0.62);
  });

  it('is for the big gun, and for the pistol of somebody without one', () => {
    const w = hall();
    const [p] = w.players;
    const box = () => {
      w.items = [{ id: w.nextId++, i: tileAt(w, 20, 40), kind: AMMO, n: 1 }];
      return of(run(w, 1), 'item-').map(([, , slot, , kind, n]) => [slot, kind, n]);
    };
    expect([box(), p.ammo[WEAPON.gun]]).toEqual([[[0, WEAPON.gun, 10]], 40]);
    give(p, RIFLE);
    expect([box(), p.ammo[RIFLE], p.ammo[WEAPON.gun]]).toEqual([[[0, RIFLE, 30]], 120, 40]);
    // Also for a gun without any bullets, which they can take into their hands again then.
    Object.assign(p, { weapon: WEAPON.gun });
    p.ammo[RIFLE] = 0;
    expect([box(), p.ammo[RIFLE], p.weapon]).toEqual([[[0, RIFLE, 30]], 30, WEAPON.gun]);
    run(w, 1, () => [{ change: MAIN_SLOT + 3 }]);
    expect(p.weapon).toBe(RIFLE);
    // Twice as many as it comes with are enough. Then it is the turn of the pistol, and in the end it stays on the floor.
    p.ammo[RIFLE] = 180;
    expect([box(), p.ammo[RIFLE], p.ammo[WEAPON.gun]]).toEqual([[[0, WEAPON.gun, 10]], 180, 50]);
    p.ammo[WEAPON.gun] = 60;
    expect([box(), w.items.length]).toEqual([[], 1]);
    // In the next round it is full, not more than that.
    const [again] = battle('tc', { outfit: () => outfitOf(p) }).players;
    expect(again.ammo[RIFLE]).toBe(90);
  });

  it('is a third of what a gun comes with, and always whole bursts', () => {
    const amounts = Object.keys(GUNS).map(Number).map((gun) => [refillOf(gun), GUNS[gun].bullets, GUNS[gun].burst]);
    for (const [n, bullets, burst] of amounts) {
      expect([Number.isInteger(n), n % burst]).toEqual([true, 0]);
      expect(n * 3).toBeGreaterThanOrEqual(bullets);
      expect((n - burst) * 3).toBeLessThan(bullets);
    }
    expect([refillOf(WEAPON.gun), refillOf(WEAPON.rocket), refillOf(SNIPER), refillOf(BURST_PISTOL)]).toEqual([10, 1, 4, 12]);
  });

  it('survives the explosion that has brought it to light, and burns in the next one', () => {
    const w = hall();
    put(w, 1, 60, 50);
    for (let x = 36; x <= 44; x++) for (let y = 36; y <= 44; y++) w.tiles[tileAt(w, x, y)] = brick(5);
    const frag = () => {
      w.strikes.push({ id: w.nextId++, kind: StrikeKind.Frag, sx: 38, sy: 40, ex: 40, ey: 40, owner: 0, t0: w.tick, t1: w.tick + 1 });
      run(w, 3);
    };
    frag();
    expect(w.items.length).toBeGreaterThan(5);
    expect(w.items.every(({ kind }) => kind === AMMO)).toBe(true);
    frag();
    expect(w.items).toEqual([]);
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
    expect(next.map(({ gun, pistol, kit }) => [gun, pistol, kit])).toEqual([[RIFLE, WEAPON.gun, false], [null, WEAPON.gun, false], [null, WEAPON.gun, true]]);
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
  it('with eight players who do anything at all, on every map: it always ends, and nothing breaks', () => {
    const endings = new Set<string>();
    for (let game = 0; game < 18; game++) {
      const map = game % BIG_MAPS.length;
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
        p.loadout.length === 5 &&
        p.loadout.includes(p.weapon) &&
        Object.entries(MOST).every(([kind, most]) => (p.ammo[Number(kind)] ?? 0) <= (isGun(Number(kind)) ? 2 * most + refillOf(Number(kind)) : most)) &&
        w.plant!.blocks.every(({ i }) => w.tiles[i] === FLOOR);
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
            return { move, aim, fire: enemy !== undefined && t % 5 < 3, use: job !== null, change: rnd() < 0.01 ? 3 + Math.floor(rnd() * 5) : 0, reach: rnd() * 9, second: rnd() < 0.01 };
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

describe('bots', () => {
  /** A round between bots only. `levels` is for the terrorists and for the counter-terrorists. */
  const fight = (map: number, levels: [number, number], seed: number, { size = 4, money = 6000, prepare = (_: World) => {} } = {}) => {
    const w = battle('tc'.repeat(size), { map, seed, outfit: () => bareOutfit(money) });
    w.tick = -FREEZE_TICKS;
    prepare(w);
    const bots = recruit(w.players.map(({ slot, team }) => ({ slot, team, level: levels[team] })), seed);
    const events: GameEvent[] = [];
    while (w.winner === null && w.tick < ROUND_TICKS + C4_TICKS + TPS) {
      const inputs = bots.map((bot) => [{ btn: w.tick >= 0 ? bot.think(w) : 0, view: w.tick + 1 }]);
      for (const bot of bots) for (const item of bot.shop(w)) events.push(...buyItem(w, bot.slot, item));
      events.push(...stepWorld(w, inputs));
    }
    return { w, events };
  };
  /** One bot in an empty hall, where nobody else does anything. It stays with the person next to it, who has the C4. */
  const watch = (level: number, x: number, prepare: (w: World) => void = () => {}) => {
    const w = hall('tct');
    [[20, 40], [x, 40], [20, 41]].forEach(([x, y], slot) => put(w, slot, x, y));
    w.plant!.carrier = 2;
    // Whoever does nothing stands there in the open.
    for (const p of w.players) Object.assign(p.soldier!, { shown: 1e9 });
    w.players[0].soldier!.aim = NORTH;
    prepare(w);
    const [bot] = recruit([{ slot: 0, team: w.players[0].team, level }], 4);
    const step = (ticks: number) => {
      const events: GameEvent[] = [];
      for (let t = 0; t < ticks; t++) events.push(...stepWorld(w, w.players.map((p) => [{ btn: p.slot === 0 ? bot.think(w) : packOrders({ ...NOTHING, aim: 0 }), view: w.tick + 1 }])));
      return events;
    };
    return { w, step };
  };

  it('play whole rounds on every map: sometimes they plant, sometimes they defuse, and nobody gets stuck', () => {
    const all: GameEvent[] = [];
    const wins = [0, 0];
    for (const map of BIG_MAPS.keys()) {
      for (let seed = 1; seed <= 5; seed++) {
        const { w, events } = fight(map, [1, 1], seed);
        expect(w.winner, `${BIG_MAPS[map].name}, round ${seed}`).not.toBe(null);
        expect(w.tick, `${BIG_MAPS[map].name}, round ${seed}`).toBeLessThan(90 * TPS);
        wins[w.winner!]++;
        all.push(...events);
      }
    }
    expect(of(all, 'planted').length).toBeGreaterThan(8);
    expect(of(all, 'defused').length).toBeGreaterThan(1);
    // Neither side has it easier.
    expect(Math.min(...wins)).toBeGreaterThan(8);
    // They use a lot of what there is, and hardly ever hit themselves.
    const guns = new Set(of(all, 'shot').map((e) => e[8]));
    for (const gun of [RIFLE, WEAPON.gun]) expect([...guns], `${gun}`).toContain(gun);
    expect(of(all, 'ray').length).toBeGreaterThan(5);
    expect(of(all, 'die').filter((e) => e[2] === e[1]).length).toBeLessThan(6);
  }, 60_000);

  it('shoot their way through blocks: every bombsite and every start is closed with them, and they still play', () => {
    let planted = 0;
    for (const map of BIG_MAPS.keys()) {
      const { zones, width } = BIG_MAPS[map];
      let wall: number[] = [];
      const prepare = (w: World) => {
        const isEdge = (i: number) => w.tiles[i] === FLOOR && zones[i] && [1, -1, width, -width].some((d) => zones[i + d] !== zones[i]);
        wall = [...zones.keys()].filter((i) => isEdge(i) && w.players.every((p) => Math.hypot(p.x - columnOf(w, i), p.y - rowOf(w, i)) > 1.2));
        for (const i of wall) w.tiles[i] = block(5);
      };
      const { w, events } = fight(map, [1, 1], 3, { prepare });
      expect(wall.length, BIG_MAPS[map].name).toBeGreaterThan(40);
      expect([w.winner === null, w.tick < 90 * TPS], BIG_MAPS[map].name).toEqual([false, true]);
      expect(wall.filter((i) => w.tiles[i] === FLOOR).length, BIG_MAPS[map].name).toBeGreaterThan(1);
      planted += of(events, 'planted').length;
    }
    expect(planted).toBeGreaterThan(2);
  }, 30_000);

  it('without a single bullet a block still does not stop them, and ammo brings them back into the fight', () => {
    // The only way goes through one block, between two walls.
    const { w, step } = watch(1, 60, (w) => {
      for (let y = 1; y < w.height - 1; y++) w.tiles[tileAt(w, 24, y)] = WALL;
      w.tiles[tileAt(w, 24, 40)] = block(5);
      put(w, 2, 30, 40);
      w.players[0].ammo[WEAPON.gun] = 0;
    });
    for (let t = 0; t < 25 && w.players[0].x < 25; t++) step(TPS);
    expect([w.players[0].alive, w.players[0].x > 24, w.tiles[tileAt(w, 24, 40)]]).toEqual([true, true, FLOOR]);
    // An empty rifle, and a box with ammo not far away.
    const again = watch(1, 60, (w) => {
      give(w.players[0], RIFLE);
      Object.assign(w.players[0], { weapon: WEAPON.gun });
      w.players[0].ammo[RIFLE] = 0;
      w.items = [{ id: 900, i: tileAt(w, 17, 37), kind: AMMO, n: 1 }];
    });
    again.step(3 * TPS);
    expect([again.w.items, again.w.players[0].ammo[RIFLE], again.w.players[0].weapon]).toEqual([[], 30, RIFLE]);
  });

  it('buy all kinds of guns, by what they like and how much money they have', () => {
    const bought = new Map<number, number>();
    for (const money of [800, 1700, 2600, 6000]) {
      for (let seed = 0; seed < 40; seed++) {
        const w = battle('tctctctc', { seed, outfit: () => bareOutfit(money) });
        for (const bot of recruit(w.players.map(({ slot, team }) => ({ slot, team, level: seed % 3 })), seed)) {
          for (const item of bot.shop(w)) {
            expect(buyItem(w, bot.slot, item), `${item} for ${money}`).not.toEqual([]); // they can count
            bought.set(item, (bought.get(item) ?? 0) + 1);
          }
        }
      }
    }
    for (const kind of Object.keys(GUNS).map(Number)) if (kind !== WEAPON.gun) expect(bought.get(kind) ?? 0, `${kind}`).toBeGreaterThan(3);
    expect(bought.get(RIFLE)).toBeGreaterThan(100); // that is what most of them take who can pay for it
  });

  it('the higher the level, the better they are', () => {
    for (const [level, better] of [[0, 1], [1, 2]]) {
      let won = 0;
      for (let n = 0; n < 6; n++) won += Number(fight(n, n % 2 ? [better, level] : [level, better], n + 1).w.winner === (n % 2 ? TERRORISTS : COUNTER));
      expect(won).toBeGreaterThanOrEqual(5);
    }
  }, 60_000);

  it('buy what they can pay: a pistol at first, and a big gun later', () => {
    const bought = (money: number, level: number) => {
      const { w, events } = fight(0, [level, level], 3, { money });
      for (const p of w.players) expect(p.soldier!.money).toBeGreaterThanOrEqual(0);
      return of(events, 'bought').map((e) => e[2]);
    };
    expect(bought(0, 1)).toEqual([]);
    for (const level of [0, 1, 2]) {
      expect(bought(6000, level).filter((item) => slotOf(item) === MAIN_SLOT), `level ${level}`).toHaveLength(8);
      expect(bought(800, level).some((item) => item === SNIPER || item === RIFLE)).toBe(false);
    }
    // Only one side has any use for it.
    const { w, events } = fight(0, [2, 2], 3);
    const kits = of(events, 'bought').filter((e) => e[2] === KIT);
    expect(kits.length).toBeGreaterThan(2);
    for (const [, slot] of kits) expect(w.players[slot].team).toBe(COUNTER);
  });

  it.each([[0, 30], [1, 15], [2, 6]])('level %i needs a moment before it shoots', (level, least) => {
    const { step } = watch(level, 28);
    let first = 0;
    while (first < 10 * TPS && of(step(1), 'shot').length === 0) first++;
    expect(first).toBeGreaterThan(least);
    expect(first).toBeLessThan(3 * TPS);
  });

  it('do not know what is in smoke, and find somebody who hides only from close by', () => {
    const shots = (prepare: (w: World) => void) => of(watch(1, 28, prepare).step(1.4 * TPS), 'shot').length;
    expect(shots(() => {})).toBeGreaterThan(0);
    expect(shots((w) => w.plant!.smokes.push({ id: 1, x: 28, y: 40, t0: -100, t1: 1e6, tiles: squareTiles(w, 28, 40, 3) }))).toBe(0);
    const hides = (w: World) => Object.assign(w.players[1].soldier!, { shown: 0 });
    const still = (x: number) => {
      const { w, step } = watch(1, x);
      let shots = 0;
      for (let t = 0; t < 1.4 * TPS; t++) {
        hides(w);
        shots += of(step(1), 'shot').length;
      }
      return shots;
    };
    expect(still(28)).toBe(0);
    expect(still(22)).toBeGreaterThan(0);
  });

  it('see nothing for a while after a flashbang', () => {
    const { step } = watch(2, 28, (w) => w.strikes.push({ id: w.nextId++, kind: StrikeKind.Flash, sx: 28, sy: 40, ex: 24, ey: 40, owner: 1, t0: w.tick, t1: w.tick + 3 }));
    expect(of(step(1.5 * TPS), 'shot')).toHaveLength(0);
    expect(of(step(4 * TPS), 'shot').length).toBeGreaterThan(0);
  });

  it('go with the person who carries the C4, and take care of it when it falls down', () => {
    // Nobody from the other side comes near them.
    const w = hall('tttc');
    [[30, 45], [20, 12], [70, 20], [80, 5]].forEach(([x, y], slot) => put(w, slot, x, y));
    w.plant!.carrier = 0;
    const bots = recruit([1, 2].map((slot) => ({ slot, team: TERRORISTS, level: 1 })), 1);
    const step = () => stepWorld(w, w.players.map((p) => [{ btn: bots.find((bot) => bot.slot === p.slot)?.think(w) ?? packOrders({ ...NOTHING }), view: w.tick + 1 }]));
    const distance = (slot: number, to: { x: number; y: number }) => Math.hypot(w.players[slot].x - to.x, w.players[slot].y - to.y);
    for (let t = 0; t < 14 * TPS; t++) {
      // Whoever has it walks up and down.
      w.players[0].y = 45 - Math.floor(t / 60) % 8;
      step();
    }
    for (const slot of [1, 2]) expect(distance(slot, w.players[0])).toBeLessThan(6);
    // They do not wait forever for somebody who stands around.
    for (let t = 0; t < 18 * TPS; t++) step();
    const { middles } = BIG_MAPS[0];
    for (const slot of [1, 2]) expect(Math.min(...middles.map((site) => distance(slot, site)))).toBeLessThan(18);
    expect(w.plant!.carrier).toBe(0);
    removePlayer(w, 0);
    for (let t = 0; t < 15 * TPS && (w.plant!.carrier === null || w.plant!.carrier === 0); t++) step();
    expect([1, 2]).toContain(w.plant!.carrier);
  });

  it('get out of a fire, and away from the C4 before it goes off', () => {
    const { w, step } = watch(1, 80, (w) => w.plant!.fires.push({ id: 1, x: 20, y: 40, t0: -10, t1: 1e6, by: 1, tiles: squareTiles(w, 20, 40, 2) }));
    step(0.8 * TPS);
    const { x, y, soldier } = w.players[0];
    expect(Math.max(Math.abs(x - 20), Math.abs(y - 40))).toBeGreaterThan(2.4);
    expect(soldier!.health).toBeGreaterThan(50);

    const late = watch(1, 80, (w) => Object.assign(w.plant!, { carrier: null, x: 20, y: 40, end: w.tick + 5 * TPS }));
    const events = late.step(6 * TPS);
    expect(of(events, 'end')).toHaveLength(1);
    expect(late.w.players[0].alive).toBe(true);
  });

  it('play the same round again with the same numbers', () => {
    const play = () => {
      const { w } = fight(3, [1, 2], 9);
      return JSON.stringify([w.tick, w.winner, w.players]);
    };
    expect(play()).toBe(play());
  });

  it('a person gets the C4 before a bot does', () => {
    const seats = [...'tttctc'].map((side, i) => ({ name: `P${i + 1}`, team: side === 't' ? TERRORISTS : COUNTER }));
    const outfits = seats.map(() => freshOutfit());
    const carriers = (bots: { slot: number }[]) => new Set(Array.from({ length: 30 }, (_, seed) => createWorld(0, RULES, seats, seed, { teams: 2, online: true, outfits, bots }).plant!.carrier));
    expect(carriers([])).toEqual(new Set([0, 1, 2, 4]));
    expect(carriers([{ slot: 0 }, { slot: 2 }])).toEqual(new Set([1, 4]));
    expect(carriers([{ slot: 0 }, { slot: 1 }, { slot: 2 }, { slot: 4 }])).toEqual(new Set([0, 1, 2, 4]));
  });
});

// --- The tutorial films, and how the game fills the screen ---------------------------------------

// What the screens show: the game in windows of any size, and the films in the tutorial.


const on = (width: number, height: number, more: Partial<Situation> = {}) =>
  arrange({ width, height, locals: 1, rivals: 3, cells: 7, touch: false, density: 1, ...more });
const share = (s: { tile: number }, width: number, height: number) => (s.tile ** 2 * GRID_W * GRID_H) / (width * height);

describe('fitting the game to the screen', () => {
  it.each([
    [1280, 640], [1366, 650], [1440, 780], [1512, 860], [1728, 1000], [1920, 970], [2560, 1300], [3440, 1300], [1024, 700],
  ])('fills most of a %i x %i window', (width, height) => {
    const layout = on(width, height);
    // As good as it gets: the board touches the top and bottom, or leaves just the width of a column.
    const tallest = (height - 24) / GRID_H;
    expect(layout.tile).toBeGreaterThan(Math.min(tallest - 1.01, (width - 24 - 150 * layout.scale) / GRID_W - 1.01));
    expect(layout.tile * GRID_H + 24).toBeLessThanOrEqual(height);
    expect(layout.tile * GRID_W + 24).toBeLessThanOrEqual(width);
  });

  it('is far better than leaving the sides empty', () => {
    expect(share(on(1512, 860), 1512, 860)).toBeGreaterThan(0.8);
    expect(share(on(1920, 970), 1920, 970)).toBeGreaterThan(0.75);
  });

  it('has room for four players at one keyboard, and for seven others', () => {
    for (const [locals, rivals] of [[4, 0], [4, 4], [3, 5], [2, 6], [1, 7], [0, 8]]) {
      expect(on(1512, 860, { locals, rivals }).tile, `${locals} + ${rivals}`).toBeGreaterThan(34);
    }
  });

  it('has room for every number of slots, for one player or four', () => {
    for (let cells = 2; cells <= 14; cells++) {
      for (const [width, height] of [[1280, 640], [1512, 860], [1920, 970]]) {
        const usual = on(width, height).tile;
        expect(on(width, height, { cells }).tile, `${cells} cells in ${width} x ${height}`).toBeGreaterThan(usual * 0.95);
        const four = { locals: 4, rivals: 4 };
        expect(on(width, height, { cells, ...four }).tile).toBeGreaterThan(on(width, height, four).tile * 0.95);
      }
      // On a phone they take a second row when there are many, and the board stays as wide as the screen.
      const upright = on(390, 664, { touch: true, density: 3, cells });
      expect([upright.rows, upright.kind]).toEqual([cells > 10 ? 2 : 1, 'stack']);
      expect(upright.tile * GRID_W).toBeGreaterThan(355);
      expect(on(360, 600, { touch: true, density: 2, cells }).tile * GRID_W).toBeGreaterThan(320);
    }
  });

  it('puts the thumbs beside the board on a phone held sideways, and below it when upright', () => {
    const sideways = on(844, 340, { touch: true, density: 3 });
    expect(sideways.kind).toBe('thumbs');
    expect(share(sideways, 844, 340)).toBeGreaterThan(0.4);
    const upright = on(390, 664, { touch: true, density: 3 });
    expect(upright.kind).toBe('stack');
    expect(upright.tile * GRID_W).toBeGreaterThan(355);
    // Somebody with a controller plays along on the tablet: there has to be space for the weapons of both.
    expect(on(1180, 820, { touch: true, density: 2, locals: 2 }).kind).toBe('stack');
    // With a controller nobody needs the thumbs, and the board is bigger.
    expect(on(844, 340, { density: 3 }).tile).toBeGreaterThan(sideways.tile);
    expect(on(390, 664, { density: 3 }).tile).toBeGreaterThanOrEqual(upright.tile);
  });

  it('makes tiles a whole number of screen pixels, so that edges stay sharp', () => {
    for (const density of [1, 1.25, 1.5, 2, 3]) {
      const { tile } = on(1300, 777, { density });
      expect(tile * density).toBeCloseTo(Math.round(tile * density), 6);
    }
  });
});

describe('the buttons on a phone', () => {
  const PHONES = [[360, 560], [360, 640], [375, 553], [375, 667], [390, 664], [390, 844], [412, 780], [430, 932], [768, 1024], [820, 1180], [568, 320], [667, 331], [667, 375], [740, 360], [844, 340], [844, 390], [932, 430], [1024, 768], [1180, 820]];
  const phone = (width: number, height: number, more: Partial<Situation> = {}) => on(width, height, { touch: true, density: 2, ...more });
  const boxOf = ({ x, y, size }: Place, trim = 0) => ({ left: x - size / 2 + trim, right: x + size / 2 - trim, top: y - size / 2 + trim, bottom: y + size / 2 - trim });
  type Box = ReturnType<typeof boxOf>;
  const meet = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

  it.each(PHONES)('on a screen of %i x %i every button has a place of its own, and fire is in the corner on the right', (width, height) => {
    for (const cells of [4, 7, 14]) {
      const layout = phone(width, height, { cells });
      const places = placesOf(layout, {});
      const { fire, move, look, walk } = places;
      for (const button of THUMB_BUTTONS) {
        const { left, right, top, bottom } = boxOf(places[button]);
        expect(left >= 0 && right <= width && top >= 0 && bottom <= height, `${button} is on the screen`).toBe(true);
        expect(places[button].size, `${button} is big enough for a thumb`).toBeGreaterThanOrEqual(27);
        for (const other of THUMB_BUTTONS) {
          // The walk button is in the corner of the pad, on purpose.
          if (other <= button || [button, other].every((b) => b === 'move' || b === 'walk')) continue;
          expect(meet(boxOf(places[button], 0.5), boxOf(places[other], 0.5)), `${button} and ${other}, ${cells} cells`).toBe(false);
        }
      }
      expect(width - boxOf(fire).right).toBeLessThan(50);
      expect(fire.x).toBeGreaterThan(width * 0.7);
      expect(fire.y).toBeGreaterThanOrEqual(look.y);
      expect(Math.max(move.x, walk.x)).toBeLessThan(width * 0.35);
      expect(fire.size).toBeGreaterThan(50);
      // And nothing is on the board, or on what is written next to it.
      const boardWidth = layout.tile * GRID_W + 8;
      const lowest = height - spaceBelow(layout);
      for (const button of THUMB_BUTTONS) {
        const box = boxOf(places[button], 0.5);
        if (layout.kind === 'stack') expect(box.top, `${button} is below the weapons`).toBeGreaterThanOrEqual(lowest - 1);
        else expect(box.right <= (width - boardWidth) / 2 || box.left >= (width + boardWidth) / 2, `${button} is beside the board`).toBe(true);
      }
    }
  });

  it('go wherever somebody wants them, and stay as far from the edge when the screen changes', () => {
    const layout = phone(390, 760);
    const fire = fromEdges({ x: 200, y: 500, size: 120 }, layout);
    expect(fire).toEqual({ x: -190, y: -260, size: 120 });
    expect(fromEdges({ x: 100, y: 200, size: 50, isHidden: true }, layout)).toEqual({ x: 100, y: 200, size: 50, isHidden: true });
    expect(placesOf(layout, { fire }).fire).toMatchObject({ x: 200, y: 500, size: 120 });
    expect(placesOf(phone(390, 660), { fire }).fire).toMatchObject({ x: 200, y: 400 });
    expect(placesOf(layout, { fire }).look).toEqual(placesOf(layout, {}).look);
    // On a much smaller screen they are still there.
    expect(placesOf(phone(360, 560), { fire: { x: 700, y: -900, size: 100 } }).fire).toMatchObject({ x: 310, y: 50 });
  });

  it('the walk button goes where the pad goes, until it is moved itself', () => {
    const layout = phone(390, 760);
    const usual = placesOf(layout, {});
    const move = fromEdges({ ...usual.move, x: usual.move.x + 40, y: usual.move.y - 100 }, layout);
    expect(placesOf(layout, { move }).walk.x - usual.walk.x).toBeCloseTo(40, 0);
    expect(placesOf(layout, { move }).walk.y - usual.walk.y).toBeCloseTo(-100, 0);
    expect(placesOf(layout, { move, walk: { x: 300, y: 300, size: 40 } }).walk).toMatchObject({ x: 300, y: 300 });
  });

  it('can be on the board, which is then bigger', () => {
    for (const [width, height] of [[667, 375], [740, 360], [844, 390], [1024, 768]]) {
      const over = phone(width, height, { isOver: true });
      expect(over.kind).toBe('over');
      expect(over.tile).toBeGreaterThan(phone(width, height).tile);
      expect(usualPlaces(over).fire.x).toBeLessThan(0);
    }
    expect(phone(390, 760, { isOver: true })).toEqual(phone(390, 760));
  });

  it('what is saved is read again, and what is damaged is left out', () => {
    expect(readTouch(undefined)).toEqual(DEFAULT_TOUCH);
    const own = { upright: { fire: { x: -60, y: -80, size: 100 }, prev: { x: 20, y: 20, size: 40, isHidden: true } }, sideways: { look: { x: 300, y: 200, size: 150 } }, opacity: 0.5, isOver: true };
    expect(readTouch(JSON.parse(JSON.stringify(own)))).toEqual(own);
    expect(readSettings({ touch: own }).touch).toEqual(own);
    const bad = { upright: { fire: { x: 'a', y: 1, size: 50 }, look: { x: 1, y: 1, size: 5000 }, move: { x: 90, y: 90, size: 90, isHidden: true }, jump: { x: 1, y: 1, size: 50 } }, sideways: 3, opacity: 0, isOver: 1 };
    expect(readTouch(bad)).toEqual({ ...DEFAULT_TOUCH, upright: { move: { x: 90, y: 90, size: 90 } } });
  });
});

describe('the films in the tutorial', () => {
  /** From the beginning to the end, in one go. */
  const show = (name: SceneName) => {
    const events: GameEvent[] = [];
    const captions = new Set<string>();
    const film = new Film(SCENES[name], (e) => events.push(e));
    const { world: w } = film.session;
    const before = { tiles: w.tiles.slice(), tick: w.tick };
    let now = 0;
    for (; !film.isOver && now < 60_000; now += 1000 / TPS) {
      film.advance(now);
      captions.add(film.caption.text);
      // Whatever they show is in the picture.
      const { x, y, width } = film.view;
      const [me] = w.players;
      if (!SCENES[name].plant && me.alive) expect([me.x >= x, me.y >= y, me.x < x + width, me.y < y + film.height], name).toEqual([true, true, true, true]);
    }
    const left = (test: (tile: number) => boolean, tiles = w.tiles) => tiles.filter(test).length;
    return {
      events, w, seconds: now / 1000, captions,
      broken: left(isBrick, before.tiles) - left(isBrick),
      walls: left((tile) => tile === WALL, before.tiles) - left((tile) => tile === WALL),
      built: left(isBrick) - left(isBrick, before.tiles),
      forts: left(isFort),
      deaths: of(events, 'die').map((e) => [e[1], e[3]]),
    };
  };
  const NAMES = Object.keys(SCENES) as SceneName[];

  it.each(NAMES)('%s: comes to an end, says something from the start, and is the same every time', (name) => {
    const { seconds, captions, w } = show(name);
    expect(seconds).toBeGreaterThan(5);
    expect(seconds).toBeLessThan(SCENES[name].cast.some(({ bot }) => bot !== undefined) ? 50 : 20);
    expect([...captions].every((text) => text.length > 0 && text.length < 75), [...captions].join(' | ')).toBe(true);
    const again = show(name);
    expect([again.w.tick, JSON.stringify(again.w.players)]).toEqual([w.tick, JSON.stringify(w.players)]);
  });

  it('there is one for every weapon', () => {
    for (const { id } of WEAPONS) expect(NAMES).toContain(id);
  });

  it('nobody dies who should not, and everybody who should', () => {
    const deaths = Object.fromEntries(NAMES.filter((name) => name !== 'last').map((name) => [name, show(name).deaths]).filter(([, list]) => list.length > 0));
    expect(deaths).toEqual({
      hit: [[1, 'gun']],
      wipeout: [[0, 'gun'], [2, 'gun'], [3, 'gun']],
      hill: [[0, 'gun'], [1, 'gun']],
      defusing: [[1, 'rifle']],
      gun: [[1, 'bomb']],
      rocket: [[1, 'rocket']],
      airstrike: [[1, 'air']],
      implosion: [[1, 'rocket'], [2, 'rocket']],
      kamikaze: [[0, 'kamikaze'], [1, 'kamikaze'], [2, 'kamikaze']],
      satchel: [[1, 'satchel']],
    });
  });

  it('the basics: blocks drop bigger blasts, and bombs set each other off', () => {
    const bomb = show('bomb');
    expect([bomb.broken, bomb.w.players[0].flame]).toEqual([3, 3]);
    const chain = show('chain');
    const blasts = of(chain.events, 'blast');
    expect(blasts).toHaveLength(3);
    expect(of(chain.events, 'hot')).toHaveLength(2);
    const { loadout, ammo } = show('swap').w.players[0];
    expect([loadout.includes(WEAPON.rocket), loadout.includes(WEAPON.blocklayer), ammo[WEAPON.gun]]).toEqual([true, false, 15]);
  });

  it('every weapon does what it says', () => {
    expect(show('gun').broken).toBeGreaterThanOrEqual(1);
    expect(show('rocket').broken).toBeGreaterThan(15);
    expect(show('blockbuster').broken).toBe(20);
    expect(show('blocklayer').built).toBeGreaterThan(9);
    expect(of(show('carpet').events, 'bomb').length).toBeGreaterThan(9);
    expect(show('airstrike').walls).toBe(5);
    expect(show('fortify').forts).toBe(72);
    expect(of(show('teleport').events, 'warp').map((e) => e.slice(1))).toEqual([[0, 1, 8, 12, 3]]);
    expect(of(show('implosion').events, 'vortex')).toHaveLength(1);
    expect(show('kamikaze').w.winner).toBe(0);
    expect(of(show('flashbang').events, 'flash')).toHaveLength(1);
  });

  it('every game goes the way the tutorial explains it', () => {
    expect(show('last').w.winner).not.toBeNull();
    const wipeout = show('wipeout');
    expect([of(wipeout.events, 'spawn').map((e) => e[1]), wipeout.w.winner]).toEqual([[0], 0]);
    const hill = show('hill');
    expect([of(hill.events, 'spawn').map((e) => e[1]), hill.w.winner, hill.w.hill!.held[0] / TPS]).toEqual([[0, 1], 0, 8]);
    const planting = show('planting');
    expect([of(planting.events, 'planted').length, of(planting.events, 'end')]).toEqual([1, [['end', 0, 'exploded']]]);
    const defusing = show('defusing');
    expect([of(defusing.events, 'defused').length, of(defusing.events, 'end')]).toEqual([1, [['end', 1, 'defused']]]);
    const blocks = show('blocks');
    // One block, which has stopped four bullets, and a box of ammo from one of the others.
    expect([of(blocks.events, 'block').length, [...blocks.w.tiles].filter((tile) => tile > 16), of(blocks.events, 'hurt')]).toEqual([1, [block(1)], []]);
    expect(of(blocks.events, 'item-').map((e) => [e[2], ...e.slice(4)])).toEqual([[0, RIFLE, 30]]);
  });
});

// --- Controllers ---------------------------------------------------------------------------------

/** A controller in somebody's hands. */
class Hold {
  pad = new Pad(0, 'Xbox Wireless Controller (STANDARD GAMEPAD)', true);
  axes = [0, 0, 0, 0];
  down = new Map<number, number>();
  map: PadMap = DEFAULT_PAD;
  speed = 1;

  /** One tick with the sticks and buttons like this. */
  tick() {
    const buttons = Array.from({ length: 17 }, (_, i) => ({ pressed: this.down.get(i) === 1, touched: false, value: this.down.get(i) ?? 0 }));
    this.pad.read({ axes: this.axes, buttons });
    return this.pad.sample(this.map, this.speed);
  }
  /** Without what is always there. */
  next() {
    const btn = this.tick();
    expect(btn & BTN_FREE).toBe(BTN_FREE);
    return btn & ~BTN_FREE;
  }
  walk(x: number, y: number) {
    this.axes = [x, y, this.axes[2], this.axes[3]];
    return this.next() & (7 | (7 << 11));
  }
  aim(x: number, y: number) {
    this.axes = [this.axes[0], this.axes[1], x, y];
    return (this.next() >> 8) & 7;
  }
  /** How far a crosshair gets in so many ticks. */
  travel(ticks: number) {
    let [x, y] = [0, 0];
    for (let t = 0; t < ticks; t++) {
      const btn = this.next();
      for (const d of [btn & BTN_STEP ? (btn >> 8) & 7 : 0, (btn >>> 26) & 7]) {
        x += DX[d];
        y += DY[d];
      }
    }
    return [x, y];
  }
}

describe('a controller in bomb plant mode', () => {
  const read = (hold: Hold) => {
    hold.tick(); // so that the pad has seen it
    return hold.pad.sampleSoldier(DEFAULT_PAD);
  };

  it('moves and aims in any direction, and says how far the right stick leans', () => {
    const hold = new Hold();
    expect(read(hold)).toMatchObject({ move: null, look: null, fire: false, use: false, change: 0 });
    hold.axes = [0.6, -0.5, -0.3, 0.8];
    const { move, look, lean } = read(hold);
    expect([move, look]).toEqual([expect.closeTo(Math.atan2(-0.5, 0.6)), expect.closeTo(Math.atan2(0.8, -0.3))]);
    expect(lean).toBeGreaterThan(0.7);
    hold.axes = [0, 0, 1, 0];
    expect(read(hold)).toMatchObject({ move: null, look: 0, lean: 1 });
    hold.axes = [0, 0, 0.4, 0];
    expect(read(hold).lean).toBeLessThan(0.3);
  });

  it('holds the trigger and the interact button', () => {
    const hold = new Hold();
    const [fire] = DEFAULT_PAD.buttons.fire;
    const [take] = DEFAULT_PAD.buttons.take;
    hold.down.set(fire, 1).set(take, 1);
    const held = [1, 2, 3].map(() => {
      const { fire: isFiring, use } = hold.pad.sampleSoldier(DEFAULT_PAD);
      hold.pad.read({ axes: hold.axes, buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: hold.down.get(i) === 1, touched: false, value: hold.down.get(i) ?? 0 })) });
      return isFiring && use;
    });
    expect(held.slice(1)).toEqual([true, true]);
    hold.down.clear();
    read(hold);
    expect(read(hold)).toMatchObject({ fire: false, use: false });
  });
});

describe('a controller', () => {
  it('walks with the left stick, in the direction it leans the most', () => {
    const hold = new Hold();
    expect(hold.walk(0, 0)).toBe(0);
    expect(hold.walk(0.2, -0.15)).toBe(0); // no stick rests exactly in the middle
    expect([hold.walk(1, 0), hold.walk(-1, 0.1), hold.walk(0.2, 1), hold.walk(-0.3, -0.9)]).toEqual([RIGHT, LEFT, DOWN, UP]);
    // It has to come back further than it had to lean, so that nothing flickers at the edge.
    expect([hold.walk(0, 0), hold.walk(0.3, 0), hold.walk(0.4, 0), hold.walk(0.3, 0), hold.walk(0.2, 0)]).toEqual([0, 0, RIGHT, RIGHT, 0]);
  });

  it('leaning to a corner is like holding two keys: the newer direction comes first', () => {
    const hold = new Hold();
    expect(hold.walk(1, 0)).toBe(RIGHT);
    expect(hold.walk(0.9, 0.35)).toBe(RIGHT); // not quite straight, but nobody is that exact
    expect(hold.walk(0.7, 0.6)).toBe(DOWN | btnElse(RIGHT)); // on the way down: at the next opening
    expect(hold.walk(0.6, 0.7)).toBe(DOWN | btnElse(RIGHT));
    expect(hold.walk(0.1, 1)).toBe(DOWN);
    expect(hold.walk(-0.6, 0.7)).toBe(LEFT | btnElse(DOWN));
    expect(hold.walk(0, 0)).toBe(0);
    expect(hold.walk(0.8, -0.6)).toBe(RIGHT | btnElse(UP)); // both at once: the stronger one
  });

  it('walks with the D-pad too', () => {
    const hold = new Hold();
    hold.down.set(15, 1);
    expect(hold.walk(0, 0)).toBe(RIGHT);
    hold.down.set(12, 1);
    expect(hold.walk(0, 0)).toBe(UP | btnElse(RIGHT));
    hold.down.delete(15);
    expect(hold.walk(0, 0)).toBe(UP);
    hold.down.clear();
    expect(hold.walk(0, 0)).toBe(0);
  });

  it('aims with the right stick, while the left one walks another way', () => {
    const hold = new Hold();
    hold.axes = [1, 0, 0, -1];
    expect(hold.next()).toBe(RIGHT | btnLook(UP) | BTN_STEP);
    expect([hold.aim(-1, 0), hold.aim(0, 1), hold.aim(1, 0.2)]).toEqual([LEFT, DOWN, RIGHT]);
    // Near the diagonal it stays as it is, and does not twitch.
    expect([hold.aim(0.7, 0.75), hold.aim(0.75, 0.7), hold.aim(0.6, 0.8), hold.aim(0.7, 0.75), hold.aim(0.8, 0.6)]).toEqual([RIGHT, RIGHT, DOWN, DOWN, RIGHT]);
    expect(hold.aim(0, 0)).toBe(0); // silence: the game remembers where they looked
  });

  it('a flick moves a crosshair by exactly one tile, in every direction', () => {
    for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1], [0.95, 0.2]]) {
      for (const ticks of [1, 4, 9]) {
        const hold = new Hold();
        hold.axes = [0, 0, x, y];
        const there = hold.travel(ticks);
        hold.axes = [0, 0, 0, 0];
        const back = hold.travel(20);
        expect([there, back], `${x}, ${y} for ${ticks} ticks`).toEqual([[Math.round(x), Math.round(y)], [0, 0]]);
      }
    }
  });

  it('holding the stick moves it on and on, the faster the further it leans, and diagonally too', () => {
    const inOneSecond = (x: number, y: number) => {
      const hold = new Hold();
      hold.axes = [0, 0, x, y];
      return hold.travel(TPS);
    };
    const [full] = inOneSecond(1, 0);
    expect(full).toBeGreaterThan(13); // half the board
    expect(full).toBeLessThan(19);
    const [half] = inOneSecond(0.6, 0);
    expect(half).toBeGreaterThan(2);
    expect(half).toBeLessThan(full / 2);
    // The settings say how fast: a flick stays one tile.
    const at = (speed: number, ticks: number) => {
      const hold = new Hold();
      hold.speed = speed;
      hold.axes = [0, 0, 1, 0];
      return hold.travel(ticks)[0];
    };
    expect([at(3, 4), at(0.25, 4), at(1, TPS)]).toEqual([1, 1, full]);
    expect(Math.abs(at(3, TPS) - 3 * full)).toBeLessThan(3);
    expect(Math.abs(at(0.5, TPS) - full / 2)).toBeLessThan(1.5);
    const [x, y] = inOneSecond(-0.7, -0.7);
    expect(x).toBeLessThan(-7);
    expect(Math.abs(x - y)).toBeLessThan(2);
  });

  it('every press counts once, on any of the buttons for it, and triggers from halfway on', () => {
    const hold = new Hold();
    const all = [[7, BTN_FIRE], [0, BTN_FIRE], [6, BTN_SECOND], [1, BTN_SECOND], [2, BTN_TAKE], [5, BTN_NEXT], [4, BTN_PREV]];
    for (const [button, btn] of all) {
      hold.down.set(button, 1);
      expect([hold.next(), hold.next()], `button ${button}`).toEqual([btn, 0]);
      hold.down.delete(button);
      expect(hold.next()).toBe(0);
    }
    expect([0.2, 0.4, 0.6, 0.9, 0.1, 0.7].map((value) => (hold.down.set(7, value), hold.next()))).toEqual([0, 0, BTN_FIRE, 0, 0, BTN_FIRE]);
    // One change of weapon in a tick, like with the keys.
    hold.down = new Map([[4, 1], [5, 1]]);
    expect([hold.next(), hold.next(), hold.next()]).toEqual([BTN_NEXT, BTN_PREV, 0]);
  });

  it('holds the walk button for as long as it is pressed, and forgets presses that do nothing', () => {
    const hold = new Hold();
    hold.down.set(10, 1);
    expect([hold.next(), hold.next(), hold.walk(1, 0), hold.next() & BTN_PACE]).toEqual([BTN_PACE, BTN_PACE, RIGHT, BTN_PACE]);
    expect(hold.pad.fresh).toBeUndefined();
    hold.down.delete(10);
    expect(hold.next()).toBe(RIGHT);
    // Back has no use, and the ones for the buy menu and the pause are not for the player.
    hold.down = new Map([[8, 1]]);
    hold.next();
    expect(hold.pad.fresh).toBeUndefined();
    hold.down = new Map([[3, 1], [9, 1]]);
    hold.next();
    expect([hold.pad.use([3]), hold.pad.use([9]), hold.pad.fresh]).toEqual([true, true, undefined]);
    hold.map = { ...DEFAULT_PAD, buttons: { ...DEFAULT_PAD.buttons, pace: [] } };
    hold.down = new Map([[10, 1]]);
    expect(hold.next()).toBe(RIGHT);
  });

  it('plays the game: strafes past, turns and shoots, and puts an airstrike where it aims', () => {
    const w = world(2);
    const p = place(w, 0, 5, 8, DOWN);
    p.weapon = WEAPON.gun;
    const hold = new Hold();
    const play = (ticks: number) => playOn(w, ticks, () => [hold.tick()]);
    hold.axes = [1, 0, 0, -1];
    play(30);
    hold.down.set(7, 1);
    const [shot] = play(1).filter((e) => e[0] === 'shot');
    expect([shot[5], p.dir, p.freeLook, p.x > 8]).toEqual([UP, UP, true, true]);
    hold.axes = [0, 0, 0, 0];
    p.weapon = WEAPON.airstrike;
    play(1);
    const from = [p.ax, p.ay];
    hold.axes = [0, 0, 1, 0];
    play(1);
    expect([p.ax, p.ay]).toEqual([from[0] + 1, from[1]]);
    expect(p.dir).toBe(UP); // moving a crosshair does not turn anybody
  });

  it('goes through menus step by step, and faster when the stick is held', () => {
    const { pad, map, ...hold } = new Hold();
    const at = (now: number, x: number, y: number) => {
      pad.read({ axes: [x, y, 0, 0], buttons: [] });
      return pad.step(map, now);
    };
    expect(hold.axes).toEqual([0, 0, 0, 0]);
    expect([at(0, 0.4, 0), at(10, 1, 0), at(20, 1, 0), at(300, 1, 0), at(400, 1, 0), at(450, 1, 0), at(540, 1, 0)]).toEqual([0, RIGHT, 0, 0, RIGHT, 0, RIGHT]);
    expect([at(550, 0, 1), at(560, 0, 0), at(570, 0, 1)]).toEqual([DOWN, 0, DOWN]);
    // Whoever is still playing when a menu opens has to let go first.
    pad.letGo();
    expect([at(2000, 0, 1), at(3000, 0, 1), at(3100, 0, 0), at(3200, 0, 1)]).toEqual([0, 0, 0, DOWN]);
    pad.letGo();
    const press = (pressed: boolean) => pad.read({ axes: [0, 0, 0, 0], buttons: [{ pressed, touched: pressed, value: Number(pressed) }] });
    press(true);
    expect(pad.fresh).toBeUndefined();
    press(false);
    press(true);
    expect(pad.fresh).toBe(0);
  });

  it('knows which stick is being pushed, also when something else never rests in the middle', () => {
    const pad = new Pad(0, 'Unusual', false);
    const read = (...axes: number[]) => pad.read({ axes, buttons: [] });
    // Two triggers that are axes: they rest at one end.
    read(0, 0, -1, 0, 0, -1);
    expect(pad.hasMoved).toBe(true); // this is the first time that anybody sees them
    read(0.05, 0, -1, 0, 0, -1);
    expect(pad.hasMoved).toBe(false);
    pad.settle();
    expect(pad.leaning).toBe(null);
    read(0, 0, -1, 0.9, 0.1, -1);
    expect([pad.leaning, pad.hasMoved]).toEqual([3, true]);
    read(0, 0, -1, 0.1, -0.8, -1);
    expect(pad.leaning).toBe(~4);
    read(0, 0, 1, 0, 0, -1);
    expect(pad.leaning).toBe(2);
    // Such a thing does not keep a menu waiting for ever either.
    const throttle = (pressed: boolean) => pad.read({ axes: [-1, 0], buttons: [{ pressed, touched: pressed, value: Number(pressed) }] });
    throttle(false);
    pad.letGo();
    throttle(false);
    throttle(true);
    expect(pad.fresh).toBe(0);
  });

  it('does what its settings say', () => {
    const map = withButton(DEFAULT_PAD, 'fire', 0, 5);
    expect([map.buttons.fire, map.buttons.nextWeapon]).toEqual([[5, 0], [7]]); // the two swap
    expect(withButton(map, 'fire', 1, 5).buttons.fire).toEqual([0, 5]);
    expect(withButton(DEFAULT_PAD, 'take', 1, 11).buttons.take).toEqual([2, 11]);
    expect(withButton(DEFAULT_PAD, 'take', 1, 0).buttons).toMatchObject({ take: [2, 0], fire: [7] });
    expect(withButton(DEFAULT_PAD, 'take', 0, 2)).toEqual(DEFAULT_PAD);
    const hold = new Hold();
    hold.map = { ...map, walk: [2, ~3], aim: [0, 1] };
    hold.down.set(5, 1);
    hold.axes = [0, 1, 0, 1];
    expect(hold.next()).toBe(UP | btnLook(DOWN) | BTN_STEP | BTN_FIRE);
  });

  it('is called what is printed on it', () => {
    const name = (id: string, isStandard = true) => ({ id, isStandard });
    const xbox = name('Xbox 360 Controller (XInput STANDARD GAMEPAD)');
    const names = ['Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)', 'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)', 'Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)', 'Pro Controller (STANDARD GAMEPAD Vendor: 057e Product: 2009)', 'Something (STANDARD GAMEPAD)', '045e-02e0-Xbox Wireless Controller', 'DualShock 4 Wireless Controller Extended Gamepad'];
    expect(names.map((id) => buttonName(name(id), 7))).toEqual(['RT', 'R2', 'R2', 'ZR', 'RT', 'RT', 'R2']);
    expect(names.map((id) => buttonName(name(id), 0))).toEqual(['A', 'Cross', 'Cross', 'B', 'A', 'A', 'Cross']);
    expect(names.map((id) => padName(name(id)))).toEqual(['Xbox Wireless Controller', 'DualSense Wireless Controller', 'Wireless Controller', 'Pro Controller', 'Something', 'Xbox Wireless Controller', 'DualShock 4 Wireless Controller']);
    const two = [new Pad(0, xbox.id, true), new Pad(1, 'DualSense', true), new Pad(3, 'Xbox 360 Controller', true)];
    expect(two.map((pad) => padLabel(pad, two))).toEqual(['Xbox 360 Controller 1', 'DualSense', 'Xbox 360 Controller 2']);
    expect([buttonName(name('USB Joystick', false), 3), buttonName(xbox, undefined), buttonName(undefined, 9), padName(name(' ()'))]).toEqual(['Button 4', 'None', 'Start', 'Controller']);
    expect([stickName(xbox, [0, 1]), stickName(xbox, [2, 3]), stickName(xbox, [2, ~3]), stickName(name('x', false), [0, 1])]).toEqual(['Left stick', 'Right stick', 'Axes 3 and 4', 'Axes 1 and 2']);
  });
});

describe('all controllers of a computer', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('come and go, and keep their number', () => {
    const list: unknown[] = [null, null, null, null];
    vi.stubGlobal('navigator', { getGamepads: () => list });
    const plugIn = (index: number, id: string) => (list[index] = { index, id, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: [] });
    const pads = new Pads();
    pads.read(0);
    expect(pads.all).toEqual([]);
    plugIn(0, 'A');
    plugIn(2, 'C');
    pads.read(1); // only just asked
    expect(pads.all).toEqual([]);
    pads.read(10);
    expect(pads.all.map((pad) => [pad.index, pad.id])).toEqual([[0, 'A'], [2, 'C']]);
    const before = pads.at(2);
    list[0] = null;
    pads.read(20);
    expect([pads.at(0), pads.at(2) === before, pads.at(null), pads.at(undefined)]).toEqual([undefined, true, undefined, undefined]);
    plugIn(2, 'another one');
    pads.read(30);
    expect(pads.at(2)).not.toBe(before);
  });

  it('are none in a browser without them, or on a page that is not allowed to ask', () => {
    for (const getGamepads of [undefined, () => { throw new Error('SecurityError'); }]) {
      vi.stubGlobal('navigator', { getGamepads });
      const pads = new Pads();
      pads.read(10);
      expect(pads.all).toEqual([]);
    }
  });
});

describe('who plays with what', () => {
  const isThere = () => true;

  it('somebody alone has the keyboard and a controller, until a second player gets one of the two', () => {
    const hands = new Hands();
    hands.follow([11]);
    expect([hands.list, atKeyboard(hands.list)]).toEqual([[null], [0]]);
    expect(hands.pickUp(0, isThere)).toBe(0);
    expect([hands.list, atKeyboard(hands.list)]).toEqual([[0], [0]]);
    // "Add player": whoever has just used the mouse for that keeps it.
    hands.follow([11, 12]);
    expect([hands.list, atKeyboard(hands.list)]).toEqual([[null, 0], [0]]);
    // And everybody after that is at the keyboard.
    hands.follow([11, 12, 13]);
    expect([hands.list, atKeyboard(hands.list)]).toEqual([[null, 0, null], [0, 2]]);
  });

  it('a controller nobody has goes to the last one at the keyboard, or asks for another player', () => {
    const hands = new Hands();
    hands.follow([1, 2, 3]);
    expect([hands.pickUp(4, isThere), hands.pickUp(5, isThere)]).toEqual([2, 1]);
    expect(hands.list).toEqual([null, 5, 4]);
    expect(hands.pickUp(6, isThere)).toBe(0);
    expect([hands.pickUp(7, isThere), hands.list]).toEqual([null, [6, 5, 4]]);
    expect(hands.follow([1, 2, 3, 9])).toBe(3);
    expect([hands.list, atKeyboard(hands.list)]).toEqual([[6, 5, 4, 7], []]);
    expect(hands.follow([1, 2, 3, 9])).toBe(null); // nobody new
  });

  it('in the middle of a round nobody loses the keyboard to it, if they have that to themselves', () => {
    const hands = new Hands();
    hands.follow([1, 2]);
    // Two of them share the keyboard: one of the two takes the controller.
    expect([hands.pickUp(0, isThere, { isPlaying: true }), hands.list]).toEqual([1, [null, 0]]);
    // Another one is for somebody new.
    expect([hands.pickUp(1, isThere, { isPlaying: true }), hands.list]).toEqual([null, [null, 0]]);
    expect([hands.follow([1, 2, 3]), hands.list]).toEqual([2, [null, 0, 1]]);
    // Unless somebody has lost theirs.
    expect([hands.pickUp(2, (pad) => pad !== 0, { isPlaying: true }), hands.list]).toEqual([1, [null, 2, 1]]);
    // Alone it is always for them.
    const alone = new Hands();
    alone.follow([1]);
    expect([alone.pickUp(0, isThere, { isPlaying: true }), alone.list]).toEqual([0, [0]]);
    // And a second one for somebody else. Whoever plays with the keys by then goes on with them.
    expect(alone.pickUp(1, isThere, { isPlaying: true })).toBe(null);
    alone.keepKeyboard();
    alone.follow([1, 2]);
    expect([alone.list, atKeyboard(alone.list)]).toEqual([[null, 1], [0]]);
  });

  it('on a screen without players the first one is for a new player as well', () => {
    const hands = new Hands();
    hands.follow([]);
    expect(hands.pickUp(3, isThere)).toBe(null);
    expect([hands.follow([7]), hands.list]).toEqual([0, [3]]);
  });

  it('people take what they have with them when somebody leaves', () => {
    const hands = new Hands();
    hands.follow([1, 2, 3]);
    hands.pickUp(0, isThere);
    hands.follow([1, 3]);
    expect(hands.list).toEqual([null, 0]);
    hands.follow([3]);
    expect(hands.list).toEqual([0]);
    hands.follow([]);
    expect([hands.list, atKeyboard(hands.list)]).toEqual([[], []]);
    // In the next room they go on with it.
    hands.follow([20]);
    expect(hands.list).toEqual([0]);
  });

  it('whoever has lost a controller is the first to get another one', () => {
    const hands = new Hands();
    hands.follow([1, 2, 3]);
    hands.pickUp(0, isThere);
    hands.pickUp(1, isThere);
    expect(hands.list).toEqual([null, 1, 0]);
    expect(hands.pickUp(2, (pad) => pad !== 1)).toBe(1);
    expect(hands.list).toEqual([null, 2, 0]);
    // Or they go on with the keyboard.
    hands.putDown([0, 7]);
    expect(hands.list).toEqual([null, 2, null]);
    hands.follow([]);
    hands.putDown([2]);
    hands.follow([5]);
    expect(hands.list).toEqual([null]);
  });

  it('can be changed: the next thing for this player, and whoever had it gets the other one', () => {
    const hands = new Hands();
    hands.follow([1, 2]);
    hands.pickUp(3, isThere);
    expect(hands.list).toEqual([null, 3]);
    hands.change(0, [3]);
    expect(hands.list).toEqual([3, null]);
    hands.change(0, [3]);
    expect(hands.list).toEqual([null, null]);
    hands.change(1, [3, 4]);
    hands.change(0, [3, 4]);
    expect(hands.list).toEqual([3, null]);
    hands.change(0, [3, 4]);
    expect(hands.list).toEqual([4, null]);
  });
});

describe('a controller that somebody has chosen in the settings', () => {
  const isThere = () => true;
  const pad = (index: number, id = 'Xbox', isStandard = true) => ({ index, id, isStandard });
  const chosen = (nth: number, id = 'Xbox'): ChosenPad => ({ id, isStandard: true, nth });

  it('is found again by its name, and by its number if there are several of them', () => {
    const all = [pad(0), pad(1, 'DualSense'), pad(2)];
    expect(all.map((one) => describePad(one, all))).toEqual([chosen(0), chosen(0, 'DualSense'), chosen(1)]);
    const find = (list: Parameters<typeof findWishes>[0], pads = all, before: Parameters<typeof findWishes>[2] = [], hands: (number | null)[] = []) => findWishes(list, pads, before, hands);
    expect(find([chosen(1), 'keyboard', null, chosen(0, 'DualSense')])).toEqual([2, null, undefined, 1]);
    // Never the same one for two of them, and one that is not there is not there.
    expect(find([chosen(0), chosen(1), chosen(0, 'Pro Controller')])).toEqual([0, 2, undefined]);
    expect(find([chosen(0)], [pad(0, 'Xbox', false)])).toEqual([undefined]);
    // With just one of the two, whoever had that number gets it, and otherwise any of them will do.
    expect(find([chosen(1), chosen(0)], [pad(4)])).toEqual([undefined, 4]);
    expect(find([chosen(1)], [pad(4)])).toEqual([4]);
    expect(find([null, chosen(1)], [pad(4)], [], [4, null])).toEqual([undefined, undefined]); // somebody plays with it
  });

  it('stays with them when another one of the same kind comes or goes', () => {
    const both = [chosen(0), chosen(1)];
    let wishes = findWishes(both, [pad(0), pad(1)], [], [null, null]);
    expect(wishes).toEqual([0, 1]);
    wishes = findWishes(both, [pad(1)], wishes, [0, 1]);
    expect(wishes).toEqual([undefined, 1]);
    wishes = findWishes(both, [pad(0), pad(1)], wishes, [0, 1]);
    expect(wishes).toEqual([0, 1]);
    // Something else in the same place is not the same one.
    expect(findWishes(both, [pad(0, 'DualSense'), pad(1)], wishes, [0, 1])).toEqual([undefined, 1]);
  });

  it('goes to them by itself as soon as it turns up, but does not take another one out of their hands', () => {
    const hands = new Hands();
    hands.follow([1, 2, 3]);
    expect(hands.wish([undefined, undefined, undefined], isThere)).toEqual([]);
    expect(hands.wish([undefined, 5, undefined], isThere)).toEqual([1]);
    expect(hands.list).toEqual([null, 5, null]);
    expect(hands.wish([undefined, 5, undefined], isThere)).toEqual([]); // that is no news
    hands.change(1, [5]); // a click on the sign in the lobby counts too
    expect([hands.wish([undefined, 5, undefined], isThere), hands.list]).toEqual([[], [null, null, null]]);
    hands.pickUp(7, isThere);
    expect(hands.list).toEqual([null, null, 7]);
    expect([hands.wish([undefined, 5, 6], isThere), hands.list]).toEqual([[], [null, null, 7]]);
    // Whoever has lost theirs gets it, like whoever has none.
    expect([hands.wish([8, 5, 9], (index) => index !== 7), hands.list]).toEqual([[0, 2], [8, null, 9]]);
    // Not what somebody else is playing with.
    expect([hands.wish([8, 9, undefined], isThere), hands.list]).toEqual([[], [8, null, 9]]);
  });

  it('is there for a new player, whoever had it until then', () => {
    const hands = new Hands();
    hands.wish([undefined, 4], isThere);
    hands.follow([1]);
    expect(hands.list).toEqual([null]);
    // It is not for whoever is alone here, but for a second player.
    expect([hands.pickUp(4, isThere), hands.follow([1, 2]), hands.list]).toEqual([null, 1, [null, 4]]);
    // In the next room they do not get it either, just because it was used last.
    hands.follow([]);
    hands.follow([3]);
    expect(hands.list).toEqual([null]);
    // Unless there is no space for anybody else.
    expect([hands.pickUp(4, isThere, { canJoin: false }), hands.list]).toEqual([0, [4]]);
    hands.follow([3, 5]); // "Add player"
    expect(hands.list).toEqual([null, 4]);
    // Somebody who wants the keyboard gets that, and the other one keeps what they have.
    const other = new Hands();
    other.wish([undefined, null], isThere);
    other.follow([1]);
    other.pickUp(0, isThere);
    other.follow([1, 2]);
    expect(other.list).toEqual([0, null]);
  });

  it('goes to the right player, in whatever order they press a button', () => {
    const wishes = [0, 1, 2, 3];
    const orders = [[1, 2, 3], [3, 2, 1], [2, 3, 1], [3, 1, 2]];
    for (const order of orders) {
      const hands = new Hands();
      hands.wish(wishes, isThere);
      const seats = [100];
      hands.follow([...seats]);
      for (const index of order) {
        if (hands.pickUp(index, isThere) !== null) continue;
        seats.push(100 + seats.length);
        hands.follow([...seats]);
      }
      expect(hands.list, order.join()).toEqual([0, 1, 2, 3]);
    }
    // Somebody at the keyboard gets the one that they have chosen when it is not needed any more.
    const freed = new Hands();
    freed.wish(wishes, isThere);
    freed.follow([1, 2, 3]);
    freed.choose(1, 2);
    freed.choose(2, null);
    expect([freed.list, freed.pickUp(1, isThere), freed.list]).toEqual([[0, 2, null], 1, [0, 1, 2]]);
    // Not in the middle of a round: then everybody goes on with what they have.
    const hands = new Hands();
    hands.wish(wishes, isThere);
    hands.follow([1]);
    hands.pickUp(2, isThere, { isPlaying: true });
    hands.follow([1, 2]);
    expect(hands.list).toEqual([0, 2]);
    expect([hands.pickUp(1, isThere, { isPlaying: true }), hands.follow([1, 2, 3]), hands.list]).toEqual([null, 2, [0, 2, 1]]);
    // And with four players here nobody can move up.
    const full = new Hands();
    full.wish([0, 1, undefined, undefined], isThere);
    full.follow([1, 2, 3, 4]);
    for (const [player, index] of [[1, 5], [2, 6], [3, 7]]) full.choose(player, index);
    expect([full.pickUp(1, isThere, { canJoin: false }), full.list]).toEqual([1, [0, 1, 6, 7]]);
  });

  it('never goes to somebody who only wants the keyboard', () => {
    const hands = new Hands();
    hands.wish([null], isThere);
    hands.follow([1]);
    expect([hands.pickUp(0, isThere), hands.list]).toEqual([null, [null]]);
    expect([hands.follow([1, 2]), hands.list]).toEqual([1, [null, 0]]);
    // The next one goes to somebody else at the keyboard, if there is anybody.
    hands.follow([1, 2, 3]);
    expect([hands.pickUp(1, isThere), hands.list]).toEqual([2, [null, 0, 1]]);
    // Two at the keyboard, and one of them takes a controller in the middle of a round.
    const pair = new Hands();
    pair.wish([null], isThere);
    pair.follow([1, 2]);
    expect([pair.pickUp(0, isThere, { isPlaying: true }), pair.list]).toEqual([1, [null, 0]]);
  });

  it('counts at once, and whoever had it gets what the other one had', () => {
    const hands = new Hands();
    hands.follow([1, 2]);
    hands.pickUp(0, isThere);
    hands.pickUp(1, isThere);
    expect(hands.list).toEqual([1, 0]);
    hands.choose(0, 0);
    expect(hands.list).toEqual([0, 1]);
    hands.choose(1, null);
    expect(hands.list).toEqual([0, null]);
    // For somebody who is not here yet it is put aside.
    hands.choose(2, 0);
    expect(hands.list).toEqual([null, null]);
    // Alone with a controller that they have chosen, nobody takes it away for a second player.
    const alone = new Hands();
    alone.wish([4], isThere);
    alone.follow([1]);
    alone.keepKeyboard();
    alone.follow([1, 2]);
    expect(alone.list).toEqual([4, null]);
  });

  it('has buttons of its own for every player, by its kind', () => {
    const before = settings.get();
    const xbox = pad(0);
    const odd = pad(1, 'USB Joystick', false);
    changePadMap(1, xbox, withButton(DEFAULT_PAD, 'fire', 0, 5));
    changePadMap(1, odd, withButton(DEFAULT_PAD, 'fire', 0, 1));
    changePads(1, { aim: 2 });
    expect([0, 1, 2, 3].map((player) => padMapOf(player, xbox).buttons.fire[0])).toEqual([7, 5, 7, 7]);
    expect([padMapOf(1, odd).buttons.fire[0], padMapOf(0, odd), padMapOf(1).buttons.fire[0]]).toEqual([1, DEFAULT_PAD, 5]);
    expect(settings.get().pads.map(({ aim }) => aim)).toEqual([1, 2, 1, 1]);
    settings.update(before);
  });
});

describe('two things to play with at the same time', () => {
  it('add up, and where both say something the first one counts', () => {
    const keys = BTN_FREE | UP | btnElse(LEFT) | btnLook(LEFT) | btnTile(77) | BTN_NEXT | BTN_FIRE;
    expect(mergeInput(BTN_FREE, keys)).toBe(keys);
    expect(mergeInput(keys, 0)).toBe(keys);
    const pad = BTN_FREE | RIGHT | BTN_SECOND;
    expect(mergeInput(pad, keys)).toBe(BTN_FREE | RIGHT | btnLook(LEFT) | btnTile(77) | BTN_NEXT | BTN_FIRE | BTN_SECOND);
    const aiming = BTN_FREE | btnLook(DOWN) | BTN_STEP | BTN_PREV | BTN_TAKE;
    expect(mergeInput(aiming, keys)).toBe(BTN_FREE | UP | btnElse(LEFT) | btnLook(DOWN) | BTN_STEP | BTN_PREV | BTN_TAKE | BTN_FIRE);
  });
});

// --- Keys, settings and sounds -------------------------------------------------------------------

const [p1, p2, , p4] = DEFAULT_CONTROLS.players;

/** One tick for the first of several players, without what is only for a crosshair. */
const first = (k: Keyboard, weapons?: string[][]) => k.sample(0, p1, 1, weapons) & ~BTN_STEP;

describe('keyboard', () => {
  it('the direction pressed last wins, and the older one comes back', () => {
    const k = new Keyboard();
    k.down('KeyW');
    expect(first(k)).toBe(UP);
    k.down('KeyD');
    expect(first(k)).toBe(RIGHT);
    k.up('KeyD');
    expect(first(k)).toBe(UP);
    k.up('KeyW');
    expect(first(k)).toBe(0);
  });

  it('counts a tap that was over before the game looked', () => {
    const k = new Keyboard();
    k.down('KeyA');
    k.up('KeyA');
    expect(first(k)).toBe(LEFT);
    expect(first(k)).toBe(0);
  });

  it('fires once per press, however long the key is held', () => {
    const k = new Keyboard();
    for (const code of ['Space', 'KeyE', 'KeyR']) k.down(code);
    expect(first(k)).toBe(BTN_FIRE | BTN_TAKE | BTN_NEXT);
    expect(first(k)).toBe(0);
    k.up('Space');
    k.down('Space');
    expect(first(k)).toBe(BTN_FIRE);
  });

  it('goes straight to a weapon, one change per tick, and fires with it', () => {
    const k = new Keyboard();
    const weapons = DEFAULT_CONTROLS.weapons.map((key) => [key]);
    for (const code of ['Digit3', 'Space', 'KeyR', 'Digit6']) k.down(code);
    expect(first(k, weapons)).toBe(BTN_FIRE | BTN_NEXT);
    expect(first(k, weapons)).toBe(btnWeapon(2));
    expect(first(k, weapons)).toBe(btnWeapon(5));
    expect(first(k, weapons)).toBe(0);
    k.tap('Digit1');
    expect(first(k)).toBe(0); // another player's turn: the press is not theirs
    expect(first(k, weapons)).toBe(btnWeapon(0));
    expect(btnWeapon(9) | BTN_FIRE | 7).toBeLessThan(256); // still fits in a byte
  });

  it('works for four players at once, number pad included', () => {
    const k = new Keyboard();
    for (const code of ['KeyS', 'ArrowUp', 'KeyJ', 'Numpad6', 'Numpad0', 'KeyY']) k.down(code);
    expect(DEFAULT_CONTROLS.players.map((keys, nth) => k.sample(nth, keys) & ~BTN_STEP)).toEqual([DOWN, UP, LEFT | BTN_PREV, RIGHT | BTN_FIRE]);
    expect(p4.up).toBe('Numpad8');
  });

  it('everybody has their own keys for secondary fire and for taking things, once per press', () => {
    const k = new Keyboard();
    const all = () => DEFAULT_CONTROLS.players.map((keys, nth) => k.sample(nth, keys) & ~BTN_STEP);
    for (const [btn, codes] of [[BTN_SECOND, ['KeyF', 'Slash', 'KeyH', 'NumpadDecimal']], [BTN_TAKE, ['KeyE', 'Quote', 'KeyN', 'NumpadAdd']]] as const) {
      codes.forEach((code, player) => {
        k.down(code);
        expect(all()).toEqual([0, 1, 2, 3].map((i) => (i === player ? btn : 0)));
        expect(all()).toEqual([0, 0, 0, 0]);
      });
    }
  });

  it('moves the crosshair of each player with the keys that they walk with: one tile at once, and on and on', () => {
    const k = new Keyboard();
    const steps = (ticks: number, speed?: number, nth = 0) =>
      Array.from({ length: ticks }, () => (k.sample(nth, DEFAULT_CONTROLS.players[nth], speed) & BTN_STEP ? 1 : 0)).join('');
    k.down('KeyD');
    expect(steps(16)).toBe('1000010000100001');
    k.down('KeyW'); // another way: at once
    expect(steps(6)).toBe('100001');
    k.up('KeyW');
    k.up('KeyD');
    expect(steps(3)).toBe('000');
    k.down('KeyD');
    k.up('KeyD'); // over before the game looked
    expect(steps(3)).toBe('100');
    // Everybody in their own time.
    k.down('KeyD');
    expect(steps(3)).toBe('100');
    k.down('ArrowLeft');
    expect([steps(6, 1, 1), steps(3)]).toEqual(['100001', '001']);
    // Faster, but the first step is still just one tile for whoever only taps. Slower.
    k.clear();
    k.down('KeyA');
    expect(steps(15, 3)).toBe('100001010110101');
    k.up('KeyA');
    k.down('KeyA');
    expect(steps(31, 0.5).split('').flatMap((n, tick) => (n === '1' ? [tick] : []))).toEqual([0, 10, 20, 30]);
  });

  describe('for someone alone at it', () => {
    const start = (speed = 1, isFriendly = false) => {
      const k = new Keyboard();
      const next = () => {
        const btn = k.sampleFreeLook(p1, p2, speed, DEFAULT_CONTROLS.weapons.map((key) => [key]), isFriendly);
        expect(btn & BTN_FREE).toBe(BTN_FREE); // every single time
        return btn & ~BTN_FREE;
      };
      return { k, next };
    };
    const looksAt = (btn: number) => (btn >> 8) & 7;

    it('holds the walk button with either of the two keys for it, on its own or with everything else', () => {
      const { k, next } = start();
      for (const key of [p1.pace, p2.pace]) {
        expect(key).toMatch(/^Shift/);
        k.down(key);
        expect([next(), next()]).toEqual([BTN_PACE, BTN_PACE]);
        k.down('KeyD');
        k.down('Space');
        expect([next(), next()]).toEqual([BTN_PACE | RIGHT | BTN_FIRE, BTN_PACE | RIGHT]);
        k.up(key);
        k.up('Space');
        expect(next()).toBe(RIGHT);
        k.up('KeyD');
        expect(next()).toBe(0);
      }
      // With several at the keyboard everybody has a key of their own for it.
      const shared = new Keyboard();
      shared.down(p2.pace);
      expect([shared.sample(0, p1), shared.sample(1, p2)]).toEqual([0, BTN_PACE]);
    });

    describe('keyboard friendly', () => {
      const LOOK = 7 << 8;
      const looks = (btn: number) => btn & LOOK;

      it('looks where you walk as long as the mouse lies still, and only then', () => {
        const { k, next } = start(1, true);
        k.down('KeyD');
        expect([next(), next()]).toEqual([RIGHT | BTN_LOOK_AHEAD, RIGHT | BTN_LOOK_AHEAD]); // from the first moment
        k.down('KeyW');
        expect(next()).toBe(UP | btnElse(RIGHT) | BTN_LOOK_AHEAD);
        k.point(LEFT, 77);
        const after = Array.from({ length: 30 }, next);
        expect(after[0]).toBe(UP | btnElse(RIGHT) | btnLook(LEFT) | btnTile(77));
        // About a third of a second after it has stopped.
        const until = after.findIndex((btn) => looks(btn) === BTN_LOOK_AHEAD);
        expect(until).toBe(18);
        expect(after.slice(0, until).every((btn) => looks(btn) === btnLook(LEFT))).toBe(true);
        expect(after.slice(until).every((btn) => btn === (UP | btnElse(RIGHT) | BTN_LOOK_AHEAD))).toBe(true);
        expect(k.followsMouse).toBe(false);
        // Whoever stands still goes on looking there.
        k.up('KeyD');
        k.up('KeyW');
        expect([next(), next()]).toEqual([0, 0]);
      });

      it('looks at the mouse while it moves or clicks, but not when the hand on it only trembles', () => {
        const { k, next } = start(1, true);
        k.down('KeyD');
        k.point(UP, 5);
        for (let n = 0; n < 100; n++) {
          if (n % 10 === 0) k.point(UP, 5);
          expect(looks(next())).toBe(btnLook(UP));
        }
        for (let n = 0; n < 40; n++) {
          k.point(UP, 5, true);
          expect(looks(next())).toBe(n < 18 - 10 ? btnLook(UP) : BTN_LOOK_AHEAD);
        }
        // Every click goes where the mouse is, and for a moment they look there.
        k.point(DOWN, 9);
        k.shoot(9);
        expect(next()).toBe(RIGHT | btnLook(DOWN) | btnTile(9) | BTN_FIRE);
        expect(looks(next())).toBe(btnLook(DOWN));
        for (let n = 0; n < 20; n++) next();
        expect(next()).toBe(RIGHT | BTN_LOOK_AHEAD);
      });

      it('leaves the look keys alone, and the mouse of somebody who stands still', () => {
        const { k, next } = start(1, true);
        k.down('KeyD');
        k.down('ArrowUp');
        expect([looks(next()), looks(next())]).toEqual([btnLook(UP), btnLook(UP)]);
        k.up('ArrowUp');
        expect(looks(next())).toBe(BTN_LOOK_AHEAD);
        k.up('KeyD');
        k.point(LEFT, 3);
        for (let n = 0; n < 60; n++) expect(next()).toBe(btnLook(LEFT) | btnTile(3));
        k.turn(DOWN); // they were dragged past it, for example
        expect(next()).toBe(btnLook(DOWN) | btnTile(3));
        k.down('KeyA');
        expect(next()).toBe(LEFT | BTN_LOOK_AHEAD);
      });

      it('is only for those who want it', () => {
        const { k, next } = start();
        k.down('KeyD');
        for (let n = 0; n < 40; n++) expect(next()).toBe(RIGHT);
        k.point(UP, 5);
        for (let n = 0; n < 40; n++) expect(next()).toBe(RIGHT | btnLook(UP) | btnTile(5));
      });
    });

    it('walks with WASD, looks with the arrows, and both sets of the other keys work', () => {
      const { k, next } = start();
      for (const code of ['KeyD', 'ArrowUp', 'Enter', 'KeyR']) k.down(code);
      expect(next()).toBe(RIGHT | btnLook(UP) | BTN_STEP | BTN_FIRE | BTN_NEXT);
      expect(next()).toBe(RIGHT | btnLook(UP));
      for (const code of ['Space', 'Comma', 'Digit3']) k.down(code);
      expect(next()).toBe(RIGHT | btnLook(UP) | BTN_FIRE | BTN_PREV);
      expect(next()).toBe(RIGHT | btnLook(UP) | btnWeapon(2));
      expect(RIGHT | btnElse(4) | btnLook(4) | BTN_STEP | BTN_FREE | btnWeapon(9) | BTN_FIRE).toBeLessThan(65536); // fits in two bytes
    });

    it('passes on a second key held at the same time, unless it is the opposite one', () => {
      const { k, next } = start();
      k.down('KeyD');
      k.down('KeyW');
      expect(next()).toBe(UP | btnElse(RIGHT));
      k.down('KeyS');
      expect(next()).toBe(DOWN | btnElse(RIGHT));
      k.up('KeyD');
      expect(next()).toBe(DOWN);
    });

    it('moves a crosshair one tile per tap, and on and on while the key is held', () => {
      const { k, next } = start();
      const steps = (ticks: number) => Array.from({ length: ticks }, () => (next() & BTN_STEP ? 1 : 0)).join('');
      k.down('ArrowRight');
      expect(steps(8)).toBe('10000000');
      k.up('ArrowRight');
      expect(steps(4)).toBe('0000');
      k.down('ArrowRight'); // again, quickly
      expect(steps(25)).toBe('1000000000001000100010001');
      k.down('ArrowUp'); // another way: at once
      expect(steps(3)).toBe('100');
      k.up('ArrowUp');
      k.up('ArrowRight');
      k.down('ArrowLeft');
      k.up('ArrowLeft'); // over before the game looked
      expect(steps(3)).toBe('100');
    });

    it('moves a crosshair both ways when two look keys are down, each in its own time', () => {
      const { k, next } = start();
      /** Where a crosshair gets to in some ticks, sideways and down. */
      const travel = (ticks: number) => {
        let [x, y] = [0, 0];
        for (let t = 0; t < ticks; t++) {
          const btn = next();
          for (const d of [btn & BTN_STEP ? looksAt(btn) : 0, (btn >>> 26) & 7]) {
            x += DX[d];
            y += DY[d];
          }
        }
        return [x, y];
      };
      for (const code of ['ArrowLeft', 'ArrowDown']) {
        k.down(code);
        k.up(code);
      }
      expect(travel(3)).toEqual([-1, 1]); // two taps in the same moment: neither gets lost
      k.down('ArrowLeft');
      expect(travel(4)).toEqual([-1, 0]);
      k.down('ArrowDown'); // the second one before the first is let go: one tile each
      expect(travel(3)).toEqual([0, 1]);
      k.up('ArrowLeft');
      k.up('ArrowDown');
      expect(travel(30)).toEqual([0, 0]);
      k.down('ArrowRight');
      k.down('ArrowUp');
      const [x, y] = travel(72);
      expect([x, y]).toEqual([16, -16]);
      k.down('ArrowLeft'); // the opposite of a key that is still down: the newer one counts
      expect(travel(1)[0]).toBe(-1);
    });

    it('moves a crosshair as fast as they like, and a tap is always one tile', () => {
      const tilesIn = (speed: number, ticks: number) => {
        const { k, next } = start(speed);
        k.down('ArrowRight');
        return Array.from({ length: ticks }, () => Number((next() & BTN_STEP) !== 0)).reduce((a, b) => a + b, 0);
      };
      for (const speed of [0.25, 0.5, 1, 1.5, 2, 3]) {
        expect(tilesIn(speed, 7), `a tap at ${speed}`).toBe(1);
        // After the first moment: 15 tiles per second is the usual speed.
        expect((tilesIn(speed, 300) - tilesIn(speed, 60)) / 4, `${speed}`).toBeCloseTo(15 * speed, -0.5);
      }
      expect([0.25, 1, 3].map((speed) => tilesIn(speed, 60))).toEqual([4, 13, 40]);
    });

    it('tells where the mouse is for as long as it is used to aim, and never loses a click', () => {
      const { k, next } = start();
      expect(k.followsMouse).toBe(false);
      k.point(0, 7);
      k.point(0, 8);
      expect([next(), next(), next()]).toEqual([btnTile(8), btnTile(8), btnTile(8)]);
      k.point(LEFT, 9);
      k.shoot(9);
      k.point(LEFT, 10); // already moving on
      expect(next()).toBe(btnTile(9) | btnLook(LEFT) | BTN_FIRE);
      expect(next()).toBe(btnTile(10) | btnLook(LEFT));
      k.point(UP, null); // beside the board
      expect(next()).toBe(btnLook(UP));
      k.shoot(null);
      expect(next()).toBe(btnLook(UP) | BTN_FIRE);
      expect(k.followsMouse).toBe(true);
      k.shoot(3);
      k.clear();
      expect([next(), k.followsMouse]).toEqual([0, false]);
      k.shoot(3); // a finger
      expect([next(), next(), k.followsMouse]).toEqual([btnTile(3) | BTN_FIRE, 0, false]);
    });

    it('looks towards the mouse for as long as the look keys are not used', () => {
      const { k, next } = start();
      k.turn(UP);
      expect(next()).toBe(0); // nobody has touched the mouse yet
      k.point(LEFT, null);
      k.down('KeyD');
      expect(next()).toBe(RIGHT | btnLook(LEFT));
      k.turn(UP); // walked past it
      k.turn(0); // right on top of it: no change
      expect(Array.from({ length: 1000 }, next).every((btn) => btn === (RIGHT | btnLook(UP)))).toBe(true);
      k.clear(); // the window lost focus
      expect(next()).toBe(0);
    });

    it('whatever was used last counts, the look keys or the mouse', () => {
      const { k, next } = start();
      k.point(LEFT, 5);
      expect(next()).toBe(btnLook(LEFT) | btnTile(5));
      k.down('ArrowUp');
      expect(next()).toBe(btnLook(UP) | BTN_STEP);
      k.up('ArrowUp');
      k.turn(LEFT); // a mouse that lies still does not count
      expect([next(), k.followsMouse]).toEqual([0, false]);
      k.point(LEFT, 6);
      expect(next()).toBe(btnLook(LEFT) | btnTile(6));
    });

    it('secondary fire: both keys, or a right click, which does not count after a pause', () => {
      const { k, next } = start();
      for (const code of ['KeyF', 'Slash']) {
        k.down(code);
        expect([next(), next()]).toEqual([BTN_SECOND, 0]);
      }
      k.point(UP, 7);
      k.shootSecond();
      expect(next()).toBe(btnLook(UP) | btnTile(7) | BTN_SECOND);
      expect(next()).toBe(btnLook(UP) | btnTile(7));
      k.shootSecond();
      k.flush();
      expect(next()).toBe(btnLook(UP) | btnTile(7));
    });

    it('walking keys never say where to look', () => {
      const { k, next } = start();
      for (const code of ['KeyW', 'KeyA', 'KeyS', 'KeyD']) {
        k.down(code);
        expect(looksAt(next())).toBe(0);
      }
      k.down('ArrowLeft');
      expect(looksAt(next())).toBe(LEFT);
      k.up('ArrowLeft');
      k.down('ArrowRight');
      k.up('ArrowRight'); // over before the game looked
      expect([looksAt(next()), looksAt(next())]).toEqual([RIGHT, 0]);
    });
  });

  it('names keys in plain words', () => {
    expect(['KeyW', 'Digit1', 'ArrowUp', 'Numpad8', 'Space', 'Comma'].map(keyName)).toEqual(['W', '1', 'Up', 'Num 8', 'Space', ',']);
  });
});

describe('noticing an auto clicker', () => {
  type Click = [heard: number, made?: number];
  /** Returns when a program was noticed, in milliseconds after the first click. */
  const seen = (clicks: Click[], isExact = false) => {
    const guard = new ClickGuard();
    const [from] = clicks[0];
    return clicks.filter(([heard, made]) => guard.click(heard, made, isExact)).map(([heard]) => heard - from);
  };
  const random = (seed: number) => () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const rnd = random(77);
  const bell = () => Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd());

  /** The game hears of a click a little later, and now and then a lot. The computer knows better when it was. */
  const mouse = (times: number[]) => times.map((time): Click => [time + 1 + 3 * rnd() + (rnd() < 0.1 ? 12 * rnd() : 0), Math.round((time + rnd()) * 10) / 10]);
  /** Firefox on Windows does not know it any better than to 16 ms. */
  const firefox = (times: number[]) => mouse(times).map(([heard, made]): Click => [Math.round(heard), Math.round(Math.floor(made! / 15.625) * 15.625)]);
  /** A controller, or a finger on the screen: nobody can say when exactly that was. */
  const finger = (times: number[]) => mouse(times).map(([heard]): Click => [heard]);
  const DEVICES = { mouse, firefox, finger };

  const even = (rate: number, seconds: number, from = 5000) => Array.from({ length: Math.round(rate * seconds) }, (_, n) => from + (n * 1000) / rate);
  /** Gaps between two clicks that are off by so many percent, more or less. */
  const person = (rate: number, seconds: number, off: number) => {
    const times = [5000];
    while (times.at(-1)! < 5000 + seconds * 1000) times.push(times.at(-1)! + (1000 / rate) * Math.max(0.2, 1 + off * bell()));
    return times;
  };

  it('even clicks that are faster than 10 per second', () => {
    for (const rate of [10.5, 11, 12.5, 15, 18, 25, 33, 50, 100]) {
      const [first, ...more] = seen(mouse(even(rate, 60)));
      expect(first, `${rate} per second`).toBeLessThan(1700);
      expect(more.length, `${rate} per second`).toBeGreaterThan(10); // again and again for as long as it goes on
    }
    // With a mouse that is known to be a quick one, it hardly takes any time at all.
    for (const rate of [10.5, 11, 12, 12.5, 13.3, 15, 16.7, 18, 20, 25, 30, 40]) expect(seen(mouse(even(rate, 5)), true)[0], `${rate} per second`).toBeLessThan(900);
    for (const rate of [12, 15, 18, 20]) expect(seen(mouse(even(rate, 5)))[0], `${rate} per second`).toBeLessThan(850);
    for (const rate of [100, 200, 500]) expect(seen(mouse(even(rate, 5)))[0], `${rate} per second`).toBeLessThan(900);
    for (const rate of [1, 5, 8, 9.8]) expect(seen(mouse(even(rate, 60))), `${rate} per second`).toEqual([]);
    // Also one that is not perfect, one that Windows only wakes up 64 times per second, and with a bad clock.
    expect(seen(mouse(even(12, 60).map((time) => time + 2 * rnd()))).length).toBeGreaterThan(5);
    expect(seen(mouse(even(16, 60).map((time) => Math.ceil(time / 15.625) * 15.625))).length).toBeGreaterThan(5);
    for (const rate of [11, 12.8, 15]) expect(seen(firefox(even(rate, 60))).length, `${rate} per second`).toBeGreaterThan(2);
  });

  it('more than 20 clicks per second for longer than a drag, however uneven', () => {
    for (const [name, device] of Object.entries(DEVICES)) {
      for (const rate of [25, 40, 80]) {
        const times = person(rate, 30, 0.35);
        const [first, ...more] = seen(device(times));
        expect(first, `${name}, ${rate} per second`).toBeGreaterThanOrEqual(800);
        expect(first, `${name}, ${rate} per second`).toBeLessThan(4000);
        expect(more.length, `${name}, ${rate} per second`).toBeGreaterThan(5);
      }
    }
    // Nobody can tell how even the clicks of a controller are.
    for (const rate of [11, 15, 19]) expect(seen(finger(even(rate, 60))), `${rate} per second`).toEqual([]);
  });

  it('nobody who clicks as fast as they can', () => {
    for (const [name, device] of Object.entries(DEVICES)) {
      for (const off of [0.1, 0.15, 0.25]) for (const rate of [8, 10.7, 12.8, 15]) expect(seen(device(person(rate, 600, off))), `${name}, ${rate} per second, ${off * 100} %`).toEqual([]);
    }
  });

  it('knows a quick mouse by its movements', () => {
    const moves = (step: number, count = 60) => Array.from({ length: count }, (_, n) => 5000 + n * step + 0.3 * rnd());
    const learn = (times: number[]) => {
      const clock = new MouseClock();
      for (let n = 0; n < times.length; n += 5) clock.move(times.slice(n, n + 5));
      return clock.isExact;
    };
    expect([1, 2, 4].map((step) => learn(moves(step)))).toEqual([true, true, true]);
    expect([7.5, 8, 11.25, 16.7].map((step) => learn(moves(step)))).toEqual([false, false, false, false]);
    expect(learn(moves(1, 10))).toBe(false); // that is too early to say
    // Even then nobody is caught who clicks by hand.
    for (const off of [0.1, 0.15, 0.25]) for (const rate of [10.7, 12.8, 15]) expect(seen(mouse(person(rate, 600, off)), true), `${rate} per second, ${off * 100} %`).toEqual([]);
  });

  it('nobody who drags a finger over the button', () => {
    for (const long of [300, 600, 1000]) {
      const drags = (gap: () => number) => {
        const times: number[] = [];
        for (let from = 5000; from < 65_000; from += long + 120 + 100 * rnd()) for (let time = from; time < from + long; time += gap()) times.push(time);
        return times;
      };
      expect(seen(mouse(drags(() => 15 + 20 * rnd()))), `${long} ms`).toEqual([]);
      // A slow mouse can only tell that it was clicked every 16 ms, and then it does.
      expect(seen(mouse(drags(() => 16))), `${long} ms`).toEqual([]);
    }
  });

  it('nobody with a worn out mouse button or a moment of madness', () => {
    // Every click counts twice.
    expect(seen(mouse(person(9, 60, 0.12).flatMap((time) => [time, time + 12])))).toEqual([]);
    // Thirty clicks in half a second, now and then.
    expect(seen(mouse([0, 4000, 8000, 12_000].flatMap((from) => even(60, 0.5, from))))).toEqual([]);
    // And the same in between, while they go on as usual.
    const usual = (rate: number, seconds: number, from: number) => person(rate, seconds, 0.12).map((time) => time - 5000 + from);
    expect(seen(mouse([...usual(18, 3, 0), ...even(26, 0.5, 3100), ...usual(16, 3, 3700), ...even(40, 0.3, 6800), ...usual(14, 3, 7200)]))).toEqual([]);
  });

  it('a computer that has stopped for a moment does not make a person one', () => {
    // Ten clicks per second, but the game hears of those of two seconds all at once.
    const late = (time: number) => (time > 8000 && time < 10_000 ? 10_000 : time);
    const times = person(10, 10, 0.12);
    expect(seen(times.map((time): Click => [late(time), time]))).toEqual([]);
    expect(seen(times.map((time): Click => [late(time)]))).toEqual([]);
  });

  it('a browser that rounds every time does not make a person one', () => {
    for (const step of [1000 / 60, 100]) {
      const rounded = (time: number) => Math.round(time / step) * step;
      for (const rate of [10.5, 12, 15]) expect(seen(person(rate, 600, 0.08).map((time): Click => [rounded(time + 3), rounded(time)])), `${step} ms`).toEqual([]);
    }
  });

  it('counts a key once for as long as it is held', () => {
    const k = new Keyboard();
    expect([k.down('Space'), k.down('Space'), k.down('KeyF')]).toEqual([true, false, true]);
    k.up('Space');
    expect(k.down('Space')).toBe(true);
  });

  it('knows which buttons of a controller fire', () => {
    const hold = new Hold();
    expect(hold.pad.isShot(DEFAULT_PAD)).toBe(false);
    const buttons = (value: number) => Array.from({ length: 17 }, (_, i) => ({ pressed: i === 7 && value > 0, touched: false, value: i === 7 ? value : 0 }));
    hold.pad.read({ axes: [0, 0, 0, 0], buttons: buttons(1) });
    expect(hold.pad.isShot(DEFAULT_PAD)).toBe(true);
    hold.pad.sample(DEFAULT_PAD);
    hold.pad.read({ axes: [0, 0, 0, 0], buttons: buttons(1) });
    expect(hold.pad.isShot(DEFAULT_PAD)).toBe(false); // still held, but that is no new one
  });
});

describe('keyboard in bomb plant mode', () => {
  const both = [p1, p2];
  const EVERY = Math.PI / 4;

  it('moves in eight directions, and aims in eight with the arrow keys', () => {
    const k = new Keyboard();
    const now = () => k.sampleSoldier(both, [], true);
    expect(now()).toMatchObject({ move: null, look: null, fire: false, use: false, second: false, pace: false, change: 0 });
    for (const [codes, n] of [[['KeyD'], 0], [['KeyD', 'KeyS'], 1], [['KeyS'], 2], [['KeyS', 'KeyA'], 3], [['KeyA'], 4], [['KeyA', 'KeyW'], -3], [['KeyW'], -2], [['KeyW', 'KeyD'], -1]] as const) {
      codes.forEach((code) => k.down(code));
      expect(now().move, codes.join()).toBeCloseTo(n * EVERY);
      codes.forEach((code) => k.up(code));
    }
    k.down('KeyA');
    k.down('KeyD'); // both at once: nowhere
    expect(now().move).toBe(null);
    k.clear();
    k.down('ArrowUp');
    k.down('ArrowLeft');
    expect(now()).toMatchObject({ move: null, look: expect.closeTo(-3 * EVERY) });
  });

  it('holds fire and the interact key for as long as they are down, also a press that was over at once', () => {
    const k = new Keyboard();
    const now = () => k.sampleSoldier(both, [], true);
    for (const code of ['Space', 'KeyE', 'ShiftLeft', 'KeyF']) k.down(code);
    expect(now()).toMatchObject({ fire: true, use: true, pace: true, second: true });
    expect(now()).toMatchObject({ fire: true, use: true, pace: true, second: false }); // satchels go off once per press
    for (const code of ['Space', 'KeyE', 'ShiftLeft', 'KeyF']) k.up(code);
    expect(now()).toMatchObject({ fire: false, use: false, pace: false });
    k.tap('Enter');
    k.tap('KeyE');
    expect(now()).toMatchObject({ fire: true, use: true });
    expect(now()).toMatchObject({ fire: false, use: false });
  });

  it('the mouse button fires until it is let go, but only for whoever has the mouse', () => {
    const k = new Keyboard();
    k.shoot(null);
    expect([1, 2, 3].map(() => k.sampleSoldier(both, [], true).fire)).toEqual([true, true, true]);
    k.stopShooting();
    expect(k.sampleSoldier(both, [], true).fire).toBe(false);
    k.shoot(null);
    k.stopShooting(); // faster than a tick
    expect([1, 2].map(() => k.sampleSoldier(both, [], true).fire)).toEqual([true, false]);
    k.shoot(null);
    expect(k.sampleSoldier([p2], [], false).fire).toBe(false);
    k.clear(); // the window has lost the focus
    expect(k.sampleSoldier(both, [], true).fire).toBe(false);
  });

  it('several at one keyboard each have their own keys', () => {
    const k = new Keyboard();
    for (const code of ['KeyW', 'ArrowRight', 'ArrowDown', 'Enter', 'Quote', 'Digit4']) k.down(code);
    const weapons = DEFAULT_CONTROLS.weapons.map((key) => [key]);
    expect(k.sampleSoldier([p1], weapons, false)).toMatchObject({ move: expect.closeTo(-2 * EVERY), look: null, fire: false, use: false, change: 6 });
    expect(k.sampleSoldier([p2], [], false)).toMatchObject({ move: expect.closeTo(EVERY), look: null, fire: true, use: true, change: 0 });
  });
});

describe('settings', () => {
  it('swaps two actions instead of giving both the same key', () => {
    rebind({ player: 0, action: 'action' }, 'Enter');
    const { controls } = settings.get();
    expect(keyAt(controls, { player: 0, action: 'action' })).toBe('Enter');
    expect(keyAt(controls, { player: 1, action: 'action' })).toBe('Space');
  });

  it('can change weapon keys, also to and from other actions', () => {
    rebind({ weapon: 0 }, 'KeyG');
    rebind({ weapon: 1 }, 'KeyP');
    const { controls } = settings.get();
    expect(keyAt(controls, { weapon: 0 })).toBe('KeyG');
    expect(keyAt(controls, { weapon: 1 })).toBe('KeyP');
    expect(controls.pause).toBe('Digit2');
  });

  it('gives every action its own key from the start', () => {
    const codes = allSlots(DEFAULT_CONTROLS).map((slot) => keyAt(DEFAULT_CONTROLS, slot)).filter(Boolean);
    expect(new Set(codes).size).toBe(codes.length);
    // Except for the 11th weapon and the two after it: there are only ten number keys.
    expect(DEFAULT_CONTROLS.weapons.slice(-4)).toEqual(['Digit0', '', '', '']);
    expect(DEFAULT_CONTROLS.weapons).toHaveLength(WEAPONS.length);
  });

  it('moves pause and sound off the number keys in settings saved by the first version', () => {
    const { players } = DEFAULT_CONTROLS;
    const old = { players, pause: 'Digit1', mute: 'Digit2' };
    expect(readControls(old)).toEqual(DEFAULT_CONTROLS);
    // Keys someone chose themselves stay, and win over the new weapon keys.
    const own = [{ ...players[0], action: 'Digit5' }, ...players.slice(1)];
    const read = readControls({ players: own, pause: 'KeyX', mute: 'Digit2' });
    expect([read.players[0].action, read.pause, read.mute]).toEqual(['Digit5', 'KeyX', 'KeyM']);
    expect(read.weapons).toEqual(['Digit1', 'Digit2', 'Digit3', 'Digit4', '', 'Digit6', 'Digit7', 'Digit8', 'Digit9', 'Digit0', '', '', '']);
    expect(readControls({ pause: 5 } as never)).toEqual(DEFAULT_CONTROLS);
  });

  it('gives the 7th weapon and the ones after it their keys in settings from when there were only six, but never takes one away', () => {
    const six = DEFAULT_CONTROLS.weapons.slice(0, 6);
    expect(readControls({ ...DEFAULT_CONTROLS, weapons: six })).toEqual(DEFAULT_CONTROLS);
    // Their own keys stay, and so does an 8 that already does something else.
    const own = [...six.slice(0, 5), 'KeyT'];
    const read = readControls({ ...DEFAULT_CONTROLS, weapons: own, mute: 'Digit8' });
    expect([read.weapons, read.mute]).toEqual([[...own, 'Digit7', '', 'Digit9', 'Digit0', '', '', ''], 'Digit8']);
    // Somebody who uses 7 for the first weapon keeps it there.
    const seven = readControls({ ...DEFAULT_CONTROLS, weapons: ['Digit7', ...six.slice(1)] });
    expect(seven.weapons).toEqual(['Digit7', ...six.slice(1), '', 'Digit8', 'Digit9', 'Digit0', '', '', '']);
  });

  it('gives secondary fire a key in settings from before there was any, but never takes one away', () => {
    const { players, weapons: ten, pause, mute } = DEFAULT_CONTROLS;
    const before = players.map(({ second, ...keys }) => keys);
    // As version 5 saved it: no secondary fire, and ten weapon keys.
    expect(readControls({ players: before, weapons: ten, pause, mute } as never)).toEqual(DEFAULT_CONTROLS);
    // F already does something else, and H is a weapon key.
    const own = [{ ...before[0], action: 'KeyF' }, ...before.slice(1)];
    const read = readControls({ players: own, weapons: ['KeyH', ...ten.slice(1)], pause, mute } as never);
    expect(read.players.map((keys) => keys.second)).toEqual(['', 'Slash', '', 'NumpadDecimal']);
    expect([read.players[0].action, read.weapons[0]]).toEqual(['KeyF', 'KeyH']);
    // The same goes for the buy menu.
    expect(read.buy).toBe('KeyB');
    expect(readControls({ players: before, weapons: ten, pause: 'KeyB', mute } as never)).toMatchObject({ buy: '', pause: 'KeyB' });
    // Somebody who wants no key for it keeps it that way.
    const none = [{ ...players[0], second: '' }, ...players.slice(1)];
    expect(readControls({ ...DEFAULT_CONTROLS, players: none }).players[0].second).toBe('');
  });

  it('only accepts orders of weapons that exist, each of them once', () => {
    for (const good of [DEFAULT_ORDER, [5, 4, 3, 2, 1, 0], [12, 1, 11, 3, 10, 0], [7]]) expect(isOrder(good)).toBe(true);
    const wrong = [null, 5, 'x', [], [0, 0, 1, 2, 3, 4], [0, 1, 2, 3, 4, 13], [0, 1, 2, 3, 4, '5'], [0, 1, 2, 3, 4, 5.5], [0, 1, 2, 3, 4, -1], [...DEFAULT_ORDER, 0]];
    for (const bad of wrong) expect(isOrder(bad), JSON.stringify(bad)).toBe(false);
  });

  it('gives E to taking things, which used to be the next weapon, and R to the next weapon', () => {
    const { players } = DEFAULT_CONTROLS;
    expect([players[0].take, players[0].nextWeapon]).toEqual(['KeyE', 'KeyR']);
    // As version 6 saved it: with secondary fire, and six weapon keys.
    const before = players.map(({ take, ...keys }, i) => ({ ...keys, nextWeapon: i === 0 ? 'KeyE' : keys.nextWeapon }));
    const six = DEFAULT_CONTROLS.weapons.slice(0, 6);
    expect(readControls({ ...DEFAULT_CONTROLS, players: before, weapons: six } as never)).toEqual(DEFAULT_CONTROLS);
    // Whoever had changed those keys keeps them.
    const own = [{ ...before[0], nextWeapon: 'KeyX' }, { ...before[1], action: 'Quote' }, ...before.slice(2)];
    const read = readControls({ ...DEFAULT_CONTROLS, players: own } as never).players;
    expect(read.map((keys) => [keys.take, keys.nextWeapon])).toEqual([['KeyE', 'KeyX'], ['', 'Period'], ['KeyN', 'KeyO'], ['NumpadAdd', 'Numpad9']]);
    // R for a weapon stays what it is too, and then the next weapon has to do without a key.
    const withR = readControls({ ...DEFAULT_CONTROLS, players: before, weapons: [...six.slice(0, 5), 'KeyR'] } as never);
    expect([withR.players[0].take, withR.players[0].nextWeapon, withR.weapons[5]]).toEqual(['KeyE', '', 'KeyR']);
    // E for something else than the next weapon stays what it is.
    const [first] = readControls({ ...DEFAULT_CONTROLS, players: [{ ...before[0], action: 'KeyE', nextWeapon: 'Space' }, ...before.slice(1)] } as never).players;
    expect([first.action, first.take, first.nextWeapon]).toEqual(['KeyE', '', 'Space']);
    // And once E takes things, giving it back to the next weapon is up to them.
    const later = [{ ...players[0], take: 'KeyR', nextWeapon: 'KeyE' }, ...players.slice(1)];
    expect(readControls({ ...DEFAULT_CONTROLS, players: later }).players[0]).toEqual(later[0]);
  });

  it('gives V to talking, unless it does something else already', () => {
    const { talk, ...before } = DEFAULT_CONTROLS;
    expect(talk).toBe('KeyV');
    expect(readControls(before)).toEqual(DEFAULT_CONTROLS);
    expect(readControls({ ...before, weapons: ['KeyV', ...before.weapons.slice(1)] })).toMatchObject({ talk: '', weapons: ['KeyV', ...before.weapons.slice(1)] });
    expect(readControls({ ...DEFAULT_CONTROLS, talk: 'KeyT' }).talk).toBe('KeyT');
    expect(readControls({ ...DEFAULT_CONTROLS, talk: '' }).talk).toBe(''); // somebody wants no key for it
    // Voices are loud enough at first, and everybody in a room hears everybody.
    expect(readSettings({})).toMatchObject({ voices: 0.8, voice: 'all' });
    expect(readSettings({ voices: 0.3, voice: 'team' })).toMatchObject({ voices: 0.3, voice: 'team' });
    // The microphone is the default one, until somebody has chosen another.
    expect(readSettings({}).microphone).toBeNull();
    expect(readSettings({ microphone: { id: 'a1', name: 'Headset' } }).microphone).toEqual({ id: 'a1', name: 'Headset' });
    for (const wrong of ['a1', { id: '', name: 'Headset' }, { id: 5, name: 'Headset' }, { id: 'a1' }, null]) expect(readSettings({ microphone: wrong } as never).microphone).toBeNull();
    expect(readSettings({ voices: 7, voice: 'nobody' } as never)).toMatchObject({ voices: 0.8, voice: 'all' });
  });

  it('understands what earlier versions have saved', () => {
    const fresh = readSettings({});
    expect(fresh.orders).toEqual(Array(4).fill(DEFAULT_ORDER));
    expect(DEFAULT_ORDER.slice(0, 6)).toEqual([0, 1, 2, 11, 8, 5]);
    expect(fresh.modes).toEqual([null, null, null, null, null]);
    expect([fresh.limited, fresh.slots]).toEqual([true, 6]);

    // One order of ten weapons for everybody at the keyboard, and one drop chance.
    const first = readSettings({ order: [9, 8, 7, 6, 5, 4, 3, 2, 1, 0], drops: 45, name: 'Martin' } as never);
    expect(first.orders).toEqual(Array(4).fill([0, 9, 8, 7, 6, 5, 4, 3, 2, 1, 11, 10, 12])); // the bomb always comes first
    expect(first.modes[0]).toEqual({ ...MODES[0].rules, drops: 45 });
    expect(first.name).toBe('Martin');
    // Never changed: then the new choice is better than the first six of the old one.
    expect(readSettings({ order: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] } as never).orders).toEqual(fresh.orders);

    // Modes from when there were ten weapons, and the blast size.
    const old = { start: [3, 60, 2, 5, 1, 1, 1, 0, 999, 2, 4], drops: 35 };
    const second = readSettings({ mode: 3, modes: [null, null, null, old, { start: [1], drops: 5 }] } as never);
    expect(second.mode).toBe(3);
    const { weights, speed, pace } = MODES[3].rules;
    expect(second.modes).toEqual([null, null, null, { start: [3, 60, 2, 5, 1, 1, 1, 0, 999, 2, 1, 2, 2, 4], drops: 35, weights, speed, pace }, null]);

    // And from now on: everything comes back as it was.
    const own = readSettings({ loadouts: [[5, 4, 3, 2, 1, 0], [10, 1], 'x', [1, 1]], modes: second.modes, limited: false, slots: 9 } as never);
    const with5 = [0, 5, 4, 3, 2, 1, 11, 8, 7, 9, 10, 12, 6];
    expect(own.orders).toEqual([with5, [0, 10, 1, 2, 11, 8, 5, 7, 9, 3, 4, 12, 6], DEFAULT_ORDER, DEFAULT_ORDER]);
    for (const order of own.orders) expect(new Set(order).size).toBe(WEAPONS.length);
    expect([own.limited, own.slots]).toEqual([false, 9]);
    expect(readSettings(JSON.parse(JSON.stringify(own)))).toEqual(own);
    for (const slots of [0, 13, 2.5, '6', null]) expect(readSettings({ slots } as never).slots).toBe(6);
    // Up to version 23, everybody started with 25 bullets. Whoever has changed something else in a mode did not choose that.
    const { start } = MODES[0].rules;
    expect(start[WEAPON.gun]).toBe(10);
    const with25 = { ...MODES[0].rules, start: start.with(WEAPON.gun, 25), drops: 30 };
    const before = [with25, { ...with25, start: MODES[1].rules.start.with(WEAPON.gun, 25) }, { ...with25, start: MODES[2].rules.start.with(WEAPON.gun, 25) }, { ...with25, start: start.with(WEAPON.gun, 24) }, with25];
    expect(readSettings({ modes: before } as never).modes.map((mode) => [mode!.start[WEAPON.gun], mode!.drops])).toEqual([[10, 30], [25, 30], [25, 30], [24, 30], [10, 30]]);
    expect(readSettings({ version: 24, modes: before }).modes.map((mode) => mode!.start[WEAPON.gun])).toEqual([25, 25, 25, 24, 25]); // now they did
    // Random maps came with version 11: at first off, and with all of them.
    expect([fresh.random, fresh.pool]).toEqual([false, MAPS.map((_, map) => map)]);
    expect(readSettings({ random: true, pool: [4, 0, 13] } as never)).toMatchObject({ random: true, pool: [4, 0, 13, ...HILL_MAPS] });
    expect(readSettings({ pool: [] } as never).pool).toEqual(HILL_MAPS);
    for (const pool of [null, 'x', [1, 1], [20], [-1], [0.5], ['0']]) expect(readSettings({ random: 'yes', pool } as never)).toMatchObject({ random: false, pool: fresh.pool });
    // King of the hill came with version 18, and so did its maps. Whoever selects some of them keeps those.
    expect(readSettings({ random: true, pool: [4, 14, 16] } as never).pool).toEqual([4, 14, 16]);
    expect(fresh.hill).toEqual({ goal: 60, back: 5, isSecret: false });
    expect(readSettings({ game: 'hill', hill: { goal: 90, back: 0, isSecret: true } } as never)).toMatchObject({ game: 'hill', hill: { goal: 90, back: 0, isSecret: true } });
    for (const hill of [null, 'x', { goal: 5, back: -1, isSecret: 1 }, { goal: 301, back: 31 }, { goal: '60', back: null }]) expect(readSettings({ hill } as never).hill).toEqual(fresh.hill);
    // The aiming speed came with version 10, and in version 12 every player got a controller of their own.
    expect([fresh.keyAim, fresh.friendly]).toEqual([1, false]);
    expect(fresh.pads).toEqual(Array(4).fill({ device: null, maps: {}, aim: 1 }));
    expect(readSettings({ keyAim: 2.5, friendly: true } as never)).toMatchObject({ keyAim: 2.5, friendly: true });
    for (const wrong of [0, 0.2, 3.1, NaN, '2', null]) {
      const read = readSettings({ keyAim: wrong, padAim: wrong, friendly: wrong } as never);
      expect([read.keyAim, read.friendly, read.pads.map((pad) => pad.aim)]).toEqual([1, false, [1, 1, 1, 1]]);
    }
  });

  it('find the sound files in src/audio by their name, also here, where there is no browser', () => {
    expect(typeof location).toBe('undefined');
    expect(addressesOf({})).toEqual({});
    const online = 'https://bomberboom.pages.dev/assets/defused-B3xQ.mp3';
    const found = addressesOf({ './Planted.WAV': '/src/audio/Planted.WAV', './defused.mp3': online, './planting.ogg': 'data:audio/ogg;base64,T2dnUw==' });
    expect(found).toEqual({ planted: expect.stringMatching(/^file:.*Planted\.WAV$/), defused: online, planting: 'data:audio/ogg;base64,T2dnUw==' });
    expect(addressesOf({ './Sniper.mp3': online })).toEqual({ sniper: online });
  });

  it('play all songs before one comes again, and the same one at every computer', () => {
    // Whoever has this repository can add songs, or delete them.
    expect(SONGS.every((url) => /^file:.*\.(mp3|ogg|oga|opus|m4a|aac|flac|wav|webm)$/i.test(url))).toBe(true);
    const all = SONGS.length;
    if (all === 0) return expect(songOf(3)).toBeNull();
    expect(new Set(Array.from({ length: all }, (_, i) => songOf(250 + i))).size).toBe(all);
    if (all < 5) return;
    const inOneRound = [0, 1, 2].map((before) => songOf(7, before));
    expect(new Set([...inOneRound, songOf(8)]).size).toBe(4); // also not that of the next round
  });

  it('leave out the silence before and after a song', () => {
    const song = (left: number[], right: number[]) => ({ sampleRate: 10, length: left.length, numberOfChannels: 2, getChannelData: (i: number) => Float32Array.from([left, right][i]) });
    expect(edgesOf(song([0, 0, 0.001, 0.5, 0, 0.2, 0, 0], [0, 0.3, 0, 0, 0, 0, 0, 0]))).toEqual({ begins: 0.1, ends: 0.6 });
    expect(edgesOf(song([0.5, 0.5], [0.5, 0.5]))).toEqual({ begins: 0, ends: 0.2 });
    expect(edgesOf(song([0, 0], [0, 0]))).toEqual({ begins: 0, ends: 0.2 });
  });

  it('remember bomb plant mode, and put right whatever makes no sense', () => {
    const plant = { map: 1, target: 5, speed: 1.2, pace: 2, friendlyFire: true };
    expect(readSettings({ isPlant: true, plant } as never)).toMatchObject({ game: 'plant', plant }); // that is how version 13 saved it
    for (const game of ['last', 'wipeout', 'plant']) expect(readSettings({ game } as never).game).toBe(game);
    const usual = { map: 0, target: 13, speed: 0.8, pace: 0.7, friendlyFire: false };
    for (const wrong of [undefined, null, 'x', {}, { map: BIG_MAPS.length, target: 4, speed: 0, pace: 99, friendlyFire: 'yes' }, { map: -1, target: '5', speed: '1', pace: null }]) {
      expect(readSettings({ isPlant: 'yes', plant: wrong } as never)).toMatchObject({ game: 'last', plant: usual });
    }
    for (const game of [undefined, null, 1, 'other']) expect(readSettings({ game } as never).game).toBe('last');
    expect([0, 2, 3, -1, 1.5, '2'].map((bot) => readSettings({ bot } as never).bot)).toEqual([0, 2, 1, 1, 1, 1]);
  });

  it('gives everybody the controller buttons that they shared in versions 10 and 11', () => {
    const { pace: _, ...before } = DEFAULT_PAD.buttons;
    const own = { walk: [2, 3], aim: [0, 1], buttons: { ...before, fire: [5], nextWeapon: [7] } };
    const taken = { ...own, buttons: { ...own.buttons, buy: [10] } };
    const read = readSettings({ padAim: 1.5, pads: { standard: own, 'USB Joystick': taken, broken: { walk: [1] } } } as never);
    expect(read.pads).toHaveLength(4);
    for (const { device, maps, aim } of read.pads) {
      expect([device, aim]).toEqual([null, 1.5]);
      expect(Object.keys(maps)).toEqual(['standard', 'USB Joystick']);
      // There was no walk button. It gets its usual one, unless that does something else.
      expect(maps.standard).toEqual({ ...own, buttons: { ...own.buttons, pace: [10] } });
      expect(maps['USB Joystick'].buttons.pace).toEqual([]);
      expect(Object.keys(maps.standard.buttons).sort()).toEqual([...PAD_ACTIONS].sort());
    }
    // From now on everybody has their own, and what is damaged goes back to how it comes.
    const device = { id: 'Xbox', isStandard: true, nth: 1 };
    const pads = [{ device, maps: { standard: DEFAULT_PAD }, aim: 2 }, { device: 'keyboard', maps: {}, aim: 0.5 }, { device: { id: 5 }, aim: 9 }];
    const next = readSettings({ pads } as never);
    expect(next.pads).toEqual([pads[0], pads[1], { device: null, maps: {}, aim: 1 }, { device: null, maps: {}, aim: 1 }]);
    expect(readSettings(JSON.parse(JSON.stringify(next)))).toEqual(next);
  });

  it('gives back the airstrike that nobody could choose in versions 10 and 11', () => {
    const { start, drops } = MODES[0].rules;
    const without = (n: number) => ({ start: start.with(WEAPON.airstrike, 0).with(WEAPON.gun, n), drops });
    const orders = [[0, 6, 1, 2, 11, 8, 5, 7, 9, 3, 4, 10, 12], DEFAULT_ORDER, DEFAULT_ORDER, DEFAULT_ORDER];
    const old = { orders, modes: [without(50), without(1), without(2), without(3), null] };
    const read = readSettings({ ...old, pads: {}, padAim: 1 } as never);
    expect(read.modes.map((rules) => rules?.start[WEAPON.airstrike])).toEqual([1, INFINITE, 0, 1, undefined]);
    expect(read.modes.map((rules) => rules?.start[WEAPON.gun])).toEqual([50, 1, 2, 3, undefined]);
    // The loadout stays as it was, and the airstrike is there to be chosen.
    expect(read.orders[0]).toEqual([0, 1, 2, 11, 8, 5, 7, 9, 3, 4, 10, 12, 6]);
    // Before that, and since then, it is what they have chosen.
    const chosen = { ...old, modes: [without(50), null, null, null, null] };
    for (const saved of [chosen, { ...chosen, pads: read.pads }]) {
      const same = readSettings(saved as never);
      expect([same.modes[0]!.start[WEAPON.airstrike], same.orders[0]]).toEqual([0, orders[0]]);
    }
  });

  it('gets a walk button for everybody at the keyboard, unless that key is taken', () => {
    const before = DEFAULT_CONTROLS.players.map(({ pace: _, ...keys }) => keys);
    expect(readControls({ ...DEFAULT_CONTROLS, players: before } as never)).toEqual(DEFAULT_CONTROLS);
    const [first, ...others] = before;
    const read = readControls({ ...DEFAULT_CONTROLS, players: [{ ...first, action: 'ShiftLeft' }, ...others] } as never);
    expect([read.players[0].action, read.players[0].pace, read.players[1].pace]).toEqual(['ShiftLeft', '', 'ShiftRight']);
    expect(DEFAULT_CONTROLS.players.map((keys) => keyName(keys.pace))).toEqual(['L Shift', 'R Shift', ';', 'Num Enter']);
  });
});

describe('usernames', () => {
  it('accepts sensible names in any language', () => {
    for (const name of ['Martin', 'Jüri', 'Õnne-Mall', 'x_X.7', 'Влад', '123']) expect(isValidName(name), name).toBe(true);
    for (const name of ['ab', 'thirteenchars', 'a b c', '-abc', 'abc-', '<b>hi</b>', '']) expect(isValidName(name), name).toBe(false);
  });

  it('ignores upper and lower case, and gives a plain address the matchmaker accepts', () => {
    expect(addressOf('MARTIN')).toBe(addressOf('martin'));
    expect(addressOf('Jüri')).toMatch(/^[A-Za-z0-9]+(?:[ _-][A-Za-z0-9]+)*$/);
    expect(addressOf('Jüri')).not.toBe(addressOf('Juri'));
  });
});

describe('the sounds of the guns', () => {
  const RATE = 24_000;
  const takesOf = (name: SfxName) => Array.from({ length: GUNSHOTS[name]!.takes }, (_, take) => gunshot(GUNSHOTS[name]!, take, RATE));
  const loudestOf = (samples: Float32Array) => samples.reduce((most, v) => Math.max(most, Math.abs(v)), 0);
  /** After so many seconds it is never again louder than a part of its loudest moment. */
  const lasts = (samples: Float32Array, part: number) => {
    const least = part * loudestOf(samples);
    return samples.findLastIndex((v) => Math.abs(v) > least) / RATE;
  };
  const names = Object.keys(GUNSHOTS) as SfxName[];

  it('there is one for every gun, and somebody can have a file of their own for each', () => {
    const fired = [...Object.values(GUNS).map((gun) => gun!.sound), 'shootRocket'];
    expect([...new Set(fired)].sort()).toEqual([...names].sort());
    expect(OWN_SHOTS.map(soundOf).sort()).toEqual([...names].sort());
  });

  it.each(names)('%s begins at once, ends in silence and is as loud as it should be', (name) => {
    const gun = GUNSHOTS[name]!;
    for (const [left, right] of takesOf(name)) {
      expect([left.length, right.length]).toEqual(Array(2).fill(Math.round(gun.length * RATE)));
      expect([...left, ...right].every(Number.isFinite)).toBe(true);
      expect(Math.max(loudestOf(left), loudestOf(right))).toBeCloseTo(gun.volume, 3);
      for (const side of [left, right]) {
        const loud = loudestOf(side);
        expect(side.findIndex((v) => Math.abs(v) > 0.3 * loud) / RATE).toBeLessThan(0.004);
        expect(loudestOf(side.slice(-RATE / 200))).toBeLessThan(0.01 * loud);
      }
    }
  });

  it('begins with the sharpest moment and falls from there, only the rocket takes longer', () => {
    const level = (samples: Float32Array, from: number, to: number) => {
      const part = samples.slice(from * RATE, to * RATE);
      return 10 * Math.log10(part.reduce((sum, v) => sum + v * v, 0) / part.length);
    };
    for (const name of names) {
      if (name === 'shootRocket') continue;
      const [[left]] = takesOf(name);
      const start = level(left, 0, 0.01);
      expect(level(left, 0.02, 0.04), name).toBeLessThan(start - 1.5);
      expect(level(left, 0.06, 0.1), name).toBeLessThan(start - 5);
    }
  });

  it('no two shots are the same, but they are the same on every computer', () => {
    for (const name of names) {
      const gun = GUNSHOTS[name]!;
      const [one, other] = takesOf(name);
      expect(gun.takes).toBeGreaterThan(1);
      expect(one[0].some((v, i) => Math.abs(v - other[0][i]) > 0.1 * gun.volume)).toBe(true);
      expect(gunshot(gun, 0, RATE)).toEqual(one);
    }
  });

  it('the sniper rifle rolls on for much longer than the pistol, and the submachine gun is the shortest', () => {
    const [sniper, pistol, smg] = (['shootSniper', 'shootGun', 'shootSmg'] as const).map((name) => lasts(takesOf(name)[0][0], 0.03));
    expect(sniper).toBeGreaterThan(1.5 * pistol);
    expect(smg).toBeLessThan(pistol);
  });
});
