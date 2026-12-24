// Controls, volume, weapon order and username, remembered in this browser.

import { audio } from '../audio/audio';
import { DEFAULT_ORDER } from '../game/constants';
import type { PlayerKeys } from '../input/keyboard';
import { Store } from './store';

export interface Controls {
  players: PlayerKeys[];
  pause: string;
  mute: string;
}

export interface Settings {
  controls: Controls;
  /** Weapon indexes in the order you cycle through them. */
  order: number[];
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
  pause: 'Digit1',
  mute: 'Digit2',
};

const DEFAULTS: Settings = {
  controls: DEFAULT_CONTROLS,
  order: DEFAULT_ORDER,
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

/** Reads saved settings, replacing anything missing or damaged with the default. */
function load(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Settings>;
    const controls = saved.controls;
    const order = saved.order;
    return {
      controls: {
        players: DEFAULT_CONTROLS.players.map((keys, i) => (isKeys(controls?.players?.[i]) ? controls.players[i] : keys)),
        pause: typeof controls?.pause === 'string' ? controls.pause : DEFAULT_CONTROLS.pause,
        mute: typeof controls?.mute === 'string' ? controls.mute : DEFAULT_CONTROLS.mute,
      },
      order: isOrder(order) ? order : DEFAULT_ORDER,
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

export type KeySlot = { player: number; action: keyof PlayerKeys } | { global: 'pause' | 'mute' };

export const keyAt = (c: Controls, slot: KeySlot) =>
  'global' in slot ? c[slot.global] : c.players[slot.player][slot.action];

function withKey(c: Controls, slot: KeySlot, code: string): Controls {
  if ('global' in slot) return { ...c, [slot.global]: code };
  return { ...c, players: c.players.map((keys, i) => (i === slot.player ? { ...keys, [slot.action]: code } : keys)) };
}

export const ACTIONS = Object.keys(DEFAULT_CONTROLS.players[0]) as (keyof PlayerKeys)[];

export const allSlots = (c: Controls): KeySlot[] => [
  ...c.players.flatMap((_, player) => ACTIONS.map((action) => ({ player, action }))),
  { global: 'pause' },
  { global: 'mute' },
];

/** Assigns a key. If something else already used it, the two swap, so no key does two things. */
export function rebind(slot: KeySlot, code: string) {
  let { controls } = settings.get();
  const old = keyAt(controls, slot);
  const other = allSlots(controls).find((s) => keyAt(controls, s) === code);
  if (other) controls = withKey(controls, other, old);
  settings.update({ controls: withKey(controls, slot, code) });
}
