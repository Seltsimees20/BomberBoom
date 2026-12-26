// What the screens show: the game in windows of any size, and the films in the tutorial.

import { describe, expect, it } from 'vitest';
import { GRID_H, GRID_W, TPS, WEAPON, WEAPONS } from '../src/game/constants';
import { WALL, isBrick, isFort, type GameEvent } from '../src/game/types';
import { Film, SCENES, type SceneName } from '../src/play/scenes';
import { arrange, type Situation } from '../src/ui/layout';
import { of } from './helpers';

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
    expect([loadout.includes(WEAPON.rocket), loadout.includes(WEAPON.blocklayer), ammo[WEAPON.gun]]).toEqual([true, false, 50]);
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
  });
});
