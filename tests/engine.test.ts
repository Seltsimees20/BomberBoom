import { describe, expect, it } from 'vitest';
import { BOT_ORDER, Bot, LEVELS } from '../src/game/bots';
import {
  AIRSTRIKE_RADIUS, BOMB_FUSE, BULLET_SPEED, CHAIN_DELAY, FLASHBANG_SPEED, FORT_HP, FORT_RADIUS, GRID_H, GRID_W, HIT_DISTANCE, INFINITE,
  ITEM_FLAME, ITEM_WEIGHTS, MAX_PLAYERS, ROCKET_SPEED, TPS, VORTEX_TICKS, WALK_SPEED, WEAPON, WEAPONS, SAFE_TICKS, BUY_TICKS, DEFAULT_ORDER,
  LOADOUT_SIZE, MAX_SLOTS, blocksBefore, CAGE_FUSE, FATE, FATES, SNAIL_PACE, WHEEL_TICKS, fateOn,
} from '../src/game/constants';
import {
  changeRules, createWorld, punish, removePlayer, shotSpeed, stepWorld, changeLoadout, buyTime, loadoutFor, type GameOptions,
} from '../src/game/engine';
import { MAPS, buildTiles, hasBlocks, pickMap, spawnsFor, isInside } from '../src/game/maps';
import { HILL_MAPS, MODES, isRules, mapsFor, type Rules } from '../src/game/modes';
import { blocksLeft, strikePosition, collect, offerFor } from '../src/game/player';
import { ABOUT, SHOP, slotsOf, trade } from '../src/game/shop';
import { TEAMS, TEAM_COUNTS, canHurt, fillTeams, isAwaited, lineUp, punisherOf, teamSize } from '../src/game/teams';
import { turnOf } from '../src/render/sprites';
import {
  BTN_FIRE, BTN_FREE, BTN_LOOK_AHEAD, BTN_NEXT, BTN_PACE, BTN_PREV, BTN_SECOND, BTN_STEP, BTN_TAKE, DX, DY, FLOOR, ShotKind, StrikeKind,
  USUAL, WALL, brick, btnElse, btnLook, btnStepToo, btnTile, btnWeapon, fort, isBorder, isBrick, type Dir, type GameEvent, type World,
} from '../src/game/types';
import type { Frame, FramePlayer } from '../src/play/session';
import { blinded, inView, sees, sight } from '../src/play/sight';
import { DOWN, EVERYTHING, LEFT, RIGHT, UP, at, mapIndex, of, place, rules, run, world } from './helpers';

// --- The rules -----------------------------------------------------------------------------------

const FIRE = (t: number) => (t === 0 ? BTN_FIRE : 0);
/** Every brick that is left to chance is there: the hardest version of a map. */
const crowded = () => 1;

describe('maps', () => {
  it('has the 14 maps, and 6 for King of the hill, each closed off by a wall border', () => {
    expect(MAPS.map((m) => m.name)).toEqual([
      'Classic', 'Open Arena', 'Crossroads', 'The Tunnels', 'The Fortress', 'Empty Box', 'Maze Runner',
      'Twin Peaks', 'Checkers', 'The Colosseum', 'Scattered Isles', 'The Grid', 'The Quarry', 'Pincer Movement',
      'Crossing', 'Roundabout', 'Old Town', 'Canyon', 'Twister', 'Fort',
    ]);
    for (let m = 0; m < MAPS.length; m++) {
      const tiles = buildTiles(m, spawnsFor(m), crowded);
      for (let i = 0; i < tiles.length; i++) {
        if (isBorder(USUAL, i % GRID_W, Math.floor(i / GRID_W))) expect(tiles[i]).toBe(WALL);
      }
    }
  });

  it('gives all 8 players their own start, and everyone can dig their way to everyone else', () => {
    for (let m = 0; m < MAPS.length; m++) {
      const tiles = buildTiles(m, spawnsFor(m), crowded);
      const spawns = spawnsFor(m);
      expect(new Set(spawns.map((s) => at(s.x, s.y))).size).toBe(MAX_PLAYERS);
      const reached = new Set([at(spawns[0].x, spawns[0].y)]);
      for (const i of reached) {
        for (const n of [i - 1, i + 1, i - GRID_W, i + GRID_W]) if (tiles[n] !== WALL) reached.add(n);
      }
      for (const s of spawns) expect(reached.has(at(s.x, s.y)), `${MAPS[m].name} ${s.x},${s.y}`).toBe(true);
    }
  });

  it('always leaves a safe corner to hide from your own first bomb', () => {
    for (let m = 0; m < MAPS.length; m++) {
      for (let slot = 0; slot < MAX_PLAYERS; slot++) {
        const tiles = buildTiles(m, spawnsFor(m), crowded);
        const { x, y } = spawnsFor(m)[slot];
        const free = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([dx, dy]) => tiles[at(x + dx, y + dy)] === FLOOR);
        const horizontal = free.some(([dx]) => dx !== 0);
        const vertical = free.some(([, dy]) => dy !== 0);
        expect(horizontal && vertical, `${MAPS[m].name} P${slot + 1}`).toBe(true);
      }
    }
  });
});

describe('which maps can come up', () => {
  const names = (maps: number[]) => maps.map((map) => MAPS[map].name);
  const everywhere = MAPS.flatMap((m) => (m.hill ? [] : [m.name]));
  const withBlocks = everywhere.filter((name) => name !== 'The Fortress' && name !== 'Empty Box');
  const modeOf = (name: string) => MODES.findIndex((mode) => mode.name === name);

  it('on all but two maps a bomb gets at blocks: one has none, and on the other they are behind walls', () => {
    expect(names(MAPS.flatMap(({ hill }, map) => (!hill && hasBlocks(map) ? [map] : [])))).toEqual(withBlocks);
  });

  it('King of the hill has its own, for every mode', () => {
    for (const { name } of MODES) expect(names(mapsFor(modeOf(name), rules(name), true))).toEqual(['Crossing', 'Roundabout', 'Old Town', 'Canyon', 'Twister', 'Fort']);
    for (const map of HILL_MAPS) expect(hasBlocks(map)).toBe(true);
  });

  it('those two are not for Hard, whatever the host makes of it', () => {
    const hard = rules('Hard');
    expect(names(mapsFor(modeOf('Hard'), hard))).toEqual(withBlocks);
    expect(names(mapsFor(modeOf('Hard'), { ...hard, start: rules('Normal').start }))).toEqual(withBlocks);
    for (const mode of ['Normal', 'Infinite', 'Custom 1', 'Custom 2']) expect(names(mapsFor(modeOf(mode), rules(mode)))).toEqual(everywhere);
  });

  it('nor for a mode of your own that starts with nothing but bombs', () => {
    const custom = modeOf('Custom 1');
    const { start, ...live } = rules('Hard');
    expect(names(mapsFor(custom, { ...live, start: start.map((n, item) => (item === WEAPON.bomb ? 5 : item === ITEM_FLAME ? 9 : n)) }))).toEqual(withBlocks);
    expect(names(mapsFor(custom, { ...live, start: start.map((n, item) => (item === WEAPON.gun ? 1 : n)) }))).toEqual(everywhere);
  });

  it('by chance it is any of those that are selected, but never the same one twice in a row', () => {
    let last: number | null = null;
    const counts = new Map<number, number>();
    for (let n = 0; n < 3000; n++) {
      const map = pickMap([2, 5, 11], last);
      expect(map).not.toBe(last);
      counts.set(map, (counts.get(map) ?? 0) + 1);
      last = map;
    }
    expect([...counts.keys()].sort((a, b) => a - b)).toEqual([2, 5, 11]);
    for (const count of counts.values()) expect(count).toBeGreaterThan(850);
    // With just one there is no choice.
    expect([pickMap([7], 7), pickMap([7], null), pickMap([3, 7], 3, () => 0.999)]).toEqual([7, 7, 7]);
  });
});

describe('walking', () => {
  it('turns first, waits 100 ms, then moves at exactly 8 tiles per second', () => {
    const w = world(1);
    const p = place(w, 0, 5, 5, DOWN);
    run(w, 6, () => [RIGHT]);
    expect(p.dir).toBe(RIGHT);
    expect(p.x).toBe(5);
    run(w, 60, () => [RIGHT]);
    expect(p.x).toBeCloseTo(5 + 8, 6);
    expect(WALK_SPEED).toBe(8);
    expect(p.y).toBe(5);
  });

  it('a quick tap only turns, and letting go finishes the step on a tile', () => {
    const w = world(1);
    const p = place(w, 0, 5, 5, DOWN);
    run(w, 30, (t) => [t < 2 ? LEFT : 0]);
    expect([p.x, p.y, p.dir]).toEqual([5, 5, LEFT]);
    run(w, 30, (t) => [t < 1 ? LEFT : 0]);
    expect([p.x, p.y]).toEqual([4, 5]);
  });

  it('is stopped by walls, bricks and bombs', () => {
    const w = world(1);
    const p = place(w, 0, 5, 5, RIGHT);
    w.tiles[at(8, 5)] = brick(5);
    run(w, 60, () => [RIGHT]);
    expect(p.x).toBe(7);
    run(w, 120, () => [UP]);
    expect(p.y).toBe(1);
  });

  it('lets you step off your own bomb but not back onto it', () => {
    const w = world(1);
    const p = place(w, 0, 5, 5, RIGHT);
    run(w, 1, () => [BTN_FIRE]);
    run(w, 5, () => [RIGHT]);
    run(w, 20);
    expect(p.x).toBe(6);
    run(w, 40, () => [LEFT]);
    expect(p.x).toBe(6);
  });
});

describe('walking with free look', () => {
  /** An empty room, with player 1 alone at their keyboard. */
  const free = (x: number, y: number, dir: 1 | 2 | 3 | 4 = 2) => {
    const w = world(2);
    w.players[0].freeLook = true;
    return { w, p: place(w, 0, x, y, dir) };
  };
  const STEP = WALK_SPEED / TPS;

  it('sets off in the very tick a key goes down, whichever way the player was facing', () => {
    for (const [key, dx, dy] of [[UP, 0, -1], [DOWN, 0, 1], [LEFT, -1, 0], [RIGHT, 1, 0]]) {
      const { w, p } = free(10, 8);
      run(w, 1, () => [key]);
      expect([p.x, p.y]).toEqual([10 + dx * STEP, 8 + dy * STEP]);
      run(w, 59, () => [key]);
      expect(Math.abs(p.x - 10) + Math.abs(p.y - 8)).toBeCloseTo(key === UP ? 7 : WALK_SPEED, 9); // up there the wall is closer
    }
  });

  it('a tap walks one tile', () => {
    const { w, p } = free(10, 8);
    run(w, 30, (t) => [t === 0 ? RIGHT : 0]);
    expect([p.x, p.y, p.moving]).toEqual([11, 8, false]);
  });

  it('goes round a corner without stopping, back or on to whichever tile leads there', () => {
    for (const [ticks, wall, x] of [[2, null, 10], [5, null, 11], [2, 10, 11], [5, 11, 10]] as const) {
      const { w, p } = free(10, 8);
      if (wall) w.tiles[at(wall, 7)] = WALL;
      run(w, ticks, () => [RIGHT]);
      const from = p.x;
      const needed = Math.abs(x - from) + 1;
      run(w, Math.ceil(needed / STEP - 1e-9), () => [UP]);
      expect([p.x, Math.round(p.y * 1e6) / 1e6 <= 7], `${ticks} ticks, wall at ${wall}`).toEqual([x, true]);
    }
  });

  it('with two keys held it takes the way that is open, until the other one opens too', () => {
    const { w, p } = free(3, 8);
    for (let x = 1; x < GRID_W - 1; x++) if (x !== 9) w.tiles[at(x, 7)] = WALL;
    run(w, 70, () => [UP | btnElse(RIGHT)]);
    // 6 tiles along the wall, then up, in 70 ticks: not a moment lost.
    expect(p.x).toBe(9);
    expect(p.y).toBeCloseTo(8 - (70 * STEP - 6), 9);
  });

  it('turns back halfway, but never onto a bomb it has already left', () => {
    const { w, p } = free(10, 8);
    run(w, 2, () => [RIGHT]);
    run(w, 1, () => [LEFT]);
    expect(p.x).toBeCloseTo(10 + STEP, 9);
    run(w, 20, () => [0]);
    expect(p.x).toBe(10);
    // Drop a bomb and walk off: near the bomb there is a way back, further on there is not.
    run(w, 3, (t) => [t === 0 ? BTN_FIRE | RIGHT : RIGHT]);
    run(w, 1, () => [LEFT]);
    expect(p.x).toBeCloseTo(10 + 2 * STEP, 9);
    run(w, 3, () => [RIGHT]);
    run(w, 20, () => [LEFT]);
    expect(p.x).toBe(11);
  });

  it('is never turned by walking, not in any direction, nor against a wall', () => {
    for (const look of [UP, DOWN, LEFT, RIGHT]) {
      const { w, p } = free(10, 8, look);
      w.tiles[at(9, 8)] = brick(5);
      for (const way of [RIGHT, UP, LEFT, DOWN, LEFT, LEFT]) {
        run(w, 25, () => [way, 0]);
        expect(p.dir).toBe(look);
      }
      p.weapon = WEAPON.gun;
      expect(of(run(w, 1, () => [RIGHT | BTN_FIRE]), 'shot')[0][5]).toBe(look);
    }
  });

  it('comes and goes with whatever they use: every tick says so, and silence changes nothing', () => {
    const w = world(2);
    const p = place(w, 0, 10, 8, DOWN);
    const step = (btn: number) => {
      stepWorld(w, [[{ btn, view: w.tick + 1 }]]);
      return [p.freeLook, p.dir];
    };
    p.weapon = WEAPON.airstrike;
    expect(step(RIGHT)).toEqual([false, RIGHT]); // with the keys, walking turns them
    expect(step(LEFT | BTN_FREE)).toEqual([true, RIGHT]); // with a controller it does not
    expect(p.aiming).toBe(true);
    expect([step(0), step(0)]).toEqual([[true, RIGHT], [true, RIGHT]]);
    expect(step(UP)).toEqual([false, UP]);
    expect(p.aiming).toBe(false); // or they would stand still, and wonder why
    expect(step(0)).toEqual([false, UP]);
  });

  it('looks one way while walking another, and shoots where it looks', () => {
    const { w, p } = free(10, 8);
    p.weapon = WEAPON.gun;
    run(w, 3, () => [RIGHT]);
    const [[, , kind, x, y, dir]] = of(run(w, 1, () => [RIGHT | btnLook(UP) | BTN_FIRE]), 'shot');
    // Along the middle of the column, although the player is between two of them.
    expect([kind, x, y, dir]).toEqual([ShotKind.Bullet, 11, 7.5, UP]);
    expect(p.x).toBeCloseTo(10 + 4 * STEP, 9);
    run(w, 5, () => [RIGHT | btnLook(UP)]);
    expect([p.dir, p.moving]).toEqual([UP, true]);
    run(w, 30, () => [RIGHT]);
    expect(p.dir).toBe(UP); // let go of the look key: it stays that way
  });

  it('turns on the spot with the look keys, and stays that way', () => {
    const { w, p } = free(10, 8);
    run(w, 1, () => [btnLook(LEFT)]);
    run(w, 30);
    expect([p.x, p.y, p.dir]).toEqual([10, 8, LEFT]);
  });

  it('has a crosshair as soon as the weapon is in hand, which the look keys move, also while walking', () => {
    const { w, p } = free(10, 8);
    p.weapon = WEAPON.airstrike;
    run(w, 1);
    expect([p.aiming, p.ax, p.ay]).toEqual([true, 10, 13]);
    run(w, 20, (t) => [LEFT | btnLook(RIGHT) | (t % 5 === 0 ? BTN_STEP : 0)]);
    expect([p.ax, p.ay, p.dir]).toEqual([14, 13, DOWN]); // moving a crosshair does not turn the player
    expect(p.x).toBeCloseTo(10 - 20 * STEP, 9);
    const [[, strike]] = of(run(w, 1, () => [LEFT | btnLook(UP) | BTN_STEP | BTN_FIRE]), 'strike');
    expect([strike.sx, strike.ex, strike.ey]).toEqual([p.x, 14, 12]);
    run(w, 1);
    expect(p.aiming).toBe(false); // that was the only one
  });

  it('first shows it where it can neither hit you nor wall you in, wherever you stand and look', () => {
    for (const look of [UP, DOWN, LEFT, RIGHT]) {
      for (let i = 0; i < GRID_W * GRID_H; i++) {
        const [x, y] = [i % GRID_W, Math.floor(i / GRID_W)];
        if (isBorder(USUAL, x, y)) continue;
        const { w, p } = free(x, y, look);
        p.weapon = WEAPON.fortify;
        run(w, 1);
        expect(isBorder(USUAL, p.ax, p.ay), `${x}, ${y}`).toBe(false);
        expect(Math.max(Math.abs(p.ax - x), Math.abs(p.ay - y))).toBeGreaterThan(Math.max(AIRSTRIKE_RADIUS, FORT_RADIUS));
        const ahead = { x: x + DX[look] * 5, y: y + DY[look] * 5 };
        if (!isBorder(USUAL, ahead.x, ahead.y)) expect([p.ax, p.ay]).toEqual([ahead.x, ahead.y]);
      }
    }
  });

  it('keeps it in place for the next strike, and starts anew after a teleport or another weapon', () => {
    const { w, p } = free(10, 8, RIGHT);
    p.weapon = WEAPON.implosion;
    p.ammo = p.ammo.map(() => INFINITE);
    run(w, 1, () => [btnTile(at(20, 3))]);
    for (let n = 0; n < 3; n++) {
      const [[, strike]] = of(run(w, 1, () => [BTN_FIRE]), 'strike');
      expect([strike.ex, strike.ey, p.aiming]).toEqual([20, 3, true]);
    }
    run(w, 1, () => [btnWeapon(WEAPON.teleport)]);
    expect([p.weapon, p.ax, p.ay]).toEqual([WEAPON.teleport, 15, 8]);
    run(w, 1, () => [BTN_FIRE]);
    expect([p.x, p.y]).toEqual([15, 8]);
    run(w, 1);
    expect([p.aiming, p.ax, p.ay]).toEqual([true, 20, 8]);
    // A teleport into a wall does nothing, and the crosshair stays where it is.
    w.tiles[at(20, 8)] = WALL;
    run(w, 2, (t) => [FIRE(t)]);
    expect([p.x, p.aiming, p.ax, p.ay]).toEqual([15, true, 20, 8]);
  });

  it('one click sends a strike or a teleport to that tile', () => {
    for (const weapon of [WEAPON.airstrike, WEAPON.fortify, WEAPON.implosion]) {
      const { w, p } = free(10, 8);
      p.weapon = weapon;
      const before = p.ammo[weapon];
      const [[, strike]] = of(run(w, 1, () => [btnTile(at(22, 5)) | BTN_FIRE]), 'strike');
      expect([strike.ex, strike.ey, p.ammo[weapon]]).toEqual([22, 5, before - 1]);
    }
    const { w, p } = free(10, 8);
    p.weapon = WEAPON.teleport;
    w.tiles[at(20, 3)] = WALL;
    run(w, 1, () => [btnTile(at(20, 3)) | BTN_FIRE]);
    expect([p.x, p.y, p.ammo[WEAPON.teleport]]).toEqual([10, 8, 1]); // blocked: costs nothing
    run(w, 1, () => [btnTile(at(21, 3)) | BTN_FIRE]);
    expect([p.x, p.y, p.ammo[WEAPON.teleport]]).toEqual([21, 3, 0]);
    expect(of(run(w, 1, () => [btnTile(at(5, 5)) | BTN_FIRE]), 'sfx').map((e) => e[1])).toEqual(['weaponEmpty']);
    expect([p.x, p.y, p.aiming]).toEqual([21, 3, false]);
  });

  it('the crosshair is where the mouse is, and the look keys move it on from there', () => {
    const { w, p } = free(10, 8);
    p.weapon = WEAPON.airstrike;
    run(w, 1, () => [btnTile(at(4, 4)) | btnLook(LEFT)]);
    expect([p.aiming, p.ax, p.ay, p.dir]).toEqual([true, 4, 4, LEFT]); // and the player looks at the mouse
    run(w, 3, (t) => [btnLook(RIGHT) | (t === 0 ? BTN_STEP : 0)]);
    expect([p.ax, p.ay, p.dir]).toEqual([5, 4, LEFT]);
    run(w, 1, () => [btnTile(GRID_W * GRID_H)]); // there is no such tile
    expect([p.ax, p.ay]).toEqual([5, 4]);
    run(w, 1, () => [btnLook(RIGHT) | BTN_STEP | btnStepToo(DOWN)]);
    run(w, 1, () => [btnLook(DOWN) | btnStepToo(LEFT)]);
    run(w, 1, () => [btnStepToo(UP)]);
    expect([p.ax, p.ay]).toEqual([5, 4]);
    const [[, strike]] = of(run(w, 1, () => [BTN_FIRE]), 'strike');
    expect([strike.ex, strike.ey]).toEqual([5, 4]);
    // Other weapons fire where you look, wherever the mouse is.
    p.weapon = WEAPON.gun;
    run(w, 1, () => [btnTile(at(4, 4)) | btnLook(UP) | BTN_FIRE]);
    expect([p.aiming, w.shots[0].dir]).toEqual([false, UP]);
  });

  it('never gets faster, off the grid or into something solid, whatever keys are mashed', () => {
    let walked = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const w = world(2, { map: ['Classic', 'Maze Runner', 'Empty Box', 'Scattered Isles'][seed % 4], seed });
      const p = Object.assign(w.players[0], { freeLook: true });
      let r = seed;
      const rnd = (n: number) => (r = (r * 48271) % 2147483647) % n;
      let btn = 0;
      let left = 0;
      for (let t = 0; t < 3000 && p.alive; t++) {
        if (--left <= 0) {
          btn = rnd(5) | btnElse(rnd(5) as Dir) | btnLook(rnd(5) as Dir);
          left = 1 + rnd(12);
        }
        const { x, y } = p;
        const held = rnd(200) === 0 ? BTN_FIRE : 0;
        run(w, 1, () => [btn | held]);
        if (!p.alive) break;
        const moved = Math.abs(p.x - x) + Math.abs(p.y - y);
        walked += moved;
        expect(moved).toBeLessThan(STEP + 1e-9);
        expect(Number.isInteger(p.x) || Number.isInteger(p.y), `${p.x}, ${p.y}`).toBe(true);
        expect(w.tiles[at(Math.round(p.x), Math.round(p.y))]).toBe(FLOOR);
        if (!p.moving) expect(Number.isInteger(p.x) && Number.isInteger(p.y)).toBe(true);
      }
    }
    expect(walked).toBeGreaterThan(400);
  });
});

describe('bombs', () => {
  it('goes off after 3 seconds, burns a cross and stops at the first brick', () => {
    const w = world(2);
    place(w, 0, 5, 5);
    w.players[0].flame = 3;
    w.tiles[at(7, 5)] = brick(5);
    w.tiles[at(8, 5)] = brick(5);
    w.tiles[at(5, 7)] = WALL;
    run(w, 1, () => [BTN_FIRE]);
    place(w, 0, 20, 12);
    expect(of(run(w, BOMB_FUSE - 1), 'blast')).toHaveLength(0);
    const [[, kind, tiles, by]] = of(run(w, 1), 'blast');
    expect([kind, by]).toEqual(['bomb', 0]);
    const cross = [[5, 5], [5, 4], [5, 3], [5, 2], [5, 6], [4, 5], [3, 5], [2, 5], [6, 5], [7, 5]];
    expect([...tiles].sort()).toEqual(cross.map(([x, y]) => at(x, y)).sort());
    expect(w.tiles[at(7, 5)]).toBe(FLOOR);
    expect(w.tiles[at(8, 5)]).toBe(brick(5));
  });

  it('kills everyone in the blast, including the owner', () => {
    const w = world(3);
    place(w, 0, 5, 5);
    place(w, 1, 6, 5);
    place(w, 2, 5, 9);
    run(w, BOMB_FUSE + 1, (t) => [FIRE(t)]);
    expect(w.players.map((p) => p.alive)).toEqual([false, false, true]);
    expect(w.winner).toBe(2);
  });

  it('respects the bomb limit and never stacks two on one tile', () => {
    const w = world(1);
    const p = place(w, 0, 5, 5);
    run(w, 3, () => [BTN_FIRE]);
    expect(w.bombs).toHaveLength(1);
    p.ammo[WEAPON.bomb] = 3;
    const sounds = of(run(w, 3, () => [BTN_FIRE]), 'sfx');
    expect(w.bombs).toHaveLength(1);
    expect(sounds).toHaveLength(0);
  });

  it('destroys fortified bricks in one go', () => {
    const w = world(1);
    place(w, 0, 5, 5);
    w.tiles[at(6, 5)] = fort(FORT_HP);
    run(w, 1, () => [BTN_FIRE]);
    place(w, 0, 20, 12);
    run(w, BOMB_FUSE);
    expect(w.tiles[at(6, 5)]).toBe(FLOOR);
  });
});

describe('chain reaction', () => {
  it('a bomb sets off the next one, which sets off the next one', () => {
    const w = world(1);
    const p = place(w, 0, 3, 5);
    p.ammo[WEAPON.bomb] = 9;
    p.flame = 2;
    // Bombs two tiles apart, laid half a second apart: 3, 5, 7, 9, 11.
    for (let n = 0; n < 5; n++) {
      place(w, 0, 3 + n * 2, 5);
      run(w, 30, (t) => [FIRE(t)]);
    }
    place(w, 0, 20, 12);
    const when: number[] = [];
    for (let t = 0; t < BOMB_FUSE; t++) if (of(run(w, 1), 'blast').length) when.push(w.tick);
    expect(when).toHaveLength(5);
    expect(when.slice(1).map((t, i) => t - when[i])).toEqual([CHAIN_DELAY, CHAIN_DELAY, CHAIN_DELAY, CHAIN_DELAY]);
    expect(w.bombs).toHaveLength(0);
  });

  it('is blocked by walls and bricks', () => {
    const w = world(1);
    w.players[0].ammo[WEAPON.bomb] = 9;
    w.players[0].flame = 9;
    place(w, 0, 3, 5);
    run(w, 30, (t) => [FIRE(t)]);
    place(w, 0, 7, 5);
    run(w, 30, (t) => [FIRE(t)]);
    w.tiles[at(5, 5)] = brick(5);
    place(w, 0, 20, 12);
    run(w, BOMB_FUSE - 60 + 10);
    expect(w.bombs).toHaveLength(1);
  });

  it('works on bombs a vortex dragged between tiles', () => {
    const w = world(1);
    w.players[0].ammo[WEAPON.bomb] = 9;
    place(w, 0, 5, 5);
    run(w, 30, (t) => [FIRE(t)]);
    place(w, 0, 6, 5);
    run(w, 1, () => [BTN_FIRE]);
    place(w, 0, 20, 12);
    Object.assign(w.bombs[1], { x: 6.3, y: 5.2 });
    run(w, BOMB_FUSE - 30 + CHAIN_DELAY);
    expect(w.bombs).toHaveLength(0);
  });
});

