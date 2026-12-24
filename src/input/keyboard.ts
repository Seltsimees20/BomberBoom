// Reads the keyboard by physical key, not by the letter it types. That way the controls work
// the same with Shift or Caps Lock on, on any language layout, and on the number pad with
// Num Lock on or off. (In the first version Player 4's number pad never worked at all.)

import { TPS } from '../game/constants';
import { BTN_FIRE, BTN_NEXT, BTN_PREV, BTN_STEP, btnElse, btnLook, btnTile, btnWeapon, type Dir } from '../game/types';

export interface PlayerKeys {
  up: string;
  down: string;
  left: string;
  right: string;
  action: string;
  prevWeapon: string;
  nextWeapon: string;
}

const DIRECTIONS = ['up', 'down', 'left', 'right'] as const;
const isSideways = (dir: Dir) => dir > 2;

// Holding a look key moves a crosshair one tile at once, and after a moment on and on.
const FIRST_STEP = Math.round(TPS * 0.2);
const NEXT_STEP = Math.round(TPS * 0.065);
/** While walking, a tap on a look key counts for this long, so there is time to fire. */
const GLANCE = Math.round(TPS * 0.4);
/** After a mouse was moved or clicked, the player keeps looking at it for this long. */
const WATCH = Math.round(TPS * 2.5);

export class Keyboard {
  /** Keys held down, oldest first. */
  private held: string[] = [];
  /** Presses that no tick has used yet. */
  private pressed = new Map<string, number>();
  /** Where the look keys point, for how many ticks they did, and how long that still counts. */
  private gaze: { dir: Dir; held: number; left: number } = { dir: 0, held: 0, left: 0 };
  /** Where the mouse is from the player, and for how many ticks that still counts. */
  private watch: { dir: Dir; left: number } = { dir: 0, left: 0 };
  /** What the mouse did since the last tick: clicked, or moved the crosshair to a tile. */
  private pointer: { tile: number | null; click: boolean } | null = null;

  down(code: string) {
    if (this.held.includes(code)) return;
    this.held.push(code);
    this.pressed.set(code, (this.pressed.get(code) ?? 0) + 1);
  }

  /** Pressed and let go at once, like a click. */
  tap(code: string) {
    this.pressed.set(code, (this.pressed.get(code) ?? 0) + 1);
  }

  /** The mouse was moved or clicked. `tile` is where a crosshair should go, if there is one. */
  point(dir: Dir, tile: number | null, click: boolean) {
    this.gaze.left = 0;
    this.watch = { dir: dir || this.watch.dir, left: WATCH };
    if (click || (tile !== null && !this.pointer?.click)) this.pointer = { tile, click };
  }

  /** The mouse lies still, but the player has moved, so it is in another direction now. */
  turn(dir: Dir) {
    if (dir) this.watch.dir = dir;
  }

  up(code: string) {
    this.held = this.held.filter((c) => c !== code);
  }

  /** Lets go of everything, for when the window loses focus. */
  clear() {
    this.held = [];
    this.pressed.clear();
    this.gaze.left = this.watch.left = 0;
    this.pointer = null;
  }

  /** Forgets presses nobody used, but not keys still held. For coming back from a pause. */
  flush() {
    this.pressed.clear();
    this.pointer = null;
  }

  private take(codes: string[]) {
    for (const code of codes) {
      const count = this.pressed.get(code);
      if (!count) continue;
      if (count > 1) this.pressed.set(code, count - 1);
      else this.pressed.delete(code);
      return true;
    }
    return false;
  }

  /** The directions held, the one pressed last first. A tap shorter than a tick still counts. */
  private directions(sets: PlayerKeys[]) {
    let fresh = false;
    const found: { dir: Dir; age: number }[] = [];
    DIRECTIONS.forEach((name, i) => {
      for (const keys of sets) {
        const at = this.held.indexOf(keys[name]);
        const tapped = this.take([keys[name]]);
        fresh ||= tapped;
        if (at >= 0 || tapped) found.push({ dir: (i + 1) as Dir, age: at >= 0 ? at : Infinity });
      }
    });
    return { dirs: found.sort((a, b) => b.age - a.age).map((f) => f.dir), fresh };
  }

  /**
   * One tick of input for a player. Each key press is used exactly once. `weapons` holds, for
   * each place in the weapon order, the keys that go straight to it.
   */
  sample(sets: PlayerKeys[], weapons: string[][] = []): number {
    return (this.directions(sets).dirs[0] ?? 0) | this.actions(sets, weapons);
  }

