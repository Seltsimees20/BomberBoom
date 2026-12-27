// Who and what is in sight. Where the next shot would go, for the crosshair of the gun and of
// everything else that flies straight ahead. Who a flashbang blinds. And which part of the board is on
// the screen.

import { DT, FLASH_FAR, FLASH_TIME, GRID_H, GRID_W, TOUCH_DISTANCE, TPS } from '../game/constants';
import { shotSpeed } from '../game/engine';
import { FADE_TICKS, GUNS, castRay, rangeOf, reaches } from '../game/plant';
import { SHOTS } from '../game/player';
import { canHurt } from '../game/teams';
import { DX, DY, FLOOR, ShotKind, columnOf, inGrid, isBorder, rowOf, tileAt, type Board, type Point } from '../game/types';
import { between, type Frame, type FramePlayer } from './session';

/** The player, bomb, brick or wall that it would hit first, or the end of the board. */
export function sight(frame: Frame, p: FramePlayer): { x: number; y: number } | null {
  const kind = SHOTS[p.weapon];
  if (kind === undefined || !p.dir) return null;
  const dx = DX[p.dir];
  const dy = DY[p.dir];
  // A shot appears half a tile ahead, and has moved on when it first looks for something to hit.
  const ahead = 0.5 + shotSpeed(kind) * DT;
  let x = Math.round(p.x + dx * ahead);
  let y = Math.round(p.y + dy * ahead);
  const near = { x, y };
  const isInside = () => inGrid(frame, x, y);
  if (!isInside()) return null;

  // The same rules as in the engine: missiles fly through everything, a carpet bomb until it touches
  // somebody it can hurt.
  const stopsAtTiles = kind === ShotKind.Bullet || kind === ShotKind.Rocket;
  const isAt = (q: { x: number; y: number }) => Math.round(q.x) === x && Math.round(q.y) === y;
  const isTouched = (q: { x: number; y: number }) => Math.abs(q.x - x) < TOUCH_DISTANCE && Math.abs(q.y - y) < TOUCH_DISTANCE;
  const isHit = kind === ShotKind.Bullet ? isAt : stopsAtTiles || kind === ShotKind.Carpet ? isTouched : () => false;
  // It would stop a shot as well, but nobody needs to be told about the satchels of their enemies.
  const known = frame.charges.filter((c) => frame.players[c.owner]?.team === p.team);
  for (; isInside(); x += dx, y += dy) {
    const player = frame.players.find((q) => q.alive && q.slot !== p.slot && isHit(q) && canHurt(frame, p.slot, q.slot));
    if (player) return { x: player.x, y: player.y };
    if (stopsAtTiles && !isBorder(frame, x, y) && (frame.tiles[tileAt(frame, x, y)] !== FLOOR || frame.bombs.some(isAt) || known.some(isAt))) return { x, y };
  }
  // Nothing up to the outer wall: the last tile in front of it.
  const last = { x: x - 2 * dx, y: y - 2 * dy };
  return (last.x - near.x) * dx + (last.y - near.y) * dy >= 0 ? last : near;
}

/** Bomb plant mode: what somebody with a gun would hit, in whichever direction they aim. Whoever is hidden in
 *  smoke does not show up here either. */
export function sightAlong(frame: Frame, p: FramePlayer, isHidden: (q: FramePlayer) => boolean) {
  const angle = p.soldier?.aim ?? 0;
  let { distance } = castRay(frame, p.x, p.y, angle, Math.min(60, rangeOf(p.weapon)));
  for (const q of frame.players) {
    if (!q.alive || q.slot === p.slot || !canHurt(frame, p.slot, q.slot) || isHidden(q)) continue;
    distance = Math.min(distance, reaches(p, angle, q, 0.45) ?? Infinity);
  }
  return { x: p.x + Math.cos(angle) * distance, y: p.y + Math.sin(angle) * distance };
}

/** Whether somebody stands in smoke, where nobody sees them. */
export const isHidden = (frame: Frame, p: Point) => {
  const here = tileAt(frame, p.x, p.y);
  return frame.plant?.smokes.some((s) => frame.tick >= s.t0 + TPS / 3 && frame.tick < s.t1 - TPS / 2 && s.tiles.includes(here)) ?? false;
};

/** How well somebody can be seen, from 0 to 1. Whoever stands still and holds the walk button fades away. Their own side
 *  still finds them, but for the others they are like a satchel. */
