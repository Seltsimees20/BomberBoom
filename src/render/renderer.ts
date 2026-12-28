// Paints the board on a canvas. The floor and bricks are kept as one finished picture and only
// repainted where a tile changed, so a full board with 8 players stays smooth.

import { AIRSTRIKE_RADIUS, BOMB_FUSE, BRICK_HP, BULLET_SPEED, FORT_RADIUS, FORT_WALL, GRID_H, GRID_W, INFINITE, ITEM_FLAME, TPS, VORTEX_RADIUS, WEAPON, WEAPONS, WHEEL_REST, fateOn } from '../game/constants';
import {
  AUTO_PISTOL,
  AUTO_SHOTGUN,
  AUTO_SNIPER,
  BURST_PISTOL,
  COUNTER,
  DUALS,
  FIREBOMB,
  FIRE_RADIUS,
  FRAG,
  FRAG_RADIUS,
  GUNS,
  HIT_PLAYER,
  LIGHT_RIFLE,
  MACHINE_GUN,
  QUIET_RIFLE,
  QUIET_SMG,
  REVOLVER,
  RIFLE,
  SCOUT,
  SHOTGUN,
  SMG,
  SMOKE,
  SMOKE_RADIUS,
  SNIPER,
  TERRORISTS,
  armName,
  castRay,
  fireAt,
  isThrown,
  partsOf,
  reaches,
  ticksFor,
} from '../game/plant';
import type { Area } from '../game/maps';
import { BIG_MAPS, Zone, type BigMap, type Colors } from '../game/sites';
import { TEAMS } from '../game/teams';
import { DX, DY, FLOOR, ShotKind, StrikeKind, WALL, block, columnOf, hpOf, isBlock, isFort, rowOf, type BlastKind, type Board, type Burst, type GameEvent, type Point } from '../game/types';
import type { Frame, FramePlayer } from '../play/session';
import { blinded, clarityOf, inView, isHidden, isUnseen, type View } from '../play/sight';
import { FACE, HOT_BOMB, ICONS, SPRITES, angleOf, dataUrl, playerSvg, FIELDS, fatePicture, turnOf, wheelOf } from './sprites';

const FONT = '"Press Start 2P", monospace';
const TELEPORT_COLOR = '#9f7aea';
/** The hill, while nobody is there. */
const HILL_COLOR = '#facc15';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  size: number;
  color: string;
  /** What has been thrown out of a gun: so many times longer than it is wide, turning, and it comes to rest at this height. */
  shell?: { length: number; turn: number; ground: number };
}

interface Ring {
  x: number;
  y: number;
  color: string;
  age: number;
  size: number;
}

/** The light of a flashbang, for a moment, on all the tiles it reaches. */
interface Flare {
  x: number;
  y: number;
  tiles: number[];
  age: number;
}
const FLARE_TIME = 0.5;

/** A blinded player sees nothing at first, and then more and more. */
const BLIND_PART = 0.55;

/** Somebody has just fired: what with, how long ago, and which way the flash is turned. */
interface Bang {
  weapon: number;
  age: number;
  turn: number;
}

/** Where a bullet has hit a wall or a brick. */
interface Mark extends Point {
  tile: number;
  age: number;
  size: number;
}
const MARK_TIME = 9;

/** What a sniper's bullet leaves in the air: a bright line for a blink, and then some smoke. */
interface Trace {
  from: Point;
  to: Point;
  age: number;
  /** Compared with the big sniper rifle. */
  wide: number;
}
const TRACE_TIME = 0.8;
const BEAM_TIME = 0.09;

/** One of our own has hit somebody. */
interface Hit extends Point {
  age: number;
  isKill: boolean;
}
const HIT_TIME = 0.3;

interface Label {
  x: number;
  y: number;
  text: string;
  color: string;
  age: number;
}

const images = new Map<string, HTMLImageElement>();

/** Loads an SVG once. Returns it when it can be drawn. */
function image(source: string) {
  let img = images.get(source);
  if (!img) {
    img = new Image();
    img.src = dataUrl(source);
    images.set(source, img);
  }
  return img.complete && img.naturalWidth > 0 ? img : null;
}

for (const source of [...Object.values(SPRITES), HOT_BOMB, FACE]) image(source);

const CRACKS = [
  [[0.5, 0.06], [0.42, 0.3], [0.56, 0.46]],
  [[0.56, 0.46], [0.4, 0.7], [0.5, 0.94]],
  [[0.56, 0.46], [0.8, 0.4], [0.94, 0.56]],
  [[0.42, 0.3], [0.2, 0.36], [0.06, 0.24]],
];

const USUAL_COLORS: Colors = { floor: '#6b7280', line: '#657080', wall: '#374151', wallEdge: '#1f2937', wallLight: '#4b5768', wallDark: '#2b3543' };
/** Where people can plant, and where the two sides start. */
const ZONE_COLORS: Record<number, string> = {
  [Zone.A]: 'rgba(220,38,38,.2)',
  [Zone.B]: 'rgba(37,99,235,.2)',
  [Zone.Terrorists]: 'rgba(245,158,11,.14)',
  [Zone.Counter]: 'rgba(59,143,243,.12)',
};
const LETTERS = { A: '#b91c1c', B: '#1d4ed8' };

/** Draws one tile. Also used for map previews, where tiles are only a few pixels big. */
export function paintTile(ctx: CanvasRenderingContext2D, x: number, y: number, t: number, tile: number, shaded: boolean, colors = USUAL_COLORS) {
  const box = (color: string, x0: number, y0: number, x1: number, y1: number) => {
    ctx.fillStyle = color;
    const left = Math.round(x0 * t);
    const top = Math.round(y0 * t);
    ctx.fillRect(x + left, y + top, Math.round(x1 * t) - left, Math.round(y1 * t) - top);
  };
  if (tile === FLOOR) {
    box(colors.floor, 0, 0, 1, 1);
    if (t < 12) return;
    box(colors.line, 0, 0.97, 1, 1);
    box(colors.line, 0.97, 0, 1, 1);
    if (shaded) box('rgba(11,15,23,.26)', 0, 0, 1, 0.16);
    return;
  }
  const e = 0.05;
  if (tile === WALL) {
    box(colors.wallEdge, 0, 0, 1, 1);
    box(colors.wall, e, e, 1 - e, 1 - e);
    if (t < 12) return;
    box(colors.wallLight, e, e, 1 - e, e + 0.09);
    box(colors.wallLight, e, e, e + 0.09, 1 - e);
    box(colors.wallDark, e, 1 - e - 0.09, 1 - e, 1 - e);
    box(colors.wallDark, 1 - e - 0.09, e, 1 - e, 1 - e);
    return;
  }

  const strong = isFort(tile);
  const hp = hpOf(tile);
  const whole = strong && hp > 5;
  const isPut = isBlock(tile);
  const [base, edge, light] = isPut
    ? ['#c07f1c', '#7c4a0c', '#e0a43a']
    : !strong
      ? ['#a16207', '#854d0e', '#b97a14']
      : whole
        ? ['#713f12', '#422006', '#87501b']
        : ['#eab308', '#ca8a04', '#f7cf3c'];
  box(edge, 0, 0, 1, 1);
  if (t < 12) {
    // Too small for a brick pattern: one brick per tile, with a line of mortar.
    ctx.fillStyle = base;
    ctx.fillRect(x, y, t - 1, t - 1);
    return;
  }
  // Three rows of bricks with staggered joints.
  const rows = [[e, 0.32], [0.37, 0.63], [0.68, 1 - e]];
  rows.forEach(([top, bottom], row) => {
    const joints = row === 1 ? [e, 0.47, 0.53, 1 - e] : [e, 0.24, 0.3, 0.7, 0.76, 1 - e];
    for (let i = 0; i < joints.length; i += 2) {
      box(base, joints[i], top, joints[i + 1], bottom);
      box(light, joints[i], top, joints[i + 1], top + 0.06);
    }
  });
  if (whole) for (const [cx, cy] of [[0.13, 0.13], [0.87, 0.13], [0.13, 0.87], [0.87, 0.87]]) box('#eab308', cx - 0.05, cy - 0.05, cx + 0.05, cy + 0.05);
  if (isPut) {
    // Somebody has put it there: it has a steel frame around it.
    const f = 0.11;
    box('#64748b', 0, 0, 1, f);
    box('#64748b', 0, 0, f, 1);
    box('#475569', 0, 1 - f, 1, 1);
    box('#475569', 1 - f, 0, 1, 1);
    box('#a9b8cc', 0, 0, 1, 0.04);
    box('#1e293b', 0, 0.96, 1, 1);
    for (const [cx, cy] of [[0, 0], [1 - f, 0], [0, 1 - f], [1 - f, 1 - f]]) box('#cbd5e1', cx + 0.03, cy + 0.03, cx + 0.08, cy + 0.08);
  }

  const cracks = whole ? 10 - hp : 5 - hp;
  if (cracks <= 0) return;
  ctx.strokeStyle = 'rgba(20,10,2,.85)';
  ctx.lineWidth = Math.max(1, t * 0.05);
  ctx.beginPath();
  for (const line of CRACKS.slice(0, cracks)) {
    line.forEach(([px, py], i) => (i ? ctx.lineTo(x + px * t, y + py * t) : ctx.moveTo(x + px * t, y + py * t)));
  }
  ctx.stroke();
}

/** A square explosion in pieces that are as big as a tile. */
function squaresOf({ x, y, reach }: Burst) {
  const steps = Array.from({ length: 2 * reach + 1 }, (_, n) => n - reach);
  return steps.flatMap((dy) => steps.flatMap((dx) => partsOf({ x: x + dx, y: y + dy, reach: 0, isCross: false })));
}

/** Fire colours from the outside in. */
const FIRE: Record<BlastKind, [edge: string, middle: string, core: string]> = {
  bomb: ['#ea580c', '#facc15', '#fffbeb'],
  rocket: ['#b91c1c', '#f97316', '#fde68a'],
  air: ['#7f1d1d', '#dc2626', '#fca5a5'],
  kamikaze: ['#be123c', '#fb923c', '#ffffff'],
  satchel: ['#9a3412', '#fb923c', '#fef3c7'],
  frag: ['#b45309', '#f59e0b', '#fef9c3'],
  c4: ['#7f1d1d', '#f97316', '#ffffff'],
};
/** How much each of them shakes the board. */
const SHAKES: Record<BlastKind, number> = { bomb: 0.3, rocket: 0.55, air: 0.8, kamikaze: 1, satchel: 0.5, frag: 0.45, c4: 1 };

const spots = new Map<BigMap, { name: 'A' | 'B'; x: number; y: number }[]>();
/** In each bombsite the free place of 3 x 3 tiles that is closest to its middle. */
function freeSpots(big: BigMap) {
  const known = spots.get(big);
  if (known) return known;
  const isFree = (i: number, zone: number) => big.tiles[i] === FLOOR && big.zones[i] === zone;
  const found = big.middles.map(({ name, ...middle }) => {
    const zone = name === 'A' ? Zone.A : Zone.B;
    const around = [-1, 0, 1].flatMap((dy) => [-1, 0, 1].map((dx) => dy * big.width + dx));
    const places = [...big.tiles.keys()].filter((i) => around.every((step) => isFree(i + step, zone))).map((i) => ({ x: columnOf(big, i), y: rowOf(big, i) }));
    const far = (at: Point) => Math.hypot(at.x - middle.x, at.y - middle.y);
    return { name, ...(places.length > 0 ? places.reduce((best, at) => (far(at) < far(best) ? at : best)) : middle) };
  });
  spots.set(big, found);
  return found;
}