describe('gun', () => {
  const gunner = () => {
    const w = world(2);
    place(w, 0, 3, 5, RIGHT).weapon = WEAPON.gun;
    return w;
  };

  it('takes 5 shots for a brick and 10 for a fortified one', () => {
    for (const [tile, shots] of [[brick(5), 5], [fort(FORT_HP), 10]]) {
      const w = gunner();
      w.tiles[at(6, 5)] = tile;
      for (let n = 1; n <= shots; n++) {
        expect(isBrick(w.tiles[at(6, 5)])).toBe(true);
        run(w, 30, (t) => [FIRE(t)]);
      }
      expect(w.tiles[at(6, 5)]).toBe(FLOOR);
      expect(w.players[0].ammo[WEAPON.gun]).toBe(25 - shots);
    }
  });

  it('kills an enemy, but never the shooter', () => {
    const w = gunner();
    place(w, 1, 9, 5);
    const [die] = of(run(w, 60, (t) => [FIRE(t)]), 'die');
    expect(die.slice(1, 4)).toEqual([1, 0, 'gun']);
  });

  it('sets off a bomb, with its blast', () => {
    const w = gunner();
    place(w, 1, 9, 5);
    run(w, 1, () => [0, BTN_FIRE]);
    place(w, 1, 9, 12);
    const events = run(w, 60, (t) => [FIRE(t)]);
    expect(of(events, 'blast')).toHaveLength(1);
    expect(w.bombs).toHaveLength(0);
  });

  it('can be fired on the run without the bullets destroying each other', () => {
    const w = world(1);
    place(w, 0, 1, 5, RIGHT).weapon = WEAPON.gun;
    run(w, 40, (t) => [RIGHT | (t % 5 === 0 ? BTN_FIRE : 0)]);
    expect(w.shots).toHaveLength(2);
  });

  it('fires twice a second, however fast somebody clicks', () => {
    const shotsWith = (every: number, seconds = 5) => {
      const w = gunner();
      w.tiles.fill(FLOOR);
      place(w, 1, 28, 15);
      return of(run(w, seconds * TPS, (t) => [t % every === 0 ? BTN_FIRE : 0]), 'shot').length;
    };
    expect([1, 2, 3, 5, 7, 12, 30].map((every) => shotsWith(every))).toEqual([10, 10, 10, 10, 10, 10, 10]);
    expect(shotsWith(60)).toBe(5); // and slower is always fine
    // Somebody who is a little early gets their bullet as soon as there can be one, and only one.
    const w = gunner();
    const at = of(run(w, 24, (t) => [t === 0 || t === 23 ? BTN_FIRE : 0]), 'shot').length;
    expect([at, of(run(w, 5), 'shot').length, of(run(w, 5), 'shot').length, of(run(w, 60), 'shot').length]).toEqual([1, 0, 1, 0]);
    // Much too early does not count.
    const hasty = gunner();
    expect(of(run(hasty, 100, (t) => [t === 0 || t === 10 ? BTN_FIRE : 0]), 'shot').length).toBe(1);
  });

  it('is not any faster with a change of weapon in between, and nothing else has to wait', () => {
    const w = world(1);
    const p = place(w, 0, 3, 5, RIGHT);
    p.ammo[WEAPON.gun] = p.ammo[WEAPON.rocket] = 20;
    p.weapon = WEAPON.gun;
    const to = (weapon: number) => btnWeapon(p.loadout.indexOf(weapon));
    // Gun, rocket, gun, rocket ... as fast as it goes.
    const kinds: number[] = [];
    for (let t = 0; t < 60; t++) {
      kinds.push(...of(run(w, 1, () => [[BTN_FIRE, to(WEAPON.rocket), BTN_FIRE, to(WEAPON.gun)][t % 4]]), 'shot').map((e) => e[2]));
      w.shots = []; // or one of them would set off another one
    }
    expect(kinds.filter((kind) => kind === ShotKind.Bullet).length).toBe(2);
    expect(kinds.filter((kind) => kind === ShotKind.Rocket).length).toBe(15);
  });

  it('clicks when empty', () => {
    const w = gunner();
    w.players[0].ammo[WEAPON.gun] = 0;
    expect(of(run(w, 1, () => [BTN_FIRE]), 'sfx')[0][1]).toBe('weaponEmpty');
    expect(w.shots).toHaveLength(0);
  });
});

describe('the end of a round', () => {
  it('nothing that explodes after the last opponent is gone can undo a win', () => {
    // Player 1's own screen is late, so the host has to wait for it before calling the end.
    const w = world(2);
    place(w, 0, 5, 5);
    place(w, 1, 20, 5);
    const tick = (view: number, btns: number[] = []) => stepWorld(w, [[{ btn: btns[0] ?? 0, view }], [{ btn: btns[1] ?? 0, view: w.tick + 1 }]]);
    tick(1, [0, BTN_FIRE]); // player 2 blows up on their own bomb ...
    while (w.players[1].alive) tick(w.tick - 9);
    expect(w.winner).toBeNull();
    w.bombs.push({ id: 900, x: 5, y: 5, range: 1, owner: 1, fuse: 1, hot: false, adrift: false }); // ... and this one is too late
    const events = Array.from({ length: 30 }, () => tick(w.tick - 9)).flat();
    expect(of(events, 'blast')).toHaveLength(1);
    expect(of(events, 'end').map((e) => e[1])).toEqual([0]);
    expect(w.players[0].alive).toBe(true);
  });

  it('but what exploded before counts, even if your screen shows it later', () => {
    const w = world(2);
    place(w, 0, 5, 5);
    place(w, 1, 20, 5);
    // Each of them blows up the other one, in the same moment.
    for (const [x, id, owner] of [[5, 901, 1], [20, 902, 0]]) w.bombs.push({ id, x, y: 5, range: 1, owner, fuse: 1, hot: false, adrift: false });
    const events = Array.from({ length: 30 }, () => stepWorld(w, [[{ btn: 0, view: w.tick - 9 }], [{ btn: 0, view: w.tick + 1 }]])).flat();
    expect(of(events, 'end').map((e) => e[1])).toEqual([-1]);
  });
});

describe('rocket', () => {
  const shoot = (x: number) => {
    const w = world(2);
    place(w, 0, x, 8, RIGHT).weapon = WEAPON.rocket;
    return w;
  };

  it('blows a 7 x 7 hole on a brick, through bricks but not walls', () => {
    const w = shoot(3);
    for (let y = 5; y <= 11; y++) for (let x = 11; x <= 17; x++) w.tiles[at(x, y)] = fort(FORT_HP);
    w.tiles[at(13, 9)] = WALL;
    const [[, kind, tiles]] = of(run(w, 90, (t) => [FIRE(t)]), 'blast');
    expect(kind).toBe('rocket');
    expect(tiles).toHaveLength(48);
    expect(w.tiles[at(14, 11)]).toBe(FLOOR);
    expect(w.tiles[at(15, 8)]).toBe(fort(FORT_HP));
    expect(w.tiles[at(13, 9)]).toBe(WALL);
  });

  it('kills the shooter who stands too close', () => {
    const w = shoot(3);
    w.tiles[at(5, 8)] = brick(5);
    run(w, 60, (t) => [FIRE(t)]);
    expect(w.players[0].alive).toBe(false);
  });

  it('sets off only the bomb it hits, not others in its blast', () => {
    const w = shoot(3);
    w.players[1].ammo[WEAPON.bomb] = 5;
    place(w, 1, 12, 8);
    run(w, 1, () => [0, BTN_FIRE]);
    place(w, 1, 13, 10);
    run(w, 1, () => [0, BTN_FIRE]);
    place(w, 1, 25, 3);
    run(w, 90, (t) => [FIRE(t)]);
    expect(w.bombs).toHaveLength(1);
  });

  it('two bullets shoot down a rocket, one does not', () => {
    const w = shoot(3);
    place(w, 1, 24, 8, LEFT).weapon = WEAPON.gun;
    run(w, 1, () => [BTN_FIRE, BTN_FIRE]);
    let events = run(w, 80);
    expect(of(events, 'blast')).toHaveLength(0);
    expect(w.shots.map((s) => [s.kind, s.hp])).toEqual([[ShotKind.Rocket, 1]]);
    events = run(w, 60, (t) => [0, FIRE(t)]);
    expect(of(events, 'blast')).toHaveLength(1);
    expect(w.shots).toHaveLength(0);
  });

  it('goes off when you send one bullet after it', () => {
    const w = shoot(3);
    // Fire the rocket, pick the gun, fire again.
    const events = run(w, 120, (t) => [t === 0 ? BTN_FIRE : t === 11 ? btnWeapon(WEAPON.gun) : t === 12 ? BTN_FIRE : 0]);
    const blasts = of(events, 'blast');
    expect(blasts.map(([, kind, tiles, by]) => [kind, tiles.length, by])).toEqual([['rocket', 49, 0]]);
    // In the middle of the room, not at the far wall.
    expect(blasts[0][2].map((i) => i % GRID_W).sort((a, b) => a - b)[0]).toBeLessThan(10);
    expect(w.shots).toHaveLength(0);
    expect(w.players[0].alive).toBe(true);
  });

  it('goes off by one bullet from behind, whoever fired it', () => {
    const w = shoot(8);
    place(w, 1, 3, 8, RIGHT).weapon = WEAPON.gun;
    run(w, 1, () => [BTN_FIRE]);
    place(w, 0, 20, 3);
    expect(of(run(w, 170, (t) => [0, FIRE(t)]), 'blast').map((e) => e[3])).toEqual([0]);
  });

  it('is much faster than anybody walks, and still slower than a bullet', () => {
    expect(ROCKET_SPEED).toBeGreaterThan(WALK_SPEED * 1.5);
    expect(BULLET_SPEED).toBeGreaterThan(ROCKET_SPEED * 1.3);
    // Whatever flies towards something else, both are close enough to it in some tick to notice.
    expect((2 * BULLET_SPEED) / TPS / 2).toBeLessThan(HIT_DISTANCE);
  });

  it('is not set off by a bullet that is already ahead of it', () => {
    const w = shoot(3);
    w.players[0].weapon = WEAPON.gun;
    const events = run(w, 60, (t) => [t === 0 ? BTN_FIRE : t === 2 ? btnWeapon(WEAPON.rocket) | BTN_FIRE : 0]);
    expect(of(events, 'shot')).toHaveLength(2);
    expect(of(events, 'blast')).toHaveLength(0);
    expect(w.shots).toHaveLength(2);
  });

  it('explodes when it touches a player, also one who is between two tiles', () => {
    for (const [x, y] of [[15, 8], [15, 8.55], [15, 7.45], [15.5, 8]]) {
      const w = shoot(3);
      Object.assign(place(w, 1, x, y), { tx: x, ty: y });
      let touched: number | null = null;
      const events: GameEvent[] = [];
      for (let t = 0; t < 120 && of(events, 'blast').length === 0; t++) {
        Object.assign(w.players[1], { x, y, moving: false }); // caught in the middle of a step
        events.push(...run(w, 1, () => [FIRE(t)]));
        touched = t;
      }
      expect(of(events, 'die').map((e) => [e[1], e[2], e[3]]), `${x}, ${y}`).toEqual([[1, 0, 'rocket']]);
      // The rocket starts at 3.5.
      expect(3.5 + ((touched ?? 0) * ROCKET_SPEED) / TPS).toBeCloseTo(x - 0.6, 0);
    }
  });

  it('passes a player in the next lane', () => {
    const w = shoot(3);
    place(w, 1, 15, 9);
    w.tiles[at(20, 8)] = WALL;
    const events = run(w, 200, (t) => [FIRE(t)]);
    const [blast] = of(events, 'blast');
    expect(Math.max(...blast[2].map((i) => i % GRID_W))).toBe(23);
    expect(w.players[1].alive).toBe(true);
  });

  it('leaves a shooter alone who runs after it, but hits one who gets in its way', () => {
    const w = shoot(2);
    const [p] = w.players;
    run(w, 60, (t) => [RIGHT | FIRE(t)]); // right behind the rocket, then level with it
    expect([p.alive, w.shots.length]).toEqual([true, 1]);
    place(w, 0, 4, 3);
    run(w, 1);
    place(w, 0, 20, 8);
    const [die] = of(run(w, 100), 'die');
    expect([die[1], die[2], die[3]]).toEqual([0, 0, 'rocket']);
  });

  it('explodes at once, a single time, when two rockets meet', () => {
    const w = shoot(3);
    place(w, 1, 24, 8, LEFT).weapon = WEAPON.rocket;
    const events = run(w, 120, () => [0, 0]);
    expect(events).toHaveLength(0);
    const blasts = of(run(w, 120, (t) => [FIRE(t), FIRE(t)]), 'blast');
    expect(blasts).toHaveLength(1);
    expect(w.players.every((p) => p.alive)).toBe(true);
  });
});

describe('piercing missiles', () => {
  const launch = (weapon: number) => {
    const w = world(2);
    place(w, 0, 2, 8, RIGHT).weapon = weapon;
    return w;
  };

  it('blockbuster breaks every brick in line; fortified ones need two', () => {
    const w = launch(WEAPON.blockbuster);
    for (const x of [6, 7, 9]) w.tiles[at(x, 8)] = brick(5);
    w.tiles[at(12, 8)] = fort(FORT_HP);
    w.tiles[at(14, 8)] = WALL;
    w.tiles[at(16, 8)] = brick(2);
    place(w, 1, 18, 8);
    run(w, 240, (t) => [FIRE(t)]);
    expect([6, 7, 9, 16].map((x) => w.tiles[at(x, 8)])).toEqual([FLOOR, FLOOR, FLOOR, FLOOR]);
    expect(w.tiles[at(12, 8)]).toBe(fort(5));
    expect(w.tiles[at(14, 8)]).toBe(WALL);
    expect(w.players[1].alive).toBe(true);
    run(w, 240, (t) => [FIRE(t)]);
    expect(w.tiles[at(12, 8)]).toBe(FLOOR);
    expect(w.shots).toHaveLength(0);
  });

  it('block layer fills the floor behind it, wall to wall', () => {
    const w = launch(WEAPON.blocklayer);
    run(w, 330, (t) => [FIRE(t)]);
    const row = Array.from({ length: GRID_W }, (_, x) => w.tiles[at(x, 8)]);
    expect(row.slice(4, 29).every((t) => t === brick(5))).toBe(true);
    expect(row[29]).toBe(WALL);
  });

  it('carpet bomb lays live bombs that count towards the limit', () => {
    const w = launch(WEAPON.carpet);
    w.players[0].flame = 2;
    run(w, 100, (t) => [FIRE(t)]);
    expect(w.bombs.length).toBeGreaterThanOrEqual(8);
    expect(w.bombs.every((b) => b.range === 2 && b.owner === 0)).toBe(true);
    w.players[0].weapon = WEAPON.bomb;
    const before = w.bombs.length;
    place(w, 0, 2, 3);
    w.shots = [];
    run(w, 1, () => [BTN_FIRE]);
    expect(w.bombs).toHaveLength(before);
  });
});

describe('shooting missiles down', () => {
  const MISSILES = [WEAPON.blockbuster, WEAPON.blocklayer, WEAPON.carpet];
  /** Player 1 at the left fires `weapon` to the right. Player 2 has a gun. */
  const launch = (weapon: number, x: number, dir: 3 | 4) => {
    const w = world(2);
    place(w, 0, 5, 8, RIGHT).weapon = weapon;
    place(w, 1, x, 8, dir).weapon = WEAPON.gun;
    return w;
  };

  it('one bullet makes any of them vanish, head-on, from behind or from the side', () => {
    for (const weapon of MISSILES) {
      for (const [x, y, dir] of [[25, 8, LEFT], [3, 8, RIGHT], [15, 2, DOWN]] as const) {
        if (weapon === WEAPON.blocklayer && dir === RIGHT) continue; // its own bricks are in the way
        const w = launch(weapon, 3, RIGHT);
        run(w, 1, () => [BTN_FIRE]);
        const [missile] = w.shots;
        place(w, 0, 5, 14);
        place(w, 1, x, y, dir);
        // From the side: fire so that both get to the crossing at the same time.
        const wait = dir === DOWN ? Math.round(((15 - missile.x) / shotSpeed(missile.kind) - 5.5 / BULLET_SPEED) * TPS) : 0;
        const events = [...run(w, wait), ...run(w, 200, (t) => [0, FIRE(t)])];
        expect(w.shots, `${WEAPONS[weapon].id} from ${x}, ${y}`).toHaveLength(0);
        expect(of(events, 'blast').filter((e) => e[1] === 'rocket')).toHaveLength(0);
        expect(of(events, 'fizzle'), `${WEAPONS[weapon].id} from ${x}, ${y}, waited ${wait}`).toHaveLength(1);
      }
    }
  });

  it('a carpet bomb lays nothing more from then on', () => {
    const w = launch(WEAPON.carpet, 25, LEFT);
    run(w, 1, () => [BTN_FIRE]);
    place(w, 0, 5, 14);
    const events = run(w, 150, (t) => [0, FIRE(t)]);
    const [[, x]] = of(events, 'fizzle');
    expect(x).toBeLessThan(15);
    expect(Math.max(...w.bombs.map((b) => b.x))).toBeLessThanOrEqual(Math.round(x));
  });

  it('works with your own bullet, but not with one that is already past it', () => {
    const w = launch(WEAPON.blockbuster, 25, RIGHT);
    expect(of(run(w, 90, (t) => [t === 0 ? BTN_FIRE : t === 9 ? btnWeapon(WEAPON.gun) | BTN_FIRE : 0]), 'fizzle')).toHaveLength(1);

    const late = launch(WEAPON.gun, 25, RIGHT);
    place(late, 1, 25, 3);
    expect(of(run(late, 60, (t) => [t === 0 ? BTN_FIRE : t === 1 ? btnWeapon(WEAPON.carpet) | BTN_FIRE : 0]), 'fizzle')).toHaveLength(0);
  });

  it('a carpet bomb is caught by its own bombs when you shoot after it', () => {
    for (const pause of [5, 20, 40, 70]) {
      const w = launch(WEAPON.carpet, 25, RIGHT);
      place(w, 1, 25, 3);
      const events = run(w, pause, (t) => [t === 0 ? BTN_FIRE : 0]);
      place(w, 0, 2, 8, RIGHT); // some way back
      events.push(...run(w, 200, (t) => [t === 0 ? btnWeapon(WEAPON.gun) | BTN_FIRE : 0]));
      expect(of(events, 'fizzle'), `after ${pause} ticks`).toHaveLength(1);
      expect([w.shots.length, w.bombs.length, w.players[0].alive]).toEqual([0, 0, true]);
    }
  });

  it('a rocket that hits one explodes', () => {
    const w = launch(WEAPON.blocklayer, 25, LEFT);
    w.players[1].weapon = WEAPON.rocket;
    run(w, 1, () => [BTN_FIRE]);
    place(w, 0, 5, 14);
    const events = run(w, 130, (t) => [0, FIRE(t)]);
    expect(of(events, 'blast').map((e) => e[1])).toEqual(['rocket']);
    expect(of(events, 'fizzle')).toHaveLength(1);
    expect(w.shots).toHaveLength(0);
  });

  it('missiles do not stop each other', () => {
    const w = launch(WEAPON.blockbuster, 25, LEFT);
    w.players[1].weapon = WEAPON.carpet;
    run(w, 1, () => [BTN_FIRE, BTN_FIRE]);
    place(w, 0, 5, 14);
    place(w, 1, 25, 14);
    expect(of(run(w, 200), 'fizzle')).toHaveLength(0);
  });

  it('implosion and fortification never arrive when shot down, a plane always does', () => {
    for (const [weapon, arrives] of [[WEAPON.implosion, false], [WEAPON.fortify, false], [WEAPON.airstrike, true]] as const) {
      const w = world(2);
      const p = Object.assign(place(w, 0, 4, 8), { weapon });
      p.freeLook = true;
      run(w, 1, () => [btnTile(at(24, 8)) | BTN_FIRE]);
      place(w, 0, 4, 14);
      place(w, 1, 26, 8, LEFT).weapon = WEAPON.gun;
      const before = [...w.tiles];
      const events = run(w, 220, (t) => [0, FIRE(t)]);
      expect(of(events, 'strike-'), WEAPONS[weapon].id).toHaveLength(arrives ? 0 : 1);
      expect(of(events, 'vortex')).toHaveLength(0);
      if (weapon === WEAPON.fortify) expect([...w.tiles]).toEqual(before);
      if (arrives) expect(of(events, 'blast')).toHaveLength(1);
    }
  });
});

describe('carpet bomb and players', () => {
  const launch = () => {
    const w = world(2);
    place(w, 0, 2, 8, RIGHT).weapon = WEAPON.carpet;
    return w;
  };
  const columns = (w: World) => w.bombs.map((b) => b.x).sort((a, b) => a - b);

  it('lays no more bombs once it touches somebody, and does not hurt them', () => {
    const w = launch();
    place(w, 1, 9, 8);
    const events = run(w, 150, (t) => [FIRE(t)]);
    expect(w.shots).toHaveLength(0);
    expect(columns(w).length).toBeGreaterThan(3);
    expect(Math.max(...columns(w))).toBeLessThan(9);
    expect(of(events, 'die')).toHaveLength(0);
  });

  it('flies on past somebody in the next lane', () => {
    const w = launch();
    place(w, 1, 9, 9);
    run(w, 150, (t) => [FIRE(t)]);
    expect(Math.max(...columns(w))).toBeGreaterThan(12);
  });

  it('is not stopped by the one who fired it running after it, only by them standing in its way', () => {
    const w = launch();
    run(w, 1, () => [BTN_FIRE]);
    place(w, 0, 3, 8);
    run(w, 60);
    expect(w.shots).toHaveLength(1);
    place(w, 0, 14, 8);
    run(w, 90);
    expect(w.shots).toHaveLength(0);
    expect(Math.max(...columns(w))).toBeLessThan(14);
  });
});

describe('strikes', () => {
  /** Fires an aimed weapon at a point, steering the crosshair with the keys. */
  const strike = (weapon: number, dx: number, dy: number, players = 2) => {
    const w = world(players, { map: 'Empty Box' });
    place(w, 0, 10, 8).weapon = weapon;
    run(w, 1, () => [BTN_FIRE]);
    expect(w.players[0].aiming).toBe(true);
    while (w.players[0].ax !== 10 + dx) run(w, 1, () => [(dx > 0 ? RIGHT : LEFT) | BTN_STEP]);
    while (w.players[0].ay !== 8 + dy) run(w, 1, () => [(dy > 0 ? DOWN : UP) | BTN_STEP]);
    expect([w.players[0].x, w.players[0].y]).toEqual([10, 8]);
    return w;
  };

  it('airstrike flattens 5 x 5 tiles within a second, solid walls included, and spares the border', () => {
    const w = strike(WEAPON.airstrike, 14, 8);
    for (let y = 9; y < GRID_H - 1; y++) for (let x = 20; x <= 28; x++) w.tiles[at(x, y)] = x % 2 ? WALL : fort(FORT_HP);
    place(w, 1, 25, 15);
    const events: [number, GameEvent][] = [];
    for (let t = 0; t < 60; t++) for (const e of run(w, 1, () => [FIRE(t)])) events.push([t, e]);
    const [time, [, kind, tiles]] = events.find(([, e]) => e[0] === 'blast') as [number, GameEvent & ['blast', ...unknown[]]];
    expect([kind, tiles.length]).toEqual(['air', 5 * 4]);
    expect(time / TPS).toBeCloseTo(Math.hypot(14, 8) / 30, 1); // 30 tiles in a second
    for (let y = 9; y < GRID_H - 1; y++) {
      for (let x = 20; x <= 28; x++) expect(w.tiles[at(x, y)] === FLOOR, `${x}, ${y}`).toBe(Math.abs(x - 24) <= 2 && y >= 14);
    }
    for (let x = 0; x < GRID_W; x++) expect(w.tiles[at(x, GRID_H - 1)]).toBe(WALL);
    expect(w.players[1].alive).toBe(false);
    expect(w.players[0].ammo[WEAPON.airstrike]).toBe(0);
  });

  it('airstrike does not set off bombs', () => {
    const w = strike(WEAPON.airstrike, 6, 0);
    place(w, 1, 16, 9);
    run(w, 1, () => [0, BTN_FIRE]);
    place(w, 1, 27, 2);
    run(w, 60, (t) => [FIRE(t)]);
    expect(w.bombs).toHaveLength(1);
  });

  it('fortification builds a ring 3 thick with a 3 x 3 yard, keeping walls', () => {
    const w = strike(WEAPON.fortify, 5, 1);
    w.tiles[at(12, 9)] = WALL;
    w.tiles[at(18, 9)] = brick(3);
    run(w, 120, (t) => [FIRE(t)]);
    for (let y = 5; y <= 13; y++) {
      for (let x = 11; x <= 19; x++) {
        const yard = Math.abs(x - 15) <= 1 && Math.abs(y - 9) <= 1;
        const expected = yard ? FLOOR : x === 12 && y === 9 ? WALL : fort(FORT_HP);
        expect(w.tiles[at(x, y)]).toBe(expected);
      }
    }
  });

  it('teleports to free tiles only, and a blocked jump costs nothing', () => {
    const w = strike(WEAPON.teleport, 6, 2);
    w.tiles[at(16, 10)] = brick(5);
    expect(run(w, 1, () => [BTN_FIRE])).toHaveLength(0);
    expect(w.players[0].aiming).toBe(false);
    expect(w.players[0].ammo[WEAPON.teleport]).toBe(1);
    w.tiles[at(16, 10)] = FLOOR;
    run(w, 1, () => [BTN_FIRE]);
    Object.assign(w.players[0], { ax: 16, ay: 10 });
    run(w, 1, () => [BTN_FIRE]);
    expect([w.players[0].x, w.players[0].y, w.players[0].ammo[WEAPON.teleport]]).toEqual([16, 10, 0]);
  });

  it('a weapon key goes straight to that place in your own order', () => {
    const w = world(1);
    w.players[0].loadout = [9, 8, 7, 6, 5, 4, 3, 2, 1, 0];
    for (const [place, weapon] of [[0, 9], [7, 2], [9, 0], [4, 5]]) {
      const events = run(w, 1, () => [btnWeapon(place)]);
      expect(w.players[0].weapon).toBe(weapon);
      expect(of(events, 'sfx').map((e) => e[1])).toEqual(['weaponSwitch']);
    }
    expect(run(w, 1, () => [btnWeapon(4)])).toEqual([]); // already holding it
  });

  it('picking the same weapon again puts the crosshair away', () => {
    const w = strike(WEAPON.airstrike, 2, 0);
    run(w, 1, () => [btnWeapon(WEAPON.airstrike)]);
    expect([w.players[0].aiming, w.players[0].weapon, w.players[0].ammo[WEAPON.airstrike]]).toEqual([false, WEAPON.airstrike, 1]);
  });

  it('switching weapon cancels aiming and keeps the ammo', () => {
    const w = strike(WEAPON.airstrike, 2, 0);
    run(w, 1, () => [BTN_NEXT]);
    expect(w.players[0].aiming).toBe(false);
    expect(w.players[0].weapon).toBe(WEAPON.fortify);
    run(w, 1, () => [BTN_PREV]);
    expect(w.players[0].weapon).toBe(WEAPON.airstrike);
    expect(w.players[0].ammo[WEAPON.airstrike]).toBe(1);
  });

  it('implosion pulls players through bricks, for 5 seconds, and they end up back on the grid', () => {
    const w = strike(WEAPON.implosion, 10, 0);
    const p = place(w, 1, 23, 8);
    w.tiles[at(22, 8)] = brick(5);
    run(w, 80 + 60, (t) => [FIRE(t)]);
    expect(w.vortexes).toHaveLength(1);
    expect(Math.abs(p.x - 20)).toBeLessThan(0.2);
    Object.assign(w.players[0], { x: 3, y: 3 });
    run(w, VORTEX_TICKS + 40);
    expect(w.vortexes).toHaveLength(0);
    expect([p.x, p.y]).toEqual([20, 8]);
    run(w, 30, () => [0, RIGHT]);
    expect(p.x).toBe(21); // the brick at 22 is still there
  });

  it('a bomb dragged by a vortex settles on a tile and can still be shot', () => {
    const w = strike(WEAPON.implosion, 10, 0);
    w.vortexes.push({ id: 900, x: 20.5, y: 8.4, t0: w.tick, t1: w.tick + 20 });
    place(w, 1, 22, 8);
    run(w, 1, () => [0, BTN_FIRE]);
    place(w, 1, 3, 14);
    run(w, 60);
    const [b] = w.bombs;
    expect([b.x, b.y]).toEqual([Math.round(b.x), Math.round(b.y)]);
    expect(b.x).toBeLessThan(22);
    place(w, 0, b.x - 5, b.y, RIGHT).aiming = false;
    w.players[0].weapon = WEAPON.gun;
    run(w, 40, (t) => [FIRE(t)]);
    expect(w.bombs).toHaveLength(0);
  });

  it('never pulls anyone into a wall', () => {
    const w = world(2);
    const p = place(w, 0, 5, 5);
    for (let y = 1; y < GRID_H - 1; y++) w.tiles[at(7, y)] = WALL;
    w.vortexes.push({ id: 900, x: 9, y: 6, t0: 0, t1: 200 });
    run(w, 200);
    expect(p.x).toBeLessThan(6.5);
  });
});

