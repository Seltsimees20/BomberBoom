import { describe, expect, it } from 'vitest';
import { GRID_H, GRID_W, WEAPON } from '../src/game/constants';
import { isBorder } from '../src/game/maps';
import { BTN_FIRE, DX, DY, FLOOR, type Dir, type World } from '../src/game/types';
import type { Frame, FramePlayer } from '../src/play/session';
import { sight } from '../src/play/sight';
import { RIGHT, at, place, run, world } from './helpers';

/** The picture of a world, as far as the crosshair cares. */
const picture = (w: World) => ({ tiles: w.tiles, bombs: w.bombs, players: w.players }) as unknown as Frame;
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
      const w = world(4, { map: ['Classic', 'Open Arena', 'Empty Box', 'Scattered Isles', 'Maze Runner'][n % 5], seed: n });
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
      if (isBorder(end.x, end.y)) {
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
    for (const weapon of [WEAPON.bomb, WEAPON.airstrike, WEAPON.fortify, WEAPON.teleport, WEAPON.implosion]) {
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
});
