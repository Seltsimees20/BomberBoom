// Controls, volume, weapons, game modes and username, remembered in this browser.

import { audio, voice, type Microphone } from '../audio/audio';
import { LEVELS } from '../game/bots';
import { DEFAULT_ORDER, LOADOUT_SIZE, MAX_LOCAL, MAX_SLOTS, WEAPON, WEAPONS } from '../game/constants';
import { MAPS } from '../game/maps';
import { TARGETS, USUAL_TARGET } from '../game/plant';
import { HILL_MAPS, MODES, isRules, isSpeed, type Rules } from '../game/modes';
import { BIG_MAPS } from '../game/sites';
import { DEFAULT_PAD, PAD_ACTIONS, type Pad, type PadAction, type PadMap } from '../input/gamepad';
import type { ChosenPad } from '../input/hands';
import type { PlayerKeys } from '../input/keyboard';
import { DEFAULT_TOUCH, readTouch, type TouchSettings } from '../input/touch';
import type { GameKind, HillRoom, VoiceRule } from '../play/messages';
import { Store } from './store';

export interface Controls {
  players: PlayerKeys[];
  /** Straight to the 1st, 2nd ... weapon of the loadout, for the first player at this keyboard. */
  weapons: string[];
  buy: string;
  pause: string;
  mute: string;
  /** While it is held, the others hear you. */
  talk: string;
}

/** One player's controller. */
export interface PadSettings {
  /** The one they have chosen, or that they only want the keyboard. Null: whichever they press a button on. */
  device: ChosenPad | 'keyboard' | null;
  /** What the sticks and buttons do: once for all controllers that are numbered the usual way, and by name
   *  for each of the others. */
  maps: Record<string, PadMap>;
  /** How fast the stick moves a crosshair. 1 is how it comes, and 2 is twice as fast. */
  aim: number;
}

/** How bomb plant mode is played, see PlantRoom. */
export interface PlantSettings {
  map: number;
  target: number;
  speed: number;
  pace: number;
  friendlyFire: boolean;
}

/** Saved with everything else, so that later versions know where it comes from. Before version 24 there was none. */
const VERSION = 24;

export interface Settings {
  version: number;
  controls: Controls;
  /** How fast keys move a crosshair, in the same way. */
  keyAim: number;
  /** Keyboard friendly: whoever has the keyboard to themselves looks where they walk, for as long as the
   *  mouse lies still. */
  friendly: boolean;
  /** The buttons on the screen of a phone or tablet. */
  touch: TouchSettings;
  /** For every player at this computer. */
  pads: PadSettings[];
  /** For every player at this keyboard all weapons, the ones they want most first. Their loadout is
   *  as many of them as there are slots, and they switch through it in this order. */
  orders: number[][];
  /** The last choice in a lobby of our own: whether loadouts are limited, and to how many weapons. */
  limited: boolean;
  slots: number;
  /** Whether every round takes another map, and which ones can come up. */
  random: boolean;
  pool: number[];
  /** The game mode last picked in a lobby. */
  mode: number;
  /** What this player has made of each mode. Null: left as it comes. */
  modes: (Rules | null)[];
  /** What is played: the bar at the top of the lobby. */
  game: GameKind;
  /** How well the next bot plays, see LEVELS. */
  bot: number;
  plant: PlantSettings;
  hill: HillRoom;
  muted: boolean;
  music: number;
  sfx: number;
  /** How loud the others are when they talk. */
  voices: number;
  /** The one for the voice chat. Null: the one that the computer uses. */
  microphone: Microphone | null;
  /** Who hears whom in a room of our own. */
  voice: VoiceRule;
  name: string;
}

