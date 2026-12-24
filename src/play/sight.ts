// Where the next shot would go: for the crosshair of the gun and of everything else that flies
// straight ahead.

import { DT, GRID_H, GRID_W, TOUCH_DISTANCE } from '../game/constants';
import { shotSpeed } from '../game/engine';
import { isBorder } from '../game/maps';
import { SHOTS } from '../game/player';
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
  // somebody.
  const stopsAtTiles = kind === ShotKind.Bullet || kind === ShotKind.Rocket;
  const isAt = (q: { x: number; y: number }) => Math.round(q.x) === x && Math.round(q.y) === y;
  const isTouched = (q: { x: number; y: number }) => Math.abs(q.x - x) < TOUCH_DISTANCE && Math.abs(q.y - y) < TOUCH_DISTANCE;
  const isHit = kind === ShotKind.Bullet ? isAt : stopsAtTiles || kind === ShotKind.Carpet ? isTouched : () => false;
  for (; isInside(); x += dx, y += dy) {
    const player = frame.players.find((q) => q.alive && q.slot !== p.slot && isHit(q));
    if (player) return { x: player.x, y: player.y };
    if (stopsAtTiles && !isBorder(x, y) && (frame.tiles[y * GRID_W + x] !== FLOOR || frame.bombs.some(isAt))) return { x, y };
  }
  // Nothing up to the outer wall: the last tile in front of it.
  const last = { x: x - 2 * dx, y: y - 2 * dy };
  return (last.x - near.x) * dx + (last.y - near.y) * dy >= 0 ? last : near;
}