describe('how fast everybody is', () => {
  /** Somebody at the left wall of an empty room, who holds the key to the right. */
  const walker = (speed: number, pace: number, freeLook: boolean) => {
    const w = world(2);
    changeRules(w, { ...rules('Normal'), speed, pace });
    place(w, 1, 28, 16);
    const p = place(w, 0, 1, 8, RIGHT);
    p.freeLook = freeLook;
    return { w, p };
  };

  it('is up to the host, and the walk button changes it for as long as you hold it', () => {
    for (const freeLook of [false, true]) {
      for (const speed of [0.1, 0.6, 1, 1.25, 3]) {
        for (const pace of [0.1, 0.7, 1, 2, 3]) {
          const { w, p } = walker(speed, pace, freeLook);
          run(w, 12, () => [RIGHT]);
          expect(p.x, `${speed}`).toBeCloseTo(1 + WALK_SPEED * speed * 0.2, 6);
          run(w, 12, () => [RIGHT | BTN_PACE]);
          expect(p.x, `${speed} x ${pace}`).toBeCloseTo(Math.min(28, 1 + WALK_SPEED * speed * 0.2 * (1 + pace)), 6);
          const last = p.x;
          run(w, 60, () => [BTN_PACE]); // on its own it does nothing, and only the last step is finished
          expect(p.x - last).toBeLessThan(1);
          if (speed * pace >= 1) expect([p.x, p.y, p.dir]).toEqual([Math.round(p.x), 8, RIGHT]);
        }
      }
    }
  });

  it('gets nobody through a wall or a bomb, and nobody misses anything on the way', () => {
    for (const freeLook of [false, true]) {
      for (const stop of ['wall', 'brick', 'bomb']) {
        const { w, p } = walker(3, 3, freeLook);
        if (stop === 'bomb') w.bombs.push({ id: 900, x: 22, y: 8, range: 1, owner: 1, fuse: 500, hot: false, adrift: false });
        else w.tiles[at(22, 8)] = stop === 'wall' ? WALL : brick(5);
        for (let x = 2; x < 28; x++) w.items.push({ id: 100 + x, i: at(x, 8), kind: WEAPON.rocket, n: 1 });
        run(w, 40, () => [RIGHT | BTN_PACE]);
        expect([p.x, p.ammo[WEAPON.rocket], w.items.length], stop).toEqual([21, 2 + 20, 6]);
      }
    }
  });

  it('is never too slow to get out of an implosion', () => {
    for (const speed of [0.1, 0.5, 1, 2]) {
      const { w, p } = walker(speed, 0.7, true);
      place(w, 0, 11, 8, RIGHT);
      w.vortexes.push({ id: 900, x: 10, y: 8, t0: w.tick, t1: w.tick + VORTEX_TICKS });
      run(w, 60, () => [RIGHT]);
      expect(p.x, `${speed}`).toBeGreaterThan(11);
      const left = p.x;
      if (left < 13.5) run(w, 20);
      if (left < 13.5) expect(p.x).toBeLessThan(left); // whoever stands still is still dragged in
    }
  });
});

describe('looking where you walk', () => {
  const AHEAD = BTN_LOOK_AHEAD | BTN_FREE;
  const setUp = () => {
    const w = world(2);
    place(w, 1, 28, 16);
    const p = place(w, 0, 5, 8, LEFT);
    p.freeLook = true;
    return { w, p };
  };

  it('turns you at once, without any delay, and also towards a wall', () => {
    const { w, p } = setUp();
    run(w, 1, () => [RIGHT | AHEAD]);
    expect([p.dir, p.y]).toEqual([RIGHT, 8]);
    expect(p.x).toBeCloseTo(5 + WALK_SPEED / TPS, 9);
    run(w, 20, () => [AHEAD]);
    expect([p.dir, p.x]).toEqual([RIGHT, Math.round(p.x)]); // standing still changes nothing
    w.tiles[at(p.x, 7)] = brick(5);
    run(w, 1, () => [UP | AHEAD]);
    expect([p.dir, p.y]).toEqual([UP, 8]);
    p.weapon = WEAPON.gun;
    // Turning and firing in the same moment.
    const [[, , , , , dir]] = of(run(w, 1, () => [LEFT | AHEAD | BTN_FIRE]), 'shot');
    expect([dir, p.dir]).toEqual([LEFT, LEFT]);
  });

  it('is along the way that you really take while you hold two keys', () => {
    const { w, p } = setUp();
    for (let x = 1; x < 9; x++) w.tiles[at(x, 7)] = WALL; // it opens up at 9
    const dirs: number[] = [];
    run(w, 60, () => (dirs.push(p.dir), [UP | btnElse(RIGHT) | AHEAD]));
    expect([...new Set(dirs)]).toEqual([LEFT, RIGHT, UP]);
    expect(dirs.lastIndexOf(RIGHT)).toBeLessThan(dirs.indexOf(UP)); // no twitching on the way
    expect([p.x, p.dir]).toEqual([9, UP]);
  });

  it('leaves a crosshair where it is', () => {
    const { w, p } = setUp();
    p.weapon = WEAPON.airstrike;
    run(w, 1, () => [btnTile(at(20, 4)) | btnLook(RIGHT)]);
    expect([p.ax, p.ay, p.dir]).toEqual([20, 4, RIGHT]);
    run(w, 10, () => [DOWN | AHEAD]);
    expect([p.ax, p.ay, p.dir]).toEqual([20, 4, DOWN]);
  });
});

describe('an airstrike', () => {
  const STRIKE = WEAPON.airstrike;

  it('is locked until you have broken five blocks, although you have it from the start', () => {
    for (const freeLook of [false, true]) {
      const w = createWorld(mapIndex('Empty Box'), rules('Normal'), [{ name: 'A', order: [0, STRIKE, 1] }, { name: 'B' }], 1);
      const p = place(w, 0, 5, 5, RIGHT);
      p.freeLook = freeLook;
      expect([p.loadout[1], p.ammo[STRIKE], p.weapon]).toEqual([STRIKE, 1, WEAPON.bomb]);
      p.weapon = STRIKE;
      for (let n = 0; n < 5; n++) {
        expect(blocksLeft(p, STRIKE)).toBe(5 - n);
        const events = run(w, 2, () => [BTN_FIRE]);
        expect(of(events, 'sfx')).toEqual([['sfx', 'weaponEmpty', 0], ['sfx', 'weaponEmpty', 0]]);
        expect([p.aiming, w.strikes.length, p.ammo[STRIKE]]).toEqual([false, 0, 1]);
        w.tiles[at(20, 5 + n)] = brick(1);
        w.shots.push({ id: 900 + n, kind: ShotKind.Bullet, x: 20, y: 5 + n, dir: RIGHT, owner: 0, hp: 1, clear: true, wait: 0, hit: [] });
        run(w, 1);
        w.items = [];
      }
      expect([p.broken, blocksLeft(p, STRIKE)]).toEqual([5, 0]);
      run(w, 1, () => [freeLook ? 0 : BTN_FIRE]);
      expect(p.aiming).toBe(true);
      run(w, 1, () => [BTN_FIRE]);
      expect([w.strikes.length, p.ammo[STRIKE]]).toEqual([1, 0]);
    }
  });

  it('is not what you begin with if there is anything else, and one from the floor is locked as well', () => {
    const start = rules('Normal').start.with(WEAPON.bomb, 0);
    const seats = [[0, STRIKE, 1], [0, STRIKE, 10], [0, STRIKE]].map((order) => ({ name: 'A', order }));
    const w = createWorld(0, { ...rules('Normal'), start }, seats, 1, { slots: 3 });
    expect(w.players.map((p) => p.weapon)).toEqual([WEAPON.gun, STRIKE, STRIKE]);
    const none = createWorld(0, { ...rules('Normal'), start: start.map((n, item) => (item === STRIKE || item === ITEM_FLAME ? n : 0)) }, seats, 1);
    expect(none.players.map((p) => p.weapon)).toEqual([STRIKE, STRIKE, STRIKE]);

    const hard = createWorld(mapIndex('Empty Box'), rules('Hard'), [{ name: 'A' }, { name: 'B' }], 1);
    const p = place(hard, 0, 5, 5);
    hard.items.push({ id: 900, i: at(5, 5), kind: STRIKE, n: 1 });
    run(hard, 1);
    expect([p.loadout.includes(STRIKE), p.ammo[STRIKE], blocksLeft(p, STRIKE), blocksLeft(p, WEAPON.gun)]).toEqual([true, 1, 5, 0]);
  });
});

/** Airstrikes on the whole board, all in the next tick. */
const bombard = (w: World) => {
  for (let ey = 2; ey < GRID_H - 1; ey += 3) {
    for (let ex = 2; ex < GRID_W - 1; ex += 3) w.strikes.push({ id: w.nextId++, kind: StrikeKind.Plane, sx: 0, sy: 0, ex, ey, owner: 0, t0: w.tick, t1: w.tick + 1 });
  }
};