export const DEFAULT_CONTROLS: Controls = {
  players: [
    {
      up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD',
      action: 'Space', second: 'KeyF', take: 'KeyE', prevWeapon: 'KeyQ', nextWeapon: 'KeyR', pace: 'ShiftLeft',
    },
    {
      up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight',
      action: 'Enter', second: 'Slash', take: 'Quote', prevWeapon: 'Comma', nextWeapon: 'Period', pace: 'ShiftRight',
    },
    {
      up: 'KeyI', down: 'KeyK', left: 'KeyJ', right: 'KeyL',
      action: 'KeyU', second: 'KeyH', take: 'KeyN', prevWeapon: 'KeyY', nextWeapon: 'KeyO', pace: 'Semicolon',
    },
    {
      up: 'Numpad8', down: 'Numpad5', left: 'Numpad4', right: 'Numpad6',
      action: 'Numpad0', second: 'NumpadDecimal', take: 'NumpadAdd', prevWeapon: 'Numpad7', nextWeapon: 'Numpad9', pace: 'NumpadEnter',
    },
  ],
  // There are more weapons than number keys.
  weapons: WEAPONS.map((_, place) => (place < 10 ? `Digit${(place + 1) % 10}` : '')),
  buy: 'KeyB',
  pause: 'KeyP',
  mute: 'KeyM',
  talk: 'KeyV',
};

export const DEFAULT_PAD_SETTINGS: PadSettings = { device: null, maps: {}, aim: 1 };

export const DEFAULT_HILL: HillRoom = { goal: 60, back: 5, isSecret: false };
/** Both in seconds. */
export const HILL_GOAL = { min: 10, max: 300 };
export const HILL_BACK = { min: 0, max: 30 };

export const DEFAULT_PLANT: PlantSettings = { map: 0, target: USUAL_TARGET, speed: 0.8, pace: 0.7, friendlyFire: false };

const DEFAULTS: Settings = {
  version: VERSION,
  controls: DEFAULT_CONTROLS,
  keyAim: 1,
  friendly: false,
  touch: DEFAULT_TOUCH,
  pads: Array.from({ length: MAX_LOCAL }, () => DEFAULT_PAD_SETTINGS),
  orders: Array.from({ length: MAX_LOCAL }, () => DEFAULT_ORDER),
  limited: true,
  slots: LOADOUT_SIZE,
  random: false,
  pool: MAPS.map((_, map) => map),
  mode: 0,
  modes: MODES.map(() => null),
  game: 'last',
  bot: 1,
  plant: DEFAULT_PLANT,
  hill: DEFAULT_HILL,
  muted: true,
  music: 0.2,
  sfx: 0.4,
  voices: 0.8,
  microphone: null,
  voice: 'all',
  name: '',
};

const KEY = 'bomberboom.settings';
/** Stands in for a key that a saved set of keys does not have yet. */
const NEW = '?';

export const ACTIONS = Object.keys(DEFAULT_CONTROLS.players[0]) as (keyof PlayerKeys)[];

/** Earlier versions had no secondary fire, nothing to take, and no walk button. */
const LATER = ['second', 'take', 'pace'] as const;
type Later = (typeof LATER)[number];
const isKeys = (k: unknown): k is Omit<PlayerKeys, Later> & Partial<Pick<PlayerKeys, Later>> =>
  typeof k === 'object' &&
  k !== null &&
  ACTIONS.every((action) => LATER.some((later) => later === action) || typeof (k as Record<string, unknown>)[action] === 'string');

const isVolume = (v: unknown): v is number => typeof v === 'number' && v >= 0 && v <= 1;

export const AIM_SPEEDS = { min: 0.25, max: 3 };
const isAimSpeed = (v: unknown): v is number => typeof v === 'number' && v >= AIM_SPEEDS.min && v <= AIM_SPEEDS.max;

