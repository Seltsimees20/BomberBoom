import { BRICK_HP, CELLS, GRID_H as H, GRID_W as W } from './constants';
import { FLOOR, USUAL, WALL, brick, isBorder, isBrick, type Board } from './types';

export type Point = { x: number; y: number };
/** Returns '#' wall, 'B' brick or ' ' floor for every tile inside the outer border. */
type Layout = (x: number, y: number, random: () => number) => string;

/** From the first to the last tile, both included. */
export interface Area {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

interface MapDef {
  name: string;
  layout: Layout;
  spawns?: Point[];
  /** Where two teams start instead, if that is somewhere else. */
  sides?: Point[];
  /** Where the hill is. The maps that have one are only for King of the hill, and all the others are not. */
  hill?: Area;
}

const midX = W / 2;
const midY = H / 2;

const pillars: Layout = (x, y) => (x % 2 === 0 && y % 2 === 0 ? '#' : 'B');

const fortress = { top: 3, bottom: H - 4, left: 3, right: W - 4 };
const pincer = { w: Math.floor(W / 2) - 2, h: Math.floor(H / 2) - 2 };

/** Corners first, then the middle of the long sides, then two spots inside. */
const SPAWNS: Point[] = [
  { x: 1, y: 1 },
  { x: W - 2, y: 1 },
  { x: 1, y: H - 2 },
  { x: W - 2, y: H - 2 },
  { x: 15, y: 1 },
  { x: 14, y: H - 2 },
  { x: 8, y: 8 },
  { x: 21, y: 9 },
];

/**
 * King of the hill has maps with roads: nobody has to break a block to get anywhere. The pictures show the left half. The
 * right half is the same, either as in a mirror or turned around, so that everybody has it equally hard.
 *
 * # wall, b blocks, . road, h the hill, 1 where the first of two teams starts
 * 2 3 with four teams or none: two starts in every corner. First everybody gets a corner of their own.
 */
function hillMap(name: string, isTurned: boolean, picture: string): MapDef {
  const rows = picture.trim().split(/\s+/);
  const at = (x: number, y: number) => (x < midX ? rows[y][x] : rows[isTurned ? H - 1 - y : y][W - 1 - x]);
  const all = Array.from({ length: CELLS }, (_, i) => ({ x: i % W, y: Math.floor(i / W) }));
  const hill = all.filter(({ x, y }) => at(x, y) === 'h');
  /** From top to bottom, on the left and on the right. */
  const starts = (sign: string) => {
    const left = all.filter(({ x, y }) => x < midX && at(x, y) === sign);
    return [left, left.map(({ x, y }) => ({ x: W - 1 - x, y: isTurned ? H - 1 - y : y }))];
  };
  const [first, second] = starts('1');
  const corners = ['2', '3'].map((sign) => {
    const [[top, bottom], right] = starts(sign);
    const [above, below] = isTurned ? [right[1], right[0]] : right;
    return { top, bottom, above, below };
  });
  return {
    name,
    layout: (x, y) => ({ '#': '#', b: 'B' })[at(x, y)] ?? ' ',
    // In the order in which teams get them, see STARTS in teams.ts.
    spawns: corners.flatMap(({ top, bottom, above, below }, n) => (n === 0 ? [top, below, bottom, above] : [top, above, bottom, below])),
    // The first ones are close to the middle.
    sides: [first[1], second[2], first[2], second[1], first[3], second[3], first[0], second[0]],
    hill: { left: hill[0].x, top: hill[0].y, right: hill.at(-1)!.x, bottom: hill.at(-1)!.y },
  };
}

const HILLS = [
  hillMap(
    'Crossing',
    false,
    `
    ###############
    #bb..bbbbbbbbbb
    #..2...........
    #..............
    #..bb..bb#bb...
    #3.bb..bb#bb...
    #1.bb..bbbb.hhh
    #1.bb..b#b..hhh
    #...........hhh
    #...........hhh
    #1.bb..b#b..hhh
    #1.bb..bbbb.hhh
    #3.bb..bb#bb...
    #..bb..bb#bb...
    #..............
    #..2...........
    #bb..bbbbbbbbbb
    ###############`,
  ),
  hillMap(
    'Roundabout',
    false,
    `
    ###############
    #..bbbbb.......
    #..bbbb........
    #..bbb...##..bb
    #..bb.2.#bb..bb
    #13....#bb.....
    #1....bbb......
    #..b..b#...hhhh
    #..b.......hhhh
    #..b.......hhhh
    #..b..b#...hhhh
    #1....bbb......
    #13....#bb.....
    #..bb.2.#bb..bb
    #..bbb...##..bb
    #..bbbb........
    #..bbbbb.......
    ###############`,
  ),
  hillMap(
    'Old Town',
    false,
    `
    ###############
    #....2.........
    #..............
    #..##b..b##..b#
    #..b#b..b#b..bb
    #3.bb#..#bb..bb
    #1..........hhh
    #1..........hhh
    #..#bb..bb..hhh
    #..bb#..#b..hhh
    #1..........hhh
    #1..........hhh
    #3.bb#..#bb..bb
    #..b#b..b#b..bb
    #..##b..b##..b#
    #..............
    #....2.........
    ###############`,
  ),
  hillMap(
    'Canyon',
    false,
    `
    ###############
    #...2..bb#.....
    #......bb#.....
    #..bb........bb
    #..bb........bb
    #3.bb..bb#...bb
    #1.....bb#b....
    #1.....##b.hhhh
    #...b......hhhh
    #...b......hhhh
    #1.....##b.hhhh
    #1.....bb#b....
    #3.bb..bb#...bb
    #..bb........bb
    #..bb........bb
    #......bb#.....
    #...2..bb#.....
    ###############`,
  ),
  hillMap(
    'Twister',
    true,
    `
    ###############
    #...2.....bbbbb
    #.........bbbbb
    #..bbb#bb..b#bb
    #..b#bbbb..bbbb
    #3.bbb..bb.....
    #1......##.....
    #1......b#..hhh
    #...........hhh
    #...........hhh
    #1..b#..bb..hhh
    #1..bb..bb.....
    #3.bbb..#b.....
    #..b#b..bbb..bb
    #..bbb.......b#
    #............bb
    #...2....bb..bb
    ###############`,
  ),
  hillMap(
    'Fort',
    false,
    `
    ###############
    #......2.......
    #..............
    #..bb..bb..bb..
    #..bb..bb..bb..
    #3......######.
    #1......#......
    #1.b#b..#..hhhh
    #..........hhhh
    #..........hhhh
    #1.b#b..#..hhhh
    #1......#......
    #3......######.
    #..bb..bb..bb..
    #..bb..bb..bb..
    #..............
    #......2.......
    ###############`,
  ),
];

export const MAPS: MapDef[] = [
  { name: 'Classic', layout: pillars },
  {
    name: 'Open Arena',
    layout: (x, y) => {
      if (Math.abs(x - midX) === 2 && Math.abs(y - midY) === 2) return '#';
      return x % 4 === 0 && y % 4 === 0 ? 'B' : ' ';
    },
  },
  {
    name: 'Crossroads',
    layout: (x, y) => (y === midY || y === midY - 1 || x === midX || x === midX - 1 ? ' ' : 'B'),
  },
  {
    // The corridors run through the walls. In the first version every strip was sealed off,
    // so two players in different strips could never reach each other on foot.
    name: 'The Tunnels',
    layout: (x, y) => (y % 4 === 0 ? ' ' : x % 4 === 0 ? '#' : 'B'),
  },
  {
    name: 'The Fortress',
    layout: (x, y) => {
      const { top, bottom, left, right } = fortress;
      if (x < left || x > right || y < top || y > bottom) return ' ';
      return x === left || x === right || y === top || y === bottom ? '#' : 'B';
    },
    // Everyone starts outside the fortress walls.
    spawns: [...SPAWNS.slice(0, 6), { x: 1, y: 8 }, { x: W - 2, y: 9 }],
  },
  { name: 'Empty Box', layout: () => ' ' },
  { name: 'Maze Runner', layout: pillars },
  {
    name: 'Twin Peaks',
    layout: (x, _y, random) => {
      const peak = Math.floor(W / 4);
      const inBand = (x > 2 && x < peak) || (x > W - peak - 1 && x < W - 3);
      return inBand && random() > 0.1 ? 'B' : ' ';
    },
  },
  { name: 'Checkers', layout: (x, y) => ((x + y) % 2 === 0 ? 'B' : ' ') },
  {
    name: 'The Colosseum',
    layout: (x, y) => {
      const dx = x - midX;
      const dy = y - midY;
      const d = (dx / (W / 3)) ** 2 + (dy / (H / 3)) ** 2;
      if (Math.abs(d - 1) < 0.05 && Math.abs(dx) > 2 && Math.abs(dy) > 2) return '#';
      return d < 1 ? 'B' : ' ';
    },
  },
  {
    name: 'Scattered Isles',
    layout: (x, y) => {
      const ix = x - (x % 4);
      const iy = y - (y % 4);
      const island = ix > 1 && ix < W - 2 && iy > 1 && iy < H - 2 && x - ix < 2 && y - iy < 2;
      if (!island) return ' ';
      return x === ix && y === iy ? '#' : 'B';
    },
  },
  { name: 'The Grid', layout: (x, y) => (x % 4 === 0 && y % 4 === 0 ? '#' : 'B') },
  { name: 'The Quarry', layout: () => 'B' },
  {
    name: 'Pincer Movement',
    layout: (x, y) => {
      const { w, h } = pincer;
      const topLeft = x >= 3 && x < w && y >= 3 && y < h && (x === 3 || y === 3 || y === h - 1);
      const bottomRight =
        x >= W - w && x < W - 3 && y >= H - h && y < H - 3 && (x === W - 4 || y === H - h || y === H - 4);
      return topLeft || bottomRight ? '#' : 'B';
    },
  },
  ...HILLS,
];

export function isInside({ left, top, right, bottom }: Area, { x, y }: Point) {
  const [gx, gy] = [Math.round(x), Math.round(y)];
  return gx >= left && gx <= right && gy >= top && gy <= bottom;
}

export const spawnsFor = (map: number, teams = 0): Point[] => (teams === 2 && MAPS[map].sides) || (MAPS[map].spawns ?? SPAWNS);

/** Clears the start tile and the four around it, so nobody is walled in. */
export function clearSpawn(board: Board, at: Point, changed?: (i: number) => void) {
  for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const x = at.x + dx;
    const y = at.y + dy;
    const i = y * board.width + x;
    if (isBorder(board, x, y) || board.tiles[i] === FLOOR) continue;
    board.tiles[i] = FLOOR;
    changed?.(i);
  }
}

