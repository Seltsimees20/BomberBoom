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
  VORTEX_TICKS,
  WEAPON,
  WEAPONS,
} from '../src/game/constants';
import { createWorld, stepWorld } from '../src/game/engine';
import { MAPS, buildTiles, isBorder, spawnsFor } from '../src/game/maps';
import { BTN_FIRE, BTN_NEXT, BTN_PREV, FLOOR, ShotKind, WALL, brick, btnWeapon, fort, isBrick } from '../src/game/types';
import { DOWN, LEFT, RIGHT, UP, at, mapIndex, of, place, run, world } from './helpers';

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
      const tiles = buildTiles(m, MAX_PLAYERS, crowded);
      for (let i = 0; i < tiles.length; i++) {
        if (isBorder(i % GRID_W, Math.floor(i / GRID_W))) expect(tiles[i]).toBe(WALL);
      }
    }
  });

  it('gives all 8 players their own start, and everyone can dig their way to everyone else', () => {
    for (let m = 0; m < MAPS.length; m++) {
      const tiles = buildTiles(m, MAX_PLAYERS, crowded);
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
        const tiles = buildTiles(m, MAX_PLAYERS, crowded);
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
  it('turns first, waits 100 ms, then moves at exactly 9 tiles per second', () => {
    const w = world(1);
    const p = place(w, 0, 5, 5, DOWN);
    run(w, 6, () => [RIGHT]);
    expect(p.dir).toBe(RIGHT);
    expect(p.x).toBe(5);
    run(w, 60, () => [RIGHT]);
    expect(p.x).toBeCloseTo(5 + 9, 6);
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
    w.players[0].order = [9, 8, 7, 6, 5, 4, 3, 2, 1, 0];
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
  it('follows the drop table: 80 % of bricks, weights adding up to 106', () => {
    expect(ITEM_WEIGHTS.reduce((s, [, n]) => s + n, 0)).toBe(106);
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
    for (const [item, weight] of ITEM_WEIGHTS) expect((counts.get(item) ?? 0) / drops).toBeCloseTo(weight / 106, 1);
  });

  it('are picked up once, by whoever steps on them, and survive explosions', () => {
    const w = world(2);
    const p = place(w, 0, 5, 5, RIGHT);
    w.items.push({ id: 1, i: at(6, 5), kind: WEAPON.gun }, { id: 2, i: at(8, 5), kind: ITEM_FLAME }, { id: 3, i: at(20, 5), kind: WEAPON.blocklayer });
    place(w, 1, 20, 6);
    run(w, 1, () => [0, BTN_FIRE]);
    place(w, 1, 25, 12);
    run(w, BOMB_FUSE + 5);
    expect(w.items).toHaveLength(3);
    run(w, 40, () => [RIGHT]);
    expect(p.ammo[WEAPON.gun]).toBe(35);
    expect(p.flame).toBe(2);
    expect(w.items.map((i) => i.id)).toEqual([3]);
  });
});

describe('game modes', () => {
  it('starts with the ammo from the table', () => {
    const [p] = world(2).players;
    expect(p.ammo).toEqual([1, 25, 2, 5, 1, 1, 1, 1, 1, 2]);
    expect(p.flame).toBe(1);
    expect(WEAPONS.map((x) => x.pickup)).toEqual([1, 10, 2, 1, 5, 1, 1, 1, 1, 2]);
  });

  it('infinite ammo: everything at 999 and never used up, but still one bomb', () => {
    const w = world(2, { infinite: true });
    const p = place(w, 0, 5, 5, RIGHT);
    expect(p.ammo).toEqual([1, ...Array(9).fill(INFINITE)]);
    expect(p.flame).toBe(INFINITE);
    p.weapon = WEAPON.gun;
    run(w, 1, () => [BTN_FIRE]);
    expect(p.ammo[WEAPON.gun]).toBe(INFINITE);
  });

  it('infinite ammo: bricks only drop extra bombs', () => {
    const w = world(1, { map: 'The Quarry', infinite: true });
    for (let n = 0; n < 6; n++) {
      w.strikes.push({ id: 5000 + n, kind: 0, sx: 0, sy: 0, ex: 5 + 9 * (n % 3), ey: 5 + 8 * (n >> 1), owner: 0, t0: w.tick, t1: w.tick + 1 });
      run(w, 1);
    }
    expect(w.items.length).toBeGreaterThan(5);
    expect(w.items.every((i) => i.kind === WEAPON.bomb)).toBe(true);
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
      const w = createWorld(mapIndex('Twin Peaks'), true, Array.from({ length: 8 }, (_, i) => ({ name: `${i}` })), 42);
      let r = 7;
      const rnd = () => (r = (r * 48271) % 2147483647) / 2147483647;
      for (let t = 0; t < 3000; t++) {
        stepWorld(w, w.players.map(() => [{ btn: Math.floor(rnd() * 5) | (rnd() < 0.05 ? BTN_FIRE : 0) | (rnd() < 0.05 ? btnWeapon(Math.floor(rnd() * 10)) : 0), view: w.tick + 1 }]));
      }
      return JSON.stringify([w.players, [...w.tiles], w.items, w.bombs]);
    };
    expect(play()).toBe(play());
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
