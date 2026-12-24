// Controls, volume, loadouts, game modes and username, remembered in this browser.

import { audio } from '../audio/audio';
import { DEFAULT_LOADOUT, LOADOUT_SIZE, MAX_LOCAL, WEAPONS } from '../game/constants';
import { MODES, isRules, type Rules } from '../game/modes';
import type { PlayerKeys } from '../input/keyboard';
import { Store } from './store';

export interface Controls {
  players: PlayerKeys[];
  /** Straight to the 1st, 2nd ... weapon of the loadout, for the first player at this keyboard. */
  weapons: string[];
  buy: string;
  pause: string;
  mute: string;
}

export interface Settings {
  controls: Controls;
  /** For every player at this keyboard: the weapons they carry, in the order they switch through. */
  loadouts: number[][];
  /** The game mode last picked in a lobby. */
  mode: number;
  /** What this player has made of each mode. Null: left as it comes. */
  modes: (Rules | null)[];
  muted: boolean;
  music: number;
  sfx: number;
  name: string;
}

export const DEFAULT_CONTROLS: Controls = {
  players: [
    { up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD', action: 'Space', second: 'KeyF', prevWeapon: 'KeyQ', nextWeapon: 'KeyE' },
    {
      up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight',
      action: 'Enter', second: 'Slash', prevWeapon: 'Comma', nextWeapon: 'Period',
    },
    { up: 'KeyI', down: 'KeyK', left: 'KeyJ', right: 'KeyL', action: 'KeyU', second: 'KeyH', prevWeapon: 'KeyY', nextWeapon: 'KeyO' },
    {
      up: 'Numpad8', down: 'Numpad5', left: 'Numpad4', right: 'Numpad6',
      action: 'Numpad0', second: 'NumpadDecimal', prevWeapon: 'Numpad7', nextWeapon: 'Numpad9',
    },
  ],
  weapons: ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6'],
  buy: 'KeyB',
  pause: 'KeyP',
  mute: 'KeyM',
};

const DEFAULTS: Settings = {
  controls: DEFAULT_CONTROLS,
  loadouts: Array.from({ length: MAX_LOCAL }, () => DEFAULT_LOADOUT),
  mode: 0,
  modes: MODES.map(() => null),
  muted: true,
  music: 0.2,
  sfx: 0.4,
  name: '',
};

const KEY = 'bomberboom.settings';
/** Stands in for a key that a saved set of keys does not have yet. */
const NEW = '?';

export const ACTIONS = Object.keys(DEFAULT_CONTROLS.players[0]) as (keyof PlayerKeys)[];

/** Earlier versions had no secondary fire. */
const isKeys = (k: unknown): k is Omit<PlayerKeys, 'second'> & { second?: string } =>
  typeof k === 'object' &&
  k !== null &&
  ACTIONS.every((action) => action === 'second' || typeof (k as Record<string, unknown>)[action] === 'string');

const isVolume = (v: unknown): v is number => typeof v === 'number' && v >= 0 && v <= 1;

/** Fills the gaps in saved controls, and makes sure that no key does two things. */
export function readControls(saved: Partial<Controls> | undefined): Controls {
  const key = (value: unknown, fallback: string) => (typeof value === 'string' ? value : fallback);
  let controls: Controls = {
    players: DEFAULT_CONTROLS.players.map((keys, i) => {
      const own = saved?.players?.[i];
      return isKeys(own) ? { ...own, second: key(own.second, NEW) } : keys;
    }),
    weapons: DEFAULT_CONTROLS.weapons.map((code, i) => key(saved?.weapons?.[i], code)),
    buy: key(saved?.buy, saved ? NEW : DEFAULT_CONTROLS.buy),
    pause: key(saved?.pause, DEFAULT_CONTROLS.pause),
    mute: key(saved?.mute, DEFAULT_CONTROLS.mute),
  };
  if (!saved?.weapons) {
    // Before there were weapon keys, 1 paused the game and 2 switched the sound.
    if (controls.pause === 'Digit1') controls.pause = DEFAULT_CONTROLS.pause;
    if (controls.mute === 'Digit2') controls.mute = DEFAULT_CONTROLS.mute;
  }
  // A key for something new must not take away one that is already used for something else.
  for (const slot of allSlots(controls)) {
    if (keyAt(controls, slot) !== NEW) continue;
    const code = keyAt(DEFAULT_CONTROLS, slot);
    const isFree = allSlots(controls).every((other) => keyAt(controls, other) !== code);
    controls = withKey(controls, slot, isFree ? code : '');
  }
  const used = new Set<string>();
  for (const slot of allSlots(controls)) {
    const code = keyAt(controls, slot);
    if (code && used.has(code)) controls = withKey(controls, slot, '');
    used.add(code);
  }
  return controls;
}

/** Rules from before there were as many weapons as now. The blast size comes after the weapons. */
function withNewWeapons(rules: Rules): Rules | null {
  if (!Array.isArray(rules.start) || rules.start.length < 2) return null;
  const old = rules.start.slice(0, -1);
  return { ...rules, start: [...old, ...WEAPONS.slice(old.length).map((weapon) => weapon.start), rules.start.at(-1)!] };
}

function readRules(saved: Partial<Settings> & { drops?: number }, mode: number): Rules | null {
  const rules = saved.modes?.[mode];
  if (rules) return [rules, withNewWeapons(rules)].find(isRules) ?? null;
  // Before there were modes, the drop chance was all that could be changed.
  const old = { ...MODES[0].rules, drops: saved.drops };
  return mode === 0 && !saved.modes && isRules(old) && old.drops !== MODES[0].rules.drops ? old : null;
}

export const rulesOf = (mode: number) => settings.get().modes[mode] ?? MODES[mode].rules;

/** Understands settings saved by this or any earlier version. Anything missing or damaged is
 *  replaced with the default. */
export function readSettings(saved: Partial<Settings>): Settings {
  return {
    controls: readControls(saved.controls),
    loadouts: readLoadouts(saved),
    mode: MODES[saved.mode ?? 0] ? (saved.mode ?? 0) : 0,
    modes: MODES.map((_, mode) => readRules(saved, mode)),
    muted: typeof saved.muted === 'boolean' ? saved.muted : DEFAULTS.muted,
    music: isVolume(saved.music) ? saved.music : DEFAULTS.music,
    sfx: isVolume(saved.sfx) ? saved.sfx : DEFAULTS.sfx,
    name: typeof saved.name === 'string' ? saved.name : '',
  };
}

function load(): Settings {
  try {
    return readSettings(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Settings>);
  } catch {
    return DEFAULTS;
  }
}

/** At least one weapon, no more than fit, and none of them twice. */
export const isLoadout = (value: unknown): value is number[] =>
  Array.isArray(value) &&
  value.length >= 1 &&
  value.length <= LOADOUT_SIZE &&
  new Set(value).size === value.length &&
  value.every((weapon) => Number.isInteger(weapon) && weapon >= 0 && weapon < WEAPONS.length);

/** Before there were loadouts, everybody at a keyboard shared one order of the ten weapons there
 *  were. Whoever had changed it keeps the ones they had put first. */
function readLoadouts(saved: Partial<Settings> & { order?: unknown }) {
  const order = Array.isArray(saved.order) && saved.order.some((weapon, i) => weapon !== i) ? saved.order.slice(0, LOADOUT_SIZE) : null;
  return DEFAULTS.loadouts.map((usual, player) => [saved.loadouts?.[player], order].find(isLoadout) ?? usual);
}

export type KeySlot =
  | { player: number; action: keyof PlayerKeys }
  | { weapon: number }
  | { global: 'buy' | 'pause' | 'mute' };

export const keyAt = (c: Controls, slot: KeySlot) =>
  'global' in slot ? c[slot.global] : 'weapon' in slot ? c.weapons[slot.weapon] : c.players[slot.player][slot.action];

function withKey(c: Controls, slot: KeySlot, code: string): Controls {
  if ('global' in slot) return { ...c, [slot.global]: code };
  if ('weapon' in slot) return { ...c, weapons: c.weapons.map((old, i) => (i === slot.weapon ? code : old)) };
  return { ...c, players: c.players.map((keys, i) => (i === slot.player ? { ...keys, [slot.action]: code } : keys)) };
}

export const allSlots = (c: Controls): KeySlot[] => [
  ...c.players.flatMap((_, player) => ACTIONS.map((action) => ({ player, action }))),
  { global: 'buy' },
  { global: 'pause' },
  { global: 'mute' },
  ...c.weapons.map((_, weapon) => ({ weapon })),
];

export const settings = new Store<Settings>(load());

settings.subscribe(() => {
  audio.configure(settings.get());
  try {
    localStorage.setItem(KEY, JSON.stringify(settings.get()));
  } catch {
    // private browsing: settings last until the tab closes
  }
});
audio.configure(settings.get());

/** Assigns a key. If something else already used it, the two swap, so no key does two things. */
export function rebind(slot: KeySlot, code: string) {
  let { controls } = settings.get();
  const old = keyAt(controls, slot);
  const other = allSlots(controls).find((s) => keyAt(controls, s) === code);
  if (other) controls = withKey(controls, other, old);
  settings.update({ controls: withKey(controls, slot, code) });
}
