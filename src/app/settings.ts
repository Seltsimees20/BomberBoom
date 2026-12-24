// Controls, volume, weapon order and username, remembered in this browser.

import { audio } from '../audio/audio';
import { DEFAULT_ORDER, MAX_PLAYERS } from '../game/constants';
import { MODES, isRules, type Rules } from '../game/modes';
import type { PlayerKeys } from '../input/keyboard';
import { Store } from './store';

export interface Controls {
  players: PlayerKeys[];
  /** Straight to the 1st, 2nd ... 10th weapon, for the first player at this keyboard. */
  weapons: string[];
  pause: string;
  mute: string;
}

export interface Settings {
  controls: Controls;
  /** Weapon indexes in the order you cycle through them. */
  order: number[];
  /** The game mode last picked in a lobby. */
  mode: number;
  /** What this player has made of each mode. Null: left as it comes. */
  modes: (Rules | null)[];
  /** How many players the last search was for. 0: any number. */
  want: number;
  muted: boolean;
  music: number;
  sfx: number;
  name: string;
}

export const DEFAULT_CONTROLS: Controls = {
  players: [
    { up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD', action: 'Space', prevWeapon: 'KeyQ', nextWeapon: 'KeyE' },
    {
      up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight',
      action: 'Enter', prevWeapon: 'Comma', nextWeapon: 'Period',
    },
    { up: 'KeyI', down: 'KeyK', left: 'KeyJ', right: 'KeyL', action: 'KeyU', prevWeapon: 'KeyY', nextWeapon: 'KeyO' },
    {
      up: 'Numpad8', down: 'Numpad5', left: 'Numpad4', right: 'Numpad6',
      action: 'Numpad0', prevWeapon: 'Numpad7', nextWeapon: 'Numpad9',
    },
  ],
  weapons: ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9', 'Digit0'],
  pause: 'KeyP',
  mute: 'KeyM',
};

const DEFAULTS: Settings = {
  controls: DEFAULT_CONTROLS,
  order: DEFAULT_ORDER,
  mode: 0,
  modes: MODES.map(() => null),
  want: 0,
  muted: true,
  music: 0.2,
  sfx: 0.4,
  name: '',
};

const KEY = 'bomberboom.settings';

const isKeys = (k: unknown): k is PlayerKeys =>
  typeof k === 'object' &&
  k !== null &&
  Object.keys(DEFAULT_CONTROLS.players[0]).every((action) => typeof (k as Record<string, unknown>)[action] === 'string');

const isVolume = (v: unknown): v is number => typeof v === 'number' && v >= 0 && v <= 1;
const isGameSize = (n: unknown): n is number => n === 0 || (Number.isInteger(n) && (n as number) >= 2 && (n as number) <= MAX_PLAYERS);

/** Fills the gaps in saved controls, and makes sure that no key does two things. */
export function readControls(saved: Partial<Controls> | undefined): Controls {
  const key = (value: unknown, fallback: string) => (typeof value === 'string' ? value : fallback);
  let controls: Controls = {
    players: DEFAULT_CONTROLS.players.map((keys, i) => (isKeys(saved?.players?.[i]) ? saved.players[i] : keys)),
    weapons: DEFAULT_CONTROLS.weapons.map((code, i) => key(saved?.weapons?.[i], code)),
    pause: key(saved?.pause, DEFAULT_CONTROLS.pause),
    mute: key(saved?.mute, DEFAULT_CONTROLS.mute),
  };
  if (!saved?.weapons) {
    // Before there were weapon keys, 1 paused the game and 2 switched the sound.
    if (controls.pause === 'Digit1') controls.pause = DEFAULT_CONTROLS.pause;
    if (controls.mute === 'Digit2') controls.mute = DEFAULT_CONTROLS.mute;
  }
  const used = new Set<string>();
  for (const slot of allSlots(controls)) {
    const code = keyAt(controls, slot);
    if (code && used.has(code)) controls = withKey(controls, slot, '');
    used.add(code);
  }
  return controls;
}

function readRules(saved: Partial<Settings> & { drops?: number }, mode: number): Rules | null {
  const rules = saved.modes?.[mode];
  if (rules) return isRules(rules) ? rules : null;
  // Before there were modes, the drop chance was all that could be changed.
  const old = { ...MODES[0].rules, drops: saved.drops };
  return mode === 0 && !saved.modes && isRules(old) && old.drops !== MODES[0].rules.drops ? old : null;
}

export const rulesOf = (mode: number) => settings.get().modes[mode] ?? MODES[mode].rules;

/** Reads saved settings, replacing anything missing or damaged with the default. */
function load(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Settings>;
    const order = saved.order;
    return {
      controls: readControls(saved.controls),
      order: isOrder(order) ? order : DEFAULT_ORDER,
      mode: MODES[saved.mode ?? 0] ? (saved.mode ?? 0) : 0,
      modes: MODES.map((_, mode) => readRules(saved, mode)),
      want: isGameSize(saved.want) ? saved.want : DEFAULTS.want,
      muted: typeof saved.muted === 'boolean' ? saved.muted : DEFAULTS.muted,
      music: isVolume(saved.music) ? saved.music : DEFAULTS.music,
      sfx: isVolume(saved.sfx) ? saved.sfx : DEFAULTS.sfx,
      name: typeof saved.name === 'string' ? saved.name : '',
    };
  } catch {
    return DEFAULTS;
  }
}

/** Every weapon exactly once. */
export const isOrder = (order: unknown): order is number[] =>
  Array.isArray(order) &&
  order.length === DEFAULT_ORDER.length &&
  DEFAULT_ORDER.every((weapon) => order.includes(weapon));

export type KeySlot =
  | { player: number; action: keyof PlayerKeys }
  | { weapon: number }
  | { global: 'pause' | 'mute' };

export const keyAt = (c: Controls, slot: KeySlot) =>
  'global' in slot ? c[slot.global] : 'weapon' in slot ? c.weapons[slot.weapon] : c.players[slot.player][slot.action];

function withKey(c: Controls, slot: KeySlot, code: string): Controls {
  if ('global' in slot) return { ...c, [slot.global]: code };
  if ('weapon' in slot) return { ...c, weapons: c.weapons.map((old, i) => (i === slot.weapon ? code : old)) };
  return { ...c, players: c.players.map((keys, i) => (i === slot.player ? { ...keys, [slot.action]: code } : keys)) };
}

export const ACTIONS = Object.keys(DEFAULT_CONTROLS.players[0]) as (keyof PlayerKeys)[];

export const allSlots = (c: Controls): KeySlot[] => [
  ...c.players.flatMap((_, player) => ACTIONS.map((action) => ({ player, action }))),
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