/** `starts` is where players begin, which has to be free. */
export function buildTiles(map: number, starts: Point[], random: () => number): Uint8Array {
  const tiles = new Uint8Array(CELLS);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const c = isBorder(USUAL, x, y) ? '#' : MAPS[map].layout(x, y, random);
      tiles[y * W + x] = c === '#' ? WALL : c === 'B' ? brick(BRICK_HP) : FLOOR;
    }
  }
  for (const start of starts) clearSpawn({ ...USUAL, tiles }, start);
  return tiles;
}

/** Whether the bombs of anybody can get at a block at all. If not, there is never anything to find. */
export const hasBlocks = (map: number) => {
  const starts = spawnsFor(map);
  const tiles = buildTiles(map, starts, () => 1);
  const reached = new Set(starts.map(({ x, y }) => y * W + x));
  for (const i of reached) {
    for (const next of [i - 1, i + 1, i - W, i + W]) {
      if (isBrick(tiles[next])) return true;
      if (tiles[next] === FLOOR) reached.add(next);
    }
  }
  return false;
};

/** One of these maps by chance, but not the last one again if there are others. */
export function pickMap(maps: number[], last: number | null, random: () => number = Math.random) {
  const others = maps.filter((map) => map !== last);
  const from = others.length > 0 ? others : maps;
  return from[Math.floor(random() * from.length)];
}
