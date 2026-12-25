import { GRID_W, WEAPON, WEAPONS } from '../src/game/constants';
import { createWorld, stepWorld } from '../src/game/engine';
import { MAPS } from '../src/game/maps';
import { MODES } from '../src/game/modes';
import { BTN_FREE, type GameEvent, type Player, type World } from '../src/game/types';

export const mapIndex = (name: string) => MAPS.findIndex((m) => m.name === name);

export const rules = (mode: string) => MODES.find((m) => m.name === mode)!.rules;

/** Every weapon there is, in the order of its number. */
export const EVERYTHING: number[] = WEAPONS.map((_, i) => i);

/** Everybody carries everything, in the order of its number, and has already found an airstrike. With
 *  teams, the players are dealt out one after the other. */
export function world(players = 2, { map = 'Empty Box', mode = 'Normal', seed = 1, teams = 0, friendlyFire = false, online = false } = {}) {
  const seats = Array.from({ length: players }, (_, i) => ({ name: `P${i + 1}`, team: i % teams, order: EVERYTHING }));
  const w = createWorld(mapIndex(map), rules(mode), seats, seed, { teams, friendlyFire, online, slots: EVERYTHING.length });
  if (mode !== 'Hard') for (const p of w.players) findAirstrike(p);
  return w;
}

export function findAirstrike(p: Player) {
  p.ammo[WEAPON.airstrike] = 1;
  p.loadout = EVERYTHING.slice(0, p.loadout.length);
}

/** Runs ticks. `buttons(tick)` gives each player's input for that tick (tick counts from 0). Players with
 *  free look keep it. */
export function run(w: World, ticks: number, buttons: (t: number) => number[] = () => []): GameEvent[] {
  const all: GameEvent[] = [];
  for (let t = 0; t < ticks; t++) {
    const btns = buttons(t);
    const inputs = w.players.map((p) => [{ btn: (btns[p.slot] ?? 0) | (p.freeLook ? BTN_FREE : 0), view: w.tick + 1 }]);
    all.push(...stepWorld(w, inputs));
  }
  return all;
}

export const at = (x: number, y: number) => y * GRID_W + x;

export function place(w: World, slot: number, x: number, y: number, dir: 1 | 2 | 3 | 4 = 2) {
  Object.assign(w.players[slot], { x, y, tx: x, ty: y, moving: false, dir, turnWait: 0 });
  return w.players[slot];
}

export const UP = 1 as const;
export const DOWN = 2 as const;
export const LEFT = 3 as const;
export const RIGHT = 4 as const;

export const of = <T extends GameEvent[0]>(events: GameEvent[], type: T) =>
  events.filter((e): e is Extract<GameEvent, [T, ...unknown[]]> => e[0] === type);
