import { describe, expect, it } from 'vitest';
import {
  BOMB_FUSE,
  CHAIN_DELAY,
  FORT_HP,
  GRID_H,
  GRID_W,
  INFINITE,
  ITEM_FLAME,
  ITEM_WEIGHTS,
  MAX_PLAYERS,
  TPS,
  VORTEX_TICKS,
  WALK_SPEED,
  WEAPON,
  WEAPONS,
} from '../src/game/constants';
import { createWorld, stepWorld } from '../src/game/engine';
import { MAPS, buildTiles, isBorder, spawnsFor } from '../src/game/maps';
import { MODES, isRules, type Rules } from '../src/game/modes';
import {
  BTN_FIRE, BTN_NEXT, BTN_PREV, BTN_SECOND, BTN_STEP, DX, DY, FLOOR, ShotKind, StrikeKind, WALL, brick, btnElse, btnLook, btnStepToo, btnTile, btnWeapon, fort, isBrick, type Dir, type GameEvent, type World,
} from '../src/game/types';
import { DOWN, EVERYTHING, LEFT, RIGHT, UP, at, mapIndex, of, place, rules, run, world } from './helpers';

const FIRE = (t: number) => (t === 0 ? BTN_FIRE : 0);
/** Every brick that is left to chance is there: the hardest version of a map. */
const crowded = () => 1;