/** Fills the gaps in saved controls, and makes sure that no key does two things. */
export function readControls(saved: Partial<Controls> | undefined): Controls {
  const key = (value: unknown, fallback: string) => (typeof value === 'string' ? value : fallback);
  let controls: Controls = {
    players: DEFAULT_CONTROLS.players.map((keys, i) => {
      const own = saved?.players?.[i];
      if (!isKeys(own)) return keys;
      // Before E took things, it was the next weapon.
      const nextWeapon = i === 0 && own.take === undefined && own.nextWeapon === 'KeyE' ? NEW : own.nextWeapon;
      return { ...own, nextWeapon, second: key(own.second, NEW), take: key(own.take, NEW), pace: key(own.pace, NEW) };
    }),
    weapons: DEFAULT_CONTROLS.weapons.map((code, i) => key(saved?.weapons?.[i], saved?.weapons ? NEW : code)),
    buy: key(saved?.buy, saved ? NEW : DEFAULT_CONTROLS.buy),
    pause: key(saved?.pause, DEFAULT_CONTROLS.pause),
    mute: key(saved?.mute, DEFAULT_CONTROLS.mute),
    talk: key(saved?.talk, saved ? NEW : DEFAULT_CONTROLS.talk),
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

function readRules(saved: Saved, mode: number): Rules | null {
  const usual = MODES[mode].rules;
  const own = saved.modes?.[mode];
  if (own) {
    // Before version 12 there was only one speed, for example.
    const rules = { ...usual, ...own };
    const known = [rules, withNewWeapons(rules)].find(isRules) ?? null;
    if (!known) return null;
    /** What was usual then, and not what somebody has chosen. */
    const isOld = (weapon: number) =>
      (weapon === WEAPON.airstrike && isFromTen(saved)) ||
      // Up to version 23, everybody started with 25 bullets.
      (weapon === WEAPON.gun && !saved.version && known.start[weapon] === 25 && usual.start[weapon] === WEAPONS[weapon].start);
    return { ...known, start: known.start.map((amount, item) => (isOld(item) ? usual.start[item] : amount)) };
  }
  // Before there were modes, the drop chance was all that could be changed.
  const old = { ...MODES[0].rules, drops: saved.drops };
  return mode === 0 && !saved.modes && isRules(old) && old.drops !== MODES[0].rules.drops ? old : null;
}

export const rulesOf = (mode: number) => settings.get().modes[mode] ?? MODES[mode].rules;

/** What this or any earlier version may have saved. */
type Saved = Omit<Partial<Settings>, 'pads'> & { drops?: number; isPlant?: boolean; loadouts?: unknown[]; order?: unknown; pads?: unknown; padAim?: unknown };

/** Whether it was version 10 or 11. The airstrike could only be found there, so nobody has chosen how many
 *  everybody starts with, or a slot for it. And all players had the same buttons on their controllers. */
const isFromTen = ({ pads }: Saved) => pads !== undefined && !Array.isArray(pads);

/** Understands settings saved by this or any earlier version. Anything missing or damaged is
 *  replaced with the default. */
export function readSettings(saved: Saved): Settings {
  return {
    version: VERSION,
    controls: readControls(saved.controls),
    keyAim: isAimSpeed(saved.keyAim) ? saved.keyAim : DEFAULTS.keyAim,
    friendly: saved.friendly === true,
    touch: readTouch(saved.touch),
    pads: readPads(saved),
    orders: readOrders(saved),
    limited: typeof saved.limited === 'boolean' ? saved.limited : DEFAULTS.limited,
    slots: isSlots(saved.slots) ? saved.slots : DEFAULTS.slots,
    random: saved.random === true,
    pool: readPool(saved.pool),
    mode: MODES[saved.mode ?? 0] ? (saved.mode ?? 0) : 0,
    modes: MODES.map((_, mode) => readRules(saved, mode)),
    // Version 13 had only two of them.
    game: saved.isPlant === true ? 'plant' : (GAME_KINDS.find((game) => game === saved.game) ?? 'last'),
    bot: typeof saved.bot === 'number' && LEVELS[saved.bot] ? saved.bot : DEFAULTS.bot,
    plant: readPlant(saved.plant),
    hill: readHill(saved.hill),
    muted: typeof saved.muted === 'boolean' ? saved.muted : DEFAULTS.muted,
    music: isVolume(saved.music) ? saved.music : DEFAULTS.music,
    sfx: isVolume(saved.sfx) ? saved.sfx : DEFAULTS.sfx,
    voices: isVolume(saved.voices) ? saved.voices : DEFAULTS.voices,
    microphone: isMicrophone(saved.microphone) ? { id: saved.microphone.id, name: saved.microphone.name } : null,
    voice: VOICE_RULES.find((rule) => rule === saved.voice) ?? DEFAULTS.voice,
    name: typeof saved.name === 'string' ? saved.name : '',
  };
}

const isMicrophone = (saved: Microphone | null | undefined): saved is Microphone => typeof saved?.id === 'string' && saved.id !== '' && typeof saved.name === 'string';

const GAME_KINDS: GameKind[] = ['last', 'wipeout', 'hill', 'plant'];
export const VOICE_RULES: VoiceRule[] = ['all', 'team', 'off'];

function readHill(value: unknown): HillRoom {
  const { goal, back, isSecret } = (value ?? {}) as Partial<HillRoom>;
  const isIn = (n: unknown, { min, max }: { min: number; max: number }): n is number => Number.isInteger(n) && Number(n) >= min && Number(n) <= max;
  return {
    goal: isIn(goal, HILL_GOAL) ? goal : DEFAULT_HILL.goal,
    back: isIn(back, HILL_BACK) ? back : DEFAULT_HILL.back,
    isSecret: isSecret === true,
  };
}

/** Before version 18 there were no maps for King of the hill. */
function readPool(value: unknown): number[] {
  if (!isPool(value)) return DEFAULTS.pool;
  return value.some((map) => HILL_MAPS.includes(map)) ? value : [...value, ...HILL_MAPS];
}

function readPlant(value: unknown): PlantSettings {
  const { map, target, speed, pace, friendlyFire } = (value ?? {}) as Partial<PlantSettings>;
  return {
    map: BIG_MAPS[map ?? 0] ? (map ?? 0) : 0,
    target: TARGETS.includes(target!) ? target! : DEFAULT_PLANT.target,
    speed: isSpeed(speed) ? speed : DEFAULT_PLANT.speed,
    pace: isSpeed(pace) ? pace : DEFAULT_PLANT.pace,
    friendlyFire: friendlyFire === true,
  };
}

function load(): Settings {
  try {
    return readSettings(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Saved);
  } catch {
    return DEFAULTS;
  }
}

const isSlots = (value: unknown): value is number => Number.isInteger(value) && Number(value) >= 1 && Number(value) <= MAX_SLOTS;

const isPool = (value: unknown): value is number[] =>
  Array.isArray(value) && new Set(value).size === value.length && value.every((map) => Number.isInteger(map) && map >= 0 && map < MAPS.length);

/** At least one weapon, and none of them twice. */
export const isOrder = (value: unknown): value is number[] =>
  Array.isArray(value) &&
  value.length >= 1 &&
  new Set(value).size === value.length &&
  value.every((weapon) => Number.isInteger(weapon) && weapon >= 0 && weapon < WEAPONS.length);

/** Earlier versions saved only the six weapons of the loadout, and before that one order of the first
 *  ten weapons for everybody at a keyboard. What is missing comes after them. The bomb was anywhere,
 *  and now it is always the first one. */
function readOrders(saved: Saved) {
  const shared = Array.isArray(saved.order) && saved.order.some((weapon, i) => weapon !== i) ? saved.order : null;
  return DEFAULTS.orders.map((usual, player) => {
    const own = [saved.orders?.[player], saved.loadouts?.[player], shared].find(isOrder) ?? [];
    const wanted = isFromTen(saved) ? own.filter((weapon) => weapon !== WEAPON.airstrike) : own;
    return [...new Set([WEAPON.bomb, ...wanted, ...usual])];
  });
}

// --- Controllers ---

function readPadMap(value: unknown): PadMap | null {
  const { walk, aim, buttons } = (value ?? {}) as Partial<PadMap>;
  const isNumbers = (list: unknown): list is number[] => Array.isArray(list) && list.every((n) => Number.isInteger(n));
  if (!isNumbers(walk) || !isNumbers(aim) || walk.length !== 2 || aim.length !== 2 || !buttons) return null;
  const used = Object.values(buttons).flat();
  // Something new gets its usual button, unless that does something else by now.
  const all = PAD_ACTIONS.map((action) => [action, buttons[action] ?? DEFAULT_PAD.buttons[action].filter((button) => !used.includes(button))] as const);
  if (!all.every(([, list]) => isNumbers(list))) return null;
  return { walk, aim, buttons: Object.fromEntries(all) as PadMap['buttons'] };
}

const isChosenPad = (value: unknown): value is ChosenPad => {
  const { id, nth, isStandard } = (value ?? {}) as Partial<ChosenPad>;
  return typeof id === 'string' && Number.isInteger(nth) && nth! >= 0 && typeof isStandard === 'boolean';
};

function readPads({ pads, padAim }: Saved): PadSettings[] {
  const read = ({ device, maps, aim }: { [part in keyof PadSettings]?: unknown }): PadSettings => ({
    device: device === 'keyboard' || isChosenPad(device) ? device : null,
    maps: Object.fromEntries(
      Object.entries(maps ?? {}).flatMap(([kind, value]) => {
        const map = readPadMap(value);
        return map ? [[kind, map]] : [];
      }),
    ),
    aim: isAimSpeed(aim) ? aim : 1,
  });
  return DEFAULTS.pads.map((_, player) => read(Array.isArray(pads) ? (pads[player] ?? {}) : { maps: pads, aim: padAim }));
}

type Kind = Pick<Pad, 'id' | 'isStandard'>;
const kindOf = (pad?: Kind) => (pad && !pad.isStandard ? pad.id : 'standard');
export const padMapOf = (player: number, pad?: Kind) => settings.get().pads[player].maps[kindOf(pad)] ?? DEFAULT_PAD;

/** Changes something about one player's controller. */
export function changePads(player: number, change: Partial<PadSettings>) {
  settings.update({ pads: settings.get().pads.map((own, i) => (i === player ? { ...own, ...change } : own)) });
}

export const changePadMap = (player: number, pad: Kind | undefined, map: PadMap) =>
  changePads(player, { maps: { ...settings.get().pads[player].maps, [kindOf(pad)]: map } });

/** Assigns the first or second button for something. If it did something else already, the two swap. */
export function withButton(map: PadMap, action: PadAction, place: number, button: number): PadMap {
  const old = map.buttons[action][place];
  const buttons = Object.fromEntries(
    PAD_ACTIONS.map((other) => {
      const list = map.buttons[other].flatMap((b) => (b !== button ? [b] : old === undefined ? [] : [old]));
      if (other !== action) return [other, list];
      return [other, place < list.length ? list.with(place, button) : [...list, button]];
    }),
  ) as PadMap['buttons'];
  return { ...map, buttons };
}

export type KeySlot =
  | { player: number; action: keyof PlayerKeys }
  | { weapon: number }
  | { global: 'buy' | 'pause' | 'mute' | 'talk' };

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
  { global: 'talk' },
  ...c.weapons.map((_, weapon) => ({ weapon })),
];

export const settings = new Store<Settings>(load());

settings.subscribe(() => {
  audio.configure(settings.get());
  voice.configure(settings.get());
  try {
    localStorage.setItem(KEY, JSON.stringify(settings.get()));
  } catch {
    // private browsing: settings last until the tab closes
  }
});
audio.configure(settings.get());
voice.configure(settings.get());
voice.onMoved = (microphone) => settings.update({ microphone });

/** Assigns a key. If something else already used it, the two swap, so no key does two things. */
export function rebind(slot: KeySlot, code: string) {
  let { controls } = settings.get();
  const old = keyAt(controls, slot);
  const other = allSlots(controls).find((s) => keyAt(controls, s) === code);
  if (other) controls = withKey(controls, other, old);
  settings.update({ controls: withKey(controls, slot, code) });
}