export function clarityOf({ players }: Pick<Frame, 'players'>, p: FramePlayer) {
  if (!p.soldier) return 1;
  const mine = players.filter((q) => q.mine);
  const least = p.mine ? 0.5 : mine.length === 0 || mine.some((q) => q.team === p.team) ? 0.7 : 0.13;
  return least + (1 - least) * Math.min(1, p.soldier.shown / FADE_TICKS);
}

/** Nobody has to know that they are there: no name, no health, and no crosshair that stops at them. */
export const isUnseen = (frame: Frame, p: FramePlayer) => isHidden(frame, p) || clarityOf(frame, p) < 0.45;

/** Whether you can see one tile from another: nothing solid is on the straight line between them. */
export function sees(board: Board, x: number, y: number, toX: number, toY: number) {
  const nx = Math.abs(toX - x);
  const ny = Math.abs(toY - y);
  const sx = Math.sign(toX - x);
  const sy = Math.sign(toY - y);
  const isSolid = (tx: number, ty: number) => board.tiles[tileAt(board, tx, ty)] !== FLOOR;
  for (let ix = 0, iy = 0; ix < nx || iy < ny; ) {
    /** Which edge of this tile the line crosses first. 0: it goes exactly through the corner. */
    const edge = (1 + 2 * ix) * ny - (1 + 2 * iy) * nx;
    if (edge === 0 && isSolid(x + sx, y) && isSolid(x, y + sy)) return false;
    if (edge <= 0) {
      x += sx;
      ix++;
    }
    if (edge >= 0) {
      y += sy;
      iy++;
    }
    if ((ix < nx || iy < ny) && isSolid(x, y)) return false;
  }
  return true;
}

/** The tiles from where you see something at x, y. None if it is inside a block. */
export function inView(board: Board, x: number, y: number) {
  const { tiles } = board;
  if (tiles[tileAt(board, x, y)] !== FLOOR) return [];
  return [...tiles.keys()].filter((i) => tiles[i] === FLOOR && sees(board, x, y, columnOf(board, i), rowOf(board, i)));
}

/**
 * For how many seconds a flashbang blinds whom, by slot. Everybody who can see it, whichever way
 * they look, and the longer the closer they are. It spares your own team when shots do too, but never in
 * bomb plant mode.
 */
export function blinded(frame: Board & Pick<Frame, 'players' | 'friendlyFire' | 'plant'>, x: number, y: number, by: number) {
  const { near, far } = FLASH_TIME;
  if (frame.tiles[tileAt(frame, x, y)] !== FLOOR) return new Map<number, number>();
  return new Map(
    frame.players
      .filter((p) => p.alive && (frame.plant !== null || canHurt(frame, by, p.slot)) && sees(frame, x, y, Math.round(p.x), Math.round(p.y)))
      .map((p) => [p.slot, near + (far - near) * Math.min(1, Math.hypot(p.x - x, p.y - y) / FLASH_FAR)]),
  );
}

// --- What is on the screen -------------------------------------------------------------
//
// A usual board fits as a whole. On a big one the camera follows the player, and when several of them play at
// this computer, all of them have to fit.

/** The top left corner of the picture on the board, and how many tiles there are from left to right. */
export interface View extends Point {
  width: number;
}

/** So much is always there around everybody, in tiles. */
const MARGIN = { x: 7, y: 5 };
/** How long it takes to get to somebody else, in milliseconds. */
const GLIDE = 350;
/** Whoever has a sniper rifle in their hands sees further where they aim: so many tiles at most. It takes a moment to
 *  get there, in milliseconds. */
const AHEAD = 6;
const SWING = 130;

const heightOf = (view: View) => (view.width * GRID_H) / GRID_W;
/** From the picture to the board: `at` counts in tiles as if everything had its usual size. */
export const toBoard = (view: View, at: Point): Point => ({
  x: view.x + (at.x * view.width) / GRID_W,
  y: view.y + (at.y * view.width) / GRID_W,
});

export class Camera {
  view: View = { x: 0, y: 0, width: GRID_W };
  /** Who is in the picture, and what it looked like before it was them. */
  private watched = '';
  private from: View = this.view;
  private since = -Infinity;
  /** Somebody who is out looks at one of the others. */
  private choice = 0;
  /** How far the middle of the picture is from the player, in tiles. */
  private lead: Point = { x: 0, y: 0 };
  private last = 0;

