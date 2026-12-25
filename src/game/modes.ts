// The game modes. Each one says what everybody starts with, and how often a broken block drops
// something. This is how they come: the host can change every one of them in the lobby.

import { INFINITE, ITEM_FLAME, WEAPON, WEAPONS, isFoundOnly } from './constants';

export interface Rules {
  /** What everybody starts with, numbered like the items: the weapons, and then the blast size. Always 0
   *  for what can only be found. */
  start: number[];
  /** How often a broken block drops something, in percent. */
  drops: number;
}

const each = (amount: (item: number) => number) => Array.from({ length: ITEM_FLAME + 1 }, (_, item) => (isFoundOnly(item) ? 0 : amount(item)));

const NORMAL: Rules = { start: each((item) => WEAPONS[item]?.start ?? 1), drops: 80 };

export const MODES: { name: string; rules: Rules }[] = [
  { name: 'Normal', rules: NORMAL },
  // Bombs still count, and so do flashbangs, or nobody would ever see anything.
  { name: 'Infinite', rules: { start: each((item) => (item === WEAPON.bomb ? 1 : item === WEAPON.flashbang ? 3 : INFINITE)), drops: 10 } },
  { name: 'Hard', rules: { start: each((item) => (item === WEAPON.bomb || item === ITEM_FLAME ? 1 : 0)), drops: 80 } },
  { name: 'Custom 1', rules: NORMAL },
  { name: 'Custom 2', rules: NORMAL },
];

export const MAX_START = 99;
/** A bomb without any blast would do nothing. */
export const minStart = (item: number) => (item === ITEM_FLAME ? 1 : 0);

export function isRules(value: unknown): value is Rules {
  const { start, drops } = (value ?? {}) as Partial<Rules>;
  const isAmount = (n: unknown, item: number) =>
    n === INFINITE || (typeof n === 'number' && Number.isInteger(n) && n >= minStart(item) && n <= MAX_START);
  return (
    Array.isArray(start) && start.length === ITEM_FLAME + 1 && start.every(isAmount) &&
    typeof drops === 'number' && drops >= 0 && drops <= 100
  );
}
