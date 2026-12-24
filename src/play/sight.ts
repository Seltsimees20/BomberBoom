// Who and what is in sight. Where the next shot would go, for the crosshair of the gun and of
// everything else that flies straight ahead. And who a flashbang blinds.

import { DT, FLASH_FAR, FLASH_TIME, GRID_H, GRID_W, TOUCH_DISTANCE } from '../game/constants';
import { shotSpeed } from '../game/engine';
import { isBorder } from '../game/maps';
import { SHOTS } from '../game/player';
import { canHurt } from '../game/teams';
import { DX, DY, FLOOR, ShotKind } from '../game/types';
import type { Frame, FramePlayer } from './session';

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
  const isInside = () => x >= 0 && y >= 0 && x < GRID_W && y < GRID_H;
  if (!isInside()) return null;

  // The same rules as in the engine: missiles fly through everything, a carpet bomb until it touches
  // somebody it can hurt.
  const stopsAtTiles = kind === ShotKind.Bullet || kind === ShotKind.Rocket;
  const isAt = (q: { x: number; y: number }) => Math.round(q.x) === x && Math.round(q.y) === y;
  const isTouched = (q: { x: number; y: number }) => Math.abs(q.x - x) < TOUCH_DISTANCE && Math.abs(q.y - y) < TOUCH_DISTANCE;
  const isHit = kind === ShotKind.Bullet ? isAt : stopsAtTiles || kind === ShotKind.Carpet ? isTouched : () => false;
  // It would stop a shot as well, but nobody needs to be told about the C4 of their enemies.
  const known = frame.charges.filter((c) => frame.players[c.owner]?.team === p.team);
  for (; isInside(); x += dx, y += dy) {
    const player = frame.players.find((q) => q.alive && q.slot !== p.slot && isHit(q) && canHurt(frame, p.slot, q.slot));
    if (player) return { x: player.x, y: player.y };
    if (stopsAtTiles && !isBorder(x, y) && (frame.tiles[y * GRID_W + x] !== FLOOR || frame.bombs.some(isAt) || known.some(isAt))) return { x, y };
  }
  // Nothing up to the outer wall: the last tile in front of it.
  const last = { x: x - 2 * dx, y: y - 2 * dy };
  return (last.x - near.x) * dx + (last.y - near.y) * dy >= 0 ? last : near;
}

/** Whether you can see one tile from another: nothing solid is on the straight line between them. */
export function sees(tiles: Uint8Array, x: number, y: number, toX: number, toY: number) {
  const nx = Math.abs(toX - x);
  const ny = Math.abs(toY - y);
  const sx = Math.sign(toX - x);
  const sy = Math.sign(toY - y);
  const isSolid = (tx: number, ty: number) => tiles[ty * GRID_W + tx] !== FLOOR;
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
export function inView(tiles: Uint8Array, x: number, y: number) {
  if (tiles[y * GRID_W + x] !== FLOOR) return [];
  return [...tiles.keys()].filter((i) => tiles[i] === FLOOR && sees(tiles, x, y, i % GRID_W, Math.floor(i / GRID_W)));
}

/**
 * For how many seconds a flashbang blinds whom, by slot. Everybody who can see it, whichever way
 * they look, and the longer the closer they are. It spares your own team when shots do too.
 */
export function blinded(frame: Pick<Frame, 'tiles' | 'players' | 'friendlyFire'>, x: number, y: number, by: number) {
  const { near, far } = FLASH_TIME;
  if (frame.tiles[y * GRID_W + x] !== FLOOR) return new Map<number, number>();
  return new Map(
    frame.players
      .filter((p) => p.alive && canHurt(frame, by, p.slot) && sees(frame.tiles, x, y, Math.round(p.x), Math.round(p.y)))
      .map((p) => [p.slot, near + (far - near) * Math.min(1, Math.hypot(p.x - x, p.y - y) / FLASH_FAR)]),
  );
}
