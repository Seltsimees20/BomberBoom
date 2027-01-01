// Finds the arrangement that makes the board as big as this screen allows.

import { useEffect, useState } from 'react';
import { GRID_H, GRID_W } from '../game/constants';
import { BUTTON_SIZE, THUMB_BUTTONS, type Moved, type Place, type ThumbButton } from '../input/touch';

export type Arrangement =
  /** Names above the board, weapons below it. For screens that are not very wide. */
  | 'stack'
  /** Everything in one column on the left. */
  | 'side'
  /** A column on either side. */
  | 'sides'
  /** A phone held sideways: weapons on top, and the thumbs beside the board, not on it. For one player. */
  | 'thumbs'
  /** The same with a board that is as big as it can be, and the thumbs on it. */
  | 'over';

/** Where everything is in the grid of the game. */
export const AREAS: Record<Arrangement, string> = {
  stack: '"top" "board" "bottom"',
  side: '"left board"',
  sides: '"left board right"',
  thumbs: '"top top top" "left board right"',
  over: '"top" "board"',
};

export interface Layout {
  kind: Arrangement;
  /** Size of a tile in CSS pixels, a whole number of pixels on the screen itself. */
  tile: number;
  /** Size of everything around the board. 1 is normal. */
  scale: number;
  /** How many rows the weapons below the board need. */
  rows: number;
  /** The screen it is for. */
  width: number;
  height: number;
  /** How much of its height is left for the thumbs. */
  free: number;
}

export interface Situation {
  width: number;
  height: number;
  /** Players at this keyboard, and everybody else. */
  locals: number;
  rivals: number;
  /** What each player has: their weapons and the size of their blasts. */
  cells: number;
  /** One of them plays with their thumbs on this screen. */
  touch: boolean;
  /** Sideways the thumbs may be on the board. */
  isOver?: boolean;
  /** There is voice chat, and so a button for the microphone. */
  voice?: boolean;
  /** Screen pixels per CSS pixel. */
  density: number;
}

// Sizes at scale 1, in CSS pixels. The parts in Game.tsx are built to stay within them.
export const PAD = 8;
export const GAP = 8;
const FRAME = 8; // the board's own border
export const COLUMN = 116;
export const THUMB = 152;
const TOOLS = 39;
const MIC = 42;
const RIVAL = 27;
const TOP = 34;
const NAME = 34;
const weaponColumn = (cells: number) => NAME + cells * (cells > 10 ? 25 : 30);
const weaponGrid = (cells: number) => NAME + Math.ceil(cells / 2) * 32.5;
/** The weapons of a single player below the board, in cells that are wide enough for a thumb. */
const rowsFor = (cells: number, tile: number, scale: number) => Math.ceil((cells * 36 * scale) / (tile * GRID_W + FRAME));

/** How much height is left if a board with this size of tile is there, together with everything around it. Null: it does not fit. */
function roomFor(kind: Arrangement, tile: number, scale: number, s: Situation) {
  let width = tile * GRID_W + FRAME + 2 * PAD;
  let height = tile * GRID_H + FRAME;
  let column = 0; // height needed beside the board
  const gap = GAP * scale;
  const tools = TOOLS + (s.voice ? MIC : 0);
  if (kind === 'side') {
    if (s.touch || s.locals > 1) return null;
    width += (COLUMN + GAP) * scale;
    column = (s.locals > 0 ? weaponColumn(s.cells) : 30) + GAP + s.rivals * RIVAL + GAP + tools;
  } else if (kind === 'sides') {
    if (s.touch) return null;
    width += 2 * (COLUMN + GAP) * scale;
    column =
      s.locals > 1
        ? Math.ceil(s.locals / 2) * (weaponGrid(s.cells) + GAP) + Math.ceil(s.rivals / 2) * RIVAL + GAP + tools
        : Math.max(weaponColumn(s.cells), s.rivals * RIVAL + GAP + tools);
  } else if (kind === 'thumbs') {
    if (!s.touch || s.locals !== 1) return null;
    width += 2 * (THUMB + GAP);
    height += TOP + GAP;
  } else if (kind === 'over') {
    if (!s.touch || s.locals !== 1) return null;
    height += TOP + GAP;
  } else {
    const bar = s.locals <= 1 ? 18 + 48 * rowsFor(s.cells, tile, scale) : 54 * (s.width < 1000 ? s.locals : Math.ceil(s.locals / 2));
    height += TOP * scale + gap + bar * scale + gap;
  }
  const free = s.height - Math.max(height, column * scale) - 2 * PAD;
  const needed = kind === 'stack' && s.touch && s.locals > 0 ? LOW.height * unitOf(LOW, s.width) + PAD : 0;
  return width <= s.width && free >= needed ? free : null;
}

