import { describe, expect, it } from 'vitest';
import { GRID_H, GRID_W } from '../src/game/constants';
import { arrange, type Situation } from '../src/ui/layout';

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