describe('maps', () => {
  it('has the 14 maps, each closed off by a wall border', () => {
    expect(MAPS.map((m) => m.name)).toEqual([
      'Classic', 'Open Arena', 'Crossroads', 'The Tunnels', 'The Fortress', 'Empty Box', 'Maze Runner',
      'Twin Peaks', 'Checkers', 'The Colosseum', 'Scattered Isles', 'The Grid', 'The Quarry', 'Pincer Movement',
    ]);
    for (let m = 0; m < MAPS.length; m++) {
      const tiles = buildTiles(m, spawnsFor(m), crowded);
      for (let i = 0; i < tiles.length; i++) {
        if (isBorder(i % GRID_W, Math.floor(i / GRID_W))) expect(tiles[i]).toBe(WALL);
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

  it('first shows it where an airstrike cannot hit you, wherever you stand and look', () => {
    for (const look of [UP, DOWN, LEFT, RIGHT]) {
      for (let i = 0; i < GRID_W * GRID_H; i++) {
        const [x, y] = [i % GRID_W, Math.floor(i / GRID_W)];
        if (isBorder(x, y)) continue;
        const { w, p } = free(x, y, look);
        p.weapon = WEAPON.airstrike;
        run(w, 1);
        expect(isBorder(p.ax, p.ay), `${x}, ${y}`).toBe(false);
        expect(Math.max(Math.abs(p.ax - x), Math.abs(p.ay - y))).toBeGreaterThan(4);
        const ahead = { x: x + DX[look] * 5, y: y + DY[look] * 5 };
        if (!isBorder(ahead.x, ahead.y)) expect([p.ax, p.ay]).toEqual([ahead.x, ahead.y]);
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
      const [[, strike]] = of(run(w, 1, () => [btnTile(at(22, 5)) | BTN_FIRE]), 'strike');
      expect([strike.ex, strike.ey, p.ammo[weapon]]).toEqual([22, 5, WEAPONS[weapon].start - 1]);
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
    expect(w.shots).toHaveLength(8);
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
    for (const [x, id] of [[5, 901], [20, 902]]) w.bombs.push({ id, x, y: 5, range: 1, owner: 1, fuse: 1, hot: false, adrift: false });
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

  it('is not set off by a bullet that is already ahead of it', () => {
    const w = shoot(3);
    w.players[0].weapon = WEAPON.gun;
    const events = run(w, 100, (t) => [t === 0 ? BTN_FIRE : t === 2 ? btnWeapon(WEAPON.rocket) | BTN_FIRE : 0]);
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
      // The rocket starts at 3.5 and does 8 tiles a second.
      expect(3.5 + ((touched ?? 0) * 8) / 60).toBeCloseTo(x - 0.6, 0);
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
        const wait = dir === DOWN ? Math.round(((15 - missile.x) / (weapon === WEAPON.blockbuster ? 8 : 6) - 5.5 / 10) * 60) : 0;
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
    while (w.players[0].ax !== 10 + dx) run(w, 1, () => [dx > 0 ? RIGHT : LEFT]);
    while (w.players[0].ay !== 8 + dy) run(w, 1, () => [dy > 0 ? DOWN : UP]);
    expect([w.players[0].x, w.players[0].y]).toEqual([10, 8]);
    return w;
  };

  it('airstrike flattens 9 x 9 tiles, solid walls included, and spares the border', () => {
    const w = strike(WEAPON.airstrike, 14, 5);
    for (let y = 9; y < GRID_H - 1; y++) for (let x = 20; x <= 28; x++) w.tiles[at(x, y)] = x % 2 ? WALL : fort(FORT_HP);
    place(w, 1, 24, 13);
    const [[, kind]] = of(run(w, 120, (t) => [FIRE(t)]), 'blast');
    expect(kind).toBe('air');
    for (let y = 9; y < GRID_H - 1; y++) for (let x = 20; x <= 28; x++) expect(w.tiles[at(x, y)]).toBe(FLOOR);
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

describe('items', () => {
  it('follows the drop table: 80 % of bricks', () => {
    const table = ITEM_WEIGHTS.filter(([item]) => item !== WEAPON.flashbang); // only online
    const total = table.reduce((s, [, n]) => s + n, 0);
    expect(table).toHaveLength(ITEM_FLAME);
    const counts = new Map<number, number>();
    let broken = 0;
    for (let seed = 0; seed < 60; seed++) {
      const w = world(1, { map: 'The Quarry', seed });
      const p = w.players[0];
      p.weapon = WEAPON.airstrike;
      for (let n = 0; n < 6; n++) {
        const before = w.tiles.filter(isBrick).length;
        w.strikes.push({ id: 5000 + n, kind: 0, sx: 0, sy: 0, ex: 5 + 9 * (n % 3), ey: 5 + 8 * (n >> 1), owner: 0, t0: w.tick, t1: w.tick + 1 });
        for (const e of of(run(w, 1), 'item')) counts.set(e[3], (counts.get(e[3]) ?? 0) + 1);
        broken += before - w.tiles.filter(isBrick).length;
      }
    }
    const drops = [...counts.values()].reduce((a, b) => a + b, 0);
    expect(drops / broken).toBeCloseTo(0.8, 1);
    for (const [item, weight] of table) expect((counts.get(item) ?? 0) / drops).toBeCloseTo(weight / total, 1);
    expect(counts.has(WEAPON.flashbang)).toBe(false);
  });

  describe('come from the loadout of whoever breaks the block', () => {
    const FIRST = [WEAPON.bomb, WEAPON.gun, WEAPON.teleport];
    const SECOND = [WEAPON.carpet, WEAPON.kamikaze, WEAPON.flashbang];
    /** Two players with nothing in common, in a room full of bricks that always drop something. */
    const quarry = (mode = 'Normal', seed = 1) =>
      createWorld(mapIndex('The Quarry'), { ...rules(mode), drops: 100 }, [{ name: 'A', order: FIRST }, { name: 'B', order: SECOND }], seed, { online: true, slots: 3 });
    const kindsOf = (items: { kind: number }[]) => [...new Set(items.map((item) => item.kind))].sort((a, b) => a - b);
    const bomb = (w: World, owner: number, x: number, y: number) =>
      w.bombs.push({ id: w.nextId++, x, y, range: 9, owner, fuse: 1, hot: false, adrift: false });
    /** Lets one player blow up everything there is. */
    const blowUp = (w: World, owner: number) => {
      for (let y = 1; y < GRID_H; y += 4) for (let x = 1; x < GRID_W; x += 3) bomb(w, owner, x, y);
      run(w, 1);
      return kindsOf(w.items);
    };
    const all = (weapons: number[]) => [...weapons, ITEM_FLAME].sort((a, b) => a - b);

    it('and have a bigger blast for everybody', () => {
      expect(blowUp(quarry(), 0)).toEqual(all(FIRST));
      expect(blowUp(quarry(), 1)).toEqual(all(SECOND));
      // What never runs out is of no use.
      expect(blowUp(quarry('Infinite'), 0)).toEqual([WEAPON.bomb]);
      expect(blowUp(quarry('Infinite'), 1)).toEqual([WEAPON.flashbang]);
    });

    it('however they do it', () => {
      const ways: Record<string, (w: World, owner: number, x: number, y: number) => void> = {
        bomb,
        c4: (w, owner, x, y) => w.charges.push({ id: w.nextId++, x, y, owner, fuse: 1 }),
        airstrike: (w, owner, x, y) => w.strikes.push({ id: w.nextId++, kind: StrikeKind.Plane, sx: 0, sy: 0, ex: x, ey: y, owner, t0: w.tick, t1: w.tick + 1 }),
        kamikaze: (w, owner, x, y) => w.leaps.push({ slot: owner, x, y }),
        rocket: (w, owner, x, y) => w.shots.push({ id: w.nextId++, kind: ShotKind.Rocket, x, y, dir: RIGHT, owner, hp: 2, clear: true, wait: 0, hit: [] }),
        blockbuster: (w, owner, x, y) => w.shots.push({ id: w.nextId++, kind: ShotKind.Blockbuster, x, y, dir: RIGHT, owner, hp: 2, clear: true, wait: 0, hit: [] }),
        gun: (w, owner, x, y) => {
          for (let shot = 0; shot < 5; shot++) w.shots.push({ id: w.nextId++, kind: ShotKind.Bullet, x: x - 0.001 * shot, y, dir: RIGHT, owner, hp: 1, clear: true, wait: 0, hit: [] });
        },
      };
      for (const [name, use] of Object.entries(ways)) {
        for (const [owner, weapons] of [FIRST, SECOND].entries()) {
          const found = new Set<number>();
          for (let seed = 1; seed <= 40; seed++) {
            const w = quarry('Normal', seed);
            use(w, owner, 10 + (seed % 9), 5 + (seed % 7));
            run(w, 2);
            for (const { kind } of w.items) found.add(kind);
          }
          expect([...found].sort((a, b) => a - b), `${name} of player ${owner + 1}`).toEqual(all(weapons));
        }
      }
    });

    it('even if somebody else is hit by it, or it takes several of them: the last one counts', () => {
      const w = quarry();
      const [x, y] = [12, 8];
      expect(isBrick(w.tiles[at(x, y)])).toBe(true);
      w.tiles[at(x, y)] = brick(2);
      const shoot = (owner: number) => {
        w.shots.push({ id: w.nextId++, kind: ShotKind.Bullet, x, y, dir: RIGHT, owner, hp: 1, clear: true, wait: 0, hit: [] });
        run(w, 1);
      };
      shoot(0);
      expect(w.items).toEqual([]);
      shoot(1);
      expect(all(SECOND)).toContain(w.items[0].kind);
    });

    it('with what they chose as long as a slot is empty, and with whatever they have found', () => {
      // In Hard they have just a bomb, or else nobody would ever find anything.
      const hard = quarry('Hard');
      expect(hard.players[0].loadout).toEqual([WEAPON.bomb, null, null]);
      expect(blowUp(hard, 0)).toEqual(all(FIRST));
      // Two found things take up the slots: from now on there is more of those.
      const full = quarry('Hard');
      Object.assign(place(full, 0, 1, 1), { loadout: [WEAPON.bomb, WEAPON.carpet, WEAPON.rocket] });
      expect(blowUp(full, 0)).toEqual(all([WEAPON.bomb, WEAPON.carpet, WEAPON.rocket]));
      // A weapon that is used up is still theirs.
      const used = quarry();
      used.players[0].ammo.fill(0);
      expect(blowUp(used, 0)).toEqual(all(FIRST));
    });

    it('but never with a flashbang when everybody looks at the same screen', () => {
      const w = createWorld(mapIndex('The Quarry'), { ...rules('Normal'), drops: 100 }, [{ name: 'A', order: SECOND }, { name: 'B' }], 1, { slots: 3 });
      expect(blowUp(w, 0)).toEqual(all([WEAPON.carpet, WEAPON.kamikaze]));
    });
  });

  it('drop as often as the host wants', () => {
    const count = (drops: number) => {
      const w = createWorld(mapIndex('Empty Box'), { ...rules('Normal'), drops: drops * 100 }, [{ name: 'A' }, { name: 'B' }], 3);
      place(w, 0, 1, 1);
      place(w, 1, 28, 16);
      let broken = 0;
      for (let n = 0; n < 25; n++) {
        for (let x = 4; x < 26; x++) for (let y = 5; y < 13; y++) w.tiles[at(x, y)] = brick(1);
        broken += 22 * 8;
        w.strikes = [{ id: 900 + n, kind: 0, sx: 0, sy: 0, ex: 14, ey: 9, owner: 0, t0: w.tick, t1: w.tick + 1 }];
        for (const x of [4, 25]) for (let y = 5; y < 13; y++) w.shots.push({ id: 1000 + n * 50 + x + y * 30, kind: ShotKind.Blockbuster, x: x === 4 ? 3.6 : 25.4, y, dir: x === 4 ? RIGHT : LEFT, owner: 0, hp: 2, clear: true, wait: 0, hit: [] });
        run(w, 240);
      }
      return w.items.length / broken;
    };
    expect(count(0)).toBe(0);
    expect(count(1)).toBeCloseTo(1, 1);
    expect(count(0.3)).toBeCloseTo(0.3, 1);
  });

  it('are picked up once, by whoever steps on them, and survive explosions', () => {
    const w = world(2);
    const p = place(w, 0, 5, 5, RIGHT);
    w.items.push({ id: 1, i: at(6, 5), kind: WEAPON.gun, n: 1 }, { id: 2, i: at(8, 5), kind: ITEM_FLAME, n: 1 }, { id: 3, i: at(20, 5), kind: WEAPON.blocklayer, n: 1 });
    place(w, 1, 20, 6);
    run(w, 1, () => [0, BTN_FIRE]);
    place(w, 1, 25, 12);
    run(w, BOMB_FUSE + 5);
    expect(w.items).toHaveLength(3);
    run(w, 40, () => [RIGHT]);
    expect(p.ammo[WEAPON.gun]).toBe(26);
    expect(p.flame).toBe(2);
    expect(w.items.map((i) => i.id)).toEqual([3]);
  });
});

describe('game modes', () => {
  it('come in five, and nonsense is not taken for one', () => {
    expect(MODES.map((m) => m.name)).toEqual(['Normal', 'Infinite', 'Hard', 'Custom 1', 'Custom 2']);
    for (const mode of MODES) expect(isRules(mode.rules)).toBe(true);
    const normal = rules('Normal');
    const withStart = (item: number, amount: unknown) => ({ ...normal, start: normal.start.map((n, i) => (i === item ? amount : n)) });
    for (const good of [withStart(1, 0), withStart(1, 99), withStart(1, INFINITE), { ...normal, drops: 0 }]) expect(isRules(good)).toBe(true);
    const wrong = [null, 5, {}, withStart(1, 100), withStart(1, -1), withStart(1, 1.5), withStart(1, '3'), withStart(ITEM_FLAME, 0), { ...normal, drops: 101 }, { ...normal, drops: null }, { ...normal, start: normal.start.slice(1) }];
    for (const bad of wrong) expect(isRules(bad)).toBe(false);
  });

  it('starts with the ammo from the table', () => {
    for (const online of [false, true]) {
      const w = createWorld(0, rules('Normal'), [{ name: 'A' }, { name: 'B' }], 1, { online });
      const [p] = w.players;
      // Nothing for what is not in the loadout: that has to be found.
      expect(p.ammo).toEqual([1, 25, 2, 0, 0, 0, 1, 0, 1, 0, 0, 2, 0]);
      expect(p.flame).toBe(1);
      const everything = createWorld(0, rules('Normal'), [{ name: 'A' }], 1, { online, slots: WEAPONS.length }).players[0].ammo;
      expect(everything).toEqual([1, 25, 2, 5, 1, 1, 1, 1, 1, 2, 1, 2, online ? 2 : 0]);
      const names = ['Bomb', 'Gun', 'Rocket', 'C4', 'Airstrike', 'Teleport'];
      expect(p.loadout.map((weapon) => WEAPONS[weapon!].name)).toEqual(names);
    }
  });

  it('every power-up gives exactly one', () => {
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
    expect(p.ammo).toEqual([1, ...Array(11).fill(INFINITE), 0]);
    expect(world(2, { mode: 'Infinite', online: true }).players[0].ammo.at(-1)).toBe(3); // flashbangs do run out
    expect(p.flame).toBe(INFINITE);
    p.weapon = WEAPON.gun;
    run(w, 1, () => [BTN_FIRE]);
    expect(p.ammo[WEAPON.gun]).toBe(INFINITE);
  });

  /** Breaks nearly all bricks of The Quarry. Returns what they dropped, and how many there were. */
  const breakAll = (change: Partial<Rules>) => {
    const w = createWorld(mapIndex('The Quarry'), { ...rules('Normal'), ...change }, [{ name: 'A', order: EVERYTHING }], 1);
    const before = w.tiles.filter(isBrick).length;
    for (let n = 0; n < 6; n++) {
      w.strikes.push({ id: 5000 + n, kind: 0, sx: 0, sy: 0, ex: 5 + 9 * (n % 3), ey: 5 + 8 * (n >> 1), owner: 0, t0: w.tick, t1: w.tick + 1 });
      run(w, 1);
    }
    return { kinds: w.items.map((i) => i.kind), broken: before - w.tiles.filter(isBrick).length };
  };

  it('infinite: bricks only drop extra bombs, one in ten', () => {
    const { kinds, broken } = breakAll(rules('Infinite'));
    expect(kinds.length).toBeGreaterThan(5);
    expect(kinds.every((kind) => kind === WEAPON.bomb)).toBe(true);
    expect(kinds.length / broken).toBeCloseTo(0.1, 1);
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

  it('custom: what never runs out does not drop, the rest does, as often as set', () => {
    const start = rules('Normal').start.map((n, item) => (item === WEAPON.gun || item === ITEM_FLAME ? INFINITE : n));
    const { kinds, broken } = breakAll({ start, drops: 100 });
    expect(kinds).toHaveLength(broken);
    expect(kinds).not.toContain(WEAPON.gun);
    expect(kinds).not.toContain(ITEM_FLAME);
    expect(breakAll({ start: start.map(() => INFINITE), drops: 100 }).kinds).toHaveLength(0);
    expect(breakAll({ drops: 0 }).kinds).toHaveLength(0);
  });

  it('custom: without bombs, you start with the first weapon that you do have', () => {
    const start = [0, 0, 0, 0, 0, 7, 0, 0, 2, 0, 4, 0, 5, 3];
    const w = createWorld(0, { start, drops: 0 }, [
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
    const w = createWorld(mapIndex('Empty Box'), { start: [3, 0, 9, 0, 0, 0, 0, 0, 0, 0, 0, 0, 7, 2], drops: 0 }, [{ name: 'A' }], 1);
    const [p] = w.players;
    p.ammo = [1, 4, 1, ...Array(10).fill(0)];
    run(w, BOMB_FUSE + 1, (t) => [FIRE(t)]);
    expect(p.alive).toBe(false);
    run(w, 100);
    expect([p.alive, p.ammo]).toEqual([true, [3, 4, 9, ...Array(10).fill(0)]]);
  });

  it('is a draw when the last two die together', () => {
    const w = world(2);
    place(w, 0, 5, 5);
    place(w, 1, 6, 5);
    const events = run(w, BOMB_FUSE + 1, (t) => [FIRE(t)]);
    expect(of(events, 'end')).toEqual([['end', -1]]);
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

describe('C4', () => {
  /** Two players far from each other. The first one has C4 in hand, and there is some at x, y. */
  const laid = (players = 2, x = 10, y = 8) => {
    const w = world(players);
    const p = place(w, 0, x, y, RIGHT);
    p.weapon = WEAPON.c4;
    p.ammo[WEAPON.c4] = 5;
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
    expect(events.map((e) => e.slice(0, 2))).toEqual([['sfx', 'placeC4'], ['c4', w.charges[0].id]]);
    expect(p.ammo[WEAPON.c4]).toBe(4);
    run(w, 1, () => [BTN_FIRE]);
    expect([w.charges.length, p.ammo[WEAPON.c4]]).toEqual([1, 4]);
    const other = place(w, 1, 12, 8);
    run(w, 60, () => [0, LEFT]);
    expect(other.x).toBeLessThan(8); // walked right over it
    expect([w.charges.length, w.winner]).toEqual([1, null]);
    // On the same tile as that of somebody else is fine, otherwise you would find out about it.
    Object.assign(place(w, 1, 10, 8), { weapon: WEAPON.c4 });
    run(w, 1, () => [0, BTN_FIRE]);
    expect(w.charges.map((c) => [c.x, c.y, c.owner])).toEqual([[10, 8, 0], [10, 8, 1]]);
  });

  it('waits for secondary fire, which sets off all of yours and nobody else\'s, whatever you hold', () => {
    const { w, p } = laid(3);
    place(w, 2, 1, 1);
    place(w, 0, 20, 4);
    run(w, 1, () => [BTN_FIRE]);
    Object.assign(place(w, 1, 5, 14), { weapon: WEAPON.c4 });
    run(w, 1, () => [0, BTN_FIRE]);
    place(w, 1, 28, 16);
    place(w, 0, 15, 8);
    expect(of(run(w, 600), 'blast')).toHaveLength(0);
    p.weapon = WEAPON.gun;
    const events = run(w, 3, (t) => [SECOND(t)]);
    expect(of(events, 'blast').map(([, kind, tiles, by]) => [kind, [...tiles].sort((a, b) => a - b), by])).toEqual([
      ['c4', fiveByFive(10, 8), 0],
      ['c4', fiveByFive(20, 4), 0],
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
      expect(of(events, 'die').map((e) => e.slice(1, 4))).toEqual(dies ? [[1, 0, 'c4']] : []);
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
      expect(of(events, 'c4-')).toHaveLength(1);
      expect(of(events, 'blast').map((e) => [e[1], e[3]])).toEqual(weapon === WEAPON.gun ? [['c4', 0]] : [['rocket', 1], ['c4', 0]]);
      expect(w.shots).toHaveLength(0); // the shot is used up
    }
  });

  it('goes off in any other explosion, a moment later, and sets off bombs itself', () => {
    const set: Record<string, (w: World) => void> = {
      bomb: (w) => w.bombs.push({ id: 900, x: 10, y: 5, range: 4, owner: 1, fuse: 2, hot: false, adrift: false }),
      airstrike: (w) => w.strikes.push({ id: 900, kind: 0, sx: 0, sy: 0, ex: 13, ey: 8, owner: 1, t0: w.tick, t1: w.tick + 2 }),
      rocket: (w) => w.shots.push({ id: 900, kind: ShotKind.Rocket, x: 13, y: 7, dir: RIGHT, owner: 1, hp: 2, clear: true, wait: 0, hit: [] }, { id: 901, kind: ShotKind.Rocket, x: 13, y: 7, dir: LEFT, owner: 0, hp: 2, clear: true, wait: 0, hit: [] }),
      c4: (w) => w.charges.push({ id: 900, x: 11, y: 7, owner: 1, fuse: 2 }),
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
      const mine = events.find(([, what]) => what === 'c4 0');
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
    expect(of(run(w, 90, (t) => [0, FIRE(t)]), 'blast').map((e) => [e[1], e[3]])).toEqual([['c4', 0]]);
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

  it('flies to the crosshair at 12 tiles per second and goes off there', () => {
    const { w, p, events } = thrown(true);
    expect(of(events, 'strike').map(([, s]) => [s.kind, s.ex, s.ey])).toEqual([[StrikeKind.Flash, 22, 8]]);
    expect(p.ammo[WEAPON.flashbang]).toBe(1);
    expect(of(run(w, 59), 'flash')).toHaveLength(0);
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
