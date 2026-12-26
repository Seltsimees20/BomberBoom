import { describe, expect, it } from 'vitest';
import { GRID_H, GRID_W, WEAPON } from '../src/game/constants';
import { BTN_FIRE, DX, DY, FLOOR, USUAL, WALL, brick, isBorder, type Dir, type World } from '../src/game/types';
import type { Frame, FramePlayer } from '../src/play/session';
import { blinded, inView, sees, sight } from '../src/play/sight';
import { DOWN, LEFT, RIGHT, UP, at, place, run, world } from './helpers';

/** The picture of a world, as far as the crosshair cares. */
const picture = (w: World) => ({ width: w.width, height: w.height, tiles: w.tiles, bombs: w.bombs, charges: w.charges, players: w.players, friendlyFire: w.friendlyFire }) as unknown as Frame;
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