describe('items', () => {
  it('follows the drop table: 80 % of bricks', () => {
    const table = [...ITEM_WEIGHTS.entries()].filter(([item]) => item !== WEAPON.flashbang); // only online
    const total = table.reduce((s, [, n]) => s + n, 0);
    expect(table).toHaveLength(ITEM_FLAME);
    const counts = new Map<number, number>();
    let broken = 0;
    for (let seed = 0; seed < 60; seed++) {
      const w = world(1, { map: 'The Quarry', seed });
      const before = w.tiles.filter(isBrick).length;
      bombard(w);
      for (const e of of(run(w, 1), 'item')) counts.set(e[3], (counts.get(e[3]) ?? 0) + 1);
      broken += before - w.tiles.filter(isBrick).length;
    }
    const drops = [...counts.values()].reduce((a, b) => a + b, 0);
    expect(drops / broken).toBeCloseTo(0.8, 1);
    for (const [item, weight] of table) expect((counts.get(item) ?? 0) / drops).toBeCloseTo(weight / total, 1);
    expect(counts.has(WEAPON.flashbang)).toBe(false);
  });

  describe('in blocks', () => {
    /** Two players who have almost nothing in common, in a room full of bricks that always drop something. */
    const quarry = (mode = 'Normal', { seed = 1, slots = 4, online = true } = {}) => {
      const orders = [[WEAPON.bomb, WEAPON.gun, WEAPON.teleport, WEAPON.rocket], [WEAPON.bomb, WEAPON.carpet, WEAPON.kamikaze, WEAPON.flashbang]];
      const w = createWorld(mapIndex('The Quarry'), { ...rules(mode), drops: 100 }, orders.map((order, i) => ({ name: `P${i}`, order })), seed, { online, slots });
      for (const p of w.players) p.seen = Infinity; // nothing that explodes counts for them, so they never drop anything
      return w;
    };
    const kindsOf = (items: { kind: number }[]) => [...new Set(items.map((item) => item.kind))].sort((a, b) => a - b);
    const bomb = (w: World, owner: number, x: number, y: number) =>
      w.bombs.push({ id: w.nextId++, x, y, range: 9, owner, fuse: 1, hot: false, adrift: false });
    /** Lets one player blow up everything there is. */
    const blowUp = (w: World, owner = 0) => {
      for (let y = 1; y < GRID_H; y += 4) for (let x = 1; x < GRID_W; x += 3) bomb(w, owner, x, y);
      run(w, 1);
      expect(w.players.every((p) => p.alive)).toBe(true);
      return kindsOf(w.items);
    };
    const all = [...EVERYTHING, ITEM_FLAME];

    it('can be anything, whoever breaks the block, and whatever they carry', () => {
      expect(blowUp(quarry(), 0)).toEqual(all);
      expect(blowUp(quarry(), 1)).toEqual(all);
      expect(blowUp(quarry('Hard'), 0)).toEqual(all);
    });

    it('but nothing that never runs out, and nothing that nobody could use', () => {
      // The first player breaks them all, and has these without an end.
      expect(blowUp(quarry('Infinite'))).toEqual(all.filter((kind) => ![WEAPON.gun, WEAPON.teleport, WEAPON.rocket, ITEM_FLAME].includes(kind)));
      expect(blowUp(quarry('Normal', { slots: 1 }))).toEqual([WEAPON.bomb, ITEM_FLAME]); // the only slot is for the bomb
      expect(blowUp(quarry('Normal', { online: false }))).toEqual(all.filter((kind) => kind !== WEAPON.flashbang)); // they share a screen
    });

    it('is one of everything, but 25 bullets', () => {
      const w = quarry();
      blowUp(w);
      const amounts = new Map<number, Set<number>>();
      for (const { kind, n } of w.items) amounts.set(kind, (amounts.get(kind) ?? new Set()).add(n));
      expect([...amounts].sort(([a], [b]) => a - b)).toEqual(all.map((kind) => [kind, new Set([kind === WEAPON.gun ? 25 : 1])]));
      const bullets = w.items.find((item) => item.kind === WEAPON.gun)!;
      const next = quarry();
      next.items = [bullets];
      const p = place(next, 0, bullets.i % GRID_W, Math.floor(bullets.i / GRID_W));
      expect(of(run(next, 1), 'item-')).toEqual([['item-', bullets.id, 0, bullets.i, WEAPON.gun, 25]]);
      expect(p.ammo[WEAPON.gun]).toBe(50);
    });

    it('is never an airstrike in the first five that a player breaks, and everybody has a count of their own', () => {
      const shoot = (w: World, owner: number, i: number) => {
        const [x, y] = [i % GRID_W, Math.floor(i / GRID_W)];
        for (let shot = 0; shot < 5; shot++) w.shots.push({ id: w.nextId++, kind: ShotKind.Bullet, x: x - 0.001 * shot, y, dir: RIGHT, owner, hp: 1, clear: true, wait: 0, hit: [] });
        const [[, , at, kind]] = of(run(w, 1), 'item');
        expect(at).toBe(i);
        return kind === WEAPON.airstrike;
      };
      /** How many airstrikes there were in the 1st, 2nd ... block that a player broke. */
      const found = { early: Array(8).fill(0), late: Array(8).fill(0) };
      for (let seed = 1; seed <= 200; seed++) {
        const w = quarry('Normal', { seed });
        const bricks = [...w.tiles.keys()].filter((i) => isBrick(w.tiles[i]));
        // The second player has only just begun when the first one has already broken eight.
        for (let n = 0; n < 8; n++) if (shoot(w, 0, bricks[n])) found.early[n]++;
        for (let n = 0; n < 8; n++) if (shoot(w, 1, bricks[n + 8])) found.late[n]++;
        expect(w.players.map((p) => p.broken)).toEqual([8, 8]);
      }
      for (const counts of [found.early, found.late]) {
        expect(counts.slice(0, 5)).toEqual([0, 0, 0, 0, 0]);
        // From then on it is the usual chance: about 13 in 200.
        for (const count of counts.slice(5)) expect(count).toBeGreaterThan(3);
      }
      // Several at once are counted one by one, and in the next round it starts from the beginning.
      const w = quarry();
      blowUp(w, 1);
      expect([w.players[0].broken, w.players[1].broken > 100]).toEqual([0, true]);
      expect(quarry().players[1].broken).toBe(0);
    });

    it('comes out however you break the block, and is not destroyed by what has just done that', () => {
      const ways: Record<string, (w: World, x: number, y: number) => void> = {
        bomb: (w, x, y) => bomb(w, 0, x, y),
        satchel: (w, x, y) => w.charges.push({ id: w.nextId++, x, y, owner: 0, fuse: 1 }),
        airstrike: (w, x, y) => w.strikes.push({ id: w.nextId++, kind: StrikeKind.Plane, sx: 0, sy: 0, ex: x, ey: y, owner: 0, t0: w.tick, t1: w.tick + 1 }),
        kamikaze: (w, x, y) => w.leaps.push({ slot: 0, x, y }),
        rocket: (w, x, y) => w.shots.push({ id: w.nextId++, kind: ShotKind.Rocket, x, y, dir: RIGHT, owner: 0, hp: 2, clear: true, wait: 0, hit: [] }),
        blockbuster: (w, x, y) => w.shots.push({ id: w.nextId++, kind: ShotKind.Blockbuster, x, y, dir: RIGHT, owner: 0, hp: 2, clear: true, wait: 0, hit: [] }),
        gun: (w, x, y) => {
          for (let shot = 0; shot < 5; shot++) w.shots.push({ id: w.nextId++, kind: ShotKind.Bullet, x: x - 0.001 * shot, y, dir: RIGHT, owner: 0, hp: 1, clear: true, wait: 0, hit: [] });
        },
      };
      for (const [name, use] of Object.entries(ways)) {
        for (let seed = 1; seed <= 20; seed++) {
          const w = quarry('Normal', { seed });
          const [x, y] = [10 + (seed % 9), 5 + (seed % 7)];
          const before = w.tiles.slice();
          // Two of the same at once do not change anything either.
          if (name !== 'kamikaze') use(w, x, y);
          use(w, x, y);
          const events = run(w, 1);
          const broken = [...before.keys()].filter((i) => isBrick(before[i]) && w.tiles[i] === FLOOR);
          expect(broken.length, name).toBeGreaterThan(0);
          const fromBlocks = of(events, 'item').filter(([, , i]) => broken.includes(i));
          expect(fromBlocks.length, name).toBe(broken.length);
          expect(of(events, 'item-'), name).toEqual([]);
          for (const [, id] of fromBlocks) expect(w.items.some((item) => item.id === id), name).toBe(true);
        }
      }
    });

    it('comes as often as the host wants', () => {
      const count = (drops: number) => {
        const w = createWorld(mapIndex('Empty Box'), { ...rules('Normal'), drops: drops * 100 }, [{ name: 'A' }, { name: 'B' }], 3);
        place(w, 0, 1, 1);
        place(w, 1, 28, 16);
        let broken = 0;
        let found = 0;
        for (let n = 0; n < 25; n++) {
          for (let x = 4; x < 26; x++) for (let y = 5; y < 13; y++) w.tiles[at(x, y)] = brick(1);
          broken += 22 * 8;
          w.strikes = [{ id: 900 + n, kind: 0, sx: 0, sy: 0, ex: 14, ey: 9, owner: 0, t0: w.tick, t1: w.tick + 1 }];
          for (const x of [4, 25]) for (let y = 5; y < 13; y++) w.shots.push({ id: 1000 + n * 50 + x + y * 30, kind: ShotKind.Blockbuster, x: x === 4 ? 3.6 : 25.4, y, dir: x === 4 ? RIGHT : LEFT, owner: 0, hp: 2, clear: true, wait: 0, hit: [] });
          found += of(run(w, 240), 'item').length;
        }
        return found / broken;
      };
      expect(count(0)).toBe(0);
      expect(count(1)).toBeCloseTo(1, 1);
      expect(count(0.3)).toBeCloseTo(0.3, 1);
    });
  });

  it('are picked up once, by whoever steps on them', () => {
    const w = world(2);
    const p = place(w, 0, 5, 5, RIGHT);
    w.items.push({ id: 1, i: at(6, 5), kind: WEAPON.gun, n: 1 }, { id: 2, i: at(8, 5), kind: ITEM_FLAME, n: 1 }, { id: 3, i: at(20, 5), kind: WEAPON.blocklayer, n: 1 });
    place(w, 1, 25, 12);
    run(w, 40, () => [RIGHT]);
    expect(p.ammo[WEAPON.gun]).toBe(26);
    expect(p.flame).toBe(2);
    expect(w.items.map((i) => i.id)).toEqual([3]);
  });

  describe('in an explosion', () => {
    /** Something on every free tile, and nobody close enough to pick it up. */
    const covered = () => {
      const w = world(2);
      place(w, 0, 1, 1);
      place(w, 1, 28, 16);
      for (let i = 0; i < w.tiles.length; i++) {
        const [x, y] = [i % GRID_W, Math.floor(i / GRID_W)];
        if (w.tiles[i] === FLOOR && Math.hypot(x - 1, y - 1) > 2 && Math.hypot(x - 28, y - 16) > 2) w.items.push({ id: w.nextId++, i, kind: WEAPON.gun, n: 25 });
      }
      return w;
    };
    const explosions: [name: string, count: number, start: (w: World) => void][] = [
      ['bomb', 1 + 4 * 3, (w) => w.bombs.push({ id: w.nextId++, x: 14, y: 8, range: 3, owner: 0, fuse: 1, hot: false, adrift: false })],
      ['satchel', 25, (w) => w.charges.push({ id: w.nextId++, x: 14, y: 8, owner: 0, fuse: 1 })],
      ['air', 25, (w) => w.strikes.push({ id: w.nextId++, kind: StrikeKind.Plane, sx: 0, sy: 0, ex: 14, ey: 8, owner: 0, t0: w.tick, t1: w.tick + 1 })],
      ['kamikaze', 25 + 11 + 12 + 5 + 6, (w) => w.leaps.push({ slot: 0, x: 14, y: 8 })],
      ['rocket', 49, (w) => {
        w.tiles[at(14, 8)] = brick(1);
        w.shots.push({ id: w.nextId++, kind: ShotKind.Rocket, x: 13.6, y: 8, dir: RIGHT, owner: 0, hp: 2, clear: true, wait: 0, hit: [] });
      }],
    ];

    it.each(explosions)('are gone, exactly where it burns: %s', (kind, count, start) => {
      const w = covered();
      w.rules = { ...w.rules, drops: 0 };
      start(w);
      const before = w.items;
      const events = run(w, 3);
      const [[, name, tiles]] = of(events, 'blast');
      expect([name, tiles.length]).toEqual([kind, count]);
      const burnt = before.filter((item) => tiles.includes(item.i));
      expect(burnt).toHaveLength(count);
      expect(of(events, 'item-')).toEqual(burnt.map((item) => ['item-', item.id, -1, item.i, WEAPON.gun, 25]));
      const dropped = of(events, 'item').map((e) => e[1]); // of whoever has blown themselves up
      expect(w.items.filter((item) => !dropped.includes(item.id))).toEqual(before.filter((item) => !burnt.includes(item)));
    });

    it('are safe behind a wall, a brick, and from bullets', () => {
      const w = covered();
      w.tiles[at(16, 8)] = WALL;
      w.tiles[at(14, 6)] = brick(5);
      w.rules = { ...w.rules, drops: 0 };
      w.bombs.push({ id: w.nextId++, x: 14, y: 8, range: 5, owner: 0, fuse: 1, hot: false, adrift: false });
      run(w, 1);
      const isThere = (x: number, y: number) => w.items.some((item) => item.i === at(x, y));
      expect([isThere(15, 8), isThere(17, 8), isThere(14, 7), isThere(14, 5)]).toEqual([false, true, false, true]);
      const before = w.items;
      place(w, 0, 3, 12, RIGHT).weapon = WEAPON.gun;
      w.items = w.items.filter((item) => item.i !== at(3, 12));
      const shots = run(w, 120, (t) => [t % 10 === 0 ? BTN_FIRE : 0]);
      expect(of(shots, 'shot').length).toBe(4);
      expect(of(shots, 'item-').filter((e) => e[2] < 0)).toEqual([]);
      expect(before.length - w.items.length).toBeLessThan(6);
    });

    describe('stay if the same row of bombs has brought them to light', () => {
      /** A carpet bomb over these tiles, from left to right. Every block drops something. */
      const carpet = (tiles: (i: number) => number) => {
        const w = world(2);
        place(w, 0, 1, 16);
        place(w, 1, 28, 1);
        w.rules = { ...w.rules, drops: 100 };
        for (let n = 0; n < 12; n++) w.tiles[at(8 + n, 8)] = tiles(n);
        w.shots.push({ id: w.nextId++, kind: ShotKind.Carpet, x: 7, y: 8, dir: RIGHT, owner: 0, hp: 2, clear: false, wait: 9, hit: [] });
        return w;
      };

      it('when the bombs of a carpet lie on blocks that are still there', () => {
        const w = carpet(() => brick(1));
        const events = run(w, 5 * TPS);
        expect(of(events, 'item')).toHaveLength(12);
        expect(of(events, 'item-')).toEqual([]);
        expect(w.items.map((item) => item.i % GRID_W).sort((a, b) => a - b)).toEqual([8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
      });

      it('also with walls in between, which stop the chain but not the carpet', () => {
        const w = carpet((n) => (n % 2 ? WALL : brick(1)));
        const events = run(w, 5 * TPS);
        expect(of(events, 'bomb').length).toBeGreaterThan(9);
        expect(of(events, 'item')).toHaveLength(6);
        expect(of(events, 'item-')).toEqual([]);
      });

      it('and when somebody has set off bombs one after the other', () => {
        const w = world(2);
        place(w, 0, 1, 16);
        place(w, 1, 28, 1);
        w.rules = { ...w.rules, drops: 100 };
        [10, 12, 14].forEach((x, n) => {
          w.tiles[at(x, 7)] = brick(1);
          w.bombs.push({ id: w.nextId++, x, y: 8, range: 4, owner: 0, fuse: n === 0 ? 1 : BOMB_FUSE, hot: false, adrift: false });
        });
        w.tiles[at(11, 7)] = brick(1);
        w.charges.push({ id: w.nextId++, x: 11, y: 8, owner: 0, fuse: Infinity }); // reaches all of them once more
        const events = run(w, TPS);
        expect(of(events, 'blast')).toHaveLength(4);
        expect(of(events, 'item')).toHaveLength(4);
        expect(of(events, 'item-')).toEqual([]);
      });

      it('but not if another bomb goes off there', () => {
        const w = carpet(() => brick(1));
        run(w, 5 * TPS);
        w.bombs.push({ id: w.nextId++, x: 13, y: 8, range: 3, owner: 0, fuse: 1, hot: false, adrift: false });
        expect(of(run(w, 2), 'item-')).toHaveLength(7);
        expect(w.items).toHaveLength(5);
      });

      it('and so does what somebody had who died in it', () => {
        const w = carpet(() => FLOOR);
        w.rules = { ...w.rules, drops: 0 };
        place(w, 1, 12, 8);
        const events = run(w, 5 * TPS);
        expect(of(events, 'die').map((e) => e[1])).toEqual([1]);
        const dropped = of(events, 'item').map((e) => e[1]);
        expect(dropped.length).toBeGreaterThan(8);
        expect(of(events, 'item-').filter((e) => dropped.includes(e[1]))).toEqual([]);
      });
    });

    it('are gone together with a block that was built on top of them, and what falls out of that is new', () => {
      const kinds = new Set<number>();
      for (let seed = 1; seed <= 30; seed++) {
        const w = world(2, { seed });
        w.rules = { ...w.rules, drops: 100 };
        const old = { id: w.nextId++, i: at(14, 8), kind: WEAPON.gun, n: 7 };
        w.items.push(old);
        w.tiles[at(14, 8)] = brick(1);
        w.shots.push({ id: w.nextId++, kind: ShotKind.Rocket, x: 13.6, y: 8, dir: RIGHT, owner: 0, hp: 2, clear: true, wait: 0, hit: [] });
        run(w, 3);
        expect(w.items).toHaveLength(1);
        expect([w.items[0].i, w.items[0].id > old.id, w.items[0].n]).toEqual([at(14, 8), true, w.items[0].kind === WEAPON.gun ? 25 : 1]);
        kinds.add(w.items[0].kind);
      }
      expect(kinds.size).toBeGreaterThan(5);
    });

  });

  describe('of whoever dies', () => {
    const dead = (w: World, slot: number) => {
      const { x, y } = w.players[slot];
      w.bombs.push({ id: w.nextId++, x: Math.round(x), y: Math.round(y), range: 1, owner: slot, fuse: 1, hot: false, adrift: false });
      return run(w, 1);
    };
    const usual = (players = 3, options = {}) =>
      createWorld(mapIndex('Empty Box'), rules('Normal'), Array.from({ length: players }, (_, i) => ({ name: `P${i}` })), 1, options);
    const spread = (w: World) => w.items.map(({ i, kind, n }) => ({ x: i % GRID_W, y: Math.floor(i / GRID_W), kind, n }));

    it('fall to the floor, everything they have, each on a tile of its own and as close as possible', () => {
      const w = usual();
      const p = place(w, 1, 14, 8);
      p.ammo[WEAPON.gun] = 17;
      p.ammo[WEAPON.rocket] = 0; // used up
      p.ammo[WEAPON.bomb] = 3;
      p.flame = 4;
      const events = dead(w, 1);
      expect(p.alive).toBe(false);
      expect(spread(w).map(({ kind, n }) => [kind, n])).toEqual([[WEAPON.bomb, 3], [WEAPON.gun, 17], [WEAPON.satchel, 2], [WEAPON.teleport, 1], [WEAPON.carpet, 1], [ITEM_FLAME, 4]]);
      expect(of(events, 'item').map((e) => e[1])).toEqual(w.items.map((item) => item.id));
      expect(new Set(w.items.map((item) => item.i)).size).toBe(6);
      // One where they were, four next to it, and the sixth one step further.
      expect(spread(w).map(({ x, y }) => Math.abs(x - 14) + Math.abs(y - 8))).toEqual([0, 1, 1, 1, 1, 2]);
    });

    it('go to the next free tile where something lies already, and never into a block or under a bomb', () => {
      const w = usual();
      place(w, 1, 14, 8);
      const there = [[14, 8], [15, 8], [14, 9]].map(([x, y]) => ({ id: w.nextId++, i: at(x, y), kind: WEAPON.kamikaze, n: 1 }));
      w.tiles[at(13, 8)] = WALL;
      w.tiles[at(14, 7)] = brick(5);
      w.bombs.push({ id: w.nextId++, x: 16, y: 8, range: 1, owner: 0, fuse: 900, hot: false, adrift: false });
      w.items.push(...there);
      // Shot, because an explosion would have cleared the floor.
      w.shots.push({ id: w.nextId++, kind: ShotKind.Bullet, x: 14, y: 8.2, dir: UP, owner: 0, hp: 1, clear: true, wait: 0, hit: [] });
      run(w, 1);
      expect(w.players[1].alive).toBe(false);
      const fallen = w.items.filter((item) => !there.includes(item)).map(({ i }) => [i % GRID_W, Math.floor(i / GRID_W)]);
      expect(w.items).toHaveLength(there.length + 7);
      expect(new Set(w.items.map((item) => item.i)).size).toBe(w.items.length);
      for (const [x, y] of fallen) expect([w.tiles[at(x, y)], x === 16 && y === 8]).toEqual([FLOOR, false]);
      // Two steps away there are only these.
      expect(fallen.slice(0, 4).map((tile) => tile.join()).sort()).toEqual(['13,9', '14,10', '15,7', '15,9']);
    });

    it('do not land behind a wall while there is space on this side of it', () => {
      const w = usual();
      // A dead end, one tile wide: the closest tiles are on the other side of its walls.
      for (let x = 4; x <= 14; x++) for (const y of [7, 9]) w.tiles[at(x, y)] = WALL;
      w.tiles[at(14, 8)] = WALL;
      place(w, 1, 13, 8);
      dead(w, 1);
      expect(spread(w).map(({ x, y }) => [x, y])).toEqual([13, 12, 11, 10, 9, 8, 7].map((x) => [x, 8]));
      // But somebody who is walled in completely does not lose them either.
      const v = usual();
      for (const [x, y] of [[12, 8], [14, 8], [13, 7], [13, 9]]) v.tiles[at(x, y)] = WALL;
      place(v, 1, 13, 8);
      dead(v, 1);
      expect(new Set(v.items.map((item) => item.i)).size).toBe(7);
      expect(spread(v).slice(1, 5).map(({ x, y }) => Math.max(Math.abs(x - 13), Math.abs(y - 8)))).toEqual([1, 1, 1, 1]);
    });

    it('stay apart when several die in the same place at the same time', () => {
      const w = usual(4);
      for (const slot of [0, 1, 2]) place(w, slot, 14, 8);
      dead(w, 0);
      expect(w.players.map((p) => p.alive)).toEqual([false, false, false, true]);
      expect(w.items).toHaveLength(3 * 7);
      expect(new Set(w.items.map((item) => item.i)).size).toBe(3 * 7);
    });

    it('are there for everybody else, with all that is left of them', () => {
      const w = usual();
      place(w, 1, 14, 8).ammo[WEAPON.gun] = 40;
      dead(w, 1);
      const p = place(w, 0, 14, 8);
      const { x, y } = spread(w).find((item) => item.kind === WEAPON.gun)!;
      place(w, 0, x, y);
      run(w, 1);
      expect(p.ammo[WEAPON.gun]).toBe(25 + 40);
      // An explosion after that burns what is still there.
      w.bombs.push({ id: w.nextId++, x: 14, y: 8, range: 9, owner: 0, fuse: 1, hot: false, adrift: false });
      place(w, 0, 3, 3);
      run(w, 1);
      expect(spread(w).every((item) => item.x !== 14 && item.y !== 8)).toBe(true);
    });

    it('without what never runs out for the blast, and not in practice, nor when somebody leaves', () => {
      const infinite = createWorld(mapIndex('Empty Box'), rules('Infinite'), [{ name: 'A' }, { name: 'B' }, { name: 'C' }], 1);
      place(infinite, 1, 14, 8);
      infinite.shots.push({ id: 99, kind: ShotKind.Bullet, x: 14, y: 8.2, dir: UP, owner: 0, hp: 1, clear: true, wait: 0, hit: [] });
      run(infinite, 1);
      expect(infinite.items.map(({ kind, n }) => [kind, n])).toEqual([[WEAPON.bomb, 1], ...[WEAPON.gun, WEAPON.rocket, WEAPON.satchel, WEAPON.teleport, WEAPON.carpet].map((kind) => [kind, INFINITE])]);
      const alone = usual(1);
      dead(alone, 0);
      expect([alone.players[0].alive, alone.items]).toEqual([false, []]);
      const w = usual();
      expect(removePlayer(w, 1)).toHaveLength(1);
      run(w, 1);
      expect(w.items).toEqual([]);
    });
  });
});

describe('game modes', () => {
  it('come in five, and nonsense is not taken for one', () => {
    expect(MODES.map((m) => m.name)).toEqual(['Normal', 'Infinite', 'Hard', 'Custom 1', 'Custom 2']);
    for (const mode of MODES) expect(isRules(mode.rules)).toBe(true);
    const normal = rules('Normal');
    const withStart = (item: number, amount: unknown) => ({ ...normal, start: normal.start.map((n, i) => (i === item ? amount : n)) });
    for (const good of [withStart(1, 0), withStart(1, 99), withStart(1, INFINITE), { ...normal, drops: 0 }]) expect(isRules(good)).toBe(true);
    const withWeight = (item: number, weight: unknown) => ({ ...normal, weights: normal.weights.map((n, i) => (i === item ? weight : n)) });
    for (const good of [withWeight(0, 0), withWeight(3, 33.3), withWeight(ITEM_FLAME, 1000), { ...normal, speed: 0.1 }, { ...normal, pace: 3 }]) expect(isRules(good)).toBe(true);
    for (const bad of [withWeight(0, -1), withWeight(0, 1001), withWeight(0, '5'), withWeight(0, NaN), { ...normal, weights: normal.weights.slice(1) }, { ...normal, weights: undefined }]) expect(isRules(bad)).toBe(false);
    for (const bad of [0, 0.05, 3.1, NaN, '1', undefined]) expect([isRules({ ...normal, speed: bad }), isRules({ ...normal, pace: bad })]).toEqual([false, false]);
    const wrong = [null, 5, {}, withStart(1, 100), withStart(1, -1), withStart(1, 1.5), withStart(1, '3'), withStart(ITEM_FLAME, 0), { ...normal, drops: 101 }, { ...normal, drops: null }, { ...normal, start: normal.start.slice(1) }];
    for (const bad of wrong) expect(isRules(bad)).toBe(false);
  });

  it('starts with the ammo from the table', () => {
    for (const online of [false, true]) {
      const w = createWorld(0, rules('Normal'), [{ name: 'A' }, { name: 'B' }], 1, { online });
      const [p] = w.players;
      // Nothing for what is not in the loadout: that has to be found.
      expect(p.ammo).toEqual([1, 25, 2, 0, 0, 1, 0, 0, 1, 0, 0, 2, 0]);
      const [striker] = createWorld(0, rules('Normal'), [{ name: 'A', order: [0, 6, 1] }], 1, { online }).players;
      expect([striker.loadout.slice(0, 3), striker.ammo[WEAPON.airstrike]]).toEqual([[0, 6, 1], 1]);
      expect(p.flame).toBe(1);
      const everything = createWorld(0, rules('Normal'), [{ name: 'A' }], 1, { online, slots: WEAPONS.length }).players[0].ammo;
      expect(everything).toEqual([1, 25, 2, 5, 1, 1, 1, 1, 1, 2, 1, 2, online ? 2 : 0]);
      const names = ['Bomb', 'Gun', 'Rocket', 'Satchel', 'Teleport', 'Carpet bomb'];
      expect(p.loadout.map((weapon) => WEAPONS[weapon!].name)).toEqual(names);
    }
  });

  it('every power-up gives exactly what is on it', () => {
    const w = world(2, { online: true });
    const p = place(w, 0, 5, 5);
    const before = [...p.ammo, p.flame];
    for (let kind = 0; kind <= ITEM_FLAME; kind++) w.items.push({ id: 100 + kind, i: at(5, 5), kind, n: 1 });
    run(w, 1);
    expect([...p.ammo, p.flame]).toEqual(before.map((n) => n + 1));
    expect(w.items).toEqual([]);
  });

  it('infinite: everything at 999 and never used up, but still one bomb', () => {
    const w = world(2, { mode: 'Infinite' });
    const p = place(w, 0, 5, 5, RIGHT);
    expect(w.rules.start).toEqual([1, ...Array(11).fill(INFINITE), 0, INFINITE]);
    expect(world(2, { mode: 'Infinite', online: true }).players[0].ammo.at(-1)).toBe(3); // flashbangs do run out
    expect(p.flame).toBe(INFINITE);
    p.weapon = WEAPON.gun;
    run(w, 1, () => [BTN_FIRE]);
    expect(p.ammo[WEAPON.gun]).toBe(INFINITE);
  });

  /** Breaks nearly all bricks of The Quarry, a few times. Returns what they dropped, and how many there were. */
  const breakAll = (change: Partial<Rules>, { order = EVERYTHING, slots = 6, rounds = 1 } = {}) => {
    let broken = 0;
    const items = Array.from({ length: rounds }, (_, seed) => {
      const w = createWorld(mapIndex('The Quarry'), { ...rules('Normal'), ...change }, [{ name: 'A', order }], seed + 1, { slots });
      const before = w.tiles.filter(isBrick).length;
      bombard(w);
      run(w, 1);
      broken += before - w.tiles.filter(isBrick).length;
      return w.items;
    }).flat();
    return { items, kinds: items.map((i) => i.kind), broken };
  };

  it('infinite: bricks drop the weapons that you do not carry, one in ten, and those never run out either', () => {
    const { items, kinds, broken } = breakAll(rules('Infinite'), { rounds: 30 });
    expect(kinds.length / broken).toBeCloseTo(0.1, 1);
    // Bombs are the exception.
    const bombs = items.filter(({ kind }) => kind === WEAPON.bomb);
    expect(bombs.length / kinds.length).toBeLessThan(0.06);
    expect(bombs.every(({ n }) => n === 1)).toBe(true);
    const weapons = items.filter(({ kind }) => kind !== WEAPON.bomb);
    expect([...new Set(weapons.map(({ kind }) => kind))].sort((a, b) => a - b)).toEqual([6, 7, 8, 9, 10, 11]);
    expect(weapons.every(({ n }) => n === INFINITE)).toBe(true);
    // Whoever has all of it already finds at least some bombs.
    expect(new Set(breakAll(rules('Infinite'), { slots: WEAPONS.length, rounds: 5 }).kinds)).toEqual(new Set([WEAPON.bomb]));
  });

  it('infinite: what you have already stays there for somebody else, and what is new has no end', () => {
    const w = createWorld(mapIndex('Empty Box'), rules('Infinite'), [{ name: 'A', order: [0, 1, 2] }, { name: 'B' }], 1, { slots: 3 });
    const p = place(w, 0, 5, 5);
    for (const kind of [WEAPON.gun, WEAPON.rocket, ITEM_FLAME, WEAPON.carpet, WEAPON.bomb]) w.items.push({ id: w.nextId++, i: at(5, 5), kind, n: kind === WEAPON.bomb ? 1 : INFINITE });
    run(w, 1);
    expect([p.ammo[WEAPON.bomb], p.flame, w.items.map((item) => item.kind)]).toEqual([2, INFINITE, [WEAPON.gun, WEAPON.rocket, ITEM_FLAME, WEAPON.carpet]]);
    p.weapon = WEAPON.rocket;
    run(w, 1, () => [BTN_TAKE]);
    expect([p.loadout, p.ammo[WEAPON.carpet], p.ammo[WEAPON.rocket]]).toEqual([[0, 1, WEAPON.carpet], INFINITE, 0]);
    expect(w.items.at(-1)).toMatchObject({ kind: WEAPON.rocket, n: INFINITE });
    // Where things do run out, they can add up as far as you like, but not to that.
    const normal = world(2);
    const q = place(normal, 0, 5, 5);
    q.ammo[WEAPON.gun] = 990;
    normal.items.push({ id: 900, i: at(5, 5), kind: WEAPON.gun, n: 25 });
    run(normal, 1);
    expect(q.ammo[WEAPON.gun]).toBe(998);
    normal.items.push({ id: 901, i: at(5, 5), kind: WEAPON.gun, n: INFINITE });
    run(normal, 1);
    expect(q.ammo[WEAPON.gun]).toBe(INFINITE);
  });

  it('drops as much of everything as its numbers say, compared with the others', () => {
    const only = (weights: Record<number, number>) => Array.from({ length: ITEM_FLAME + 1 }, (_, item) => weights[item] ?? 0);
    const share = (weights: Record<number, number>, item: number) => {
      const { kinds, broken } = breakAll({ weights: only(weights), drops: 100 }, { rounds: 20 });
      expect(kinds).toHaveLength(broken);
      expect([...new Set(kinds)].sort((a, b) => a - b)).toEqual(Object.keys(weights).filter((key) => weights[Number(key)] > 0).map(Number));
      return kinds.filter((kind) => kind === item).length / kinds.length;
    };
    // One for the bomb and two for the gun: a third and two thirds. Percent are numbers like any others.
    expect(share({ [WEAPON.bomb]: 1, [WEAPON.gun]: 2 }, WEAPON.gun)).toBeCloseTo(2 / 3, 1);
    expect(share({ [WEAPON.bomb]: 33.3, [WEAPON.gun]: 66.6 }, WEAPON.gun)).toBeCloseTo(2 / 3, 1);
    expect(share({ [WEAPON.rocket]: 0.5, [WEAPON.satchel]: 0, [ITEM_FLAME]: 0.5 }, ITEM_FLAME)).toBeCloseTo(0.5, 1);
    expect(breakAll({ weights: only({}), drops: 100 }).kinds).toEqual([]);
    expect(breakAll({ weights: only({ [WEAPON.flashbang]: 5 }), drops: 100 }).kinds).toEqual([]); // not on one screen
  });

  it('can change how often and what in the middle of a round, but not what everybody has started with', () => {
    const w = createWorld(mapIndex('The Quarry'), rules('Normal'), [{ name: 'A' }], 1);
    const { start } = w.rules;
    changeRules(w, { ...rules('Infinite'), drops: 100, weights: ITEM_WEIGHTS.map((_, item) => (item === WEAPON.satchel ? 1 : 0)), speed: 2, pace: 0.5 });
    expect(w.rules).toMatchObject({ start, drops: 100, speed: 2, pace: 0.5 });
    bombard(w);
    run(w, 1);
    expect(w.items.length).toBeGreaterThan(50);
    expect(w.items.every(({ kind, n }) => kind === WEAPON.satchel && n === 1)).toBe(true);
  });

  it('hard: one bomb and nothing else, until you find it', () => {
    const w = world(2, { mode: 'Hard' });
    const p = place(w, 0, 5, 5, RIGHT);
    expect(p.ammo).toEqual([1, ...Array(12).fill(0)]);
    expect([p.flame, p.weapon]).toEqual([1, WEAPON.bomb]);
    p.weapon = WEAPON.gun;
    expect(of(run(w, 1, () => [BTN_FIRE]), 'sfx')).toEqual([['sfx', 'weaponEmpty', 0]]);
    expect(w.shots).toHaveLength(0);
    w.items.push({ id: 1, i: at(5, 5), kind: WEAPON.gun, n: 1 });
    run(w, 1);
    run(w, 1, () => [BTN_FIRE]);
    expect([p.ammo[WEAPON.gun], w.shots.length]).toEqual([0, 1]);
    expect(new Set(breakAll(rules('Hard')).kinds).size).toBeGreaterThan(5);
  });

  it('custom: what you have without an end does not drop, the rest does, as often as set', () => {
    const start = rules('Normal').start.map((n, item) => (item === WEAPON.gun || item === ITEM_FLAME ? INFINITE : n));
    const { kinds, broken } = breakAll({ start, drops: 100 });
    expect(kinds).toHaveLength(broken);
    expect(kinds).not.toContain(WEAPON.gun);
    expect(kinds).not.toContain(ITEM_FLAME);
    expect(breakAll({ drops: 0 }).kinds).toHaveLength(0);
  });

  it('custom: without bombs, you start with the first weapon that you do have', () => {
    const start = [0, 0, 0, 0, 0, 7, 0, 0, 2, 0, 4, 0, 5, 3];
    const w = createWorld(0, { ...rules('Normal'), start, drops: 0 }, [
      { name: 'A', order: EVERYTHING },
      { name: 'B' },
      { name: 'C', order: [0, 1, 10, 5, 2, 3] },
      { name: 'D', order: [12, 1, 5, 2, 3, 4] }, // flashbangs do not count here
      { name: 'E', order: [1, 2, 3, 4, 6, 7] }, // nothing at all
      { name: 'F', order: [1, 10, 3] }, // not the kamikaze, unless there is nothing else
    ], 1);
    expect(w.players.map((p) => p.weapon)).toEqual([WEAPON.carpet, WEAPON.teleport, WEAPON.carpet, WEAPON.carpet, WEAPON.bomb, WEAPON.kamikaze]);
    expect(w.players[4].loadout.every((weapon) => weapon === null)).toBe(true);
    expect(w.players.map((p) => p.flame)).toEqual([3, 3, 3, 3, 3, 3]);
    const p = place(w, 0, 5, 5);
    p.weapon = WEAPON.bomb;
    expect(of(run(w, 1, () => [BTN_FIRE]), 'sfx')).toEqual([['sfx', 'weaponEmpty', 0]]);
    expect(w.bombs).toHaveLength(0);
  });

  it('practice: you come back with at least what the mode starts with', () => {
    const w = createWorld(mapIndex('Empty Box'), { ...rules('Normal'), start: [3, 0, 9, 0, 0, 0, 0, 0, 0, 0, 0, 0, 7, 2], drops: 0 }, [{ name: 'A' }], 1);
    const [p] = w.players;
    p.ammo = [1, 4, 1, ...Array(10).fill(0)];
    run(w, BOMB_FUSE + 1, (t) => [FIRE(t)]);
    expect(p.alive).toBe(false);
    run(w, 100);
    expect([p.alive, p.ammo]).toEqual([true, [3, 4, 9, ...Array(10).fill(0)]]);
  });


  it('alone it is practice: you come back, with a clear start tile', () => {
    const w = world(1);
    run(w, BOMB_FUSE + 1, (t) => [FIRE(t)]);
    expect(w.players[0].alive).toBe(false);
    w.tiles[at(1, 1)] = brick(5);
    const events = run(w, 100);
    expect(of(events, 'spawn')).toHaveLength(1);
    expect(w.players[0].alive).toBe(true);
    expect(w.tiles[at(1, 1)]).toBe(FLOOR);
    expect(w.winner).toBeNull();
  });

  it('plays the same game twice from the same seed and keys', () => {
    const play = () => {
      const w = createWorld(mapIndex('Twin Peaks'), rules('Infinite'), Array.from({ length: 8 }, (_, i) => ({ name: `${i}` })), 42);
      let r = 7;
      const rnd = () => (r = (r * 48271) % 2147483647) / 2147483647;
      for (let t = 0; t < 3000; t++) {
        stepWorld(w, w.players.map(() => [{ btn: Math.floor(rnd() * 5) | (rnd() < 0.05 ? BTN_FIRE : 0) | (rnd() < 0.05 ? btnWeapon(Math.floor(rnd() * 13)) : 0) | (rnd() < 0.02 ? BTN_SECOND : 0), view: w.tick + 1 }]));
      }
      return JSON.stringify([w.players, [...w.tiles], w.items, w.bombs]);
    };
    expect(play()).toBe(play());
  });
});

describe('the last blast', () => {
  /** Everybody close together, and nothing around them. */
  const huddle = (players = 3, options = {}) => {
    const w = world(players, options);
    [[10, 8], [11, 8], [10, 9], [9, 8]].slice(0, players).forEach(([x, y], slot) => place(w, slot, x, y));
    return w;
  };
  const bomb = (w: World, owner: number, x: number, y: number, fuse = 2) => w.bombs.push({ id: w.nextId++, x, y, range: 1, owner, fuse, hot: false, adrift: false });
  const isAlive = (w: World) => w.players.map((p) => p.alive);

  it('wins the round if it gets you and everybody else who is left, with whatever it was', () => {
    const ways: Record<string, (w: World) => void> = {
      bomb: (w) => bomb(w, 1, 10, 8),
      satchel: (w) => w.charges.push({ id: 900, x: 10, y: 8, owner: 1, fuse: 1 }),
      airstrike: (w) => w.strikes.push({ id: 900, kind: StrikeKind.Plane, sx: 0, sy: 0, ex: 10, ey: 8, owner: 1, t0: w.tick, t1: w.tick + 1 }),
      kamikaze: (w) => w.leaps.push({ slot: 1, x: 11, y: 8 }),
      rocket: (w) => {
        w.tiles[at(12, 8)] = WALL;
        w.shots.push({ id: 900, kind: ShotKind.Rocket, x: 11.4, y: 8, dir: RIGHT, owner: 1, hp: 2, clear: false, wait: 0, hit: [] });
      },
    };
    for (const [name, use] of Object.entries(ways)) {
      for (const players of [2, 3]) {
        const w = huddle(players);
        use(w);
        const events = run(w, 20);
        expect(isAlive(w), name).toEqual(Array(players).fill(false));
        expect(of(events, 'end'), name).toEqual([['end', 1]]);
      }
    }
  });

  it('is a draw if they got each other, or if somebody else did it', () => {
    const blasts: [name: string, owners: [owner: number, x: number, y: number][]][] = [
      ['two bombs that each got both of them', [[0, 10, 8], [1, 11, 8]]],
      ['each one the other', [[0, 12, 8], [1, 9, 8]]],
      ['each one themselves', [[0, 9, 8], [1, 12, 8]]],
      ['somebody who was dead already', [[2, 10, 8]]],
    ];
    for (const [name, bombs] of blasts) {
      const w = huddle();
      w.players[2].alive = false;
      for (const [owner, x, y] of bombs) bomb(w, owner, x, y);
      run(w, 10);
      expect([isAlive(w), w.winner], name).toEqual([[false, false, false], -1]);
    }
  });

  it('does not count if somebody is still there, or if they went at another time', () => {
    const w = huddle(3);
    place(w, 2, 20, 8);
    bomb(w, 0, 10, 8);
    run(w, 10);
    expect([isAlive(w), w.winner]).toEqual([[false, false, true], 2]);
    // The second bomb is too late: by then the round is over for good.
    const late = huddle(2);
    place(late, 1, 20, 8);
    bomb(late, 0, 10, 8);
    bomb(late, 0, 20, 8, 4);
    run(late, 20);
    expect([isAlive(late), late.winner]).toEqual([[false, true], 1]);
  });

  it('wins it for the whole team, also with one of their own in it', () => {
    for (const friendlyFire of [false, true]) {
      const w = huddle(4, { teams: 2, friendlyFire });
      if (!friendlyFire) w.players[2].alive = false; // otherwise that one would live on
      bomb(w, 0, 10, 8);
      run(w, 10);
      expect([isAlive(w), w.winner]).toEqual([[false, false, false, false], 0]);
    }
  });

  it('waits for late screens, and does not mind who leaves in the meantime', () => {
    for (const isLeaving of [false, true]) {
      const w = huddle(2);
      bomb(w, 0, 10, 8);
      for (let t = 0; t < 30; t++) {
        stepWorld(w, [[{ btn: 0, view: w.tick + 1 }], [{ btn: 0, view: w.tick - 9 }]]);
        if (t === 4) expect([isAlive(w), w.winner]).toEqual([[false, true], null]);
        if (t === 5 && isLeaving) removePlayer(w, 1);
      }
      expect([isAlive(w), w.winner]).toEqual([[false, false], 0]);
    }
  });
});

describe('kamikaze', () => {
  const armed = (players: number, map = 'Empty Box') => {
    const w = world(players, { map });
    const p = place(w, 0, 10, 8);
    p.loadout = [10, 1, 2, 3, 4, 5, 6, 7, 8, 9];
    p.weapon = WEAPON.kamikaze;
    return { w, p };
  };
  const GO = (t: number) => [FIRE(t)];

  it('clears 5 x 5 tiles like an airstrike, and goes on in all four directions up to the next wall', () => {
    const { w } = armed(3);
    place(w, 1, 1, 1);
    place(w, 2, 28, 16);
    for (let y = 1; y < GRID_H - 1; y++) for (let x = 1; x < GRID_W - 1; x++) if (x !== 10 || y !== 8) w.tiles[at(x, y)] = brick(5);
    for (const [x, y] of [[11, 8], [8, 6], [20, 8], [10, 3]]) w.tiles[at(x, y)] = WALL;
    const events = run(w, 3, GO);
    const [[, kind, tiles, by]] = of(events, 'blast');
    expect([kind, tiles[0], by]).toEqual(['kamikaze', at(10, 8), 0]);
    const wanted = new Set<number>();
    for (let y = 6; y <= 10; y++) for (let x = 8; x <= 12; x++) wanted.add(at(x, y));
    for (let x = 1; x < 20; x++) wanted.add(at(x, 8)); // through the wall at 11, up to the one at 20
    for (let y = 4; y < GRID_H - 1; y++) wanted.add(at(10, y));
    expect(new Set(tiles)).toEqual(wanted);
    for (let i = 0; i < w.tiles.length; i++) {
      if (wanted.has(i)) expect(w.tiles[i], `${i}`).toBe(FLOOR);
      else expect(w.tiles[i], `${i}`).not.toBe(w.tiles[i] === FLOOR ? FLOOR : -1);
    }
    expect([w.tiles[at(20, 8)], w.tiles[at(10, 3)], w.tiles[at(0, 8)]]).toEqual([WALL, WALL, WALL]);
  });

  it('wins when it kills everybody else, although you die too', () => {
    for (const [x, y] of [[27, 8], [10, 1], [12, 10], [8, 6]]) {
      const { w, p } = armed(2);
      place(w, 1, x, y);
      const events = run(w, 5, GO);
      expect(of(events, 'die').map((e) => e.slice(1, 4))).toEqual([[0, 0, 'kamikaze'], [1, 0, 'kamikaze']]);
      expect([w.winner, p.alive, p.ammo[WEAPON.kamikaze]]).toEqual([0, false, 0]);
    }
    const { w } = armed(5);
    [[1, 8], [28, 8], [10, 16], [11, 7]].forEach(([x, y], i) => place(w, i + 1, x, y));
    run(w, 5, GO);
    expect(w.winner).toBe(0);
  });

  it('only kills you when it misses, and the game goes on without you', () => {
    const { w } = armed(4);
    [[13, 9], [13, 7], [28, 8]].forEach(([x, y], i) => place(w, i + 1, x, y));
    const events = run(w, 30, GO);
    expect(of(events, 'die').map((e) => e[1])).toEqual([0, 3]);
    expect([w.winner, w.players[1].alive, w.players[2].alive]).toEqual([null, true, true]);
    // The next round of it, by somebody else, decides.
    Object.assign(place(w, 1, 20, 5), { weapon: WEAPON.kamikaze });
    place(w, 2, 20, 12);
    run(w, 5, (t) => [0, FIRE(t)]);
    expect(w.winner).toBe(1);

    const { w: duel } = armed(2);
    place(duel, 1, 13, 9);
    run(duel, 5, GO);
    expect(duel.winner).toBe(1);
  });

  it('does not win when something else killed one of them', () => {
    const { w } = armed(3);
    place(w, 1, 20, 8);
    place(w, 2, 25, 3);
    w.bombs.push({ id: 900, x: 25, y: 4, range: 2, owner: 1, fuse: 2, hot: false, adrift: false });
    run(w, 10, GO);
    expect(w.players.map((p) => p.alive)).toEqual([false, false, false]);
    expect(w.winner).toBe(-1);
  });

  it('cannot be used any more by the last one standing', () => {
    const { w, p } = armed(2);
    w.players[1].alive = false;
    w.lastDeath = 1000; // not decided yet: some screen is behind
    run(w, 5, GO);
    expect([p.alive, w.winner]).toEqual([true, null]);
  });

  it('two in the same moment: only the first one goes off when it is a duel', () => {
    const { w } = armed(2);
    Object.assign(place(w, 1, 20, 8), { weapon: WEAPON.kamikaze });
    run(w, 5, (t) => [FIRE(t), FIRE(t)]);
    expect([w.winner, w.players[1].alive]).toEqual([0, false]);
  });

  it('waits for late screens before it says who has won', () => {
    const { w } = armed(2);
    const guest = place(w, 1, 20, 8);
    const lag = 12;
    for (let t = 0; t < 40; t++) {
      stepWorld(w, [[{ btn: FIRE(t), view: w.tick + 1 }], [{ btn: 0, view: w.tick + 1 - lag }]]);
      if (t === 5) expect([w.players[0].alive, guest.alive, w.winner]).toEqual([false, true, null]);
    }
    expect([guest.alive, w.winner]).toEqual([false, 0]);
  });

  it('sets off bombs, and in practice you come back', () => {
    const { w, p } = armed(1);
    w.bombs.push({ id: 900, x: 25, y: 8, range: 1, owner: 0, fuse: 500, hot: false, adrift: false });
    const events = run(w, 30, GO);
    expect(of(events, 'bomb-')).toHaveLength(1);
    expect(p.alive).toBe(false);
    run(w, 100);
    expect([p.alive, p.ammo[WEAPON.kamikaze], w.winner]).toEqual([true, 1, null]);
  });
});

describe('satchels', () => {
  /** Two players far from each other. The first one has satchels in hand, and there is one at x, y. */
  const laid = (players = 2, x = 10, y = 8) => {
    const w = world(players);
    const p = place(w, 0, x, y, RIGHT);
    p.weapon = WEAPON.satchel;
    p.ammo[WEAPON.satchel] = 5;
    place(w, 1 % players, players > 1 ? 28 : x, players > 1 ? 16 : y);
    const events = run(w, 1, () => [BTN_FIRE]);
    return { w, p, events };
  };
  const SECOND = (t: number) => (t === 0 ? BTN_SECOND : 0);
  const fiveByFive = (x: number, y: number) => {
    const out: number[] = [];
    for (let ty = y - 2; ty <= y + 2; ty++) for (let tx = x - 2; tx <= x + 2; tx++) out.push(at(tx, ty));
    return out;
  };

  it('is put down where you stand, one per tile, and nobody hears it or trips over it', () => {
    const { w, p, events } = laid();
    expect(w.charges).toMatchObject([{ x: 10, y: 8, owner: 0 }]);
    expect(events.map((e) => e.slice(0, 2))).toEqual([['sfx', 'placeSatchel'], ['satchel', w.charges[0].id]]);
    expect(p.ammo[WEAPON.satchel]).toBe(4);
    run(w, 1, () => [BTN_FIRE]);
    expect([w.charges.length, p.ammo[WEAPON.satchel]]).toEqual([1, 4]);
    const other = place(w, 1, 12, 8);
    run(w, 60, () => [0, LEFT]);
    expect(other.x).toBeLessThan(8); // walked right over it
    expect([w.charges.length, w.winner]).toEqual([1, null]);
    // On the same tile as that of somebody else is fine, otherwise you would find out about it.
    Object.assign(place(w, 1, 10, 8), { weapon: WEAPON.satchel });
    run(w, 1, () => [0, BTN_FIRE]);
    expect(w.charges.map((c) => [c.x, c.y, c.owner])).toEqual([[10, 8, 0], [10, 8, 1]]);
  });

  it('waits for secondary fire, which sets off all of yours and nobody else\'s, whatever you hold', () => {
    const { w, p } = laid(3);
    place(w, 2, 1, 1);
    place(w, 0, 20, 4);
    run(w, 1, () => [BTN_FIRE]);
    Object.assign(place(w, 1, 5, 14), { weapon: WEAPON.satchel });
    run(w, 1, () => [0, BTN_FIRE]);
    place(w, 1, 28, 16);
    place(w, 0, 15, 8);
    expect(of(run(w, 600), 'blast')).toHaveLength(0);
    p.weapon = WEAPON.gun;
    const events = run(w, 3, (t) => [SECOND(t)]);
    expect(of(events, 'blast').map(([, kind, tiles, by]) => [kind, [...tiles].sort((a, b) => a - b), by])).toEqual([
      ['satchel', fiveByFive(10, 8), 0],
      ['satchel', fiveByFive(20, 4), 0],
    ]);
    expect(w.charges.map((c) => c.owner)).toEqual([1]);
    expect(of(run(w, 3, (t) => [SECOND(t)]), 'blast')).toHaveLength(0); // nothing left
  });

  it('hits everybody in 5 x 5 tiles, also yourself, breaks bricks and leaves walls', () => {
    for (const [dx, dy, dies] of [[2, 2, true], [-2, 0, true], [3, 0, false], [0, 3, false], [3, 3, false]] as const) {
      const { w } = laid();
      place(w, 1, 10 + dx, 8 + dy);
      place(w, 0, 20, 8);
      w.tiles[at(11, 8)] = brick(5);
      w.tiles[at(12, 7)] = fort(10);
      w.tiles[at(9, 8)] = WALL;
      w.tiles[at(13, 9)] = brick(5);
      const events = run(w, 4, (t) => [SECOND(t)]);
      expect(of(events, 'die').map((e) => e.slice(1, 4))).toEqual(dies ? [[1, 0, 'satchel']] : []);
      expect([w.tiles[at(11, 8)], w.tiles[at(12, 7)], w.tiles[at(9, 8)], w.tiles[at(13, 9)]]).toEqual([FLOOR, FLOOR, WALL, brick(5)]);
    }
    const { w } = laid();
    run(w, 4, (t) => [SECOND(t)]);
    expect([w.players[0].alive, w.winner]).toEqual([false, 1]);
  });

  it('goes off when anybody shoots it', () => {
    for (const [shooter, weapon] of [[0, WEAPON.gun], [1, WEAPON.gun], [1, WEAPON.rocket]] as const) {
      const { w } = laid(3);
      place(w, 2, 1, 1);
      Object.assign(place(w, shooter, 17, 8, LEFT), { weapon });
      place(w, 1 - shooter, 28, 16);
      const events = run(w, 90, (t) => (shooter ? [0, FIRE(t)] : [FIRE(t)]));
      expect(of(events, 'satchel-')).toHaveLength(1);
      expect(of(events, 'blast').map((e) => [e[1], e[3]])).toEqual(weapon === WEAPON.gun ? [['satchel', 0]] : [['rocket', 1], ['satchel', 0]]);
      expect(w.shots).toHaveLength(0); // the shot is used up
    }
  });

  it('goes off in any other explosion, a moment later, and sets off bombs itself', () => {
    const set: Record<string, (w: World) => void> = {
      bomb: (w) => w.bombs.push({ id: 900, x: 10, y: 5, range: 4, owner: 1, fuse: 2, hot: false, adrift: false }),
      airstrike: (w) => w.strikes.push({ id: 900, kind: 0, sx: 0, sy: 0, ex: 11, ey: 9, owner: 1, t0: w.tick, t1: w.tick + 2 }),
      rocket: (w) => w.shots.push({ id: 900, kind: ShotKind.Rocket, x: 13, y: 7, dir: RIGHT, owner: 1, hp: 2, clear: true, wait: 0, hit: [] }, { id: 901, kind: ShotKind.Rocket, x: 13, y: 7, dir: LEFT, owner: 0, hp: 2, clear: true, wait: 0, hit: [] }),
      satchel: (w) => w.charges.push({ id: 900, x: 11, y: 7, owner: 1, fuse: 2 }),
    };
    for (const [name, start] of Object.entries(set)) {
      const { w } = laid(3);
      place(w, 0, 20, 3);
      place(w, 1, 28, 16);
      place(w, 2, 28, 1);
      w.bombs.push({ id: 950, x: 8, y: 10, range: 1, owner: 2, fuse: 999, hot: false, adrift: false });
      start(w);
      const events: [number, string][] = [];
      for (let t = 0; t < 40; t++) for (const e of of(run(w, 1), 'blast')) events.push([t, `${e[1]} ${e[3]}`]);
      const mine = events.find(([, what]) => what === 'satchel 0');
      expect(mine, name).toBeDefined();
      expect(mine![0] - events[0][0], name).toBe(CHAIN_DELAY);
      expect(events.at(-1)![1], name).toBe('bomb 2');
      expect([w.charges.length, w.bombs.length], name).toEqual([0, 0]);
    }
  });

  it('under a brick it is safe from shots, but not from its owner', () => {
    const { w } = laid();
    w.tiles[at(10, 8)] = brick(5);
    Object.assign(place(w, 1, 17, 8, LEFT), { weapon: WEAPON.gun });
    place(w, 0, 20, 3);
    run(w, 90, (t) => [0, FIRE(t)]);
    expect([w.charges.length, w.tiles[at(10, 8)]]).toEqual([1, brick(4)]);
    run(w, 3, (t) => [SECOND(t)]);
    expect([w.charges.length, w.tiles[at(10, 8)]]).toEqual([0, FLOOR]);
  });

  it('stays when its owner is dead, who cannot set it off any more, but a shot can', () => {
    const { w, p } = laid(3);
    place(w, 2, 1, 1);
    p.alive = false;
    run(w, 10, (t) => [SECOND(t)]);
    expect(w.charges).toHaveLength(1);
    Object.assign(place(w, 1, 17, 8, LEFT), { weapon: WEAPON.gun });
    expect(of(run(w, 90, (t) => [0, FIRE(t)]), 'blast').map((e) => [e[1], e[3]])).toEqual([['satchel', 0]]);
  });

  it('works in practice too, also after you came back', () => {
    const { w, p } = laid(1);
    p.alive = false;
    p.respawnAt = 0;
    run(w, 2);
    expect(p.alive).toBe(true);
    expect(of(run(w, 3, (t) => [SECOND(t)]), 'blast')).toHaveLength(1);
    expect(p.alive).toBe(true);
  });
});

describe('flashbang', () => {
  const thrown = (online: boolean, x = 22, y = 8) => {
    const w = world(2, { online });
    Object.assign(place(w, 0, 10, 8, RIGHT), { weapon: WEAPON.flashbang, freeLook: true });
    place(w, 1, 28, 1);
    return { w, p: w.players[0], events: run(w, 1, () => [btnTile(at(x, y)) | BTN_FIRE]) };
  };

  it('flies to the crosshair at 12 tiles per second, and goes off half a second after it has landed', () => {
    const { w, p, events } = thrown(true);
    expect(of(events, 'strike').map(([, s]) => [s.kind, s.ex, s.ey])).toEqual([[StrikeKind.Flash, 22, 8]]);
    expect(p.ammo[WEAPON.flashbang]).toBe(1);
    const where = () => strikePosition(w.strikes[0], w.tick, FLASHBANG_SPEED).x;
    run(w, 59);
    expect(where()).toBeCloseTo(21.8);
    run(w, 1);
    expect(where()).toBe(22);
    expect(of(run(w, 29), 'flash')).toHaveLength(0);
    expect(where()).toBe(22);
    expect(of(run(w, 1), 'flash')).toEqual([['flash', 22, 8, 0]]);
    run(w, 60);
    expect([w.strikes.length, w.hazards.length, w.winner]).toEqual([0, 0, null]); // it hurts nobody
  });

  it('is not thrown into a block, where nobody would see it, and then not spent', () => {
    const { w, p } = thrown(true);
    w.tiles[at(15, 3)] = brick(5);
    for (const tile of [at(15, 3), at(0, 0)]) {
      expect(of(run(w, 1, () => [btnTile(tile) | BTN_FIRE]), 'strike')).toHaveLength(0);
      expect(p.ammo[WEAPON.flashbang]).toBe(1);
    }
  });

  it('can be shot down on the way', () => {
    const { w } = thrown(true, 26, 8);
    Object.assign(place(w, 1, 24, 8, LEFT), { weapon: WEAPON.gun });
    const events = run(w, 100, (t) => [0, FIRE(t)]);
    expect(of(events, 'strike-')).toHaveLength(1);
    expect(of(events, 'flash')).toHaveLength(0);
  });

  it('can be shot on the floor as well, until it goes off', () => {
    const { w } = thrown(true, 26, 8);
    run(w, 82);
    Object.assign(place(w, 1, 28, 8, LEFT), { weapon: WEAPON.gun });
    const events = run(w, 100, () => [0, BTN_FIRE]);
    expect(of(events, 'strike-')).toHaveLength(1);
    expect(of(events, 'flash')).toHaveLength(0);
  });

  it('only works online: at one screen you have none, find none and get none back', () => {
    const { w, p, events } = thrown(false);
    expect(of(events, 'strike')).toHaveLength(0);
    expect(of(events, 'sfx')).toEqual([['sfx', 'weaponEmpty', 0]]);
    expect([p.ammo[WEAPON.flashbang], w.rules.start[WEAPON.flashbang]]).toEqual([0, 0]);
    const practice = world(1);
    practice.players[0].alive = false;
    run(practice, 3);
    expect([practice.players[0].alive, practice.players[0].ammo[WEAPON.flashbang]]).toEqual([true, 0]);
  });
});

describe('late screens', () => {
  it('judges a guest by what they saw: clear on their screen means alive', () => {
    const w = world(3);
    place(w, 2, 25, 14);
    place(w, 0, 5, 5);
    run(w, 1, () => [BTN_FIRE]);
    place(w, 0, 20, 2);
    const guest = place(w, 1, 6, 5, DOWN);
    // The guest runs away just in time, but the host only hears about it 8 ticks later.
    const lag = 8;
    const queue: { btn: number; view: number }[] = [];
    for (let t = 0; t < BOMB_FUSE + 20; t++) {
      queue.push({ btn: t >= BOMB_FUSE - 6 ? DOWN : 0, view: w.tick + 1 - lag });
      const mine = t >= lag ? [queue.shift()!] : [];
      stepWorld(w, [[{ btn: 0, view: w.tick + 1 }], mine, [{ btn: 0, view: w.tick + 1 }]]);
    }
    expect(guest.alive).toBe(true);
    expect(guest.y).toBeGreaterThan(5);
  });
});

// --- Teams, Team wipeout and King of the hill ----------------------------------------------------

// Who plays with whom: teams, Team wipeout, and the bots.


const CHOICES = TEAM_COUNTS.filter((teams) => teams > 0);
const alive = (w: World) => w.players.map((p) => p.alive);

/** Every way to put this many players into teams that are not too full. */
function* line(teams: number, players: number, teamOf: number[] = []): Generator<number[]> {
  if (teamOf.length === players) return yield teamOf;
  for (let team = 0; team < teams; team++) {
    if (teamOf.filter((t) => t === team).length < teamSize(teams)) yield* line(teams, players, [...teamOf, team]);
  }
}

describe('who is in which team', () => {
  it('is 2 teams of up to 4 players, or 4 teams of 2, with room for all 8', () => {
    expect(CHOICES.map((teams) => [teams, teamSize(teams)])).toEqual([[2, 4], [4, 2]]);
    for (const teams of CHOICES) {
      expect(teams * teamSize(teams)).toBe(MAX_PLAYERS);
      for (const { colors } of TEAMS.slice(0, teams)) expect(colors.length).toBeGreaterThanOrEqual(teamSize(teams));
    }
  });

  it('deals everybody out evenly, and puts newcomers in the smallest team', () => {
    const seats = (...teams: number[]) => teams.map((team, id) => ({ id, team }));
    const teamsOf = (list: { team: number }[]) => list.map((seat) => seat.team);
    expect(teamsOf(fillTeams(seats(-1, -1, -1, -1, -1), 2))).toEqual([0, 1, 0, 1, 0]);
    expect(teamsOf(fillTeams(seats(-1, -1, -1, -1, -1, -1, -1), 4))).toEqual([0, 1, 2, 3, 0, 1, 2]);
    expect(teamsOf(fillTeams(seats(0, 0, 1, -1, -1), 2))).toEqual([0, 0, 1, 1, 0]);
    expect(teamsOf(fillTeams(seats(1, 1, 1, 1, -1), 2))).toEqual([1, 1, 1, 1, 0]);
    expect(teamsOf(fillTeams(seats(-1, -1), 0))).toEqual([-1, -1]);
    // However it goes, nobody ends up in a team that is full.
    for (const teams of CHOICES) {
      const full = fillTeams(seats(...Array(MAX_PLAYERS).fill(-1)), teams);
      for (let team = 0; team < teams; team++) expect(teamsOf(full).filter((t) => t === team).length).toBeLessThanOrEqual(teamSize(teams));
    }
  });

  it('gives everybody a start and a colour of their own, however the teams are made up', () => {
    for (const teams of CHOICES) {
      for (let players = 1; players <= MAX_PLAYERS; players++) {
        for (const teamOf of line(teams, players)) {
          const starts = lineUp(0, teams, teamOf);
          if (new Set(starts.map(({ x, y }) => at(x, y))).size !== players) throw new Error(`${teams}: ${teamOf} share a start`);
          if (new Set(starts.map(({ color }) => color)).size !== players) throw new Error(`${teams}: ${teamOf} share a colour`);
          if (!starts.every(({ color }, slot) => TEAMS[teamOf[slot]].colors.includes(color))) throw new Error('wrong colour');
        }
      }
    }
  });

  it('starts teammates closer to each other than to their enemies', () => {
    for (const teams of CHOICES) {
      const teamOf = Array.from({ length: MAX_PLAYERS }, (_, i) => i % teams);
      for (const map of MAPS.keys()) {
        const starts = lineUp(map, teams, teamOf);
        const distances = (same: boolean) =>
          starts.flatMap((a, i) => starts.flatMap((b, j) => (i < j && (teamOf[i] === teamOf[j]) === same ? [Math.abs(a.x - b.x) + Math.abs(a.y - b.y)] : [])));
        const average = (list: number[]) => list.reduce((sum, d) => sum + d, 0) / list.length;
        expect(average(distances(true)), `${teams} teams on ${MAPS[map].name}`).toBeLessThan(average(distances(false)) - 1);
      }
    }
  });

  it('clears the right starts: nobody is walled in on any map', () => {
    for (const teams of CHOICES) {
      for (const map of MAPS.keys()) {
        for (const players of [2, 5, 8]) {
          const w = world(players, { map: MAPS[map].name, teams });
          for (const { x, y } of w.players) {
            const free = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([dx, dy]) => w.tiles[at(x + dx, y + dy)] === FLOOR);
            expect(w.tiles[at(x, y)]).toBe(FLOOR);
            expect(free.some(([dx]) => dx) && free.some(([, dy]) => dy), `${MAPS[map].name} ${x},${y}`).toBe(true);
          }
        }
      }
    }
  });
});

describe('a round with teams', () => {
  it('goes on until only one team is left, which then wins', () => {
    const w = world(7, { teams: 4 });
    expect(w.players.map((p) => p.team)).toEqual([0, 1, 2, 3, 0, 1, 2]);
    const die = (slot: number) => (w.players[slot].alive = false);
    for (const slot of [0, 1, 3, 5, 2]) {
      die(slot);
      run(w, 2);
      expect(w.winner).toBeNull();
    }
    die(6);
    const events = run(w, 2);
    expect(of(events, 'end')).toEqual([['end', 0]]);
    expect(w.winner).toBe(0);

    // Two people of the same team can win together.
    const two = world(4, { teams: 2 });
    two.players[0].alive = two.players[2].alive = false;
    run(two, 2);
    expect([two.winner, two.players[1].alive, two.players[3].alive]).toEqual([1, true, true]);
  });

  it('is a draw when the last players of all teams die together', () => {
    const w = world(4, { teams: 2 });
    w.players.forEach((p, i) => place(w, p.slot, 11 + (i % 3), 8 + Math.floor(i / 3)));
    w.strikes.push({ id: 900, kind: 0, sx: 0, sy: 0, ex: 12, ey: 8, owner: 9, t0: 0, t1: 2 });
    run(w, 6);
    expect([alive(w), w.winner]).toEqual([[false, false, false, false], -1]);
  });

  it('is over for good once one team is left: what goes off later does not count', () => {
    const w = world(4, { teams: 2, friendlyFire: true });
    w.players[1].alive = w.players[3].alive = false;
    w.lastDeath = 1000; // some screen is still behind
    place(w, 0, 10, 8);
    place(w, 2, 11, 8);
    w.bombs.push({ id: 900, x: 10, y: 9, range: 3, owner: 0, fuse: 3, hot: false, adrift: false });
    run(w, 10);
    expect([w.bombs.length, w.winner, alive(w)]).toEqual([0, null, [true, false, true, false]]);
  });

  it('waits until all of the last players have seen the final blast', () => {
    const w = world(4, { teams: 2 });
    const [a, b, c, d] = [place(w, 0, 10, 8), place(w, 1, 12, 8), place(w, 2, 3, 3), place(w, 3, 11, 8)];
    w.bombs.push({ id: 900, x: 11, y: 8, range: 3, owner: 9, fuse: 2, hot: false, adrift: false });
    c.alive = false;
    // The host is slot 1 and 3, slot 0 sees everything 10 ticks later.
    for (let t = 0; t < 30; t++) {
      stepWorld(w, w.players.map((p) => [{ btn: 0, view: w.tick + 1 - (p === a ? 10 : 0) }]));
      if (t === 6) expect([a.alive, b.alive, d.alive, w.winner]).toEqual([true, false, false, null]);
    }
    expect([a.alive, w.winner]).toEqual([false, -1]);
  });

  it('brings you back when you practice alone, at the start of your team', () => {
    const w = world(1, { teams: 4 });
    w.players[0].team = 3;
    const home = lineUp(w.map, 4, [3])[0];
    place(w, 0, 10, 8);
    w.bombs.push({ id: 900, x: 10, y: 8, range: 1, owner: 0, fuse: 2, hot: false, adrift: false });
    run(w, 5);
    expect(w.players[0].alive).toBe(false);
    run(w, 100);
    expect(w.players[0]).toMatchObject({ alive: true, x: home.x, y: home.y });
  });
});

describe('friendly fire', () => {
  /** You, a teammate 3 tiles to the right, and behind them an enemy. The other enemy is far away. */
  const scene = (friendlyFire: boolean, weapon: number) => {
    const w = world(4, { teams: 2, friendlyFire, mode: 'Infinite' });
    Object.assign(place(w, 0, 5, 8, RIGHT), { weapon, flame: 9 });
    place(w, 2, 8, 8, LEFT);
    place(w, 1, 12, 8, LEFT);
    place(w, 3, 28, 1);
    return w;
  };

  it('off: bullets, rockets and carpet bombs go past your teammate and reach the enemy', () => {
    for (const weapon of [WEAPON.gun, WEAPON.rocket]) {
      const w = scene(false, weapon);
      const events = run(w, 60, (t) => [FIRE(t)]);
      expect(of(events, 'die').map((e) => e.slice(1, 4))).toEqual([[1, 0, weapon === WEAPON.gun ? 'gun' : 'rocket']]);
    }
    const w = scene(false, WEAPON.carpet);
    const events = run(w, 200, (t) => [FIRE(t)]);
    const bombs = of(events, 'bomb').map(([, , x]) => x);
    expect(bombs.some((x) => x > 8)).toBe(true); // it went on behind the teammate
    expect(Math.max(...bombs)).toBeLessThan(12); // and stopped at the enemy
  });

  it('on: they stop at your teammate, who dies', () => {
    for (const weapon of [WEAPON.gun, WEAPON.rocket]) {
      const w = scene(true, weapon);
      const events = run(w, 60, (t) => [FIRE(t)]);
      const [first] = of(events, 'die');
      expect(first.slice(1, 4)).toEqual([2, 0, weapon === WEAPON.gun ? 'gun' : 'rocket']);
    }
  });

  it('explosions spare your own team only when it is off, and never yourself', () => {
    for (const friendlyFire of [false, true]) {
      const w = scene(friendlyFire, WEAPON.bomb);
      w.bombs.push({ id: 900, x: 9, y: 8, range: 9, owner: 0, fuse: 2, hot: false, adrift: false });
      const events = run(w, 5);
      expect(of(events, 'die').map((e) => e[1])).toEqual(friendlyFire ? [0, 1, 2] : [0, 1]);

      const plane = scene(friendlyFire, WEAPON.bomb);
      place(plane, 0, 9, 7);
      place(plane, 1, 10, 8);
      plane.strikes.push({ id: 900, kind: 0, sx: 0, sy: 0, ex: 9, ey: 8, owner: 1, t0: 0, t1: 2 });
      run(plane, 5);
      // The enemy called it, so it always hits you two. Whoever called it is hit as well.
      expect(alive(plane)).toEqual([false, false, false, true]);
    }
  });

  it('a kamikaze that gets all enemies wins, with or without the teammate', () => {
    for (const friendlyFire of [false, true]) {
      const w = scene(friendlyFire, WEAPON.kamikaze);
      place(w, 3, 5, 1);
      run(w, 5, (t) => [FIRE(t)]);
      expect(alive(w)).toEqual([false, false, !friendlyFire, false]);
      expect(w.winner).toBe(0);
    }
    // One enemy left, and the teammate dead: the enemy wins.
    const w = scene(true, WEAPON.kamikaze);
    run(w, 5, (t) => [FIRE(t)]);
    expect([alive(w), w.winner]).toEqual([[false, false, false, true], 1]);
    // One enemy left, but the teammate too: it goes on.
    const spared = scene(false, WEAPON.kamikaze);
    run(spared, 5, (t) => [FIRE(t)]);
    expect([alive(spared), spared.winner]).toEqual([[false, false, true, true], null]);
  });

  it('the rule itself', () => {
    const players = [{ team: 0 }, { team: 1 }, { team: 0 }];
    const rows = (friendlyFire: boolean) => players.map((_, by) => players.map((_, slot) => canHurt({ players, friendlyFire }, by, slot)));
    expect(rows(false)).toEqual([[true, true, false], [true, true, true], [false, true, true]]);
    expect(rows(true).flat().every(Boolean)).toBe(true);
    expect(canHurt({ players, friendlyFire: false }, -1, 0)).toBe(true); // nobody in particular
  });

  it('changes nothing without teams', () => {
    const w = world(3, { mode: 'Infinite' });
    expect([w.teams, w.players.map((p) => p.team)]).toEqual([0, [0, 1, 2]]);
    Object.assign(place(w, 0, 5, 8, RIGHT), { weapon: WEAPON.gun });
    place(w, 1, 8, 8);
    place(w, 2, 12, 8);
    const events = run(w, 60, (t) => [FIRE(t)]);
    expect(of(events, 'die').map((e) => e[1])).toEqual([1]);
    expect(w.players[0].ammo[WEAPON.gun]).toBe(INFINITE);
    expect(w.players[2].alive).toBe(true);
  });
});

describe('Team wipeout', () => {
  /** Everybody far away from each other, each in a row of their own. */
  const round = (players: number, teams: number) => {
    const w = world(players, { teams, isWipeout: true });
    w.players.forEach((p) => place(w, p.slot, 2 + 3 * p.slot, 2 + 2 * p.slot));
    return w;
  };
  /** Lets somebody die within one tick, by a shot from the right. */
  const shoot = (w: World, slot: number) => {
    const { x, y, team } = w.players[slot];
    const owner = w.players.find((p) => p.team !== team)!.slot;
    w.shots.push({ id: w.nextId++, kind: ShotKind.Bullet, x: x + 0.4, y, dir: LEFT, owner, hp: 1, clear: true, wait: 0, hit: [] });
    const died = of(run(w, 1), 'die').map((e) => e[1]);
    expect(died).toEqual([slot]);
  };

  it.each([[2, 4, 5], [4, 8, 5], [2, 5, 7.5], [2, 8, 10]])('%i teams with %i players: you are back after %f seconds', (teams, players, seconds) => {
    const w = round(players, teams);
    shoot(w, 0);
    expect(alive(w)[0]).toBe(false);
    expect(isAwaited(w, 0)).toBe(true);
    const events = run(w, seconds * TPS - 1);
    expect(of(events, 'spawn')).toEqual([]);
    expect(of(run(w, 1), 'spawn').map((e) => e[1])).toEqual([0]);
    expect(alive(w)).toEqual(Array(players).fill(true));
    expect(w.winner).toBeNull();
  });

  it('is only like that in Team wipeout', () => {
    const w = world(4, { teams: 2 });
    w.players.forEach((p) => place(w, p.slot, 2 + 3 * p.slot, 2 + 2 * p.slot));
    shoot(w, 0);
    run(w, 15 * TPS);
    expect(alive(w)).toEqual([false, true, true, true]);
    expect(isAwaited(w, 0)).toBe(false);
  });

  it('a team is out when all of them are dead at once, and the last team wins', () => {
    const w = round(4, 2);
    shoot(w, 0);
    run(w, 4 * TPS);
    shoot(w, 2);
    expect(w.winner).toBe(1);
    // It is over, so nobody comes back, however long it takes.
    run(w, 20 * TPS);
    expect(alive(w)).toEqual([false, true, false, true]);
    expect(isAwaited(w, 0)).toBe(false);
  });

  it('with four teams the others go on without the one that is out', () => {
    const w = round(8, 4);
    shoot(w, 1);
    shoot(w, 5);
    expect(w.winner).toBeNull();
    expect([isAwaited(w, 1), isAwaited(w, 0)]).toEqual([false, true]);
    run(w, 12 * TPS);
    expect(alive(w)).toEqual([true, false, true, true, true, false, true, true]);
    shoot(w, 0);
    shoot(w, 2);
    run(w, 5 * TPS + SAFE_TICKS);
    expect(alive(w)).toEqual([true, false, true, true, true, false, true, true]);
    for (const slot of [0, 2]) place(w, slot, 2 + 3 * slot, 2 + 2 * slot); // away from their teammates
    for (const slot of [0, 4, 2, 6]) shoot(w, slot);
    expect(w.winner).toBe(3);
  });

  it('they are only as far apart as a team of two allows: one after the other can go on forever', () => {
    const w = round(4, 2);
    for (let n = 0; n < 6; n++) {
      const slot = n % 2 ? 2 : 0;
      place(w, 0, 3, 3);
      place(w, 2, 3, 9);
      w.players[slot].safeUntil = 0;
      shoot(w, slot);
      run(w, 6 * TPS);
      expect(alive(w)).toEqual([true, true, true, true]);
    }
    expect(w.winner).toBeNull();
  });

  it('they come back with what everybody has at the start, and what they had stays where they died', () => {
    const w = round(4, 2);
    const p = w.players[0];
    Object.assign(p, { flame: 9, broken: 12 });
    p.ammo[WEAPON.gun] = 7;
    p.ammo[WEAPON.rocket] = 30;
    shoot(w, 0);
    expect(w.items.map(({ kind, n }) => [kind, n])).toEqual(expect.arrayContaining([[WEAPON.gun, 7], [WEAPON.rocket, 30]]));
    run(w, 5 * TPS);
    const { start } = MODES[0].rules;
    expect([p.alive, p.flame, p.ammo[WEAPON.gun], p.ammo[WEAPON.rocket], p.weapon]).toEqual([true, 1, start[WEAPON.gun], start[WEAPON.rocket], WEAPON.bomb]);
  });

  it('on top of a teammate, and if there are several, of the one who is furthest from the others', () => {
    for (const map of MAPS.map(({ name }) => name)) {
      for (const teams of CHOICES) {
        const w = world(8, { map, teams, isWipeout: true });
        place(w, 0, 14, 9);
        w.tiles[at(14, 9)] = FLOOR;
        const friends = w.players.filter((p) => p.team === 0 && p.slot !== 0);
        const enemy = w.players.find((p) => p.team !== 0)!;
        // Every other time the first of them has all the enemies around, and so the last one is the best choice.
        for (const p of w.players) if (p.team !== 0) place(w, p.slot, friends[0].x, friends[0].y);
        shoot(w, 0);
        const events = run(w, teamSize(teams) * 2.5 * TPS);
        const [[, slot, x, y]] = of(events, 'spawn');
        const far = (p: { x: number; y: number }) => Math.hypot(p.x - enemy.x, p.y - enemy.y);
        const best = Math.max(...friends.map(far));
        expect([slot, w.tiles[at(x, y)]], map).toEqual([0, FLOOR]);
        expect(friends.filter((p) => p.x === x && p.y === y).map(far), map).toEqual([best]);
      }
    }
  });

  it('wherever that teammate is: between two tiles, on a bomb, or inside a block', () => {
    const back = (prepare: (w: World) => void) => {
      const w = round(4, 2);
      shoot(w, 0);
      run(w, 5 * TPS - 1);
      prepare(w);
      const tiles = [...w.tiles];
      const bombs = w.bombs.length;
      const [[, slot, x, y]] = of(run(w, 1), 'spawn');
      expect([slot, w.bombs.length, w.tiles]).toEqual([0, bombs, Uint8Array.from(tiles)]); // nothing is cleared away for them
      return [x, y];
    };
    const friend = 2;
    expect(back((w) => Object.assign(w.players[friend], { x: 12.4, y: 9, tx: 13, ty: 9, moving: true }))).toEqual([12, 9]);
    expect(back((w) => {
      place(w, friend, 12, 9);
      w.bombs.push({ id: w.nextId++, x: 12, y: 9, range: 1, owner: friend, fuse: 9999, hot: false, adrift: false });
    })).toEqual([12, 9]);
    const [x, y] = back((w) => {
      place(w, friend, 12, 9);
      w.tiles[at(12, 9)] = brick(5);
    });
    expect(Math.abs(x - 12) + Math.abs(y - 9)).toBe(1);
  });

  it('nothing hurts them for 2 seconds, but their own kamikaze', () => {
    const start = () => {
      const w = round(4, 2);
      shoot(w, 0);
      run(w, 5 * TPS);
      place(w, 0, 20, 9);
      return w;
    };
    const bullet = (w: World, tick: number) => {
      run(w, tick);
      w.shots.push({ id: w.nextId++, kind: ShotKind.Bullet, x: 20.4, y: 9, dir: LEFT, owner: 1, hp: 1, clear: true, wait: 0, hit: [] });
      return of(run(w, 2), 'die').length;
    };
    expect(bullet(start(), 1)).toBe(0);
    expect(bullet(start(), SAFE_TICKS - 6)).toBe(0);
    expect(bullet(start(), SAFE_TICKS + 2)).toBe(1);

    const w = start();
    w.bombs.push({ id: w.nextId++, x: 21, y: 9, range: 3, owner: 1, fuse: 20, hot: false, adrift: false });
    expect(of(run(w, 60), 'die')).toEqual([]);

    const k = start();
    Object.assign(k.players[0], { weapon: WEAPON.kamikaze });
    expect(of(run(k, 60, (t) => [FIRE(t)]), 'die').map((e) => [e[1], e[3]])).toEqual([[0, 'kamikaze']]);
  });

  it('whoever leaves does not come back, and does not keep the team in the game', () => {
    const w = round(4, 2);
    removePlayer(w, 0);
    run(w, 12 * TPS);
    expect([alive(w), w.winner]).toEqual([[false, true, true, true], null]);
    shoot(w, 2);
    expect(w.winner).toBe(1);

    // Also somebody who leaves while they wait.
    const v = round(4, 2);
    shoot(v, 0);
    removePlayer(v, 0);
    run(v, 12 * TPS);
    expect(alive(v)).toEqual([false, true, true, true]);
  });

  it('another loadout from the buy menu counts when they are back', () => {
    const seats = Array.from({ length: 4 }, (_, i) => ({ name: `P${i}`, team: i % 2, order: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] }));
    const w = createWorld(mapIndex('Empty Box'), MODES[0].rules, seats, 1, { teams: 2, isWipeout: true, online: true, slots: 3 });
    w.players.forEach((p) => place(w, p.slot, 2 + 3 * p.slot, 2 + 2 * p.slot));
    run(w, 15 * TPS); // the buy time is over
    shoot(w, 0);
    changeLoadout(w, 0, [0, 11, 8, 1, 2, 3, 4, 5, 6, 7, 9, 10, 12]);
    changeLoadout(w, 2, [0, 11, 8, 1, 2, 3, 4, 5, 6, 7, 9, 10, 12]);
    run(w, 5 * TPS);
    expect(w.players[0].loadout).toEqual([0, 11, 8]);
    expect(w.players[2].loadout).toEqual([0, 1, 2]);
  });
});