export function arrange(s: Situation): Layout {
  let best: Layout | null = null;
  // From most to least pleasant: a later one has to be clearly bigger to win.
  for (const kind of ['sides', 'side', s.isOver && s.width > s.height ? 'over' : 'thumbs', 'stack'] as const) {
    for (let pixels = Math.floor(128 * Math.max(1, s.density)); pixels >= 6; pixels--) {
      const tile = pixels / s.density;
      if (best && tile <= best.tile * 1.02) break;
      const scale = s.touch ? 1 : Math.max(0.8, Math.min(2.6, tile / 42));
      const free = roomFor(kind, tile, scale, s);
      if (free === null) continue;
      best = { kind, tile, scale, rows: rowsFor(s.cells, tile, scale), width: s.width, height: s.height, free };
      break;
    }
  }
  return best ?? { kind: 'stack', tile: 8, scale: s.touch ? 1 : 0.8, rows: 2, width: s.width, height: s.height, free: 0 };
}

// --- The buttons for the thumbs ---------------------------------------------------------------
//
// Moving is on the left. On the right the fire button is in the corner, where the thumb is anyway, with everything else around it.

/** Upright: what the buttons need, in one row if the screen is not very high. */
const LOW = { width: 340, height: 166 };
const TALL = { width: 344, height: 232 };
const unitOf = ({ width }: { width: number }, screen: number) => Math.max(0.8, Math.min(1.25, (screen - 2 * PAD) / width));
/** Sideways: the column on the right, and what is written above it. */
const SIDE = { width: 130, height: 266 };
const TEXT = 62;

/** The walk button is in the corner of the pad for moving. */
function withWalk(move: Place) {
  const size = Math.max(BUTTON_SIZE.min, 0.29 * move.size);
  const off = (size - move.size) / 2;
  return { move, walk: { x: move.x + off, y: move.y + off, size } };
}

