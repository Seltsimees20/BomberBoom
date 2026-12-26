// The game modes. Each one says what everybody starts with, how often a broken block drops something,
// and how fast the players are. This is how they come: the host can change every one of them.

import { INFINITE, ITEM_FLAME, ITEM_WEIGHTS, SPEEDS, WEAPON, WEAPONS } from './constants';
import { MAPS, hasBlocks } from './maps';

export interface Rules {
  /** What everybody starts with, numbered like the items: the weapons, and then the blast size. */
  start: number[];
  /** How often a broken block drops something, in percent. */
  drops: number;
  /** What that is: one number for every item, and the higher it is the more often it comes. */
  weights: number[];
  /** How fast everybody is. 1 is the usual speed, and 2 is twice as fast. */
  speed: number;
  /** What that is multiplied with for as long as somebody holds the walk button. */
  pace: number;
}

/** The part of the rules that can also change in the middle of a round. */
export type LiveRules = Omit<Rules, 'start'>;

const each = (amount: (item: number) => number) => Array.from({ length: ITEM_FLAME + 1 }, (_, item) => amount(item));

const USUAL: LiveRules = { drops: 80, weights: ITEM_WEIGHTS, speed: 1, pace: 0.7 };
const NORMAL: Rules = { ...USUAL, start: each((item) => WEAPONS[item]?.start ?? 1) };

export const MODES: { name: string; rules: Rules }[] = [
  { name: 'Normal', rules: NORMAL },
  // Bombs still count, and so do flashbangs, or nobody would ever see anything. Blocks drop the weapons that
  // are not in the loadout, and bombs hardly ever, except when somebody has everything else.
  {
    name: 'Infinite',
    rules: {
      ...USUAL,
      start: each((item) => (item === WEAPON.bomb ? 1 : item === WEAPON.flashbang ? 3 : INFINITE)),
      drops: 10,
      weights: ITEM_WEIGHTS.with(WEAPON.bomb, 1),
    },
  },
  { name: 'Hard', rules: { ...USUAL, start: each((item) => (item === WEAPON.bomb || item === ITEM_FLAME ? 1 : 0)) } },
  { name: 'Custom 1', rules: NORMAL },
  { name: 'Custom 2', rules: NORMAL },
];

/** Whether a mode still is, or is again, the way it comes. */
export const isUsual = (mode: number, rules: Rules) =>
  (Object.entries(MODES[mode].rules) as [keyof Rules, Rules[keyof Rules]][]).every(([key, value]) => String(rules[key]) === String(value));

const HARD = MODES.findIndex((mode) => mode.name === 'Hard');
const ALL = MAPS.map((_, map) => map);
/** Those for King of the hill, and those for everything else. */
export const HILL_MAPS = ALL.filter((map) => MAPS[map].hill);
const USUAL_MAPS = ALL.filter((map) => !MAPS[map].hill);
const WITH_BLOCKS = USUAL_MAPS.filter(hasBlocks);

/** The maps for a mode. Where everybody has to find their weapons, there has to be something to find. That
 *  is always so in Hard, and in every other mode that starts with nothing but bombs. */
export function mapsFor(mode: number, { start }: Rules, isHill = false) {
  if (isHill) return HILL_MAPS;
  const isPoor = mode === HARD || WEAPONS.every((_, weapon) => weapon === WEAPON.bomb || start[weapon] === 0);
  return isPoor ? WITH_BLOCKS : USUAL_MAPS;
}

export const MAX_START = 99;
export const MAX_WEIGHT = 1000;
/** A bomb without any blast would do nothing. */
export const minStart = (item: number) => (item === ITEM_FLAME ? 1 : 0);

export const isSpeed = (value: unknown): value is number => typeof value === 'number' && value >= SPEEDS.min && value <= SPEEDS.max;

export function isRules(value: unknown): value is Rules {
  const { start, drops, weights, speed, pace } = (value ?? {}) as Partial<Rules>;
  const isAmount = (n: unknown, item: number) =>
    n === INFINITE || (typeof n === 'number' && Number.isInteger(n) && n >= minStart(item) && n <= MAX_START);
  const isWeight = (n: unknown) => typeof n === 'number' && n >= 0 && n <= MAX_WEIGHT;
  return (
    Array.isArray(start) && start.length === ITEM_FLAME + 1 && start.every(isAmount) &&
    Array.isArray(weights) && weights.length === ITEM_FLAME + 1 && weights.every(isWeight) &&
    typeof drops === 'number' && drops >= 0 && drops <= 100 && isSpeed(speed) && isSpeed(pace)
  );
}