  /** The same for a player who walks with one set of keys, and looks and aims with the other. */
  sampleFreeLook(walkKeys: PlayerKeys, lookKeys: PlayerKeys, weapons: string[][] = []): number {
    const walk = this.directions([walkKeys]);
    const [way = 0] = walk.dirs;
    // Holding a second key means: take that way until the first one opens up.
    const other = walk.dirs.find((dir) => isSideways(dir) !== isSideways(way)) ?? 0;

    const look = this.directions([lookKeys]);
    const [dir = 0] = look.dirs;
    const { gaze } = this;
    let step = 0;
    if (dir) {
      const held = dir === gaze.dir && !look.fresh ? gaze.held + 1 : 0;
      if (held === 0 || (held >= FIRST_STEP && (held - FIRST_STEP) % NEXT_STEP === 0)) step = BTN_STEP;
      this.gaze = { dir, held, left: GLANCE };
      this.watch.left = 0; // whatever was used last counts: these keys or the mouse
    } else if (walk.fresh || gaze.left === 0) this.gaze = { dir: 0, held: 0, left: 0 };
    else gaze.left--;

    const { pointer, watch } = this;
    this.pointer = null;
    const looking = watch.left > 0 ? watch.dir : this.gaze.dir;
    if (watch.left > 0) watch.left--;
    const mouse = pointer ? (pointer.tile === null ? 0 : btnTile(pointer.tile)) | (pointer.click ? BTN_FIRE : 0) : 0;
    return way | btnElse(other) | btnLook(looking) | step | mouse | this.actions([walkKeys, lookKeys], weapons);
  }

  /** Fire and changing weapon. */
  private actions(sets: PlayerKeys[], weapons: string[][]) {
    let btn = 0;
    if (this.take(sets.map((k) => k.action))) btn |= BTN_FIRE;
    // One change of weapon per tick. Another press waits for the next tick.
    if (this.take(sets.map((k) => k.nextWeapon))) btn |= BTN_NEXT;
    else if (this.take(sets.map((k) => k.prevWeapon))) btn |= BTN_PREV;
    else {
      const place = weapons.findIndex((keys) => this.take(keys));
      if (place >= 0) btn |= btnWeapon(place);
    }
    return btn;
  }
}

const NAMES: Record<string, string> = {
  Space: 'Space',
  Enter: 'Enter',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  BracketLeft: '[',
  BracketRight: ']',
  Minus: '-',
  Equal: '=',
  Backquote: '`',
  IntlBackslash: '<',
  NumpadEnter: 'Num Enter',
  NumpadAdd: 'Num +',
  NumpadSubtract: 'Num -',
  NumpadMultiply: 'Num *',
  NumpadDivide: 'Num /',
  NumpadDecimal: 'Num .',
  ShiftLeft: 'L Shift',
  ShiftRight: 'R Shift',
  ControlLeft: 'L Ctrl',
  ControlRight: 'R Ctrl',
  AltLeft: 'L Alt',
  AltRight: 'R Alt',
  MetaLeft: 'L Cmd',
  MetaRight: 'R Cmd',
  Backspace: 'Bksp',
  CapsLock: 'Caps',
};

let layout: { get(code: string): string | undefined } | null = null;
/** Chromium browsers can tell what is printed on the keys of this keyboard. */
export async function readLayout() {
  try {
    const api = (navigator as { keyboard?: { getLayoutMap(): Promise<typeof layout> } }).keyboard;
    layout = (await api?.getLayoutMap()) ?? null;
  } catch {
    layout = null;
  }
}

/** The keys to move with, in the order of W A S D. */
export function moveKeys(k: PlayerKeys) {
  const codes = [k.up, k.left, k.down, k.right];
  const isArrows = ['ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight'].every((code, i) => code === codes[i]);
  return isArrows ? ['Arrows'] : codes.map(keyName);
}

/** What to call a key on screen. */
export function keyName(code: string) {
  if (!code) return 'None';
  if (NAMES[code]) return NAMES[code];
  const printed = layout?.get(code);
  if (printed && !code.startsWith('Numpad')) return printed.toUpperCase();
  return code.replace(/^Key|^Digit/, '').replace(/^Numpad/, 'Num ');
}
