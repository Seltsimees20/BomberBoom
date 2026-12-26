// Finds the arrangement that makes the board as big as this screen allows.

import { useEffect, useState } from 'react';
import { GRID_H, GRID_W } from '../game/constants';

export type Arrangement =
  /** Names above the board, weapons below it. For screens that are not very wide. */
  | 'stack'
  /** Everything in one column on the left. */
  | 'side'
  /** A column on either side. */
  | 'sides'
  /** A phone held sideways: weapons on top, and the thumbs beside the board, not on it. For one player. */
  | 'thumbs';

export interface Layout {
  kind: Arrangement;
  /** Size of a tile in CSS pixels, a whole number of pixels on the screen itself. */
  tile: number;
  /** Size of everything around the board. 1 is normal. */
  scale: number;
  /** How many rows the weapons below the board need. */
  rows: number;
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

/** Whether a board with this size of tile fits, together with everything around it. */
function fits(kind: Arrangement, tile: number, scale: number, s: Situation) {
  let width = tile * GRID_W + FRAME + 2 * PAD;
  let height = tile * GRID_H + FRAME;
  let column = 0; // height needed beside the board
  const gap = GAP * scale;
  const tools = TOOLS + (s.voice ? MIC : 0);
  if (kind === 'side') {
    if (s.touch || s.locals > 1) return false;
    width += (COLUMN + GAP) * scale;
    column = (s.locals > 0 ? weaponColumn(s.cells) : 30) + GAP + s.rivals * RIVAL + GAP + tools;
  } else if (kind === 'sides') {
    if (s.touch) return false;
    width += 2 * (COLUMN + GAP) * scale;
    column =
      s.locals > 1
        ? Math.ceil(s.locals / 2) * (weaponGrid(s.cells) + GAP) + Math.ceil(s.rivals / 2) * RIVAL + GAP + tools
        : Math.max(weaponColumn(s.cells), s.rivals * RIVAL + GAP + tools);
  } else if (kind === 'thumbs') {
    if (!s.touch || s.locals !== 1) return false;
    width += 2 * (THUMB + GAP);
    height += TOP + GAP;
  } else {
    const bar = s.locals <= 1 ? 18 + 48 * rowsFor(s.cells, tile, scale) : 54 * (s.width < 1000 ? s.locals : Math.ceil(s.locals / 2));
    height += TOP * scale + gap + bar * scale + gap;
    if (s.touch && s.locals > 0) height += THUMB + GAP;
  }
  return width <= s.width && Math.max(height, column * scale) + 2 * PAD <= s.height;
}

export function arrange(s: Situation): Layout {
  let best: Layout | null = null;
  // From most to least pleasant: a later one has to be clearly bigger to win.
  for (const kind of ['sides', 'side', 'thumbs', 'stack'] as const) {
    for (let pixels = Math.floor(128 * Math.max(1, s.density)); pixels >= 6; pixels--) {
      const tile = pixels / s.density;
      if (best && tile <= best.tile * 1.02) break;
      const scale = s.touch ? 1 : Math.max(0.8, Math.min(2.6, tile / 42));
      if (!fits(kind, tile, scale, s)) continue;
      best = { kind, tile, scale, rows: rowsFor(s.cells, tile, scale) };
      break;
    }
  }
  return best ?? { kind: 'stack', tile: 8, scale: s.touch ? 1 : 0.8, rows: 2 };
}

/** Follows the size of the window. */
export function useLayout(who: Pick<Situation, 'locals' | 'rivals' | 'cells' | 'touch' | 'voice'>): Layout {
  const { locals, rivals, cells, touch, voice } = who;
  const measure = () => arrange({ width: innerWidth, height: innerHeight, density: devicePixelRatio || 1, ...who });
  const [layout, setLayout] = useState(measure);
  useEffect(() => {
    const update = () => setLayout((old) => {
      const next = measure();
      return next.kind === old.kind && next.tile === old.tile && next.scale === old.scale ? old : next;
    });
    update();
    addEventListener('resize', update);
    return () => removeEventListener('resize', update);
  }, [locals, rivals, cells, touch, voice]);
  return layout;
}