/** Where the buttons are as long as nobody has moved them. */
export function usualPlaces({ kind, tile, width, height, free }: Layout): Record<ThumbButton, Place> {
  if (kind !== 'stack') {
    const beside = kind === 'thumbs' ? Math.max(THUMB, (width - tile * GRID_W - FRAME) / 2 - PAD - GAP) : 1.2 * SIDE.width;
    const space = height - 3 * PAD - TOP - (kind === 'thumbs' ? TEXT : 0);
    const k = Math.max(0.6, Math.min(1.2, beside / SIDE.width, space / SIDE.height));
    const x = PAD + Math.max(0, (beside - SIDE.width * k) / 2);
    // On a tablet the thumbs are not quite at the bottom.
    const y = PAD + Math.max(0, Math.min(70, (space - SIDE.height * k) / 3));
    const at = (right: number, bottom: number, size: number): Place => ({ x: -x - right * k, y: -y - bottom * k, size: size * k });
    return {
      ...withWalk({ x: PAD + beside / 2, y: -y - Math.min(140 * k, beside) / 2, size: Math.min(140 * k, beside) }),
      fire: at(42, 42, 84),
      second: at(110, 64, 40),
      take: at(110, 20, 40),
      look: at(65, 156, 128),
      prev: at(87, 246, 40),
      next: at(43, 246, 40),
    };
  }
  const isTall = free >= TALL.height * unitOf(TALL, width) + PAD;
  const shape = isTall ? TALL : LOW;
  const k = unitOf(shape, width);
  // What is left over goes above and below them.
  const y = PAD + Math.max(0, Math.min(36, (free - shape.height * k - PAD) / 3));
  const at = (right: number, bottom: number, size: number): Place => ({ x: -PAD - right * k, y: -y - bottom * k, size: size * k });
  const moving = (size: number) => withWalk({ x: PAD + (size / 2) * k, y: -y - (size / 2) * k, size: size * k });
  if (isTall) {
    return {
      ...moving(140),
      fire: at(44, 44, 88),
      second: at(117, 67, 42),
      take: at(117, 21, 42),
      look: at(66, 164, 132),
      prev: at(161, 187, 42),
      next: at(161, 141, 42),
    };
  }
  const row = (place: number) => at(22 + 49 * place, 142, 44);
  return { ...moving(128), fire: at(42, 56, 84), look: at(148, 56, 112), take: row(0), second: row(1), next: row(2), prev: row(3) };
}

/** The same in pixels from the left and the top, with all that somebody has moved, and always on the screen. */
export function placesOf(layout: Layout, moved: Moved): Record<ThumbButton, Place> {
  const usual = usualPlaces(layout);
  const along = (value: number, size: number, screen: number) => {
    const from = value < 0 ? value + screen : value;
    return Math.max(size / 2, Math.min(screen - size / 2, from));
  };
  const place = ({ x, y, size, isHidden }: Place) => ({ x: along(x, size, layout.width), y: along(y, size, layout.height), size, isHidden });
  const places = Object.fromEntries(THUMB_BUTTONS.map((button) => [button, place(moved[button] ?? usual[button])])) as Record<ThumbButton, Place>;
  // The walk button goes where the pad goes, until somebody moves it on its own.
  if (moved.move && !moved.walk) places.walk = withWalk(places.move).walk;
  return places;
}

/** What is saved: from the edge that is closer. */
export const fromEdges = ({ x, y, ...rest }: Place, { width, height }: { width: number; height: number }): Place => ({
  ...rest,
  x: Math.round(x < width / 2 ? x : x - width),
  y: Math.round(y < height / 2 ? y : y - height),
});

const reachOf = (layout: Layout) => Math.max(...Object.values(usualPlaces(layout)).map(({ y, size }) => size / 2 - y));

/** How much space there is below everything else. Upright that is where the usual buttons are, and sideways it keeps what is
 *  written on the right above them. */
export function spaceBelow(layout: Layout) {
  const { kind, height, free } = layout;
  if (kind === 'stack') return reachOf(layout) + PAD;
  if (kind !== 'thumbs') return PAD;
  const above = Math.max(0, Math.min(free / 2, height - reachOf(layout) - 2 * PAD - TOP - TEXT));
  return PAD + free - 2 * above;
}

/** Follows the size of the window. */
export function useLayout(who: Pick<Situation, 'locals' | 'rivals' | 'cells' | 'touch' | 'voice' | 'isOver'>): Layout {
  const { locals, rivals, cells, touch, voice, isOver } = who;
  const measure = () => arrange({ width: innerWidth, height: innerHeight, density: devicePixelRatio || 1, ...who });
  const [layout, setLayout] = useState(measure);
  useEffect(() => {
    const update = () => setLayout((old) => {
      const next = measure();
      return (Object.keys(next) as (keyof Layout)[]).every((key) => next[key] === old[key]) ? old : next;
    });
    update();
    addEventListener('resize', update);
    return () => removeEventListener('resize', update);
  }, [locals, rivals, cells, touch, voice, isOver]);
  return layout;
}