  /** To the next one, for somebody who is out. */
  next() {
    this.choice++;
  }

  /** `isShared`: this is the big screen of a party, for everybody. */
  follow(frame: Frame, now: number, isShared: boolean): View {
    if (frame.width <= GRID_W && frame.height <= GRID_H) return (this.view = { x: 0, y: 0, width: GRID_W });
    const watched = this.pick(frame, isShared);
    this.lookAhead(watched, now);
    const key = watched.map(({ slot }) => slot).join();
    if (key !== this.watched) {
      // Not at the very beginning. That is not a move.
      this.since = this.watched === '' ? -Infinity : now;
      this.from = this.view;
      this.watched = key;
    }
    const to = watched.length > 0 ? this.around(frame, watched) : this.view;
    const k = Math.min(1, (now - this.since) / GLIDE);
    const ease = k * k * (3 - 2 * k);
    const mix = (a: number, b: number) => a + (b - a) * ease;
    return (this.view = { x: mix(this.from.x, to.x), y: mix(this.from.y, to.y), width: mix(this.from.width, to.width) });
  }

  private lookAhead([p, ...others]: FramePlayer[], now: number) {
    const s = others.length === 0 && p && GUNS[p.weapon]?.hasScope ? p.soldier : null;
    const far = s ? Math.min(AHEAD, 0.6 * s.reach) : 0;
    const to = s ? { x: Math.cos(s.aim) * far, y: Math.sin(s.aim) * far } : { x: 0, y: 0 };
    const k = 1 - Math.exp((this.last - now) / SWING);
    this.lead = between(this.lead, to, k);
    this.last = now;
  }

  private pick({ players }: Frame, isShared: boolean): FramePlayer[] {
    const alive = players.filter((p) => p.alive);
    if (isShared) return alive;
    const mine = players.filter((p) => p.mine);
    const here = mine.filter((p) => p.alive);
    if (here.length > 0) return here;
    const friends = alive.filter((p) => mine.length === 0 || mine.some((q) => q.team === p.team));
    return friends.length > 0 ? [friends[this.choice % friends.length]] : [];
  }

  /** How loud something is there: 1 in the middle of the picture, and 0 when it is `far` tiles away from it. */
  loudness({ x, y }: Point, far: number) {
    const { view } = this;
    const [dx, dy] = [x + 0.5 - view.x - view.width / 2, y + 0.5 - view.y - heightOf(view) / 2];
    return Math.max(0, 1 - (Math.hypot(dx, dy) * GRID_W) / view.width / far);
  }

  /** On which side something is, from -1 on the left to 1 on the right. */
  sideOf({ x }: Point) {
    const { view } = this;
    return Math.max(-1, Math.min(1, (2 * (x + 0.5 - view.x)) / view.width - 1));
  }

  /** The player whose view this is, while our own are out. */
  watching({ players }: Frame) {
    const [only, ...more] = this.watched.split(',').map((slot) => players[Number(slot)]);
    return only && more.length === 0 && !only.mine ? only : null;
  }

  private around({ width: boardWidth, height: boardHeight }: Frame, watched: FramePlayer[]): View {
    const [left, right] = [Math.min(...watched.map((p) => p.x)), Math.max(...watched.map((p) => p.x))];
    const [top, bottom] = [Math.min(...watched.map((p) => p.y)), Math.max(...watched.map((p) => p.y))];
    const needed = watched.length < 2 ? GRID_W : Math.max(right - left + 1 + 2 * MARGIN.x, ((bottom - top + 1 + 2 * MARGIN.y) * GRID_W) / GRID_H);
    const all = Math.max(boardWidth, (boardHeight * GRID_W) / GRID_H);
    const width = Math.min(all, Math.max(GRID_W, needed));
    const height = heightOf({ x: 0, y: 0, width });
    // Never beyond the edge of the board, unless all of it is in the picture.
    const place = (middle: number, size: number, board: number) => (size >= board ? (board - size) / 2 : Math.max(0, Math.min(board - size, middle + 0.5 - size / 2)));
    return { x: place((left + right) / 2 + this.lead.x, width, boardWidth), y: place((top + bottom) / 2 + this.lead.y, height, boardHeight), width };
  }
}