describe('King of the hill', () => {
  const GOAL = 3 * TPS;
  const BACK = 2 * TPS;
  const game = (players = 4, map = 'Crossing', options = {}) => world(players, { map, teams: 2, hill: { goal: GOAL, back: BACK }, ...options });
  const middle = (map: number) => {
    const { left, top, right, bottom } = MAPS[map].hill!;
    return { x: Math.floor((left + right) / 2), y: Math.floor((top + bottom) / 2) };
  };
  const onHill = (w: World, slot: number, dx = 0) => {
    const { x, y } = middle(w.map);
    return place(w, slot, x + dx, y);
  };

  describe.each(HILL_MAPS.map((map) => [MAPS[map].name, map] as const))('%s', (_, map) => {
    const starts = spawnsFor(map, 2);
    const tiles = buildTiles(map, starts, () => 0.5);
    const index = ({ x, y }: { x: number; y: number }) => at(x, y);
    const { left, top, right, bottom } = MAPS[map].hill!;
    /** How many steps it is to every tile on the road, without breaking anything. */
    const walk = (from: number) => {
      const steps = new Map([[from, 0]]);
      for (const [i, n] of steps) for (const j of [i - 1, i + 1, i - 30, i + 30]) if (tiles[j] === FLOOR && !steps.has(j)) steps.set(j, n + 1);
      return steps;
    };

    it('has roads everywhere, and nobody has to break anything', () => {
      const roads = [...tiles.keys()].filter((i) => tiles[i] === FLOOR);
      expect(walk(index(starts[0])).size).toBe(roads.length);
      expect(roads.length).toBeGreaterThan(200);
      expect([...tiles].filter(isBrick).length).toBeGreaterThan(50); // there is something to find too
      // Two people fit next to each other on every road, so that one bomb does not close it.
      const isWide = (i: number) => [0, -1, -30, -31].some((from) => [0, 1, 30, 31].every((n) => tiles[i + from + n] === FLOOR));
      expect(roads.filter((i) => !isWide(i)).map((i) => [i % 30, Math.floor(i / 30)])).toEqual([]);
    });

    it('has a hill that is free, not too small, and as far away for both teams', () => {
      const hill = [...tiles.keys()].filter((i) => isInside(MAPS[map].hill!, { x: i % 30, y: Math.floor(i / 30) }));
      expect(hill.length).toBe((right - left + 1) * (bottom - top + 1));
      expect(hill.every((i) => tiles[i] === FLOOR)).toBe(true);
      expect(hill.length).toBeGreaterThanOrEqual(24);
      expect([left + right, top + bottom]).toEqual([29, 17]);
      const far = (team: number) =>
        lineUp(map, 2, [team, team, team, team]).map((start) => {
          const steps = walk(index(start));
          return Math.min(...hill.map((i) => steps.get(i) ?? Infinity));
        });
      expect(far(0)).toEqual(far(1));
      expect(Math.min(...far(0))).toBeGreaterThan(6);
      expect(Math.max(...far(0))).toBeLessThan(16);
      expect(new Set(starts.map(index)).size).toBe(8);
      expect(starts.every((start) => tiles[index(start)] === FLOOR && !isInside(MAPS[map].hill!, start))).toBe(true);
    });

    it('is as far away for four teams, and for everybody on their own', () => {
      const hill = [...tiles.keys()].filter((i) => isInside(MAPS[map].hill!, { x: i % 30, y: Math.floor(i / 30) }));
      const all = spawnsFor(map);
      const board = buildTiles(map, all, () => 0.5);
      expect(new Set(all.map(index)).size).toBe(8);
      const walked = all.map((start) => walk(index(start)));
      const far = walked.map((steps) => Math.min(...hill.map((i) => steps.get(i) ?? Infinity)));
      // The first four have a corner each, and exactly the same way. Then comes a second one in every corner.
      expect(new Set(far.slice(0, 4)).size).toBe(1);
      expect(new Set(far.slice(4)).size).toBe(1);
      expect(Math.abs(far[0] - far[4])).toBeLessThanOrEqual(1);
      expect(far[0]).toBeGreaterThan(9);
      expect(new Set(all.slice(0, 4).map(({ x, y }) => `${x < 15} ${y < 9}`)).size).toBe(4);
      // Nobody has to break anything there, and nobody starts right next to somebody else.
      for (const { x, y } of all) for (const i of [at(x, y), at(x - 1, y), at(x + 1, y), at(x, y - 1), at(x, y + 1)]) expect(isBrick(tiles[i]), `${x} ${y}`).toBe(false);
      expect(board).toEqual(tiles);
      const apart = (a: number, b: number) => walked[a].get(index(all[b]))!;
      for (let a = 0; a < 8; a++) for (let b = 0; b < a; b++) expect(apart(a, b)).toBeGreaterThanOrEqual(5);
      // Teammates are closer to each other than to anybody else.
      const four = lineUp(map, 4, [0, 1, 2, 3, 0, 1, 2, 3]).map((start) => all.findIndex((other) => index(other) === index(start)));
      expect(new Set(four).size).toBe(8);
      for (let slot = 0; slot < 8; slot++) {
        const mate = apart(four[slot], four[(slot + 4) % 8]);
        const others = four.filter((_, other) => other % 4 !== slot % 4).map((other) => apart(four[slot], other));
        expect(Math.min(...others)).toBeGreaterThanOrEqual(map === HILL_MAPS[0] ? mate + 2 : 7);
        expect(all[four[slot]].x < 15).toBe(all[four[(slot + 4) % 8]].x < 15);
        expect(all[four[slot]].y < 9).toBe(all[four[(slot + 4) % 8]].y < 9);
      }
    });

    it('can be left in more than one way', () => {
      const edge = [...walk(index(middle(map)))].filter(([i]) => !isInside(MAPS[map].hill!, { x: i % 30, y: Math.floor(i / 30) })).filter(([i]) => [i - 1, i + 1, i - 30, i + 30].some((j) => isInside(MAPS[map].hill!, { x: j % 30, y: Math.floor(j / 30) })));
      expect(edge.length).toBeGreaterThanOrEqual(8);
      expect(new Set(edge.map(([i]) => (i % 30 < left ? 'left' : i % 30 > right ? 'right' : i / 30 < top ? 'top' : 'bottom'))).size).toBeGreaterThanOrEqual(2);
    });
  });

  it('has maps of its own, and the other games keep theirs', () => {
    expect(HILL_MAPS.length).toBe(6);
    for (const [mode, { rules }] of MODES.entries()) {
      expect(mapsFor(mode, rules, true)).toEqual(HILL_MAPS);
      expect(mapsFor(mode, rules).some((map) => HILL_MAPS.includes(map))).toBe(false);
    }
    expect(mapsFor(0, MODES[0].rules).length).toBe(14);
  });

  it('counts only for a team that is there alone, and keeps what it has', () => {
    const w = game();
    const held = () => w.hill!.held;
    expect(w.players.map((p) => p.team)).toEqual([0, 1, 0, 1]);
    expect(of(run(w, 10), 'hill')).toEqual([]);
    onHill(w, 0);
    expect(of(run(w, 60), 'hill')).toEqual([['hill', [0], [1, 0]]]);
    expect(held()).toEqual([60, 0]);
    onHill(w, 2, 1); // two of them are not faster
    expect(of(run(w, 30), 'hill')).toEqual([]);
    expect(held()).toEqual([90, 0]);
    onHill(w, 1, -1); // now somebody from the other team too
    expect(of(run(w, 30), 'hill')).toEqual([['hill', [0, 1], [90, 0]]]);
    place(w, 0, 1, 8);
    place(w, 2, 1, 9);
    expect(of(run(w, 45), 'hill')).toEqual([['hill', [1], [90, 1]]]);
    expect(held()).toEqual([90, 45]);
    place(w, 1, 28, 8);
    expect(of(run(w, 100), 'hill')).toEqual([['hill', [], [90, 45]]]);
    expect(held()).toEqual([90, 45]);
    expect(w.winner).toBe(null);
  });

  it('is won by whoever has been there for long enough, all in all', () => {
    const w = game();
    onHill(w, 1);
    run(w, GOAL - 20);
    place(w, 1, 28, 8);
    onHill(w, 0);
    run(w, 100);
    place(w, 0, 1, 8);
    expect(w.winner).toBe(null);
    onHill(w, 3);
    const events = run(w, 30);
    expect([w.winner, w.hill!.held]).toEqual([1, [100, GOAL]]);
    expect(of(events, 'end')).toEqual([['end', 1]]);
    run(w, 100);
    expect(w.hill!.held).toEqual([100, GOAL]); // that is where it stops
  });

  it('brings everybody back to where they have started, also when a whole team is dead', () => {
    const w = game();
    const from = w.players.map(({ x, y }) => [x, y]);
    w.friendlyFire = true;
    const die = (slot: number) => {
      const p = place(w, slot, 14, 3);
      w.shots.push({ id: w.nextId++, kind: ShotKind.Bullet, x: p.x - 1, y: p.y, dir: RIGHT, owner: slot - 1, hp: 1, clear: true, wait: 0, hit: [] });
      return run(w, 6);
    };
    expect(of(die(1), 'die').length).toBe(1);
    expect(of(die(3), 'die').length).toBe(1);
    expect([alive(w), w.winner]).toEqual([[true, false, true, false], null]); // nobody of the second team is left, and it goes on
    run(w, BACK - 14);
    expect(alive(w)).toEqual([true, false, true, false]);
    const back = of(run(w, 20), 'spawn');
    expect(back.map(([, slot, x, y]) => [slot, x, y])).toEqual([[1, ...from[1]], [3, ...from[3]]]);
    expect(alive(w)).toEqual([true, true, true, true]);
    // Like in Team wipeout they start over, and nothing can hurt them for a moment.
    expect(w.players[1].ammo[WEAPON.gun]).toBe(MODES[0].rules.start[WEAPON.gun]);
    expect(w.players[1].safeUntil - w.tick).toBeGreaterThan(SAFE_TICKS - 20);
    // What they had lies where they have died.
    expect(w.items.length).toBeGreaterThan(0);
  });

  it('does not count for somebody who is dead, and nobody comes back after the end', () => {
    const w = game();
    onHill(w, 0);
    run(w, 10);
    w.players[0].alive = false;
    w.players[0].respawnAt = w.tick + 500;
    run(w, 50);
    expect(w.hill!.held).toEqual([10, 0]);
    expect(w.hill!.there).toEqual([]);
    onHill(w, 1);
    run(w, GOAL + 600);
    expect([w.winner, w.players[0].alive]).toEqual([1, false]);
  });

  it('is over when a whole team has left', () => {
    const w = game();
    removePlayer(w, 1);
    run(w, 5);
    expect(w.winner).toBe(null);
    removePlayer(w, 3);
    run(w, 5);
    expect(w.winner).toBe(0);
  });

  it('without teams everybody has a timer of their own', () => {
    const w = game(8, 'Fort', { teams: 0 });
    expect(w.players.map((p) => p.team)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(w.hill!.held).toEqual(Array(8).fill(0));
    const from = w.players.map(({ x, y }) => [x, y]);
    expect(from).toEqual(spawnsFor(w.map).map(({ x, y }) => [x, y]));
    onHill(w, 6);
    expect(of(run(w, 60), 'hill')).toEqual([['hill', [6], [0, 0, 0, 0, 0, 0, 1, 0]]]);
    // Two of them: nobody's timer runs, not even if they started next to each other.
    onHill(w, 2, 1);
    expect(of(run(w, 60), 'hill')).toEqual([['hill', [2, 6], [0, 0, 0, 0, 0, 0, 60, 0]]]);
    // Whoever has died comes back where they have started, and it goes on with those who are left.
    w.shots.push({ id: w.nextId++, kind: ShotKind.Bullet, x: w.players[6].x - 1, y: w.players[6].y, dir: RIGHT, owner: 1, hp: 1, clear: true, wait: 0, hit: [] });
    const events = run(w, 10);
    expect(of(events, 'die').map((e) => e.slice(1, 3))).toEqual([[6, 1]]);
    const back = of(run(w, BACK), 'spawn');
    expect(back.map(([, slot, x, y]) => [slot, x, y])).toEqual([[6, ...from[6]]]);
    run(w, GOAL);
    expect([w.winner, w.hill!.held[2], w.hill!.held[6]]).toEqual([2, GOAL, 60]);
  });

  it('with four teams the last one that is left wins too', () => {
    const w = game(8, 'Twister', { teams: 4 });
    expect(w.players.map((p) => p.team)).toEqual([0, 1, 2, 3, 0, 1, 2, 3]);
    expect(w.hill!.held).toEqual([0, 0, 0, 0]);
    onHill(w, 3);
    onHill(w, 7, 1);
    run(w, 60);
    expect(w.hill!.held).toEqual([0, 0, 0, 60]);
    onHill(w, 0, -1);
    onHill(w, 1, 2);
    run(w, 30);
    expect(w.hill!.there).toEqual([0, 1, 3]);
    for (const slot of [0, 1, 2, 4, 5]) removePlayer(w, slot);
    run(w, 5);
    expect(w.winner).toBe(null); // one of the third team is still there
    removePlayer(w, 6);
    run(w, 5);
    expect(w.winner).toBe(3);
  });

  it('without teams it is over when only one is left', () => {
    const w = game(3, 'Canyon', { teams: 0 });
    removePlayer(w, 0);
    run(w, 5);
    expect(w.winner).toBe(null);
    removePlayer(w, 2);
    run(w, 5);
    expect(w.winner).toBe(1);
  });

  it.each([[0, 'Roundabout'], [4, 'Twister']] as const)('bots play it with %i teams too', (teams, map) => {
    const goal = 12 * TPS;
    const seats = Array.from({ length: 8 }, (_, i) => ({ name: `B${i}`, team: teams ? i % teams : i, order: BOT_ORDER, freeLook: true }));
    const w = createWorld(mapIndex(map), MODES[0].rules, seats, 3, { teams, hill: { goal, back: 5 * TPS } });
    const bots = w.players.map((_, slot) => new Bot(slot, 1, 3));
    let kills = 0;
    while (w.winner === null && w.tick < 10 * 60 * TPS) kills += of(stepWorld(w, bots.map((bot) => [{ btn: bot.think(w), view: w.tick + 1 }])), 'die').length;
    console.log(`${map}, ${teams} teams: ${Math.round(w.tick / TPS)} seconds until 12 are full, ${kills} kills, on the hill ${w.hill!.held.map((ticks) => Math.round(ticks / TPS))}`);
    expect(w.winner).not.toBe(null);
    expect(w.hill!.held.filter((ticks) => ticks > 0).length).toBeGreaterThan(2);
    expect(kills).toBeGreaterThan(8);
  });

  it('can be tried out alone', () => {
    const w = game(1);
    run(w, 100);
    expect(w.winner).toBe(null);
    onHill(w, 0);
    run(w, GOAL + 5);
    expect(w.winner).toBe(0);
  });

  it.each(HILL_MAPS.map((map) => MAPS[map].name))('bots go there, fight for it, and one team wins: %s', (map) => {
    const seconds: number[] = [];
    let kills = 0;
    let both = 0;
    const wins = [0, 0];
    for (let seed = 1; seed <= 2; seed++) {
      const goal = 40 * TPS;
      const seats = Array.from({ length: 6 }, (_, i) => ({ name: `B${i}`, team: i % 2, order: BOT_ORDER, freeLook: true }));
      const w = createWorld(MAPS.findIndex(({ name }) => name === map), MODES[0].rules, seats, seed, { teams: 2, hill: { goal, back: 5 * TPS } });
      const bots = w.players.map((_, slot) => new Bot(slot, slot % 3, seed));
      while (w.winner === null && w.tick < 8 * 60 * TPS) {
        const events = stepWorld(w, bots.map((bot) => [{ btn: bot.think(w), view: w.tick + 1 }]));
        kills += of(events, 'die').length;
        both += Number(w.hill!.there.length > 1);
      }
      seconds.push(Math.round(w.tick / TPS));
      if (w.winner !== null) wins[w.winner]++;
    }
    console.log(`${map}: ${seconds.join(', ')} seconds until 40 are full, ${kills} kills, both there for ${Math.round(both / TPS)} s, wins ${wins}`);
    expect(wins[0] + wins[1]).toBe(2);
    expect(Math.max(...seconds)).toBeLessThan(5 * 60);
    expect(kills).toBeGreaterThan(4);
  });
});

describe('the wheel for auto clickers', () => {
  /** Two or more in an empty box, the first one in the middle and caught. The wheel has just stopped. */
  const caught = (kind: number, players = 2, options: Parameters<typeof world>[1] = {}) => {
    const w = world(players, options);
    const p = place(w, 0, 14, 8, RIGHT);
    expect(punish(w, 0, kind)).toEqual([['fate', 0, kind]]);
    run(w, WHEEL_TICKS);
    expect([p.fate!.spin, p.fate!.left, p.alive]).toEqual([0, FATES[kind].ticks, true]);
    return { w, p };
  };

  it('stands still for them until it has stopped, and nothing they do counts', () => {
    for (const freeLook of [false, true]) {
      const w = world(2);
      const p = place(w, 0, 14, 8, RIGHT);
      p.freeLook = freeLook;
      p.weapon = WEAPON.gun;
      p.cool = 5; // they have clicked again, and would fire in a moment
      p.wish = 9;
      punish(w, 0, FATE.jammed);
      const { ammo, loadout, weapon } = structuredClone(p);
      const events = run(w, WHEEL_TICKS, () => [LEFT | BTN_FIRE | BTN_SECOND | BTN_NEXT | BTN_TAKE]);
      expect(events).toEqual([]);
      expect([p.x, p.y, p.dir, p.weapon, p.ammo, p.loadout]).toEqual([14, 8, RIGHT, weapon, ammo, loadout]);
    }
  });

  it('is only for somebody who is there, once at a time, and not before the start or after the end', () => {
    const w = world(3);
    w.tick = -20;
    expect(punish(w, 0)).toEqual([]);
    w.tick = 10;
    w.players[1].alive = false;
    expect([punish(w, 1), punish(w, 7), punish(w, -1)]).toEqual([[], [], []]);
    expect(punish(w, 0)).toHaveLength(1);
    expect(punish(w, 0)).toEqual([]);
    expect(punish(w, 2)).toHaveLength(1); // somebody else has a wheel of their own
    const over = world(2);
    over.winner = 1;
    expect(punish(over, 0)).toEqual([]);
  });

  it('brings everything about as often, but no empty pockets for somebody who has nothing', () => {
    const count = (mode: string) => {
      const seen = FATES.map(() => 0);
      const w = world(2, { mode });
      for (let n = 0; n < 1600; n++) {
        w.players[0].fate = null;
        const [[, , kind]] = of(punish(w, 0), 'fate');
        seen[kind]++;
      }
      return seen;
    };
    for (const n of count('Normal')) expect(Math.abs(n - 200)).toBeLessThan(60);
    const poor = count('Hard');
    expect(poor[FATE.pockets]).toBe(0);
    expect(Math.min(...poor.slice(0, FATE.pockets))).toBeGreaterThan(160);
  });

  it('has a picture that turns fast at first, and stops with the right one at the top', () => {
    for (const kind of FATES.keys()) {
      const turns = Array.from({ length: WHEEL_TICKS + 1 }, (_, gone) => turnOf({ kind, spin: WHEEL_TICKS - gone }));
      expect(turns[0]).toBe(0);
      const steps = turns.slice(1).map((turn, i) => turn - turns[i]);
      expect(Math.min(...steps)).toBeGreaterThanOrEqual(0);
      expect(steps[0]).toBeGreaterThan(0.05);
      expect(steps.at(-1)).toBe(0);
      // Whatever is at the top: so far from the first line, in fields, against the way it turns.
      const atTop = (((-turns.at(-1)! * FATES.length) % FATES.length) + FATES.length) % FATES.length;
      expect(Math.floor(atTop)).toBe(kind);
      expect(Math.min(atTop % 1, 1 - (atTop % 1))).toBeGreaterThan(0.1); // and never right on a line
    }
  });

  it('frozen: they cannot do anything for 2.5 more seconds', () => {
    const { w, p } = caught(FATE.frozen);
    const go = () => [LEFT | BTN_FIRE];
    expect(run(w, 2.5 * TPS, go)).toEqual([]);
    expect([p.x, p.fate]).toEqual([14, null]);
    run(w, 20, go);
    expect(p.x).toBeLessThan(13);
  });

  it('bomb cage: bombs all around them, which only hurt them', () => {
    const { w, p } = caught(FATE.cage, 4, { teams: 2 });
    place(w, 1, 16, 8);
    place(w, 2, 15, 8); // from their own team
    place(w, 3, 14, 10);
    const bombs = of(run(w, 1), 'bomb');
    expect(bombs.map(([, , x, y]) => `${x} ${y}`).sort()).toEqual([13, 14, 15].flatMap((x) => [7, 8, 9].map((y) => `${x} ${y}`)).sort());
    expect(new Set(bombs.map((e) => e[4]))).toEqual(new Set([punisherOf(0)]));
    const waiting = run(w, CAGE_FUSE - 1, () => [LEFT | BTN_FIRE]);
    expect([p.x, p.y, of(waiting, 'die')]).toEqual([14, 8, []]);
    const events = run(w, 10);
    expect(of(events, 'die').map((e) => e.slice(1, 4))).toEqual([[0, punisherOf(0), 'bomb']]);
    expect(of(events, 'blast')).toHaveLength(9);
    expect(alive(w)).toEqual([false, true, true, true]);
    expect(w.winner).toBe(null);
  });

  it('bomb cage: works in a corner as well, and never makes them win', () => {
    const { w } = caught(FATE.cage);
    place(w, 0, 1, 1);
    place(w, 1, 2, 1); // right next to them
    w.tiles[at(1, 2)] = WALL;
    w.tiles[at(2, 2)] = brick(5);
    w.tiles[at(2, 1)] = brick(5);
    const events = run(w, CAGE_FUSE + 10);
    expect(of(events, 'bomb')).toHaveLength(1);
    expect(of(events, 'die').map((e) => e[1])).toEqual([0]);
    expect(w.winner).toBe(1);
  });

  it('bomb cage: nobody has won if it gets them together with the last other one', () => {
    const w = world(2);
    for (const [slot, other] of [[0, 1], [1, 0]]) {
      place(w, slot, 5 + 10 * slot, 8);
      punish(w, slot, FATE.cage);
      expect(other).toBe(1 - slot);
    }
    run(w, WHEEL_TICKS + CAGE_FUSE + 10);
    expect([alive(w), w.winner]).toEqual([[false, false], -1]);
  });

  it('airstrike: five planes, one after the other, for wherever they are', () => {
    const { w } = caught(FATE.strike);
    const [first] = of(run(w, 1), 'strike');
    expect([first[1].kind, first[1].ex, first[1].ey, first[1].owner]).toEqual([StrikeKind.Plane, 14, 8, punisherOf(0)]);
    expect((first[1].t1 - first[1].t0) / TPS).toBeCloseTo(0.9, 1);
    run(w, TPS);
    expect([alive(w), w.winner]).toEqual([[false, true], 1]); // they did not run

    // Up and down along the board, and nobody else who stands there is hurt.
    const lucky = caught(FATE.strike, 3);
    place(lucky.w, 1, 14, 8);
    place(lucky.w, 2, 20, 8);
    let dir: 3 | 4 = RIGHT;
    const events = run(lucky.w, 6.5 * TPS, () => {
      if (lucky.p.x > 27) dir = LEFT;
      if (lucky.p.x < 2) dir = RIGHT;
      return [dir];
    });
    expect(of(events, 'strike')).toHaveLength(5);
    expect(of(events, 'blast')).toHaveLength(5);
    expect(alive(lucky.w)).toEqual([true, true, true]);
    expect(lucky.p.fate).toBe(null);
  });

  it('mixed-up keys: they go the other way, but look where they want', () => {
    for (const [dir, x, y] of [[LEFT, 1, 0], [RIGHT, -1, 0], [UP, 0, 1], [DOWN, 0, -1]] as const) {
      const { w, p } = caught(FATE.mixed);
      p.freeLook = true;
      run(w, 24, () => [dir | btnLook(UP)]);
      expect([Math.sign(Math.round(p.x) - 14), Math.sign(Math.round(p.y) - 8), p.dir]).toEqual([x, y, UP]);
    }
    // With only a few keys, walking turns them too. And after 8 seconds it is over.
    const { w, p } = caught(FATE.mixed);
    run(w, 20, () => [LEFT]);
    expect([p.x > 14, p.dir]).toEqual([true, RIGHT]);
    run(w, 8 * TPS - 20);
    expect(p.fate).toBe(null);
    place(w, 0, 14, 8);
    run(w, 20, () => [LEFT]);
    expect([p.x < 14, p.dir]).toEqual([true, LEFT]);
  });

  it('snail: a quarter of the usual speed', () => {
    const far = (kind?: number) => {
      const { w, p } = kind === undefined ? { w: world(2), p: null } : caught(kind);
      const walker = p ?? w.players[0];
      place(w, 0, 3, 8, RIGHT);
      run(w, 2 * TPS, () => [RIGHT]);
      return walker.x - 3;
    };
    expect(far(FATE.snail) / far()).toBeCloseTo(SNAIL_PACE, 1);
  });

  it('jammed: they can walk, but nothing fires for 8 seconds', () => {
    const { w, p } = caught(FATE.jammed);
    p.weapon = WEAPON.gun;
    const events = run(w, 8 * TPS, (t) => [(t % 20 < 10 ? LEFT : RIGHT) | (t % 10 === 0 ? BTN_FIRE | BTN_SECOND : 0)]);
    expect([...of(events, 'shot'), ...of(events, 'sfx')]).toEqual([]);
    expect(p.fate).toBe(null);
    expect(of(run(w, 2, () => [BTN_FIRE]), 'shot')).toHaveLength(1);
  });

  it('hiccups: a bomb every second, that only they have to be afraid of', () => {
    const { w, p } = caught(FATE.hiccups);
    place(w, 0, 4, 3, RIGHT);
    place(w, 1, 5, 3);
    p.ammo[WEAPON.bomb] = 1; // more than they could put down themselves
    // Around the board, so that they never come back to one of them in time.
    let dir: 1 | 2 | 3 | 4 = RIGHT;
    const events = run(w, 10 * TPS, () => {
      if (p.x >= 25 && p.y <= 3) dir = DOWN;
      else if (p.x >= 25 && p.y >= 14) dir = LEFT;
      else if (p.x <= 4 && p.y >= 14) dir = UP;
      else if (p.x <= 4 && p.y <= 3) dir = RIGHT;
      return [dir];
    });
    expect(p.alive).toBe(true);
    expect(of(events, 'bomb')).toHaveLength(6);
    expect(new Set(of(events, 'bomb').map((e) => e[4]))).toEqual(new Set([punisherOf(0)]));
    expect(w.players[1].alive).toBe(true);
    // Whoever stands still does not survive it.
    const lazy = caught(FATE.hiccups);
    run(lazy.w, BOMB_FUSE + 10);
    expect([alive(lazy.w), lazy.w.winner]).toEqual([[false, true], 1]);
  });

  it('empty pockets: everything they have found or had flies away, and others can pick it up', () => {
    const w = world(2);
    const p = place(w, 0, 14, 8, RIGHT);
    p.flame += 3;
    p.ammo[WEAPON.bomb] += 2;
    const had = structuredClone(p);
    punish(w, 0, FATE.pockets);
    run(w, WHEEL_TICKS);
    const events = run(w, 1);
    const lost = new Map(of(events, 'item').map(([, , , kind, n]) => [kind, n]));
    expect(lost.get(ITEM_FLAME)).toBe(3);
    expect(lost.get(WEAPON.bomb)).toBe(2);
    for (const weapon of had.loadout) if (weapon) expect(lost.get(weapon) ?? 0, `${weapon}`).toBe(had.ammo[weapon]);
    expect(p.loadout.filter((weapon) => weapon !== null)).toEqual([WEAPON.bomb]);
    expect([p.loadout.length, p.weapon, p.flame, p.ammo.reduce((sum, n) => sum + n, 0)]).toEqual([had.loadout.length, WEAPON.bomb, had.flame - 3, had.ammo[WEAPON.bomb] - 2]);
    // Each thing on a tile of its own, and not where they could just pick it up again.
    const spots = w.items.map(({ i }) => i);
    expect(new Set(spots).size).toBe(spots.length);
    for (const i of spots) expect(Math.hypot((i % GRID_W) - 14, Math.floor(i / GRID_W) - 8)).toBeGreaterThanOrEqual(4);
    // They get it back like anything else that lies around.
    const [item] = w.items.filter(({ kind }) => kind === WEAPON.gun);
    place(w, 0, item.i % GRID_W, Math.floor(item.i / GRID_W));
    run(w, 1);
    expect([p.loadout.includes(WEAPON.gun), p.ammo[WEAPON.gun]]).toEqual([true, had.ammo[WEAPON.gun]]);
  });

  it('empty pockets: also when nothing ever runs out', () => {
    const w = world(2, { mode: 'Infinite', online: true });
    const p = place(w, 0, 14, 8, RIGHT);
    punish(w, 0, FATE.pockets);
    run(w, WHEEL_TICKS + 1);
    expect(p.loadout.filter((weapon) => weapon !== null)).toEqual([WEAPON.bomb]);
    expect(p.ammo[WEAPON.bomb]).toBeGreaterThan(0);
    expect(w.items.length).toBeGreaterThan(6);
    expect(p.flame).toBeGreaterThan(0);
  });

  it('is over as soon as they are dead, and whoever comes back has nothing to do with it any more', () => {
    const w = world(4, { teams: 2, isWipeout: true });
    place(w, 0, 14, 8);
    place(w, 2, 3, 3);
    punish(w, 0, FATE.strike);
    run(w, 60);
    w.shots.push({ id: w.nextId++, kind: ShotKind.Bullet, x: 13, y: 8, dir: RIGHT, owner: 1, hp: 1, clear: true, wait: 0, hit: [] });
    expect(of(run(w, 10), 'die')).toHaveLength(1);
    const events = run(w, 6 * TPS);
    expect(of(events, 'spawn').map((e) => e[1])).toEqual([0]);
    expect(of(events, 'strike')).toEqual([]);
    expect([w.players[0].alive, w.players[0].fate]).toEqual([true, null]);
  });

  it('has a name and a line for everything, also in Bomb plant', () => {
    expect(new Set(FATES.map(({ id }) => id)).size).toBe(8);
    for (const [id, kind] of Object.entries(FATE)) {
      expect(FATES[kind].id).toBe(id);
      for (const isPlant of [false, true]) expect(fateOn(kind, isPlant).about.length).toBeGreaterThan(5);
    }
    expect([fateOn(FATE.strike, false).name, fateOn(FATE.strike, true).name]).toEqual(['Airstrike', 'Grenades']);
  });
});

describe('bots', () => {
  const arena = (levels: (number | null)[], { map = 0, mode = 0, seed = 1, teams = 0, friendlyFire = false } = {}) => {
    const seats = levels.map((level, i) => ({ name: `${level}`, order: BOT_ORDER, freeLook: true, team: teams ? i % teams : undefined }));
    const w = createWorld(map, MODES[mode].rules, seats, seed, { teams, friendlyFire });
    const bots = levels.map((level, slot) => (level === null ? null : new Bot(slot, level, seed)));
    return { w, step: () => stepWorld(w, bots.map((bot) => [{ btn: bot?.think(w) ?? 0, view: w.tick + 1 }])) };
  };
  const fight = (levels: (number | null)[], options: Parameters<typeof arena>[1], seconds = 200) => {
    const { w, step } = arena(levels, options);
    const events = [];
    while (w.winner === null && w.tick < seconds * TPS) events.push(...step());
    return { w, events };
  };

  it('the higher the level, the better they are', () => {
    const wins = (a: number, b: number) => {
      let won = 0;
      for (let n = 0; n < 8; n++) won += Number(fight(n % 2 ? [a, b] : [b, a], { map: [0, 1, 2, 10][n >> 1], seed: 40 + n }).w.winner === (n % 2 ? 0 : 1));
      return won;
    };
    const [hard, normal] = [wins(2, 1), wins(1, 0)];
    expect(hard).toBeGreaterThanOrEqual(5);
    expect(normal).toBeGreaterThanOrEqual(5);
    expect(LEVELS.map(({ name }) => name)).toEqual(['Easy', 'Normal', 'Hard']);
  }, 60_000);

  it.each([0, 1, 2])('level %i finds somebody who does nothing, through all the blocks', (level) => {
    for (const map of [2, 9]) expect(fight([null, level], { map, seed: 3 }, 250).w.winner, MAPS[map].name).toBe(1);
  }, 60_000);

  it.each([0, 1, 2])('level %i hardly ever blows itself up', (level) => {
    let deaths = 0;
    let bombs = 0;
    for (const map of [0, 3, 6, 11]) {
      const { events } = fight([level], { map, mode: 2, seed: 9 }, 60);
      deaths += of(events, 'die').length;
      bombs += of(events, 'bomb').length;
    }
    expect(bombs).toBeGreaterThan(level === 0 ? 20 : 40);
    expect(deaths / bombs).toBeLessThan(0.06);
  }, 60_000);

  it('never turn around on the spot again and again', () => {
    for (const map of mapsFor(1, MODES[1].rules)) {
      const { w, step } = arena([1, 1, 2], { map, mode: 1, seed: 102 + map });
      const before = w.players.map(({ x, y }) => ({ x, y, dx: 0, dy: 0 }));
      let turns = 0;
      for (let t = 0; t < 40 * TPS && w.winner === null; t++) {
        step();
        w.players.forEach((p, i) => {
          const [dx, dy] = [p.x - before[i].x, p.y - before[i].y];
          if (dx * before[i].dx < 0 || dy * before[i].dy < 0) turns++;
          before[i] = { x: p.x, y: p.y, dx, dy };
        });
      }
      expect(turns / w.tick, MAPS[map].name).toBeLessThan(0.1); // all three of them together
    }
  }, 60_000);

  it('leave everybody alone at first, and need a moment before they shoot', () => {
    for (const [level, { patience, reaction }] of LEVELS.entries()) {
      const { w, step } = arena([level, null], { map: mapIndex('Empty Box') });
      place(w, 0, 5, 9);
      place(w, 1, 9, 9);
      let shot = Infinity;
      while (w.tick < 30 * TPS && shot === Infinity) if (step().some((e) => e[0] === 'shot' || e[0] === 'strike')) shot = w.tick;
      expect(shot).toBeGreaterThanOrEqual(patience);
      const { w: late, step: next } = arena([level, null], { map: mapIndex('Empty Box') });
      late.tick = 60 * TPS;
      place(late, 0, 5, 9);
      place(late, 1, 9, 9);
      let since = 0;
      while (since < 10 * TPS && !next().some((e) => e[0] === 'shot')) since++;
      expect(since).toBeGreaterThanOrEqual(reaction);
      expect(since).toBeLessThan(10 * TPS);
    }
  });

  it('the easy one only has bombs and bullets', () => {
    const { events } = fight([0, 0, 0, 0], { map: 0, seed: 5 }, 90);
    expect(of(events, 'shot').every((e) => e[2] === ShotKind.Bullet)).toBe(true);
    expect([of(events, 'strike').length, of(events, 'satchel').length, of(events, 'warp').length]).toEqual([0, 0, 0]);
    const more = [1, 2, 3].flatMap((seed) => fight([1, 1, 1, 1], { map: 0, seed }, 90).events);
    expect(more.some((e) => (e[0] === 'shot' && e[2] === ShotKind.Rocket) || (e[0] === 'strike' && e[1].kind === StrikeKind.Plane) || e[0] === 'satchel')).toBe(true);
  });

  it('do not shoot at their own team, and not through them if that would hurt', () => {
    const shots = (friendlyFire: boolean, team: number) => {
      const { w, step } = arena([1, null, null], { map: mapIndex('Empty Box'), teams: 2, friendlyFire });
      w.tick = 60 * TPS;
      Object.assign(w.players[1], { team });
      // In a corridor, so that it cannot walk around them.
      for (let x = 1; x < 29; x++) for (const y of [8, 10]) w.tiles[at(x, y)] = 1;
      place(w, 0, 3, 9);
      place(w, 1, 8, 9);
      place(w, 2, 9, 9);
      Object.assign(w.players[2], { team: 1 });
      let count = 0;
      for (let t = 0; t < 3 * TPS; t++) count += step().filter((e) => e[0] === 'shot').length;
      return count;
    };
    expect(shots(true, 0)).toBe(0);
    expect(shots(false, 0)).toBeGreaterThan(0);
    expect(shots(true, 1)).toBeGreaterThan(0);
  });

  it('play the same round again with the same numbers', () => {
    const play = () => {
      const { w } = fight([0, 1, 2], { map: 1, seed: 12 }, 40);
      return JSON.stringify([w.tick, w.winner, w.players]);
    };
    expect(play()).toBe(play());
  });
});

// --- Loadouts and the buy menu -------------------------------------------------------------------

const CARRIED = DEFAULT_ORDER.slice(0, LOADOUT_SIZE);
const [BOMB, GUN, ROCKET, SATCHEL, TELEPORT, CARPET, FORTIFY] = DEFAULT_ORDER;
const { kamikaze: KAMIKAZE, implosion: IMPLOSION, flashbang: FLASH, airstrike: STRIKE } = WEAPON;
const start = (players = 2, mode = 'Normal', options: GameOptions = {}) =>
  createWorld(mapIndex('Empty Box'), rules(mode), Array.from({ length: players }, (_, i) => ({ name: `P${i}` })), 1, options);

describe('the buy menu', () => {
  it('offers every weapon exactly once, with a sentence about it, in five columns with number keys', () => {
    expect(SHOP.flatMap((column) => column.weapons).sort((a, b) => a - b)).toEqual(WEAPONS.map((_, i) => i));
    expect(SHOP).toHaveLength(5);
    for (const { weapons } of SHOP) expect(weapons.length >= 1 && weapons.length <= 9).toBe(true);
    for (const { id } of WEAPONS) expect(ABOUT[id].length, id).toBeGreaterThan(20);
    expect([...DEFAULT_ORDER].sort((a, b) => a - b)).toEqual(WEAPONS.map((_, i) => i));
  });

  it('lets two weapons trade places, whether both of them are carried or only one', () => {
    const out = trade(DEFAULT_ORDER, ROCKET, KAMIKAZE);
    expect(out.slice(0, 6)).toEqual([BOMB, GUN, KAMIKAZE, SATCHEL, TELEPORT, CARPET]);
    expect(trade(out, KAMIKAZE, ROCKET)).toEqual(DEFAULT_ORDER);
    expect(trade(DEFAULT_ORDER, CARPET, GUN).slice(0, 6)).toEqual([BOMB, CARPET, ROCKET, SATCHEL, TELEPORT, GUN]);
  });

  it('gives you as many weapons as there are slots, and all of them if there is no limit', () => {
    const loadout = (slots: number, ownScreens = true, order = DEFAULT_ORDER) => loadoutFor(order, { slots, ownScreens });
    for (let slots = 1; slots <= MAX_SLOTS; slots++) expect(loadout(slots)).toEqual(DEFAULT_ORDER.slice(0, slots));
    expect([slotsOf({ limited: true, slots: 4 }), slotsOf({ limited: false, slots: 4 })]).toEqual([4, WEAPONS.length]);
    expect(loadout(WEAPONS.length)).toEqual(DEFAULT_ORDER);
    // A flashbang does nothing on a screen that everybody shares, so there the next weapon moves up.
    const order = trade(DEFAULT_ORDER, GUN, FLASH);
    expect(loadout(6, true, order)).toEqual([BOMB, FLASH, ROCKET, SATCHEL, TELEPORT, CARPET]);
    expect(loadout(6, false, order)).toEqual([BOMB, ROCKET, SATCHEL, TELEPORT, CARPET, FORTIFY]);
    expect(loadout(WEAPONS.length, false)).toHaveLength(WEAPONS.length - 1);
  });

  it('always has the bomb in slot 1, and nothing else', () => {
    const others = DEFAULT_ORDER.filter((weapon) => weapon !== BOMB);
    for (const order of [others, [...others, BOMB], trade(DEFAULT_ORDER, BOMB, KAMIKAZE), [GUN]]) {
      for (let slots = 1; slots <= WEAPONS.length; slots++) {
        const loadout = loadoutFor(order, { slots, ownScreens: true });
        expect([loadout[0], loadout.lastIndexOf(BOMB)]).toEqual([BOMB, 0]);
        expect(loadout.slice(1)).toEqual(order.filter((weapon) => weapon !== BOMB).slice(0, slots - 1));
      }
      const w = createWorld(0, rules('Hard'), [{ name: 'A', order }], 1);
      expect([w.players[0].loadout[0], w.players[0].weapon, w.players[0].ammo[BOMB]]).toEqual([BOMB, BOMB, 1]);
    }
  });
});

describe('the slots at the start', () => {
  const slotsIn = (start: Record<number, number>, options: GameOptions = {}, order?: number[]) => {
    const all = WEAPONS.map((_, weapon) => start[weapon] ?? 0);
    return createWorld(mapIndex('Empty Box'), { ...rules('Normal'), start: [...all, 1] }, [{ name: 'A', order }, { name: 'B' }], 1, options).players[0];
  };

  it('are empty where the mode has nothing for you, and everything else is in its place', () => {
    const p = slotsIn({ [BOMB]: 1, [ROCKET]: 2, [CARPET]: 1, [FORTIFY]: 9 });
    expect(p.loadout).toEqual([BOMB, null, ROCKET, null, null, CARPET]);
    expect(p.chosen).toEqual(CARRIED);
    expect([p.ammo[FORTIFY], p.ammo[ROCKET], p.weapon]).toEqual([0, 2, BOMB]);
    const hard = start(2, 'Hard');
    expect(hard.players.map((q) => q.loadout)).toEqual([[BOMB, null, null, null, null, null], [BOMB, null, null, null, null, null]]);
  });

  it('are as many as the host wants, or as there are weapons that work here', () => {
    expect(slotsIn({ [BOMB]: 1 }, { slots: 3 }).loadout).toEqual([BOMB, null, null]);
    expect(slotsIn({ [BOMB]: 1 }, { slots: 13 }).loadout).toHaveLength(12);
    expect(slotsIn({ [BOMB]: 1 }, { slots: 13, online: true }).loadout).toHaveLength(13);
  });

  it('may all be empty, if the mode is like that: then the first thing you find is in your hand', () => {
    const p = slotsIn({});
    expect(p.loadout).toEqual(Array(6).fill(null));
    const w = createWorld(mapIndex('Empty Box'), { ...rules('Normal'), start: Array(WEAPONS.length + 1).fill(0) }, [{ name: 'A' }, { name: 'B' }], 1);
    const q = place(w, 0, 5, 5);
    expect(of(run(w, 1, () => [BTN_FIRE | BTN_NEXT]), 'sfx')).toEqual([['sfx', 'weaponEmpty', 0]]);
    w.items.push({ id: 900, i: at(5, 5), kind: FORTIFY, n: 1 });
    run(w, 1);
    // Slot 1 waits for a bomb, and what was not chosen starts from the other end.
    expect([q.weapon, q.loadout, q.ammo[FORTIFY]]).toEqual([FORTIFY, [null, null, null, null, null, FORTIFY], 1]);
    w.items.push({ id: 901, i: at(5, 5), kind: BOMB, n: 1 });
    run(w, 1);
    expect([q.weapon, q.loadout, q.ammo[BOMB]]).toEqual([FORTIFY, [BOMB, null, null, null, null, FORTIFY], 1]);
  });

  it('are skipped when you change the weapon, and their keys do nothing', () => {
    const start = WEAPONS.map((_, i) => ([BOMB, ROCKET, CARPET].includes(i) ? 1 : 0)).concat(1);
    const w = createWorld(mapIndex('Empty Box'), { ...rules('Normal'), start }, [{ name: 'A' }, { name: 'B' }], 1);
    const [p] = w.players;
    const press = (btn: number) => {
      const events = run(w, 1, () => [btn]);
      return [p.weapon, of(events, 'sfx').length];
    };
    expect([BTN_NEXT, BTN_NEXT, BTN_NEXT, BTN_PREV, BTN_PREV].map(press)).toEqual([[ROCKET, 1], [CARPET, 1], [BOMB, 1], [CARPET, 1], [ROCKET, 1]]);
    expect(press(btnWeapon(1))).toEqual([ROCKET, 0]);
    expect(press(btnWeapon(5))).toEqual([CARPET, 1]);
    expect(press(btnWeapon(9))).toEqual([CARPET, 0]);
  });
});

describe('the airstrike', () => {
  it('can be in a loadout like everything else, with as much of it as the mode has', () => {
    const order = [STRIKE, ...DEFAULT_ORDER.filter((weapon) => weapon !== STRIKE)];
    expect(MODES.map(({ rules }) => rules.start[STRIKE])).toEqual([1, INFINITE, 0, 1, 1]);
    for (const { rules, name } of MODES) {
      for (const slots of [2, LOADOUT_SIZE, MAX_SLOTS, WEAPONS.length]) {
        const [p] = createWorld(0, rules, [{ name: 'A', order }], 1, { slots, online: true }).players;
        expect([p.chosen[1], p.loadout[1], p.ammo[STRIKE]]).toEqual([STRIKE, name === 'Hard' ? null : STRIKE, rules.start[STRIKE]]);
      }
    }
    // But nobody has it who has not chosen it.
    expect(CARRIED).not.toContain(STRIKE);
    expect(start(2).players.map((p) => p.ammo[STRIKE])).toEqual([0, 0]);
  });

  it('goes into an empty slot when you find it, or waits for the key', () => {
    const drop = (w: World) => w.items.push({ id: w.nextId++, i: at(5, 5), kind: STRIKE, n: 1 });
    const hard = start(2, 'Hard');
    place(hard, 0, 5, 5);
    drop(hard);
    run(hard, 1);
    expect([hard.players[0].loadout, hard.players[0].ammo[STRIKE]]).toEqual([[BOMB, null, null, null, null, STRIKE], 1]);

    const full = start(2);
    const p = Object.assign(place(full, 0, 5, 5), { weapon: SATCHEL });
    drop(full);
    run(full, 1);
    expect(offerFor(full, p)).toEqual({ i: at(5, 5), kind: STRIKE, instead: SATCHEL });
    run(full, 1, () => [BTN_TAKE]);
    expect([p.loadout, p.weapon, p.ammo[STRIKE]]).toEqual([[BOMB, GUN, ROCKET, STRIKE, TELEPORT, CARPET], STRIKE, 1]);
    // It stays when the loadout changes, and is not there any more in the next round.
    changeLoadout(full, 0, trade(DEFAULT_ORDER, CARPET, KAMIKAZE));
    expect(p.loadout).toEqual([BOMB, GUN, ROCKET, STRIKE, TELEPORT, KAMIKAZE]);
  });
});

describe('changing the loadout in a round', () => {
  const other = trade(DEFAULT_ORDER, CARPET, KAMIKAZE);
  const online = (mode = 'Normal') => start(2, mode, { online: true });

  it('counts at once during buy time, and not after it', () => {
    const w = online();
    changeLoadout(w, 0, other);
    expect(w.players.map((p) => p.loadout)).toEqual([other.slice(0, 6), CARRIED]);
    const [p, q] = w.players;
    expect([p.ammo[KAMIKAZE], p.ammo[CARPET]]).toEqual([1, 0]);
    run(w, 1, () => [btnWeapon(5)]);
    expect(p.weapon).toBe(KAMIKAZE);
    w.tick = BUY_TICKS - 1;
    changeLoadout(w, 1, other);
    expect(q.loadout).toEqual(other.slice(0, 6));
    w.tick = BUY_TICKS;
    changeLoadout(w, 1, DEFAULT_ORDER);
    expect([q.loadout, q.chosen]).toEqual([other.slice(0, 6), other.slice(0, 6)]);
    // Putting them in another order is always fine.
    changeLoadout(w, 1, trade(other, GUN, KAMIKAZE));
    expect(q.loadout).toEqual([BOMB, KAMIKAZE, ROCKET, SATCHEL, TELEPORT, GUN]);
    changeLoadout(w, 1, trade(other, BOMB, KAMIKAZE)); // only the bomb never moves
    expect(q.loadout).toEqual([BOMB, KAMIKAZE, GUN, ROCKET, SATCHEL, TELEPORT]);
    changeLoadout(w, 7, other); // nobody there
  });

  it('counts at any time when everybody is at one computer', () => {
    expect([buyTime(true, 0), buyTime(true, BUY_TICKS), buyTime(false, BUY_TICKS * 50)]).toEqual([10, 0, Infinity]);
    for (const players of [1, 2, 4]) {
      const w = start(players);
      w.tick = BUY_TICKS * 9;
      for (let slot = 0; slot < players; slot++) changeLoadout(w, slot, trade(DEFAULT_ORDER, CARRIED[slot + 1], KAMIKAZE));
      w.players.forEach((p, slot) => {
        expect(p.loadout).toEqual(CARRIED.map((weapon, i) => (i === slot + 1 ? KAMIKAZE : weapon)));
        expect([p.ammo[KAMIKAZE], p.ammo[CARRIED[slot + 1]]]).toEqual([1, 0]);
      });
    }
  });

  it('takes a weapon out of your hand if it is gone, and the crosshair with it', () => {
    const w = online();
    Object.assign(place(w, 0, 5, 5), { weapon: TELEPORT, aiming: true });
    changeLoadout(w, 0, trade(DEFAULT_ORDER, TELEPORT, FORTIFY));
    expect(w.players[0]).toMatchObject({ weapon: BOMB, aiming: false });
    // Without any bombs in the mode it is the next best thing.
    const none = createWorld(mapIndex('Empty Box'), { ...rules('Normal'), start: rules('Normal').start.with(BOMB, 0) }, [{ name: 'A' }, { name: 'B' }], 1);
    none.players[0].weapon = TELEPORT;
    changeLoadout(none, 0, trade(DEFAULT_ORDER, TELEPORT, FORTIFY));
    expect([none.players[0].weapon, none.players[0].loadout[0]]).toEqual([GUN, null]);
  });

  it('never lets you trade in what you have already used, but everything else', () => {
    for (const w of [online(), start()]) {
      const p = Object.assign(place(w, 0, 5, 5), { weapon: ROCKET });
      run(w, 1, () => [BTN_FIRE]);
      expect(w.shots).toHaveLength(1);
      const order = trade(DEFAULT_ORDER, ROCKET, FORTIFY);
      changeLoadout(w, 0, order);
      expect([p.loadout, p.chosen, p.ammo[FORTIFY]]).toEqual([CARRIED, CARRIED, 0]);
      // Something else can still go, although the menu still has the carpet bomb in it.
      changeLoadout(w, 0, trade(order, SATCHEL, KAMIKAZE));
      expect(p.loadout).toEqual([BOMB, GUN, ROCKET, KAMIKAZE, TELEPORT, CARPET]);
      expect([p.ammo[ROCKET], p.ammo[KAMIKAZE], p.ammo[SATCHEL], p.ammo[FORTIFY]]).toEqual([1, 1, 0, 0]);
    }
    // Never running out means never used.
    const infinite = online('Infinite');
    const q = Object.assign(place(infinite, 0, 5, 5), { weapon: ROCKET });
    run(infinite, 1, () => [BTN_FIRE]);
    changeLoadout(infinite, 0, trade(DEFAULT_ORDER, ROCKET, FORTIFY));
    expect([q.loadout[2], q.ammo[ROCKET], q.ammo[FORTIFY]]).toEqual([FORTIFY, 0, INFINITE]);
  });

  it('gives you nothing for free, however often you change your mind', () => {
    for (const w of [online(), start(), online('Hard'), start(2, 'Hard')]) {
      const before = structuredClone(w.players);
      const orders = [other, trade(other, BOMB, IMPLOSION), trade(trade(other, GUN, FLASH), TELEPORT, FORTIFY), trade(DEFAULT_ORDER, BOMB, GUN), DEFAULT_ORDER];
      for (let n = 0; n < 5; n++) for (const order of orders) changeLoadout(w, 0, order);
      expect(w.players).toEqual(before);
    }
  });

  it('is a fresh start in practice, whatever you have used', () => {
    const w = start(1);
    const [p] = w.players;
    p.ammo[CARPET] = 0;
    changeLoadout(w, 0, other);
    expect([p.loadout, p.ammo[KAMIKAZE]]).toEqual([other.slice(0, 6), 1]);
    p.ammo[GUN] = 3;
    changeLoadout(w, 0, DEFAULT_ORDER);
    expect([p.loadout, p.ammo[GUN], p.ammo[CARPET]]).toEqual([CARRIED, 25, 1]);
  });

  it('works with any number of slots', () => {
    const w = start(2, 'Normal', { slots: 3 });
    const p = place(w, 0, 5, 5);
    changeLoadout(w, 0, trade(DEFAULT_ORDER, GUN, SATCHEL));
    expect([p.loadout, p.weapon]).toEqual([[BOMB, SATCHEL, ROCKET], BOMB]);
    const all = start(1, 'Normal', { slots: WEAPONS.length, online: true });
    for (const [n, weapon] of [...DEFAULT_ORDER.entries()].slice(1)) {
      run(all, 1, () => [btnWeapon(n)]);
      expect(all.players[0].weapon).toBe(weapon);
    }
  });

  it('leaves what you have found where it is', () => {
    const w = online('Hard');
    const p = place(w, 0, 5, 5);
    for (const kind of [FORTIFY, TELEPORT]) w.items.push({ id: w.nextId++, i: at(5, 5), kind, n: 1 });
    run(w, 1);
    expect(p.loadout).toEqual([BOMB, null, null, null, TELEPORT, FORTIFY]);
    // The teleport moves to its new place, the fortification has none and stays at the end.
    changeLoadout(w, 0, trade(DEFAULT_ORDER, GUN, TELEPORT));
    expect(p.loadout).toEqual([BOMB, TELEPORT, null, null, null, FORTIFY]);
    expect([p.ammo[FORTIFY], p.ammo[TELEPORT]]).toEqual([1, 1]);
  });
});

describe('taking things from the floor', () => {
  /** Puts something under the first player. */
  const drop = (w: World, kind: number, n = 1) => {
    const { x, y } = w.players[0];
    w.items.push({ id: w.nextId++, i: at(x, y), kind, n });
  };
  const at5 = (w: World) => place(w, 0, 5, 5, 4);
  const take = (w: World) => run(w, 1, () => [BTN_TAKE]);
  const floor = (w: World) => w.items.map(({ i, kind, n }) => [i, kind, n]);
  const HERE = at(5, 5);

  it('happens by itself as long as there is an empty slot, whatever it is', () => {
    const w = start(2, 'Hard', { online: true });
    const p = at5(w);
    const found = [FORTIFY, TELEPORT, KAMIKAZE, GUN, FLASH];
    for (const kind of found) {
      drop(w, kind);
      expect(offerFor(w, p)).toBeNull();
      run(w, 1);
      expect([w.items, p.ammo[kind], p.weapon]).toEqual([[], 1, BOMB]);
    }
    // What they had chosen has a place of its own, and everything else goes into the last empty one.
    expect(p.loadout).toEqual([BOMB, GUN, FLASH, KAMIKAZE, TELEPORT, FORTIFY]);
    drop(w, FORTIFY);
    drop(w, IMPLOSION);
    run(w, 1);
    expect([p.ammo[FORTIFY], floor(w), offerFor(w, p)]).toEqual([2, [[HERE, IMPLOSION, 1]], { i: HERE, kind: IMPLOSION, instead: FORTIFY }]);
  });

  it('fills the last empty slot with the closest thing, and leaves the rest', () => {
    const w = start(2, 'Hard', { slots: 2 });
    const p = place(w, 0, 5.4, 5);
    Object.assign(p, { tx: 6, moving: true });
    w.items.push({ id: 900, i: at(6, 5), kind: FORTIFY, n: 1 }, { id: 901, i: at(5, 5), kind: TELEPORT, n: 1 });
    run(w, 1, () => [0]);
    expect(p.loadout).toEqual([BOMB, p.x > 5.5 ? FORTIFY : TELEPORT]);
    expect(w.items).toHaveLength(1);
  });

  it('needs the key once all slots are full, for everything that you do not carry', () => {
    for (const mode of ['Normal', 'Infinite']) {
      for (let kind = 0; kind <= ITEM_FLAME; kind++) {
        const w = start(2, mode, { online: true });
        const p = at5(w);
        const before = [...p.ammo, p.flame];
        drop(w, kind);
        run(w, 3);
        const isCarried = kind === ITEM_FLAME || CARRIED.includes(kind);
        const isUseless = before[kind] >= INFINITE; // more than enough of it
        expect(w.items, `${mode} ${kind}`).toHaveLength(isCarried && !isUseless ? 0 : 1);
        expect([...p.ammo, p.flame]).toEqual(before.map((n, i) => (isCarried && !isUseless && i === kind ? n + 1 : n)));
        expect(offerFor(w, p)?.kind).toBe(isCarried ? undefined : kind);
      }
    }
  });

  it('works from as far away as you can touch it, and no further', () => {
    const reaches = (x: number, y: number, kind: number) => {
      const w = start(2);
      const p = place(w, 0, x, y);
      w.items.push({ id: 900, i: at(10, 8), kind, n: 1 });
      return kind === GUN ? collect(w, p).length > 0 : offerFor(w, p) !== null;
    };
    for (const kind of [GUN, FORTIFY]) {
      const near = [[10, 8], [9.3, 8], [10.7, 8], [10, 7.3], [10, 8.7], [9.5, 8]];
      for (const [x, y] of near) expect(reaches(x, y, kind), `${x}, ${y}`).toBe(true);
      const far = [[9.2, 8], [9, 8], [11, 8], [10, 7], [10, 9], [9, 7]];
      for (const [x, y] of far) expect(reaches(x, y, kind), `${x}, ${y}`).toBe(false);
    }
    // Walking towards it, they have it long before they stand on it.
    const w = start(2);
    const p = place(w, 0, 5, 5, 4);
    w.items.push({ id: 900, i: at(6, 5), kind: GUN, n: 1 });
    let ticks = 0;
    while (w.items.length > 0 && ticks < 30) ticks += run(w, 1, () => [4]).length >= 0 ? 1 : 0;
    expect(p.x).toBeGreaterThan(5.2);
    expect(p.x).toBeLessThan(5.5);
  });

  it('puts it in place of the weapon in your hand, which stays on the floor with what is left of it', () => {
    const w = start();
    const p = at5(w);
    p.weapon = GUN;
    p.ammo[GUN] = 17;
    drop(w, FORTIFY);
    expect(offerFor(w, p)).toEqual({ i: HERE, kind: FORTIFY, instead: GUN });
    const events = take(w);
    expect(p.loadout).toEqual([BOMB, FORTIFY, ROCKET, SATCHEL, TELEPORT, CARPET]);
    expect([p.weapon, p.ammo[FORTIFY], p.ammo[GUN]]).toEqual([FORTIFY, 1, 0]);
    expect(floor(w)).toEqual([[HERE, GUN, 17]]);
    expect(of(events, 'item-').map((e) => e.slice(2))).toEqual([[0, HERE, FORTIFY, 1]]);
    expect(of(events, 'item').map((e) => e.slice(2))).toEqual([[HERE, GUN, 17]]);
    // It does not jump back into your pocket. The same key gets it back.
    run(w, 5);
    expect(p.ammo[GUN]).toBe(0);
    take(w);
    expect([p.loadout, p.weapon, p.ammo[GUN]]).toEqual([CARRIED, GUN, 17]);
    expect(floor(w)).toEqual([[HERE, FORTIFY, 1]]);
  });

  it('takes the slot of a weapon that is used up, if there is one, and leaves nothing behind', () => {
    const w = start();
    const p = at5(w);
    p.weapon = TELEPORT;
    p.ammo[TELEPORT] = p.ammo[CARPET] = p.ammo[ROCKET] = 0;
    // First the one in your hand, then the last one.
    for (const [kind, slot, hand] of [[FORTIFY, 4, FORTIFY], [KAMIKAZE, 5, FORTIFY], [IMPLOSION, 2, FORTIFY]]) {
      drop(w, kind);
      run(w, 2);
      expect(w.items).toHaveLength(1); // a used up weapon still has its slot
      expect(offerFor(w, p)?.instead).toBeNull();
      take(w);
      expect([p.loadout[slot], p.weapon, w.items]).toEqual([kind, hand, []]);
    }
    expect(p.loadout).toEqual([BOMB, GUN, IMPLOSION, SATCHEL, FORTIFY, KAMIKAZE]);
  });

  it('never puts down the bomb: with that in your hand, the last slot is the one', () => {
    const w = start();
    const p = at5(w);
    expect(p.weapon).toBe(BOMB);
    drop(w, FORTIFY);
    expect(offerFor(w, p)).toEqual({ i: HERE, kind: FORTIFY, instead: CARPET });
    take(w);
    expect([p.loadout, p.weapon, p.ammo[BOMB]]).toEqual([[BOMB, GUN, ROCKET, SATCHEL, TELEPORT, FORTIFY], BOMB, 1]);
    expect(floor(w)).toEqual([[HERE, CARPET, 1]]);
    // Used up ones go first here as well.
    p.ammo[ROCKET] = 0;
    expect(offerFor(w, p)).toEqual({ i: HERE, kind: CARPET, instead: null });
    take(w);
    expect([p.loadout, p.weapon, w.items]).toEqual([[BOMB, GUN, CARPET, SATCHEL, TELEPORT, FORTIFY], BOMB, []]);
    // With just one slot there is only the bomb.
    const one = start(2, 'Normal', { slots: 1 });
    const q = at5(one);
    drop(one, FORTIFY);
    drop(one, BOMB);
    expect(offerFor(one, q)).toBeNull();
    expect(take(one).filter((e) => e[0] === 'item-').map((e) => e[4])).toEqual([BOMB]);
    expect([q.loadout, q.ammo[BOMB], floor(one)]).toEqual([[BOMB], 2, [[HERE, FORTIFY, 1]]]);
  });

  it('puts the crosshair away with the weapon it belongs to', () => {
    const w = start();
    const p = at5(w);
    Object.assign(p, { weapon: TELEPORT, aiming: true });
    drop(w, FORTIFY);
    take(w);
    expect([p.weapon, p.aiming]).toEqual([FORTIFY, false]);
  });

  it('goes round everything that lies on one tile', () => {
    const w = start();
    const p = at5(w);
    p.weapon = GUN;
    drop(w, FORTIFY);
    drop(w, KAMIKAZE);
    const hands = [];
    for (let n = 0; n < 4; n++) {
      take(w);
      hands.push(p.weapon);
    }
    expect(hands).toEqual([FORTIFY, KAMIKAZE, GUN, FORTIFY]);
    expect(w.items).toHaveLength(2);
  });

  it('gives whoever comes along all of what you put down', () => {
    const w = start();
    const p = at5(w);
    p.weapon = GUN;
    drop(w, FORTIFY);
    take(w);
    place(w, 0, 20, 5);
    const q = place(w, 1, 5, 5);
    run(w, 1);
    expect([q.ammo[GUN], w.items]).toEqual([50, []]);
    // Something that never runs out stays that way.
    const endless = start(2, 'Infinite');
    const r = at5(endless);
    r.weapon = ROCKET;
    drop(endless, FORTIFY);
    take(endless);
    expect(floor(endless)).toEqual([[HERE, ROCKET, INFINITE]]);
    r.weapon = GUN;
    take(endless);
    expect(r.ammo[ROCKET]).toBe(INFINITE);
  });

  it('does nothing where there is nothing to take, or for somebody who is dead', () => {
    const w = start(3);
    const p = at5(w);
    expect(take(w)).toEqual([]);
    w.items.push({ id: 900, i: at(6, 5), kind: FORTIFY, n: 1 });
    expect(take(w)).toEqual([]);
    drop(w, ITEM_FLAME);
    expect(offerFor(w, p)).toBeNull();
    run(w, 1);
    expect(p.flame).toBe(2);
    place(w, 0, 6, 5);
    p.alive = false;
    expect(take(w)).toEqual([]);
    expect(floor(w)).toEqual([[at(6, 5), FORTIFY, 1]]);
  });

  it('is never needed when everybody has everything', () => {
    const w = start(2, 'Normal', { slots: WEAPONS.length, online: true });
    const p = at5(w);
    for (const kind of WEAPONS.keys()) {
      drop(w, kind);
      expect(offerFor(w, p)).toBeNull();
    }
    run(w, 1);
    expect([w.items, p.ammo]).toEqual([[], WEAPONS.map((weapon) => weapon.start + 1)]);
  });

  it('works with every weapon: whatever you take can be used at once', () => {
    for (const kind of WEAPONS.keys()) {
      if (kind === BOMB) continue; // nobody is ever without
      const w = createWorld(mapIndex('Empty Box'), rules('Normal'), [{ name: 'A', order: [kind === GUN ? ROCKET : GUN] }, { name: 'B' }], 1, { online: true, slots: 2 });
      place(w, 0, 8, 8, 4);
      place(w, 1, 28, 16);
      const [p] = w.players;
      p.weapon = p.loadout[1]!;
      p.broken = blocksBefore(kind);
      drop(w, kind);
      take(w);
      expect([p.weapon, p.loadout]).toEqual([kind, [BOMB, kind]]);
      // The ones with a crosshair aim with the first press and go off with the second.
      run(w, 40, (t) => [t === 0 || t === 30 ? BTN_FIRE : t < 20 ? 4 : 0]);
      expect(p.ammo[kind], WEAPONS[kind].name).toBe(0);
    }
  });

  it('still sets off a satchel that lies around after you have put the rest down', () => {
    const w = start();
    const p = at5(w);
    p.weapon = SATCHEL;
    run(w, 1, () => [BTN_FIRE]);
    place(w, 0, 15, 12);
    drop(w, FORTIFY);
    take(w);
    expect(p.loadout).not.toContain(SATCHEL);
    const events = run(w, 3, (t) => [t === 0 ? BTN_SECOND : 0]);
    expect(of(events, 'blast').map((e) => e[1])).toEqual(['satchel']);
  });

  it('cannot be used to get two for one in the buy menu', () => {
    const w = start();
    const p = at5(w);
    p.weapon = ROCKET;
    drop(w, FORTIFY);
    take(w);
    // The rocket lies on the floor, so there is nothing to trade in for it.
    changeLoadout(w, 0, trade(DEFAULT_ORDER, ROCKET, KAMIKAZE));
    expect([p.loadout, p.ammo[KAMIKAZE], p.ammo[ROCKET]]).toEqual([[BOMB, GUN, FORTIFY, SATCHEL, TELEPORT, CARPET], 0, 0]);
    // The satchels are still there. Trading it in for another carpet bomb leaves its slot empty.
    changeLoadout(w, 0, trade(DEFAULT_ORDER, SATCHEL, FORTIFY));
    expect([p.loadout, p.ammo[FORTIFY], p.ammo[SATCHEL]]).toEqual([[BOMB, GUN, null, FORTIFY, TELEPORT, CARPET], 2, 0]);
    // And then the rocket is picked up by walking, into its own place.
    run(w, 1);
    expect([p.loadout[2], p.ammo[ROCKET], w.items]).toEqual([ROCKET, 2, []]);
  });

  it('is kept in practice when you start again, filled up like the rest', () => {
    const w = start(1);
    const p = at5(w);
    p.weapon = ROCKET;
    drop(w, IMPLOSION);
    take(w);
    p.ammo[GUN] = 0;
    w.bombs.push({ id: 77, x: 5, y: 5, range: 1, owner: 0, fuse: 1, hot: false, adrift: false });
    run(w, 300);
    expect([p.alive, p.ammo[GUN], p.ammo[IMPLOSION], p.ammo[ROCKET], p.loadout[2]]).toEqual([true, 25, 2, 0, IMPLOSION]);
  });
});

// --- Flashbangs, and who sees what ---------------------------------------------------------------

/** The picture of a world, as far as the crosshair cares. */
const picture = (w: World) => ({ width: w.width, height: w.height, tiles: w.tiles, bombs: w.bombs, charges: w.charges, players: w.players, friendlyFire: w.friendlyFire, plant: w.plant }) as unknown as Frame;
const look = (w: World) => sight(picture(w), w.players[0] as unknown as FramePlayer);

/** Fires, and follows the shot until it is gone. Returns the crosshair and the last tile of the shot. */
function shoot(w: World) {
  run(w, 1, () => [BTN_FIRE]);
  const seen = look(w)!;
  const shot = w.shots.at(-1)!;
  while (w.shots.includes(shot)) run(w, 1);
  return { seen, end: { x: Math.round(shot.x), y: Math.round(shot.y) } };
}

describe('the crosshair of weapons that shoot straight ahead', () => {
  it('is where the shot really ends up, in all kinds of places', () => {
    let r = 11;
    const rnd = (n: number) => (r = (r * 48271) % 2147483647) % n;
    const hits = { players: 0, tiles: 0, bombs: 0, ends: 0 };
    for (let n = 0; n < 600; n++) {
      const map = ['Classic', 'Open Arena', 'Empty Box', 'Scattered Isles', 'Maze Runner'][n % 5];
      const w = world(4, { map, seed: n, teams: [0, 2, 2][n % 3], friendlyFire: n % 3 === 1 });
      w.players[0].freeLook = true;
      const free = [...w.tiles.keys()].filter((i) => w.tiles[i] === FLOOR);
      const spot = () => free[rnd(free.length)];
      for (let slot = 0; slot < 4; slot++) {
        const i = spot();
        place(w, slot, i % GRID_W, Math.floor(i / GRID_W));
      }
      const [me] = w.players;
      me.dir = (1 + rnd(4)) as Dir;
      me.weapon = [WEAPON.gun, WEAPON.rocket][n % 2];
      // Sometimes on the way from one tile to the next.
      const way = 1 + rnd(4);
      const next = at(me.x + DX[way], me.y + DY[way]);
      if (rnd(2) && w.tiles[next] === FLOOR) Object.assign(me, { x: me.x + DX[way] * 0.15 * rnd(7), y: me.y + DY[way] * 0.15 * rnd(7), tx: me.x + DX[way], ty: me.y + DY[way], moving: true });
      for (let b = 0; b < 6; b++) {
        const i = spot();
        if (i !== at(Math.round(me.x), Math.round(me.y))) w.bombs.push({ id: 900 + b, x: i % GRID_W, y: Math.floor(i / GRID_W), range: 1, owner: 3, fuse: 9999, hot: false, adrift: false });
      }
      const { seen, end } = shoot(w);
      const target = { x: Math.round(seen.x), y: Math.round(seen.y) };
      const label = `${n}: ${JSON.stringify({ target, end, dir: me.dir, weapon: me.weapon })}`;
      const { dir } = me;
      const further = (end.x - target.x) * DX[dir] + (end.y - target.y) * DY[dir];
      const player = w.players.find((p) => p !== me && p.x === seen.x && p.y === seen.y);
      if (isBorder(USUAL, end.x, end.y)) {
        hits.ends++;
        expect([0, 1], label).toContain(further); // on the wall itself, or on the tile in front of it
      } else {
        if (player) hits.players++;
        else if (w.tiles[at(target.x, target.y)] === FLOOR) hits.bombs++;
        else hits.tiles++;
        // A rocket goes off when it touches somebody, which can be just before their tile.
        expect(player && me.weapon === WEAPON.rocket ? [0, -1] : [0], label).toContain(further);
      }
      expect(dir > 2 ? end.y - target.y : end.x - target.x, label).toBe(0);
    }
    for (const [what, count] of Object.entries(hits)) expect(count, what).toBeGreaterThan(15);
  });

  it('is at the end of the board for missiles that fly through everything', () => {
    for (const weapon of [WEAPON.blockbuster, WEAPON.blocklayer, WEAPON.carpet]) {
      const w = world(2, { map: 'Classic' });
      Object.assign(place(w, 0, 1, 1, RIGHT), { weapon });
      place(w, 1, 5, 9);
      expect(look(w)).toEqual({ x: GRID_W - 2, y: 1 });
      place(w, 0, 1, 1, 2);
      expect(look(w)).toEqual({ x: 1, y: GRID_H - 2 });
    }
    // A carpet bomb stops at whoever it touches.
    const w = world(2);
    Object.assign(place(w, 0, 3, 5, RIGHT), { weapon: WEAPON.carpet });
    place(w, 1, 12, 5);
    expect(look(w)).toEqual({ x: 12, y: 5 });
    w.players[1].y = 5.7;
    expect(look(w)).toEqual({ x: GRID_W - 2, y: 5 });
    w.players[0].weapon = WEAPON.blockbuster;
    w.players[1].y = 5;
    expect(look(w)).toEqual({ x: GRID_W - 2, y: 5 });
  });

  it('is on the wall when there is nothing in between, and not there at all for other weapons', () => {
    const w = world(2);
    Object.assign(place(w, 0, 1, 5, 3), { weapon: WEAPON.gun });
    expect(look(w)).toEqual({ x: 0, y: 5 });
    for (const weapon of [WEAPON.bomb, WEAPON.airstrike, WEAPON.fortify, WEAPON.teleport, WEAPON.implosion, WEAPON.kamikaze, WEAPON.satchel, WEAPON.flashbang]) {
      w.players[0].weapon = weapon;
      expect(look(w)).toBeNull();
    }
  });

  it('never points at a dead player', () => {
    const w = world(3);
    Object.assign(place(w, 0, 3, 5, RIGHT), { weapon: WEAPON.gun });
    place(w, 1, 9, 5).alive = false;
    expect(look(w)).toEqual({ x: GRID_W - 2, y: 5 });
  });

  it('stops at a satchel of your own side, but does not give away those of your enemies', () => {
    const w = world(4, { teams: 2 });
    Object.assign(place(w, 0, 3, 5, RIGHT), { weapon: WEAPON.gun });
    for (const slot of [1, 2, 3]) place(w, slot, 20, 12);
    w.charges.push({ id: 900, x: 8, y: 5, owner: 1, fuse: Infinity });
    expect(look(w)).toEqual({ x: GRID_W - 2, y: 5 });
    w.charges.push({ id: 901, x: 12, y: 5, owner: 2, fuse: Infinity });
    expect(look(w)).toEqual({ x: 12, y: 5 });
    w.charges.push({ id: 902, x: 10, y: 5, owner: 0, fuse: Infinity });
    expect(look(w)).toEqual({ x: 10, y: 5 });
  });
});

describe('seeing a flashbang', () => {
  /** The same question answered slowly: walks along the line in tiny steps. Null: too close to a corner to tell. */
  const slowly = (tiles: Uint8Array, x: number, y: number, toX: number, toY: number) => {
    const steps = 4000;
    let close = false;
    for (let n = 0; n <= steps; n++) {
      const px = x + ((toX - x) * n) / steps;
      const py = y + ((toY - y) * n) / steps;
      const tx = Math.round(px);
      const ty = Math.round(py);
      const isEdge = (v: number) => Math.abs(Math.abs(v - Math.round(v)) - 0.5) < 0.01;
      if (isEdge(px) && isEdge(py)) close = true;
      if ((tx === x && ty === y) || (tx === toX && ty === toY) || tiles[at(tx, ty)] === FLOOR) continue;
      const depth = Math.min(0.5 - Math.abs(px - tx), 0.5 - Math.abs(py - ty));
      if (depth > 0.01) return false;
      close = true;
    }
    return close ? null : true;
  };

  it('works like a straight line between the two, there and back, on every kind of map', () => {
    let r = 5;
    const rnd = (n: number) => (r = (r * 48271) % 2147483647) % n;
    const seen = { yes: 0, no: 0 };
    for (const map of ['Open Arena', 'Checkers', 'Scattered Isles', 'The Colosseum', 'Twin Peaks', 'Classic']) {
      const { tiles } = world(8, { map });
      for (let n = 0; n < 200; n++) tiles[at(1 + rnd(GRID_W - 2), 1 + rnd(GRID_H - 2))] = FLOOR;
      const free = [...tiles.keys()].filter((i) => tiles[i] === FLOOR);
      for (let n = 0; n < 1500; n++) {
        const [a, b] = [free[rnd(free.length)], free[rnd(free.length)]];
        const line = [a % GRID_W, Math.floor(a / GRID_W), b % GRID_W, Math.floor(b / GRID_W)] as const;
        const answer = sees({ ...USUAL, tiles }, ...line);
        const [x, y, toX, toY] = line;
        expect(sees({ ...USUAL, tiles }, toX, toY, x, y), `${map}: ${line} and back`).toBe(answer);
        const truth = slowly(tiles, ...line);
        if (truth !== null) expect(answer, `${map}: ${line}`).toBe(truth);
        seen[answer ? 'yes' : 'no']++;
      }
    }
    expect(Math.min(seen.yes, seen.no)).toBeGreaterThan(500);
  });

  it('does not go diagonally between two blocks that touch, but past one of them', () => {
    const { tiles } = world(1);
    tiles[at(11, 8)] = brick(5);
    expect(sees({ ...USUAL, tiles }, 10, 8, 11, 9)).toBe(true);
    tiles[at(10, 9)] = WALL;
    expect(sees({ ...USUAL, tiles }, 10, 8, 11, 9)).toBe(false);
    expect(inView({ ...USUAL, tiles }, 10, 8)).toContain(at(1, 1));
    expect(inView({ ...USUAL, tiles }, 10, 8)).not.toContain(at(25, 8));
    expect(inView({ ...USUAL, tiles }, 11, 8)).toEqual([]); // inside a brick
  });

  it('blinds whoever has a clear view of it, from the front, from behind and from the side', () => {
    const w = world(5);
    place(w, 0, 10, 8, RIGHT); // looks at it
    place(w, 1, 24, 8, RIGHT); // looks away
    place(w, 2, 16, 14, LEFT); // sideways
    place(w, 3, 16, 1, UP); // behind a brick
    place(w, 4, 20, 12, DOWN).alive = false;
    w.tiles[at(16, 4)] = brick(5);
    const times = blinded(picture(w), 16, 8, 0);
    expect([...times.keys()]).toEqual([0, 1, 2]);
    // The closer, the longer. Which way they look makes no difference.
    place(w, 1, 22, 8, RIGHT);
    const again = blinded(picture(w), 16, 8, 0);
    expect(again.get(0)).toBeCloseTo(again.get(1)!, 9);
    expect(again.get(1)!).toBeGreaterThan(times.get(1)!);
    place(w, 0, 16, 8);
    expect(blinded(picture(w), 16, 8, 0).get(0)).toBe(4);
    place(w, 0, 1, 1);
    place(w, 1, 28, 16);
    for (const time of blinded(picture(w), 28, 1, 0).values()) expect(time >= 2 && time <= 4).toBe(true);
    expect(blinded(picture(w), 16, 4, 0).size).toBe(0); // it landed in a brick
  });

  it('spares your team without friendly fire, but never yourself', () => {
    for (const friendlyFire of [false, true]) {
      const w = world(4, { teams: 2, friendlyFire });
      for (let slot = 0; slot < 4; slot++) place(w, slot, 5 + slot, 5);
      expect([...blinded(picture(w), 6, 9, 0).keys()]).toEqual(friendlyFire ? [0, 1, 2, 3] : [0, 1, 3]);
    }
  });
});