/** When all of a big board is in view, its floor is kept in a picture of at most so many pixels. */
const MOST_PIXELS = 9_000_000;
/** Otherwise only what is in view, and a bit more: the board shakes, and there are parts of tiles at the edges. */
const EXTRA = 2;
/** So far it can move when it shakes, in tiles. */
const JOLT = 0.2;

/** What flies through the air, and how big it is. */
const THINGS: Record<StrikeKind, [name: keyof typeof SPRITES, scale: number]> = {
  [StrikeKind.Plane]: ['airstrike', 1.7],
  [StrikeKind.Implosion]: ['implosion', 1.2],
  [StrikeKind.Fortify]: ['fortify', 1.2],
  [StrikeKind.Flash]: ['flashbang', 0.8],
  [StrikeKind.Frag]: ['frag', 0.8],
  [StrikeKind.Smoke]: ['smoke', 0.8],
  [StrikeKind.Fire]: ['firebomb', 0.8],
};

/** How a gun looks when somebody fires it. Everything is in tiles, only the height of the barrel is that in its picture. */
interface Look {
  /** How far in front of them it is, and how big. */
  far: number;
  size: number;
  barrel: number;
  /** How big the flash is, or 0 if there is none, how far the gun jumps back, and how long and wide the streak of a bullet is. */
  flash: number;
  recoil: number;
  streak: [length: number, width: number];
  /** What falls out of it. */
  shell?: string;
  /** There are two of them, so far to the left and to the right. They take turns. */
  twin?: number;
}
const BRASS = '#fbbf24';
const LOOKS: Record<number, Look> = {
  [WEAPON.gun]: { far: 0.5, size: 0.46, barrel: 12, flash: 0.8, recoil: 0.1, streak: [0.8, 0.1], shell: BRASS },
  [DUALS]: { far: 0.48, size: 0.42, barrel: 11.8, flash: 0.75, recoil: 0.11, streak: [0.75, 0.09], shell: BRASS, twin: 0.23 },
  [BURST_PISTOL]: { far: 0.5, size: 0.5, barrel: 12, flash: 0.8, recoil: 0.09, streak: [0.8, 0.1], shell: BRASS },
  [AUTO_PISTOL]: { far: 0.46, size: 0.54, barrel: 11.8, flash: 0.75, recoil: 0.07, streak: [0.65, 0.08], shell: BRASS },
  [REVOLVER]: { far: 0.5, size: 0.54, barrel: 11.5, flash: 1.2, recoil: 0.2, streak: [1, 0.14] },
  [SMG]: { far: 0.42, size: 0.66, barrel: 12.5, flash: 0.7, recoil: 0.06, streak: [0.65, 0.08], shell: BRASS },
  [SHOTGUN]: { far: 0.42, size: 0.84, barrel: 12.4, flash: 1.5, recoil: 0.24, streak: [0.45, 0.09], shell: '#dc2626' },
  [QUIET_SMG]: { far: 0.42, size: 0.7, barrel: 11.8, flash: 0, recoil: 0.05, streak: [0.4, 0.06], shell: BRASS },
  [AUTO_SHOTGUN]: { far: 0.42, size: 0.8, barrel: 11.6, flash: 1.3, recoil: 0.16, streak: [0.4, 0.08], shell: '#dc2626' },
  [SCOUT]: { far: 0.46, size: 0.9, barrel: 11.9, flash: 1.2, recoil: 0.18, streak: [2, 0.11], shell: BRASS },
  [LIGHT_RIFLE]: { far: 0.42, size: 0.76, barrel: 13.3, flash: 0.9, recoil: 0.08, streak: [0.9, 0.09], shell: BRASS },
  [QUIET_RIFLE]: { far: 0.44, size: 0.82, barrel: 12.9, flash: 0, recoil: 0.06, streak: [0.5, 0.07], shell: BRASS },
  [AUTO_SNIPER]: { far: 0.46, size: 0.94, barrel: 13.6, flash: 1.3, recoil: 0.16, streak: [2, 0.12], shell: BRASS },
  [RIFLE]: { far: 0.44, size: 0.8, barrel: 13.6, flash: 0.95, recoil: 0.09, streak: [1, 0.1], shell: BRASS },
  [WEAPON.rocket]: { far: 0.4, size: 0.66, barrel: 16, flash: 1.4, recoil: 0.2, streak: [1, 0.1] },
  [MACHINE_GUN]: { far: 0.42, size: 0.92, barrel: 12.4, flash: 1.1, recoil: 0.08, streak: [1.1, 0.12], shell: BRASS },
  [SNIPER]: { far: 0.5, size: 1, barrel: 12.2, flash: 1.6, recoil: 0.26, streak: [2, 0.14], shell: BRASS },
};
/** In the usual games nobody has their gun in their hands. */
const EMPTY_HANDED = 0.55;
/** What is left of a block. */
const CHIPS = ['#c07f1c', '#7c4a0c', '#64748b'];
const looksOf = (weapon?: number) => LOOKS[weapon ?? WEAPON.gun] ?? LOOKS[WEAPON.gun];
const FLASH_LENGTH = 0.075;
const RECOIL_TIME = 0.13;
/** Which gun makes which sound. */
const SHOTS_BY_SOUND = new Map<string, number>(Object.entries(GUNS).map(([weapon, { sound }]) => [sound, Number(weapon)]));

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  /** Device pixels per tile. */
  private t = 0;
  private ground = document.createElement('canvas');
  /** How many tiles there are in it, and how many pixels each of them has. */
  private size = { cols: 0, rows: 0, tile: 0 };
  /** For each place in it, what is painted there. A tile keeps its place while the view moves across the board. */
  private painted = new Int32Array();
  /** Which board it is, and how it looked in the last picture. */
  private board = { width: 0, height: 0, map: -1 };
  private tiles = new Uint8Array();
  /** Which part of the board is on the canvas, in tiles. */
  private view: View = { x: 0, y: 0, width: GRID_W };
  private cache = new Map<string, HTMLCanvasElement>();
  private particles: Particle[] = [];
  private rings: Ring[] = [];
  private labels: Label[] = [];
  private flares: Flare[] = [];
  /** By slot. */
  private bangs = new Map<number, Bang>();
  /** With which of two guns somebody has fired last, -1 for the one on their left. */
  private sides = new Map<number, number>();
  private marks: Mark[] = [];
  private traces: Trace[] = [];
  private hits: Hit[] = [];
  /** The shots of the last picture, by their ids. */
  private flying = new Map<number, Frame['shots'][number]>();
  /** Told where a bullet has hit a wall or a brick. */
  onImpact: ((at: Point) => void) | null = null;
  /** How far the picture has been pushed by a shot of our own, in tiles. */
  private push = { x: 0, y: 0 };
  /** Who cannot see anything at the moment: since when, and for how long. */
  private blind = new Map<number, { from: number; time: number }>();
  private shake = 0;
  private lastTime = 0;
  private seconds = 0;
  private last: Frame | null = null;
  private calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

  /** How many tiles fit on the canvas when they have their usual size. */
  constructor(
    private canvas: HTMLCanvasElement,
    private cols = GRID_W,
    private rows = GRID_H,
  ) {
    this.ctx = canvas.getContext('2d', { alpha: false })!;
  }

  /** Sets the sharpness: how many real pixels one tile covers. */
  resize(tile: number) {
    tile = Math.max(8, Math.min(96, Math.round(tile)));
    if (tile === this.t) return;
    this.t = tile;
    this.canvas.width = this.cols * tile;
    this.canvas.height = this.rows * tile;
    this.size.tile = 0;
    this.cache.clear();
  }

  /** Makes space for the floor. */
  private lay({ width, height, map }: Frame) {
    if (width !== this.board.width || height !== this.board.height || map !== this.board.map) {
      this.board = { width, height, map };
      this.tiles = new Uint8Array(width * height).fill(255);
      this.size.tile = 0;
    }
    const isClose = this.view.width < this.cols + 0.01;
    const cols = isClose ? Math.min(width, this.cols + EXTRA) : width;
    const rows = isClose ? Math.min(height, this.rows + EXTRA) : height;
    const tile = isClose ? this.t : Math.min(this.t, Math.floor(Math.sqrt(MOST_PIXELS / (width * height))));
    if (cols === this.size.cols && rows === this.size.rows && tile === this.size.tile) return;
    this.size = { cols, rows, tile };
    this.ground.width = cols * tile;
    this.ground.height = rows * tile;
    this.painted = new Int32Array(cols * rows).fill(-1);
  }

  /** The edges of what is on the canvas, in tiles. */
  private get edges() {
    const { x, y, width } = this.view;
    return { left: x, top: y, right: x + width, bottom: y + (width * this.rows) / this.cols };
  }

  /** A picture painted once at the right size. */
  private stamp(key: string, size: number, paint: (ctx: CanvasRenderingContext2D, size: number) => boolean) {
    const ready = this.cache.get(key);
    if (ready) return ready;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    if (!paint(canvas.getContext('2d')!, size)) return null;
    this.cache.set(key, canvas);
    return canvas;
  }

  private sprite(key: string, source: string, scale = 1) {
    return this.stamp(`${key}@${scale}`, Math.round(this.t * scale), (ctx, size) => {
      const img = image(source);
      if (img) ctx.drawImage(img, 0, 0, size, size);
      return img !== null;
    });
  }

  /** Draws a picture centred on a point given in tiles. */
  private put(picture: HTMLCanvasElement | null, x: number, y: number, { angle = 0, scale = 1, alpha = 1, isFlipped = false } = {}) {
    if (!picture || alpha <= 0) return;
    const { ctx, t } = this;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate((x + 0.5) * t, (y + 0.5) * t);
    if (angle) ctx.rotate(angle);
    if (scale !== 1 || isFlipped) ctx.scale(scale, isFlipped ? -scale : scale);
    ctx.drawImage(picture, -picture.width / 2, -picture.height / 2);
    ctx.restore();
  }

  // --- Effects ---------------------------------------------------------------

  effect = (e: GameEvent) => {
    const frame = this.last;
    if (!frame) return;
    switch (e[0]) {
      case 'tile': {
        const before = this.tiles[e[1]];
        if (before === 255 || !this.isNear(columnOf(frame, e[1]), rowOf(frame, e[1]))) break;
        if (e[2] === block(BRICK_HP)) this.scatter(columnOf(frame, e[1]), rowOf(frame, e[1]), ['#e7e5e4', '#a8a29e'], 6, 2.4, 0.08, 0.3); // solid from now on
        if (e[2] !== FLOOR || before === FLOOR) break;
        const colors = before === WALL ? ['#374151', '#4b5768'] : isFort(before) ? ['#713f12', '#eab308'] : isBlock(before) ? CHIPS : ['#a16207', '#854d0e', '#b97a14'];
        this.scatter(columnOf(frame, e[1]), rowOf(frame, e[1]), colors, 5, 5, 0.11, 0.45);
        break;
      }
      case 'block':
        if (e[2] < 0 && this.isNear(columnOf(frame, e[1]), rowOf(frame, e[1]))) this.scatter(columnOf(frame, e[1]), rowOf(frame, e[1]), CHIPS, 7, 5, 0.11, 0.45);
        break;
      case 'blast': {
        const [, kind, [i], , { x, y } = { x: columnOf(frame, i), y: rowOf(frame, i) }] = e;
        if (this.isNear(x, y)) this.shake = Math.min(1, this.shake + SHAKES[kind]);
        this.scatter(x, y, ['#fde047', '#f97316'], 6, 7, 0.07, 0.5);
        break;
      }
      case 'sfx': {
        const weapon = SHOTS_BY_SOUND.get(e[1]);
        const p = frame.players[e[2]];
        if (weapon !== undefined && p) this.fire(p, weapon);
        break;
      }
      case 'ray':
        this.ray(frame, e[1], { x: e[2], y: e[3] }, { x: e[4], y: e[5] }, e[6]);
        break;
      case 'hurt':
        this.scatter(e[3], e[4], ['#ef4444', '#fca5a5', '#fff'], 8, 5, 0.09, 0.45);
        if (e[1] !== e[2] && frame.players[e[2]]?.mine) this.hits.push({ x: e[3], y: e[4], age: 0, isKill: false });
        break;
      case 'defused':
        if (frame.plant) this.rings.push({ x: frame.plant.x, y: frame.plant.y, color: '#60a5fa', age: 0, size: 2.4 });
        break;
      case 'die': {
        const color = frame.players[e[1]]?.color ?? '#fff';
        this.scatter(e[4], e[5], [color, color, '#fff'], 22, 6, 0.13, 0.8);
        this.rings.push({ x: e[4], y: e[5], color, age: 0, size: 1.6 });
        if (e[1] !== e[2] && frame.players[e[2]]?.mine) this.hits.push({ x: e[4], y: e[5], age: 0, isKill: true });
        break;
      }
      case 'fizzle':
        this.scatter(e[1], e[2], ['#fde047', '#fff', '#9ca3af'], 9, 3.5, 0.07, 0.4);
        break;
      case 'warp':
        for (const [x, y] of [[e[2], e[3]], [e[4], e[5]]]) {
          this.rings.push({ x, y, color: '#c4b5fd', age: 0, size: 1.3 });
          this.scatter(x, y, ['#c4b5fd', TELEPORT_COLOR], 8, 4, 0.08, 0.5);
        }
        break;
      case 'spawn':
        this.rings.push({ x: e[2], y: e[3], color: '#fff', age: 0, size: 1.3 });
        break;
      case 'flash': {
        const [, x, y, by] = e;
        if (this.isNear(x, y)) this.flares.push({ x, y, tiles: inView(frame, x, y), age: 0 });
        for (const [slot, time] of blinded(frame, x, y, by)) this.blind.set(slot, { from: this.seconds, time });
        break;
      }
      case 'item-': {
        const [, , slot, i, kind, n] = e;
        const x = columnOf(frame, i);
        const y = rowOf(frame, i);
        if (slot < 0) {
          this.scatter(x, y, ['#f97316', '#9ca3af', '#111827'], 9, 4.5, 0.09, 0.6); // burnt
          break;
        }
        this.scatter(x, y, ['#fde047', '#fff'], 7, 3.5, 0.06, 0.4);
        if (!frame.players[slot]?.mine && !frame.party) break;
        const text = `${n >= INFINITE || n === 0 ? '' : `+${n} `}${kind === ITEM_FLAME ? 'Blast' : frame.plant ? armName(kind) : WEAPONS[kind].name}`;
        // Two at the same time go below each other, or above each other if there is no space at the top.
        const others = this.labels.filter((l) => l.age < 0.5 && Math.abs(l.x - x) < 3 && Math.abs(l.y - y) < 1.5).length;
        this.labels.push({ x, y: y + (y < 3 ? 0.5 : -0.5) * others, text, color: '#fde047', age: 0 });
        break;
      }
    }
  };

  /** On the canvas, or not far from it. */
  private isNear(x: number, y: number) {
    const { left, top, right, bottom } = this.edges;
    return x > left - 6 && x < right + 5 && y > top - 6 && y < bottom + 5;
  }

  private scatter(x: number, y: number, colors: string[], count: number, speed: number, size: number, life: number) {
    if (this.particles.length > 500) return;
    for (let n = 0; n < count; n++) {
      const angle = Math.random() * Math.PI * 2;
      const v = speed * (0.4 + Math.random() * 0.8);
      this.particles.push({
        x: x + (Math.random() - 0.5) * 0.6,
        y: y + (Math.random() - 0.5) * 0.6,
        vx: Math.cos(angle) * v,
        vy: Math.sin(angle) * v - speed * 0.4,
        age: 0,
        life: life * (0.6 + Math.random() * 0.6),
        size: size * (0.7 + Math.random() * 0.8),
        color: colors[n % colors.length],
      });
    }
  }

  // --- Shots -------------------------------------------------------------------

  /** Where the barrel of somebody's gun ends, and which way it points. */
  private muzzle(p: FramePlayer, weapon: number) {
    const angle = p.soldier?.aim ?? (angleOf(p.dir) * Math.PI) / 180;
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    const { far, size, barrel, twin = 0 } = looksOf(weapon);
    const reach = p.soldier ? far + size * 0.47 : EMPTY_HANDED;
    const aside = p.soldier ? ((barrel - 16) / 32) * size * (cos < 0 ? -1 : 1) + twin * (this.sides.get(p.slot) ?? 1) : 0;
    return { angle, x: p.x + cos * reach - sin * aside, y: p.y + sin * reach + cos * aside };
  }

  private fire(p: FramePlayer, weapon: number) {
    const { flash, recoil, shell, twin } = looksOf(weapon);
    if (!this.isNear(p.x, p.y)) return;
    if (twin) this.sides.set(p.slot, -(this.sides.get(p.slot) ?? 1));
    this.bangs.set(p.slot, { weapon, age: 0, turn: Math.random() * Math.PI });
    const { angle, x, y } = this.muzzle(p, weapon);
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    if (p.mine) this.push = { x: -cos * recoil * 0.5, y: -sin * recoil * 0.5 };
    // A little smoke in front of the barrel.
    for (let n = 0; flash > 0 && n < 2 + 3 * flash; n++) {
      const v = 1 + Math.random() * 2.5 * flash;
      const way = angle + (Math.random() - 0.5) * 0.9;
      this.spark({ x, y, vx: Math.cos(way) * v, vy: Math.sin(way) * v - 1.6, life: 0.2 + Math.random() * 0.2, size: 0.1 * flash, color: n % 2 ? '#d1d5db' : '#9ca3af' });
    }
    if (!shell || !p.soldier) return;
    // The shell jumps out to the side and stays on the floor for a moment.
    const side = cos < 0 ? 1 : -1;
    const v = 2 + Math.random() * 1.4;
    this.spark({
      x: p.x + cos * 0.35, y: p.y + sin * 0.35, vx: (-sin * side * 0.6 - cos * 0.5) * v, vy: cos * side * 0.4 * v - 3.2 - Math.random(), life: 1.1, size: GUNS[weapon].pellets > 1 ? 0.1 : 0.07, color: shell,
      shell: { length: 1.9, turn: Math.random() * 3, ground: p.y + 0.36 + Math.random() * 0.3 },
    });
  }

  private spark(p: Omit<Particle, 'age'>) {
    if (this.particles.length < 500) this.particles.push({ ...p, age: 0 });
  }

  /** Bullets that were there in the last picture and are gone now. If there is something solid right in front of where
   *  they were, that is what they have hit. */
  private followShots(frame: Frame, dt: number) {
    const now = new Map(frame.shots.map((s) => [s.id, s]));
    for (const [id, s] of this.flying) {
      if (now.has(id) || s.kind !== ShotKind.Bullet) continue;
      const angle = s.angle ?? (angleOf(s.dir) * Math.PI) / 180;
      const { distance, tile } = castRay(frame, s.x, s.y, angle, BULLET_SPEED * dt + 0.35);
      if (tile !== null && this.isNear(s.x, s.y)) this.strike({ x: s.x + Math.cos(angle) * distance, y: s.y + Math.sin(angle) * distance }, angle, tile, frame.tiles[tile], s.weapon);
    }
    this.flying = now;
  }

  /** A bullet that is there at once. It ends at the first one it hits, as they are on this screen. */
  private ray(frame: Frame, slot: number, start: Point, end: Point, weapon: number) {
    const angle = Math.atan2(end.y - start.y, end.x - start.x);
    const shooter = frame.players[slot];
    const isInTheWay = (p: FramePlayer) => p.alive && p.slot !== slot && (frame.friendlyFire || p.team !== shooter?.team);
    const all = Math.hypot(end.x - start.x, end.y - start.y);
    const far = Math.min(all, ...frame.players.filter(isInTheWay).map((p) => reaches(start, angle, p, HIT_PLAYER) ?? Infinity));
    const to = { x: start.x + Math.cos(angle) * far, y: start.y + Math.sin(angle) * far };
    this.traces.push({ from: shooter ? this.muzzle(shooter, weapon) : start, to, age: 0, wide: looksOf(weapon).streak[1] / 0.14 });
    if (far < all) return;
    const { distance, tile } = castRay(frame, to.x, to.y, angle, 0.3);
    if (tile !== null && this.isNear(to.x, to.y)) this.strike({ x: to.x + Math.cos(angle) * distance, y: to.y + Math.sin(angle) * distance }, angle, tile, frame.tiles[tile], weapon);
  }

  /** Sparks from a wall, or chips from a brick, and a mark that stays for a while. */
  private strike(at: Point, angle: number, tile: number, kind: number, weapon?: number) {
    const colors = kind === WALL ? ['#fff', '#fde68a', '#fbbf24', '#cbd5e1'] : ['#e7b35a', '#b97a14', '#854d0e', '#d6d3d1'];
    const { streak: [, width] } = looksOf(weapon);
    for (let n = 0; n < 6; n++) {
      const way = angle + Math.PI + (Math.random() - 0.5) * 2.3;
      const v = 2 + Math.random() * 5;
      this.spark({ ...at, vx: Math.cos(way) * v, vy: Math.sin(way) * v - 1, life: 0.12 + Math.random() * 0.22, size: 0.05 + Math.random() * 0.05, color: colors[n % colors.length] });
    }
    this.marks.push({ x: at.x + Math.cos(angle) * 0.07, y: at.y + Math.sin(angle) * 0.07, tile, age: 0, size: width * 0.62 });
    if (this.marks.length > 90) this.marks.shift();
    this.onImpact?.(at);
  }

  private paintMarks(frame: Frame, dt: number) {
    const { ctx, t } = this;
    this.marks = this.marks.filter((mark) => (mark.age += dt) < MARK_TIME && frame.tiles[mark.tile] !== FLOOR);
    for (const { x, y, age, size } of this.marks) {
      ctx.globalAlpha = Math.min(1, (MARK_TIME - age) / 2);
      for (const [color, r, up] of [['rgba(255,255,255,.35)', 1.25, 0.25], ['rgba(8,10,16,.85)', 1, 0]] as const) {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc((x + 0.5) * t, (y + 0.5 + size * up) * t, size * r * t, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }

  private paintTraces(dt: number) {
    const { ctx, t } = this;
    this.traces = this.traces.filter((trace) => trace.age < TRACE_TIME);
    for (const trace of this.traces) {
      const line = (color: string, width: number) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = t * width * trace.wide;
        ctx.beginPath();
        ctx.moveTo((trace.from.x + 0.5) * t, (trace.from.y + 0.5) * t);
        ctx.lineTo((trace.to.x + 0.5) * t, (trace.to.y + 0.5) * t);
        ctx.stroke();
      };
      const left = 1 - trace.age / TRACE_TIME;
      line(`rgba(15,23,42,${0.22 * left})`, 0.12 + 0.14 * (1 - left));
      line(`rgba(241,245,249,${0.55 * left})`, 0.05 + 0.1 * (1 - left));
      const bright = 1 - trace.age / BEAM_TIME;
      if (bright > 0) {
        line(`rgba(251,191,36,${0.45 * bright})`, 0.3);
        line(`rgba(254,240,138,${0.8 * bright})`, 0.15);
        line(`rgba(255,255,255,${bright})`, 0.07);
      }
      trace.age += dt;
    }
  }

  /** The flash in front of the barrel, and its light around it. */
  private paintBangs({ players }: Frame, dt: number) {
    const { ctx, t } = this;
    for (const [slot, bang] of this.bangs) {
      const p = players[slot];
      bang.age += dt;
      if (!p?.alive || bang.age > RECOIL_TIME) {
        this.bangs.delete(slot);
        continue;
      }
      const { flash } = looksOf(bang.weapon);
      if (flash === 0 || bang.age - dt > FLASH_LENGTH) continue;
      const { x, y, angle } = this.muzzle(p, bang.weapon);
      const left = Math.max(0.35, 1 - bang.age / FLASH_LENGTH);
      const glow = this.stamp('glow', Math.round(t * 2.4), (c, size) => {
        const light = c.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
        light.addColorStop(0, 'rgba(255,236,170,.85)');
        light.addColorStop(0.3, 'rgba(253,186,60,.36)');
        light.addColorStop(1, 'rgba(249,115,22,0)');
        c.fillStyle = light;
        c.fillRect(0, 0, size, size);
        return true;
      });
      this.put(glow, x, y, { alpha: left * (this.calm ? 0.5 : 0.9), scale: 0.55 + 0.45 * flash });
      ctx.save();
      ctx.translate((x + 0.5) * t, (y + 0.5) * t);
      ctx.rotate(angle);
      for (const [color, r] of [['rgba(249,115,22,.9)', 1], ['#fde047', 0.72], ['#fff', 0.42]] as const) {
        const size = t * 0.3 * flash * r * (0.6 + 0.4 * left);
        ctx.fillStyle = color;
        ctx.beginPath();
        // One long tongue to the front, and shorter ones to the sides.
        for (let n = 0; n < 9; n++) {
          const way = (n * 2 * Math.PI) / 9;
          const reach = n === 0 ? 2.3 : n % 2 ? 0.36 : 0.75 + 0.4 * Math.abs(Math.sin(bang.turn * 7 + n));
          ctx.lineTo(Math.cos(way) * reach * size, Math.sin(way) * reach * size);
        }
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }
  }

  /** How far somebody's gun has jumped back, in tiles. */
  private recoilOf(slot: number) {
    const bang = this.bangs.get(slot);
    return bang ? looksOf(bang.weapon).recoil * Math.max(0, 1 - bang.age / RECOIL_TIME) ** 2 : 0;
  }

  /** A cross around whoever was hit by one of our own players. */
  private paintHits(dt: number) {
    const { ctx, t } = this;
    this.hits = this.hits.filter((hit) => (hit.age += dt) < HIT_TIME);
    ctx.lineCap = 'round';
    for (const { x, y, age, isKill } of this.hits) {
      const k = age / HIT_TIME;
      const [near, far] = [0.3 + 0.16 * Math.sqrt(k), 0.52 + 0.2 * Math.sqrt(k)];
      ctx.globalAlpha = 1 - k * k;
      for (const [color, width] of [['rgba(11,15,23,.8)', 0.15], [isKill ? '#f87171' : '#fff', 0.07]] as const) {
        ctx.strokeStyle = color;
        ctx.lineWidth = Math.max(1, t * width);
        ctx.beginPath();
        for (const [dx, dy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
          ctx.moveTo((x + 0.5 + dx * near * 0.8) * t, (y + 0.5 + dy * near * 0.8) * t);
          ctx.lineTo((x + 0.5 + dx * far * 0.8) * t, (y + 0.5 + dy * far * 0.8) * t);
        }
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
    ctx.lineCap = 'butt';
  }

  // --- Painting ----------------------------------------------------------------

  draw(frame: Frame, now: number, view: View) {
    const { ctx, t } = this;
    if (t === 0) return;
    this.view = view;
    this.lay(frame);
    const dt = Math.min(0.1, (now - this.lastTime) / 1000);
    this.lastTime = now;
    this.seconds += dt;
    this.last = frame;
    this.followShots(frame, dt);

    const big = frame.plant ? BIG_MAPS[frame.map] : null;
    this.shake = Math.max(0, this.shake - dt * 3.2);
    const jolt = this.calm ? 0 : this.shake * this.shake * t * 0.16;
    const angle = this.seconds * 71;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = big?.colors.wallEdge ?? '#1f2937';
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    const look = (x: number, y: number) => {
      const zoom = this.cols / view.width;
      ctx.setTransform(zoom, 0, 0, zoom, Math.round(x - view.x * t * zoom), Math.round(y - view.y * t * zoom));
    };
    const fade = Math.exp(-dt * 18);
    this.push = this.calm ? { x: 0, y: 0 } : { x: this.push.x * fade, y: this.push.y * fade };
    look(Math.round(Math.sin(angle) * jolt + this.push.x * t), Math.round(Math.cos(angle * 1.3) * jolt + this.push.y * t));
    this.paintGround(frame, big);
    this.paintMarks(frame, dt);
    if (big) this.paintLetters(big);
    this.paintBlocks(frame);
    this.paintHill(frame);
    this.paintItems(frame);
    this.paintCharges(frame);
    this.paintC4(frame);
    this.paintBombs(frame);
    this.paintVortexes(frame);
    this.paintFires(frame);
    this.paintTraces(dt);
    this.paintShots(frame);
    this.paintBlasts(frame);
    this.paintPlayers(frame);
    this.paintBangs(frame, dt);
    this.paintStrikes(frame);
    this.paintSmokes(frame);
    this.paintFates(frame);
    this.paintAims(frame);
    this.paintParticles(dt);
    this.paintHits(dt);
    this.paintFlares(dt);
    look(0, 0); // when the board shakes, the mouse does not
    if (big) this.paintSigns(frame, big);
    for (const { slot, x, y } of frame.pointers) {
      const p = frame.players[slot];
      if (p?.alive) this.crosshair(x, y, p.color);
    }
    if (frame.party) this.paintOwners(frame);
    this.paintBlindness(frame);
  }

  /** The floor and everything that stands on it, as far as it is in view. Only what has changed is painted anew. */
  private paintGround(frame: Frame, big: BigMap | null) {
    const { size: { cols, rows, tile: t }, edges } = this;
    const { tiles, width, height } = frame;
    const pen = this.ground.getContext('2d')!;
    // A board that is smaller than that is always there as a whole.
    const left = Math.max(0, Math.min(width - cols, Math.floor(edges.left - JOLT)));
    const top = Math.max(0, Math.min(height - rows, Math.floor(edges.top - JOLT)));
    for (let y = top; y < top + rows; y++) {
      for (let x = left; x < left + cols; x++) {
        const i = y * width + x;
        // A tile's shadow depends on the one above it.
        const isShaded = y > 0 && tiles[i - width] !== FLOOR;
        const look = i * 512 + tiles[i] * 2 + Number(isShaded);
        const place = (y % rows) * cols + (x % cols);
        if (this.painted[place] === look) continue;
        this.painted[place] = look;
        this.paintPlace(pen, (x % cols) * t, (y % rows) * t, t, frame, i, isShaded, big);
      }
    }
    this.tiles.set(tiles);

    // Where the view goes over the edge of that picture, it goes on at the other side.
    const { ctx, t: full } = this;
    const [splitX, splitY] = [cols - (left % cols), rows - (top % rows)];
    for (const [fromX, w, atX] of [[left % cols, splitX, 0], [0, cols - splitX, splitX]]) {
      for (const [fromY, h, atY] of [[top % rows, splitY, 0], [0, rows - splitY, splitY]]) {
        if (w > 0 && h > 0) ctx.drawImage(this.ground, fromX * t, fromY * t, w * t, h * t, (left + atX) * full, (top + atY) * full, w * full, h * full);
      }
    }
  }

  private paintPlace(ctx: CanvasRenderingContext2D, x: number, y: number, t: number, { tiles, width }: Frame, i: number, isShaded: boolean, big: BigMap | null) {
    paintTile(ctx, x, y, t, tiles[i], isShaded, big?.colors);
    const zone = big?.zones[i];
    if (!zone || tiles[i] !== FLOOR) return;
    ctx.fillStyle = ZONE_COLORS[zone];
    ctx.fillRect(x, y, t, t);
    if (zone !== Zone.A && zone !== Zone.B) return;
    // A line around the bombsite.
    const line = Math.max(2, Math.round(t * 0.09));
    ctx.fillStyle = zone === Zone.A ? 'rgba(185,28,28,.55)' : 'rgba(29,78,216,.55)';
    const isOut = (other: number) => big.zones[other] !== zone;
    if (isOut(i - width)) ctx.fillRect(x, y, t, line);
    if (isOut(i + width)) ctx.fillRect(x, y + t - line, t, line);
    if (isOut(i - 1)) ctx.fillRect(x, y, line, t);
    if (isOut(i + 1)) ctx.fillRect(x + t - line, y, line, t);
  }

  /** On the floor of the bombsites, where nothing stands on it. */
  private paintLetters(big: BigMap) {
    const { ctx, t } = this;
    ctx.font = `${Math.round(t * 3)}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.globalAlpha = 0.4;
    for (const { name, x, y } of freeSpots(big)) {
      ctx.fillStyle = LETTERS[name];
      ctx.fillText(name, (x + 0.64) * t, (y + 0.62) * t);
    }
    ctx.globalAlpha = 1;
  }

  /** Blocks that somebody still stands in. Everything goes through them. */
  private paintBlocks(frame: Frame) {
    const { plant } = frame;
    if (!plant || plant.blocks.length === 0) return;
    const { ctx, t } = this;
    const picture = this.stamp('block to be', t, (pen, size) => {
      paintTile(pen, 0, 0, size, block(BRICK_HP), false);
      return true;
    });
    const line = Math.max(1.5, t * 0.07);
    ctx.save();
    ctx.strokeStyle = '#fef08a';
    ctx.lineWidth = line;
    ctx.setLineDash([t * 0.22, t * 0.12]);
    ctx.lineDashOffset = this.calm ? 0 : -this.seconds * t * 0.7;
    for (const { i } of plant.blocks) {
      const [x, y] = [columnOf(frame, i), rowOf(frame, i)];
      this.put(picture, x, y, { alpha: 0.6 });
      ctx.strokeRect(x * t + line / 2, y * t + line / 2, t - line, t - line);
    }
    ctx.restore();
  }

  /** King of the hill: in the colour of whoever is there, and in the colours of all of them while they fight for it. */
  private paintHill({ hill, teams, players }: Frame) {
    if (!hill) return;
    const { ctx, t } = this;
    const { left, top, right, bottom } = hill.area;
    const [x, y, w, h] = [left * t, top * t, (right - left + 1) * t, (bottom - top + 1) * t];
    const colors = hill.there.length > 0 ? hill.there.map((side) => (teams ? TEAMS[side].colors[0] : players[side].color)) : [HILL_COLOR];
    const isHeld = colors.length === 1 && hill.there.length > 0;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.globalAlpha = isHeld ? 0.3 + 0.06 * Math.sin(this.seconds * 5) : 0.26;
    // One stripe after the other, on their way to the right.
    const wide = 1.5 * t;
    const all = wide * colors.length;
    for (let from = x - h - all + ((this.seconds * t) % all), n = 0; from < x + w; from += wide, n++) {
      ctx.fillStyle = colors[n % colors.length];
      ctx.beginPath();
      ctx.moveTo(from, y + h);
      ctx.lineTo(from + wide + 1, y + h);
      ctx.lineTo(from + wide + h + 1, y);
      ctx.lineTo(from + h, y);
      ctx.fill();
      if (colors.length === 1) {
        // All of it at once.
        ctx.fillRect(x, y, w, h);
        break;
      }
    }
    ctx.restore();
    const line = Math.max(2, Math.round(t * 0.12));
    ctx.lineWidth = line;
    colors.forEach((color, n) => {
      ctx.strokeStyle = color;
      ctx.setLineDash(colors.length > 1 ? [t / 2, (colors.length - 1) * (t / 2)] : []);
      ctx.lineDashOffset = -n * (t / 2) - this.seconds * t * 0.6;
      ctx.strokeRect(x + line / 2, y + line / 2, w - line, h - line);
    });
    ctx.setLineDash([]);
    this.put(this.sprite('crown', SPRITES.crown, 2.4), (left + right) / 2, (top + bottom) / 2, { alpha: 0.4 });
  }

  /** On the floor, planted, or with the terrorist who has it. The others do not get to know who that is. */
  private paintC4({ plant, players }: Frame) {
    if (!plant || plant.isOver) return;
    const { ctx, t } = this;
    const picture = this.sprite('c4', SPRITES.c4, 0.9);
    if (plant.carrier !== null) return;
    const { x, y } = plant;
    const isPlanted = plant.end !== null;
    if (!isPlanted) {
      // The terrorists have to find it again.
      if (!players.some((p) => p.mine && p.team === COUNTER)) this.rim(x, y, '#fbbf24', 0.5 + 0.06 * Math.sin(this.seconds * 6));
      this.put(picture, x, y, { scale: 1 + 0.05 * Math.sin(this.seconds * 6) });
      return;
    }
    this.put(picture, x, y);
    const beat = this.beat;
    if (beat >= 0.3) return;
    ctx.fillStyle = `rgba(239,68,68,${0.95 - beat * 2.4})`;
    ctx.beginPath();
    ctx.arc((x + 0.5) * t, (y + 0.2) * t, t * 0.13, 0, Math.PI * 2);
    ctx.fill();
    this.rim(x, y, `rgba(239,68,68,${0.8 - beat * 2.4})`, 0.5 + beat * 3);
  }

  /** How long ago the C4 has beeped, in seconds. */
  beat = Infinity;

  /** Whoever is in there cannot be seen, only our own players. */
  private paintSmokes(frame: Frame) {
    const smokes = frame.plant?.smokes ?? [];
    if (smokes.length === 0) return;
    const { ctx, t } = this;
    const puff = this.stamp('puff', Math.round(t * 2.1), (c, size) => {
      const glow = c.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
      glow.addColorStop(0, 'rgba(226,232,240,1)');
      glow.addColorStop(0.55, 'rgba(203,213,225,.96)');
      glow.addColorStop(1, 'rgba(203,213,225,0)');
      c.fillStyle = glow;
      c.fillRect(0, 0, size, size);
      return true;
    });
    const shade = this.stamp('shade', Math.round(t * 1.5), (c, size) => {
      const glow = c.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
      glow.addColorStop(0, 'rgba(100,116,139,.36)');
      glow.addColorStop(1, 'rgba(100,116,139,0)');
      c.fillStyle = glow;
      c.fillRect(0, 0, size, size);
      return true;
    });
    for (const s of smokes) {
      const age = (frame.tick - s.t0) / TPS;
      const left = (s.t1 - frame.tick) / TPS;
      if (age < 0 || left <= 0 || !this.isNear(s.x, s.y)) continue;
      const strength = Math.min(1, left / 1.2);
      const puffs = s.tiles.map((i) => {
        const [x, y] = [columnOf(frame, i), rowOf(frame, i)];
        const [dx, dy] = [Math.sin(i * 2.1) * 0.12, Math.cos(i * 1.3) * 0.12];
        const grown = Math.min(1, Math.max(0, age * 9 - Math.hypot(x - s.x, y - s.y))); // it spreads from the middle
        return { x: x + dx, y: y + dy, grown, isDark: (x * 7 + y * 13) % 5 < 2 };
      });
      if (puffs.some(({ grown }) => grown < 1)) {
        for (const { x, y, grown, isDark } of puffs) {
          this.put(puff, x, y, { alpha: strength * grown, scale: 0.6 + 0.4 * grown });
          if (isDark) this.put(shade, x, y, { alpha: strength * grown });
        }
        continue;
      }
      // Once it has spread it is one picture. That is a lot less to draw, and nobody sees that it is half as sharp.
      const size = 2 * (SMOKE_RADIUS + 2) + 1;
      const cloud = this.stamp(`cloud ${s.id}`, Math.ceil((size * t) / 2), (c) => {
        if (!puff || !shade) return false;
        for (const { x, y, isDark } of puffs) {
          for (const picture of isDark ? [puff, shade] : [puff]) {
            const at = (middle: number, corner: number) => (middle - corner + size / 2) * (t / 2) - picture.width / 4;
            c.drawImage(picture, at(x, s.x), at(y, s.y), picture.width / 2, picture.height / 2);
          }
        }
        return true;
      });
      const wobble = this.calm ? 0 : 0.05;
      this.put(cloud, s.x + Math.sin(this.seconds * 0.9) * wobble, s.y + Math.cos(this.seconds * 0.7) * wobble, { alpha: strength, scale: 2 });
    }
    for (const key of this.cache.keys()) if (key.startsWith('cloud') && !smokes.some((s) => key === `cloud ${s.id}`)) this.cache.delete(key);
    for (const p of frame.players) if (p.mine && p.alive && isHidden(frame, p)) this.paintPlayer(p, 0.75 * clarityOf(frame, p));
    ctx.globalAlpha = 1;
  }

  /** Where the bombsites are, if they are out of sight. The C4 has no sign: whoever does not see it has to look
   *  for it. And how far the defusing is. */
  private paintSigns(frame: Frame, { middles }: BigMap) {
    const { plant, players } = frame;
    if (!plant) return;
    const mine = players.filter((p) => p.mine);
    const isPlanted = plant.end !== null && !plant.isOver;
    if (!plant.isOver) for (const site of middles) this.sign(site);

    for (const p of players) {
      const { soldier } = p;
      if (!p.alive || !soldier || soldier.work === 0 || !isPlanted) continue; // for planting there is none
      if (!p.mine && !mine.some((q) => q.team === p.team)) continue;
      const total = ticksFor('defuse', soldier.kit);
      this.bar(p.x, p.y + 0.95, 1.7, 0.2, Math.min(1, soldier.work / total), '#60a5fa');
    }
  }

  /** At the edge of the picture, pointing at a bombsite that is further out. */
  private sign({ name, x, y }: BigMap['middles'][number]) {
    const { ctx, t } = this;
    const { left, top, right, bottom } = this.edges;
    const zoom = this.view.width / this.cols;
    const [mx, my] = [(left + right) / 2 - 0.5, (top + bottom) / 2 - 0.5];
    const inset = 1.15 * zoom;
    if (x > left - 0.3 && x < right - 0.7 && y > top - 0.3 && y < bottom - 0.7) return;
    // Along the straight line from the middle, up to the edge. At the top the score is in the way, which is at
    // least so high on a small screen.
    const [dx, dy] = [x - mx, y - my];
    const above = Math.max(2, 0.6 + (31 * devicePixelRatio) / t) * zoom;
    const k = Math.min(((right - left) / 2 - inset) / Math.max(1e-6, Math.abs(dx)), ((bottom - top) / 2 - (dy < 0 ? above : inset)) / Math.max(1e-6, Math.abs(dy)));
    const at = { x: mx + dx * k, y: my + dy * k };
    ctx.save();
    ctx.translate((at.x + 0.5) * t, (at.y + 0.5) * t);
    ctx.scale(zoom, zoom);
    ctx.globalAlpha = 0.85;
    ctx.fillStyle = LETTERS[name];
    ctx.strokeStyle = '#0b0f17';
    ctx.lineWidth = Math.max(1.5, t * 0.06);
    ctx.save();
    ctx.rotate(Math.atan2(dy, dx));
    ctx.beginPath();
    ctx.moveTo(t * 0.92, 0);
    ctx.lineTo(t * 0.42, -t * 0.34);
    ctx.lineTo(t * 0.42, t * 0.34);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
    ctx.beginPath();
    ctx.arc(0, 0, t * 0.52, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.font = `${Math.round(t * 0.5)}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fff';
    ctx.fillText(name, t * 0.03, t * 0.04);
    ctx.restore();
  }

  /** `x`, `y` is the middle of a tile. */
  private bar(x: number, y: number, width: number, height: number, part: number, color: string) {
    const { ctx, t } = this;
    const [left, top] = [(x + 0.5 - width / 2) * t, (y + 0.5 - height / 2) * t];
    const edge = Math.max(1, t * 0.045);
    ctx.fillStyle = 'rgba(11,15,23,.88)';
    ctx.fillRect(left - edge, top - edge, width * t + 2 * edge, height * t + 2 * edge);
    ctx.fillStyle = color;
    ctx.fillRect(left, top, width * t * part, height * t);
  }

  private paintItems(frame: Frame) {
    const { ctx, t } = this;
    ctx.font = `${Math.max(7, Math.round(t * 0.26))}px ${FONT}`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'alphabetic';
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(2, t * 0.1);
    // The oldest is on top: that is the one the take key picks up first.
    for (const item of frame.items.toReversed()) {
      const icon = ICONS[item.kind];
      const upgrade = item.kind === WEAPON.bomb || item.kind === ITEM_FLAME;
      const plate = this.stamp(`item-${icon}`, this.t, (ctx, size) => {
        const img = image(SPRITES[icon]);
        if (!img) return false;
        const u = size / 32;
        ctx.fillStyle = upgrade ? '#4ade80' : '#facc15';
        ctx.fillRect(3 * u, 3 * u, 26 * u, 26 * u);
        ctx.fillStyle = '#111827';
        ctx.fillRect(5 * u, 5 * u, 22 * u, 22 * u);
        ctx.drawImage(img, 6.5 * u, 6.5 * u, 19 * u, 19 * u);
        return true;
      });
      const bob = this.calm ? 0 : Math.sin(this.seconds * 4 + item.id) * 0.03;
      const x = columnOf(frame, item.i);
      const y = rowOf(frame, item.i) + bob;
      this.put(plate, x, y);
      if (item.n === 1 || item.n >= INFINITE) continue;
      ctx.strokeStyle = '#111827';
      ctx.strokeText(`${item.n}`, (x + 0.98) * t, (y + 0.96) * t);
      ctx.fillStyle = '#fff';
      ctx.fillText(`${item.n}`, (x + 0.98) * t, (y + 0.96) * t);
    }
  }

  /** Satchels are meant to be overlooked. Only your own, and those of your team, are easy to find again. */
  private paintCharges(frame: Frame) {
    const { ctx, t } = this;
    const mine = frame.players.filter((p) => p.mine);
    const picture = this.sprite('satchel', SPRITES.satchel, 0.8);
    for (const c of frame.charges) {
      const isOurs = mine.length > 0 && mine.every((p) => p.team === frame.players[c.owner]?.team);
      this.put(picture, c.x, c.y, { alpha: isOurs ? 0.7 : 0.13 });
      if (!isOurs || Math.floor(this.seconds * 2) % 2) continue;
      ctx.fillStyle = '#f87171';
      ctx.beginPath();
      ctx.arc((c.x + 0.705) * t, (c.y + 0.71) * t, t * 0.06, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private paintBombs(frame: Frame) {
    const { ctx, t } = this;
    const normal = this.sprite('bomb', SPRITES.bomb);
    const glowing = this.sprite('hot', HOT_BOMB);
    for (const b of frame.bombs) {
      const left = Math.max(0, b.fuse);
      const beat = 4 + 10 * (1 - Math.min(1, left / BOMB_FUSE)); // the pulse quickens as the fuse burns
      const pulse = Math.sin(((BOMB_FUSE - left) / TPS) * beat);
      const blink = b.hot || (left < 36 && Math.floor(left / 5) % 2 === 0);
      ctx.fillStyle = 'rgba(11,15,23,.28)';
      ctx.beginPath();
      ctx.ellipse((b.x + 0.5) * t, (b.y + 0.9) * t, t * 0.32, t * 0.09, 0, 0, Math.PI * 2);
      ctx.fill();
      this.put(blink ? glowing : normal, b.x, b.y, { scale: 0.94 + pulse * 0.055 });
      // Spark at the end of the fuse.
      const size = t * (0.07 + 0.035 * Math.sin(this.seconds * 31 + b.x * 7));
      const sx = (b.x + 0.5 + 0.33) * t;
      const sy = (b.y + 0.5 - 0.34) * t;
      for (const [color, r] of [['rgba(249,115,22,.55)', 2.1], ['#fde047', 1.25], ['#fff', 0.6]] as const) {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(sx, sy, size * r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  private paintVortexes(frame: Frame) {
    const { ctx, t } = this;
    const armed = frame.strikes.filter((s) => s.kind === StrikeKind.Implosion).map((s) => ({ x: s.x, y: s.y, left: 60, core: false }));
    for (const v of [...frame.vortexes.map((v) => ({ ...v, core: true })), ...armed]) {
      const fade = Math.min(1, v.left / 20);
      const x = (v.x + 0.5) * t;
      const y = (v.y + 0.5) * t;
      ctx.save();
      ctx.translate(x, y);
      ctx.globalAlpha = fade;
      // Arms spiralling in show how far the pull reaches.
      ctx.lineCap = 'round';
      for (let arm = 0; arm < 3; arm++) {
        const start = -this.seconds * 3.4 + (arm * Math.PI * 2) / 3;
        ctx.beginPath();
        for (let n = 0; n <= 24; n++) {
          const k = n / 24;
          const r = (0.35 + (VORTEX_RADIUS - 0.35) * k) * t;
          const a = start + k * 2.6;
          ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
        }
        ctx.strokeStyle = v.core ? 'rgba(196,181,253,.34)' : 'rgba(196,181,253,.16)';
        ctx.lineWidth = t * 0.09;
        ctx.stroke();
      }
      if (v.core) {
        const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, t * 0.95);
        glow.addColorStop(0, '#f5f3ff');
        glow.addColorStop(0.18, '#c4b5fd');
        glow.addColorStop(0.5, 'rgba(91,33,182,.85)');
        glow.addColorStop(1, 'rgba(46,16,101,0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(0, 0, t * 0.95, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  private paintShots(frame: Frame) {
    const { ctx, t } = this;
    const names = { [ShotKind.Rocket]: 'rocket', [ShotKind.Blockbuster]: 'blockbuster', [ShotKind.BlockLayer]: 'blocklayer', [ShotKind.Carpet]: 'carpet' } as const;
    for (const s of frame.shots) {
      const angle = s.angle ?? (angleOf(s.dir) * Math.PI) / 180;
      const { far, size, streak: [length, width] } = looksOf(s.weapon);
      const barrel = far + size * 0.47;
      const flown = s.flown ?? Infinity;
      if (flown < barrel) continue; // it still comes out of the gun
      if (s.kind !== ShotKind.Bullet) {
        const name = names[s.kind];
        this.put(this.sprite(name, SPRITES[name], 1.1), s.x, s.y, { angle });
        continue;
      }
      // A streak that gets thinner towards its end. Below it is something darker, so that it can be seen on any floor.
      const back = t * Math.min(length, flown - barrel + 0.15);
      const thick = t * width;
      ctx.save();
      ctx.translate((s.x + 0.5) * t, (s.y + 0.5) * t);
      ctx.rotate(angle);
      const wedge = (tail: number, half: number) => {
        ctx.beginPath();
        ctx.moveTo(-tail, 0);
        ctx.lineTo(0, -half);
        ctx.arc(0, 0, half, -Math.PI / 2, Math.PI / 2);
        ctx.closePath();
        ctx.fill();
      };
      const fading = (from: string, to: string) => {
        const color = ctx.createLinearGradient(-back, 0, thick, 0);
        color.addColorStop(0, from);
        color.addColorStop(1, to);
        return color;
      };
      ctx.fillStyle = fading('rgba(67,20,7,0)', 'rgba(67,20,7,.6)');
      wedge(back, thick * 1.05);
      ctx.fillStyle = 'rgba(253,186,60,.3)';
      ctx.beginPath();
      ctx.arc(0, 0, thick * 1.9, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = fading('rgba(251,146,60,0)', '#fde047');
      wedge(back * 0.94, thick * 0.72);
      ctx.fillStyle = fading('rgba(255,255,255,0)', '#fff');
      wedge(back * 0.5, thick * 0.42);
      ctx.restore();
    }
  }

  /** The floor where a fire grenade has gone off. */
  private paintFires(frame: Frame) {
    const { plant, tick } = frame;
    if (!plant || plant.fires.length === 0) return;
    const { ctx, t } = this;
    const flame = this.sprite('flame', SPRITES.flame, 0.9);
    for (const { x: mx, y: my, t0, t1, tiles } of plant.fires) {
      const [age, left] = [(tick - t0) / TPS, (t1 - tick) / TPS];
      if (age < 0 || left <= 0 || !this.isNear(mx, my)) continue;
      // From the back to the front, so that the flames cover each other in the right order.
      for (const i of tiles.toSorted((a, b) => a - b)) {
        if (!fireAt(plant, i, tick) || frame.tiles[i] !== FLOOR) continue; // there is smoke, or a block
        const [x, y] = [columnOf(frame, i), rowOf(frame, i)];
        const strength = Math.min(1, Math.max(0, age * 7 - Math.hypot(x - mx, y - my)), left / 0.9);
        if (strength <= 0) continue;
        const beat = (n: number) => Math.sin(this.seconds * (7 + n) + i * 2.4 + n * 1.9);
        ctx.fillStyle = `rgba(234,88,12,${strength * (0.34 + 0.08 * beat(0))})`;
        ctx.fillRect(x * t, y * t, t, t);
        for (const [n, dx, dy] of [[1, -0.24, -0.14], [2, 0.25, -0.02], [3, -0.02, 0.2]] as const) {
          const size = (0.46 + 0.13 * beat(n)) * strength;
          this.put(flame, x + dx + 0.03 * beat(n + 3), y + dy - size * 0.32, { alpha: 0.86 * strength, scale: size, isFlipped: false, angle: 0.13 * beat(n + 2) });
        }
      }
    }
  }

  /** Fire fills its tiles, joins up with its neighbours, then thins out and fades. If it comes from between two
   *  tiles, it is not in line with them, and only cut off where something has stopped it. */
  private paintBlasts(frame: Frame) {
    const { ctx, t } = this;
    const rect = (x0: number, y0: number, x1: number, y1: number) => {
      const left = Math.round(x0 * t);
      const top = Math.round(y0 * t);
      ctx.fillRect(left, top, Math.round(x1 * t) - left, Math.round(y1 * t) - top);
    };
    for (const b of frame.blasts) {
      const burning = new Set(b.tiles);
      const thin = 0.03 + 0.42 * b.age ** 1.6;
      const beam = b.kind === 'bomb';
      const { burst } = b;
      ctx.save();
      ctx.globalAlpha = b.age < 0.4 ? 1 : 1 - (b.age - 0.4) / 0.6;
      if (burst) {
        ctx.beginPath();
        for (const i of b.tiles) ctx.rect(columnOf(frame, i) * t, rowOf(frame, i) * t, t, t);
        ctx.clip();
      }
      FIRE[b.kind].forEach((color, layer) => {
        const inset = thin + layer * (0.14 + 0.05 * b.age);
        if (inset >= 0.5) return;
        ctx.fillStyle = color;
        // In a wide blast the inner fire stays in separate tiles, or it would be one flat block.
        const joined = beam || layer === 0;
        if (burst) {
          const parts = joined ? partsOf(burst) : squaresOf(burst);
          for (const [left, top, right, bottom] of parts) rect(left + 0.5 + inset, top + 0.5 + inset, right + 0.5 - inset, bottom + 0.5 - inset);
          return;
        }
        for (const i of b.tiles) {
          const x = columnOf(frame, i);
          const y = rowOf(frame, i);
          const left = joined && x > 0 && burning.has(i - 1) ? 0 : inset;
          const right = joined && x < frame.width - 1 && burning.has(i + 1) ? 0 : inset;
          const up = joined && burning.has(i - frame.width) ? 0 : inset;
          const down = joined && burning.has(i + frame.width) ? 0 : inset;
          if (beam) {
            rect(x + left, y + inset, x + 1 - right, y + 1 - inset);
            rect(x + inset, y + up, x + 1 - inset, y + 1 - down);
          } else rect(x + left, y + up, x + 1 - right, y + 1 - down);
        }
      });
      ctx.restore();
    }
  }

  private paintPlayer(p: FramePlayer, alpha = 1) {
    if (alpha <= 0) return;
    const step = p.moving ? ((1 + (Math.floor(this.seconds / 0.15) % 2)) as 1 | 2) : 0;
    const { soldier } = p;
    if (!soldier) return this.put(this.sprite(`p-${p.color}-${p.dir}-${step}`, playerSvg(p.color, p.dir, step)), p.x, p.y, { alpha });
    // A soldier looks in any direction, and holds what they have in front of them.
    const { aim } = soldier;
    this.put(this.sprite(`p-${p.color}--${step}`, playerSvg(p.color, null, step)), p.x, p.y, { alpha });
    this.put(this.sprite('face', FACE), p.x, p.y - 2.5 / 32, { alpha, angle: aim });
    const gun = LOOKS[p.weapon];
    const { far, size, twin = 0 } = gun ?? { far: 0.46, size: 0.4 };
    const name = twin ? 'single' : ICONS[p.weapon];
    const [cos, sin] = [Math.cos(aim), Math.sin(aim)];
    const isLeft = cos < 0; // not upside down
    for (const side of twin ? [-1, 1] : [0]) {
      // Only the one that has just been fired jumps back.
      const reach = far - (side === 0 || side === (this.sides.get(p.slot) ?? 1) ? this.recoilOf(p.slot) : 0);
      const aside = side * twin;
      this.put(this.sprite(name, SPRITES[name], size), p.x + cos * reach - sin * aside, p.y + sin * reach + cos * aside, gun ? { alpha, angle: aim, isFlipped: isLeft } : { alpha });
    }
  }

  private paintPlayers(frame: Frame) {
    const { ctx, t } = this;
    const crowd = frame.players.length;
    const mine = frame.players.filter((p) => p.mine);
    for (const p of frame.players.filter((q) => q.alive).sort((a, b) => a.y - b.y)) {
      const clarity = clarityOf(frame, p);
      ctx.fillStyle = `rgba(11,15,23,${0.3 * clarity})`;
      ctx.beginPath();
      ctx.ellipse((p.x + 0.5) * t, (p.y + 0.93) * t, t * 0.3, t * 0.08, 0, 0, Math.PI * 2);
      ctx.fill();
      if (p.mine && crowd > 1) {
        ctx.strokeStyle = p.color;
        ctx.lineWidth = Math.max(1.5, t * 0.05);
        ctx.beginPath();
        ctx.ellipse((p.x + 0.5) * t, (p.y + 0.9) * t, t * 0.44, t * 0.16, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      // Whoever has only just come back flickers, for as long as nothing can hurt them.
      this.paintPlayer(p, p.isSafe && Math.floor(this.seconds * 8) % 2 ? 0.45 : clarity);
      if (p.isSafe) this.rim(p.x, p.y, 'rgba(255,255,255,.75)', 0.62);
      const isFriend = mine.length === 0 || mine.some((q) => q.team === p.team);
      if (frame.plant?.carrier === p.slot && p.team === TERRORISTS && isFriend) {
        this.put(this.sprite('c4', SPRITES.c4, 0.45), p.x + 0.34, p.y + 0.3);
      }
      const { soldier } = p;
      if (soldier && (soldier.health < 100 || p.mine) && !isUnseen(frame, p)) {
        const part = Math.max(0, soldier.health) / 100;
        this.bar(p.x, p.y + (crowd > 1 ? -0.99 : -0.62), 0.8, 0.1, part, part > 0.6 ? '#4ade80' : part > 0.3 ? '#facc15' : '#ef4444');
      }
    }
    // At the start, point out which one is you. On a shared screen everybody wants to know.
    const isStart = frame.tick <= 2.5 * TPS;
    if (crowd > 1) for (const p of frame.players) if (p.alive && !isUnseen(frame, p)) this.nameTag(p, isStart && (p.mine || frame.party));
  }

  /** A name around this point, in pixels. */
  private caption(name: string, x: number, y: number, size: number, color: string) {
    const { ctx } = this;
    ctx.font = `${size}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const width = ctx.measureText(name).width;
    x = this.fitted(x, width);
    ctx.lineWidth = Math.max(2, size * 0.45);
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(11,15,23,.82)';
    ctx.strokeText(name, x, y);
    ctx.fillStyle = color;
    ctx.fillText(name, x, y);
  }

  /** Moves something of this width into the picture, if it would stick out. */
  private fitted(x: number, width: number) {
    const { left, right } = this.edges;
    return Math.max(left * this.t + width / 2 + 4, Math.min(right * this.t - width / 2 - 4, x));
  }

  private get captionSize() {
    return Math.max(7, Math.round(this.t * 0.2));
  }

  private nameTag(p: FramePlayer, hasArrow: boolean) {
    const { ctx, t, captionSize: size } = this;
    const { left, top, right, bottom } = this.edges;
    if (p.x < left - 1 || p.x > right || p.y < top - 1 || p.y > bottom) return; // nobody has to know that they are there
    const above = p.y > this.edges.top + 0.8;
    const y = (above ? p.y - 0.2 : p.y + 1.22) * t;
    this.caption(p.name, (p.x + 0.5) * t, y, size, p.mine ? '#fff' : '#d1d5db');
    if (!hasArrow) return;
    const bounce = this.calm ? 0 : Math.abs(Math.sin(this.seconds * 5)) * 0.18;
    const sign = above ? -1 : 1;
    const tip = y + sign * (size * 0.9 + bounce * t);
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.moveTo((p.x + 0.5) * t, tip);
    ctx.lineTo((p.x + 0.5 - 0.26) * t, tip + sign * t * 0.34);
    ctx.lineTo((p.x + 0.5 + 0.26) * t, tip + sign * t * 0.34);
    ctx.fill();
    ctx.lineWidth = Math.max(1.5, t * 0.05);
    ctx.stroke();
  }

  private paintStrikes(frame: Frame) {
    const { ctx, t } = this;
    for (const s of frame.strikes) {
      const color = frame.players[s.owner]?.color ?? '#ef4444';
      if (s.kind === StrikeKind.Plane) {
        this.area(s.ex, s.ey, AIRSTRIKE_RADIUS, color, 0.9);
        this.crosshair(s.ex, s.ey, color);
      }
    }
    for (const s of frame.strikes) {
      const isGrenade = isThrown(s.kind);
      const isLying = isGrenade && s.x === s.ex && s.y === s.ey;
      const angle = isLying ? 0.4 : isGrenade ? this.seconds * 13 : Math.atan2(s.ey - s.sy, s.ex - s.sx);
      const [name, scale] = THINGS[s.kind];
      const picture = this.sprite(name, SPRITES[name], scale);
      if (!picture) continue;
      ctx.save();
      ctx.globalAlpha = 0.25;
      ctx.fillStyle = '#0b0f17';
      ctx.beginPath();
      ctx.ellipse((s.x + 0.5) * t, (s.y + (isLying ? 0.9 : 1.3)) * t, t * 0.42 * scale, t * 0.13 * scale, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      this.put(picture, s.x, s.y, { angle });
      // On the floor it waits for its fuse, and everybody should see that.
      if (isLying && Math.floor(this.seconds * 8) % 2) this.rim(s.x, s.y, '#fff');
    }
  }

  /** A ring around something that is about to go off. */
  private rim(x: number, y: number, color: string, radius = 0.46) {
    const { ctx, t } = this;
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1.5, t * 0.07);
    ctx.beginPath();
    ctx.arc((x + 0.5) * t, (y + 0.5) * t, t * radius, 0, Math.PI * 2);
    ctx.stroke();
  }

  /** Dashed outline of the tiles around a target. */
  private area(x: number, y: number, radius: number, color: string, alpha: number) {
    const { ctx, t } = this;
    ctx.save();
    ctx.globalAlpha = alpha * (0.65 + 0.25 * Math.sin(this.seconds * 6));
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1.5, t * 0.06);
    ctx.setLineDash([t * 0.3, t * 0.2]);
    ctx.lineDashOffset = -this.seconds * t * 0.6;
    ctx.strokeRect((x - radius) * t, (y - radius) * t, (radius * 2 + 1) * t, (radius * 2 + 1) * t);
    ctx.restore();
  }

  /** Faint dots along the way of the next shot, one per tile, up to the crosshair. */
  private dots(p: FramePlayer, to: { x: number; y: number }) {
    if (p.soldier) {
      const { aim } = p.soldier;
      const far = Math.hypot(to.x - p.x, to.y - p.y);
      for (let d = 1.2; d < far - 0.4; d++) this.dot(p.x + Math.cos(aim) * d, p.y + Math.sin(aim) * d);
      return;
    }
    const dx = DX[p.dir];
    const dy = DY[p.dir];
    // Shots fly along the middle of a row or column, also when the player is between two of them.
    let x = Math.round(p.x) + dx;
    let y = Math.round(p.y) + dy;
    for (; (to.x - x) * dx + (to.y - y) * dy > 0.5; x += dx, y += dy) {
      this.dot(x, y);
    }
  }

  private dot(x: number, y: number) {
    const { ctx, t } = this;
    const size = Math.max(2, Math.round(t * 0.1));
    ctx.fillStyle = 'rgba(255,255,255,.45)';
    ctx.fillRect(Math.round((x + 0.5) * t - size / 2), Math.round((y + 0.5) * t - size / 2), size, size);
  }

  /** Marks what the next shot will hit, while the crosshair itself is at the mouse. */
  private target(x: number, y: number) {
    const { ctx, t } = this;
    ctx.strokeStyle = 'rgba(255,255,255,.75)';
    ctx.lineWidth = Math.max(1.5, t * 0.06);
    const size = t * 0.34;
    ctx.strokeRect((x + 0.5) * t - size / 2, (y + 0.5) * t - size / 2, size, size);
  }

  /** Four arrows pointing at the tile. */
  private crosshair(x: number, y: number, color: string) {
    const { ctx, t } = this;
    ctx.save();
    ctx.translate((x + 0.5) * t, (y + 0.5) * t);
    ctx.fillStyle = color;
    ctx.strokeStyle = '#0b0f17';
    ctx.lineWidth = Math.max(1, t * 0.04);
    const out = t * (0.5 + 0.05 * Math.sin(this.seconds * 8));
    for (let n = 0; n < 4; n++) {
      ctx.beginPath();
      ctx.moveTo(out - t * 0.3, 0);
      ctx.lineTo(out, -t * 0.17);
      ctx.lineTo(out, t * 0.17);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.rotate(Math.PI / 2);
    }
    ctx.restore();
  }

  /** Whose crosshair is whose, next to every one of them. */
  private paintOwners({ players, pointers, sights }: Frame) {
    const { t, captionSize: size } = this;
    for (const { slot, name, color, alive, aiming, ax, ay } of players) {
      const spot = aiming ? { x: ax, y: ay } : [...pointers, ...sights].find((other) => other.slot === slot);
      if (!alive || !spot) continue;
      const below = spot.y < this.edges.bottom - 1.5;
      this.caption(name, (spot.x + 0.5) * t, (spot.y + 0.5) * t + (below ? 1 : -1) * (0.58 * t + size), size, color);
    }
  }

  /** The wheel of this player is in front of everything already, so there is no second one on the board. */
  ownWheel: number | null = null;

  /** Whoever was caught with an auto clicker has the wheel above them, for everybody to see, and then what it has brought them. */
  private paintFates(frame: Frame) {
    const { ctx, t, edges } = this;
    const isPlant = frame.plant !== null;
    for (const p of frame.players) {
      const { fate } = p;
      if (!fate || !p.alive || isUnseen(frame, p)) continue;
      if (fate.spin <= 0) {
        // Above their name, on the colour that it has on the wheel.
        const y = p.y - 1.62;
        ctx.fillStyle = FIELDS[fate.kind];
        ctx.strokeStyle = '#0b0f17';
        ctx.lineWidth = Math.max(1.5, 0.07 * t);
        ctx.beginPath();
        ctx.arc((p.x + 0.5) * t, (y + 0.5) * t, 0.42 * t, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        const name = fatePicture(fate.kind, isPlant);
        this.put(this.sprite(name, SPRITES[name], 0.6), p.x, y);
        continue;
      }
      if (p.slot === this.ownWheel) continue;
      const size = 2.9;
      const x = Math.max(edges.left + size / 2, Math.min(edges.right - 1 - size / 2, p.x));
      const y = p.y - 1 - size > edges.top ? p.y - 0.85 - size / 2 : p.y + 1 + size / 2;
      this.put(this.sprite(isPlant ? 'wheel-plant' : 'wheel', wheelOf(isPlant), size), x, y, { angle: turnOf(fate) * 2 * Math.PI });
      this.put(this.sprite(`p-${p.color}-2-0`, playerSvg(p.color, 2, 0)), x, y + 0.03, { scale: 0.62 });
      const [tipX, tipY] = [(x + 0.5) * t, (y + 0.5 - size / 2 + 0.34) * t];
      ctx.beginPath();
      ctx.moveTo(tipX, tipY);
      ctx.lineTo(tipX - 0.24 * t, tipY - 0.48 * t);
      ctx.lineTo(tipX + 0.24 * t, tipY - 0.48 * t);
      ctx.closePath();
      ctx.lineJoin = 'round';
      ctx.lineWidth = Math.max(2, 0.12 * t);
      ctx.strokeStyle = '#0b0f17';
      ctx.stroke();
      ctx.fillStyle = '#fde047';
      ctx.fill();
      if (fate.spin <= WHEEL_REST) this.caption(fateOn(fate.kind, isPlant).name, (x + 0.5) * t, (y + 0.5 + size / 2) * t, Math.max(9, Math.round(t * 0.34)), '#fde047');
    }
  }

  private paintAims(frame: Frame) {
    const { ctx, t } = this;
    for (const i of frame.reach) this.dot(columnOf(frame, i), rowOf(frame, i));
    for (const { slot, x, y } of frame.sights) {
      const p = frame.players[slot];
      this.dots(p, { x, y });
      if (frame.pointers.some((other) => other.slot === slot)) this.target(x, y);
      else this.crosshair(x, y, p.color);
    }
    for (const p of frame.players) {
      if (!p.alive || !p.aiming || !(p.mine || frame.party)) continue; // nobody else has to know
      const { ax: x, ay: y } = p;
      const strength = p.mine ? 0.8 : 0.65;
      if (p.weapon === WEAPON.airstrike) {
        this.area(x, y, AIRSTRIKE_RADIUS, p.color, strength);
        this.crosshair(x, y, p.color);
      } else if (p.weapon === WEAPON.teleport) {
        this.crosshair(x, y, frame.party ? p.color : TELEPORT_COLOR);
      } else if (p.weapon === WEAPON.flashbang) {
        ctx.fillStyle = 'rgba(255,255,255,.13)'; // whoever is here would see it
        for (const i of inView(frame, x, y)) ctx.fillRect(columnOf(frame, i) * t, rowOf(frame, i) * t, t, t);
        this.crosshair(x, y, p.color);
      } else if (p.weapon === FRAG || p.weapon === SMOKE || p.weapon === FIREBOMB) {
        const [radius, color] = p.weapon === FRAG ? [FRAG_RADIUS, p.color] : p.weapon === SMOKE ? [SMOKE_RADIUS, '#e2e8f0'] : [FIRE_RADIUS, '#fb923c'];
        this.area(x, y, radius, color, strength);
        this.crosshair(x, y, p.color);
      } else if (p.weapon === WEAPON.fortify) {
        this.area(x, y, FORT_RADIUS, p.color, strength);
        this.area(x, y, FORT_RADIUS - FORT_WALL, p.color, strength * 0.625);
        ctx.strokeStyle = p.color;
        ctx.lineWidth = Math.max(2, t * 0.09);
        const [l, u, s, k] = [x * t, y * t, t, t * 0.3];
        ctx.beginPath();
        for (const [cx, cy, dx, dy] of [[l, u, k, k], [l + s, u, -k, k], [l, u + s, k, -k], [l + s, u + s, -k, -k]]) {
          ctx.moveTo(cx + dx, cy);
          ctx.lineTo(cx, cy);
          ctx.lineTo(cx, cy + dy);
        }
        ctx.stroke();
      } else {
        ctx.save();
        ctx.globalAlpha = (0.6 + 0.3 * Math.sin(this.seconds * 6)) * (strength / 0.8);
        ctx.translate((x + 0.5) * t, (y + 0.5) * t);
        ctx.strokeStyle = frame.party ? p.color : '#c4b5fd';
        ctx.lineWidth = Math.max(1.5, t * 0.06);
        ctx.setLineDash([t * 0.3, t * 0.2]);
        ctx.beginPath();
        ctx.arc(0, 0, VORTEX_RADIUS * t, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        for (const r of [0.42, 0.24]) {
          ctx.beginPath();
          ctx.arc(0, 0, r * t, this.seconds * 4 + r * 9, this.seconds * 4 + r * 9 + 4.4);
          ctx.stroke();
        }
        ctx.restore();
      }
    }
  }

  private paintShell(p: Particle, shell: NonNullable<Particle['shell']>, dt: number) {
    const { ctx, t } = this;
    if (p.y >= shell.ground && p.vy > 0) {
      p.y = shell.ground;
      p.vy = p.vy > 2 ? -p.vy * 0.35 : 0;
      p.vx *= 0.45;
    }
    shell.turn += p.vx * 7 * dt;
    ctx.save();
    ctx.globalAlpha = Math.min(1, (p.life - p.age) * 4);
    ctx.translate((p.x + 0.5) * t, (p.y + 0.5) * t);
    ctx.rotate(shell.turn);
    const [long, thick] = [Math.max(2, p.size * shell.length * t), Math.max(1.5, p.size * t)];
    ctx.fillRect(-long / 2, -thick / 2, long, thick);
    ctx.fillStyle = 'rgba(67,20,7,.55)';
    ctx.fillRect(-long / 2, thick * 0.1, long, thick * 0.4);
    ctx.restore();
  }

  private paintFlares(dt: number) {
    const { ctx, t } = this;
    this.flares = this.flares.filter((f) => (f.age += dt) < FLARE_TIME);
    for (const f of this.flares) {
      const left = (1 - f.age / FLARE_TIME) ** 2;
      ctx.fillStyle = `rgba(255,255,255,${(this.calm ? 0.35 : 0.75) * left})`;
      for (const i of f.tiles) ctx.fillRect((i % this.board.width) * t, Math.floor(i / this.board.width) * t, t, t);
      const [x, y, r] = [(f.x + 0.5) * t, (f.y + 0.5) * t, t * (1.6 + 2.4 * f.age)];
      const glow = ctx.createRadialGradient(x, y, 0, x, y, r);
      glow.addColorStop(0, `rgba(255,255,255,${left})`);
      glow.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
    }
  }

  /** Stars around the heads of others who are blinded. If it is somebody at this screen: no picture. */
  private paintBlindness(frame: Frame) {
    const { ctx, t } = this;
    let white = 0;
    for (const [slot, { from, time }] of this.blind) {
      const p = frame.players[slot];
      const past = (this.seconds - from) / time;
      if (!p?.alive || past >= 1) {
        this.blind.delete(slot);
        continue;
      }
      if (p.mine) {
        white = Math.max(white, past < BLIND_PART ? 1 : (1 - (past - BLIND_PART) / (1 - BLIND_PART)) ** 1.4);
        continue;
      }
      ctx.fillStyle = '#fde047';
      ctx.strokeStyle = '#0b0f17';
      ctx.lineWidth = Math.max(1, t * 0.03);
      for (let n = 0; n < 3; n++) {
        const angle = this.seconds * 5 + (n * Math.PI * 2) / 3;
        this.star((p.x + 0.5 + Math.cos(angle) * 0.42) * t, (p.y + 0.12 + Math.sin(angle) * 0.13) * t, t * 0.13);
      }
    }
    if (white === 0) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = white;
    ctx.fillStyle = this.calm ? '#9ca3af' : '#fff';
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.globalAlpha = 1;
  }

  private star(x: number, y: number, r: number) {
    const { ctx } = this;
    ctx.beginPath();
    for (let n = 0; n < 10; n++) {
      const angle = (n * Math.PI) / 5 - Math.PI / 2;
      const reach = n % 2 ? r * 0.45 : r;
      ctx.lineTo(x + Math.cos(angle) * reach, y + Math.sin(angle) * reach);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  private paintParticles(dt: number) {
    const { ctx, t } = this;
    this.particles = this.particles.filter((p) => (p.age += dt) < p.life);
    for (const p of this.particles) {
      p.vy += 14 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      ctx.fillStyle = p.color;
      if (p.shell) {
        this.paintShell(p, p.shell, dt);
        continue;
      }
      const size = p.size * t * (1 - p.age / p.life);
      ctx.fillRect((p.x + 0.5) * t - size / 2, (p.y + 0.5) * t - size / 2, size, size);
    }
    this.rings = this.rings.filter((r) => (r.age += dt) < 0.45);
    for (const r of this.rings) {
      const k = r.age / 0.45;
      ctx.globalAlpha = 1 - k;
      ctx.strokeStyle = r.color;
      ctx.lineWidth = t * 0.16 * (1 - k);
      ctx.beginPath();
      ctx.arc((r.x + 0.5) * t, (r.y + 0.5) * t, r.size * t * Math.sqrt(k), 0, Math.PI * 2);
      ctx.stroke();
    }
    this.labels = this.labels.filter((l) => (l.age += dt) < 1.1);
    ctx.font = `${Math.max(8, Math.round(t * 0.22))}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    for (const l of this.labels) {
      ctx.globalAlpha = Math.min(1, (1.1 - l.age) * 3);
      const width = ctx.measureText(l.text).width;
      const x = this.fitted((l.x + 0.5) * t, width);
      const y = (Math.max(this.edges.top + 0.3, l.y - 0.5) - l.age * 0.7 + 0.5) * t;
      ctx.lineWidth = t * 0.1;
      ctx.strokeStyle = 'rgba(11,15,23,.85)';
      ctx.strokeText(l.text, x, y);
      ctx.fillStyle = l.color;
      ctx.fillText(l.text, x, y);
    }
    ctx.globalAlpha = 1;
  }
}

/** Small picture of a map, with a dot where each player starts. */
export function paintMap(canvas: HTMLCanvasElement, board: Board, tile: number, starts: { x: number; y: number; color: string }[], big?: BigMap, hill?: Area) {
  canvas.width = board.width * tile;
  canvas.height = board.height * tile;
  const ctx = canvas.getContext('2d')!;
  const { wallEdge, floor } = big?.colors ?? USUAL_COLORS;
  board.tiles.forEach((code, i) => {
    const [x, y] = [columnOf(board, i) * tile, rowOf(board, i) * tile];
    // What somebody has put there is a surprise for the other side, so it is not on any map.
    const isFree = code === FLOOR || isBlock(code);
    ctx.fillStyle = code === WALL ? wallEdge : isFree ? floor : '#a16207';
    ctx.fillRect(x, y, tile, tile);
    const zone = big?.zones[i];
    if (!zone || !isFree) return;
    ctx.fillStyle = zone === Zone.A ? '#d98a72' : zone === Zone.B ? '#7d9fdc' : zone === Zone.Terrorists ? '#e3b04b' : '#6fa3c8';
    ctx.fillRect(x, y, tile, tile);
  });
  if (hill) {
    const { left, top, right, bottom } = hill;
    const [x, y, w, h] = [left, top, right - left + 1, bottom - top + 1].map((n) => n * tile);
    ctx.fillStyle = HILL_COLOR;
    ctx.globalAlpha = 0.45;
    ctx.fillRect(x, y, w, h);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = HILL_COLOR;
    ctx.lineWidth = Math.max(1, tile / 3);
    ctx.strokeRect(x + ctx.lineWidth / 2, y + ctx.lineWidth / 2, w - ctx.lineWidth, h - ctx.lineWidth);
  }
  for (const { name, x, y } of big?.middles ?? []) {
    ctx.font = `${Math.round(tile * 5)}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fff';
    ctx.strokeStyle = LETTERS[name];
    ctx.lineWidth = tile * 1.2;
    ctx.lineJoin = 'round';
    ctx.strokeText(name, (x + 0.6) * tile, (y + 0.7) * tile);
    ctx.fillText(name, (x + 0.6) * tile, (y + 0.7) * tile);
  }
  for (const s of starts) {
    ctx.fillStyle = s.color;
    ctx.beginPath();
    ctx.arc((s.x + 0.5) * tile, (s.y + 0.5) * tile, tile * 0.95, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = Math.max(1, tile / 5);
    ctx.stroke();
  }
}
