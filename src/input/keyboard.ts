// Reads the keyboard by physical key, not by the letter it types. That way the controls work
// the same with Shift or Caps Lock on, on any language layout, and on the number pad with
// Num Lock on or off. (In the first version Player 4's number pad never worked at all.)

import { BTN_FIRE, BTN_NEXT, BTN_PREV, btnWeapon } from '../game/types';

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

export class Keyboard {
  /** Keys held down, oldest first. */
  private held: string[] = [];
  /** Presses that no tick has used yet. */
  private pressed = new Map<string, number>();

  down(code: string) {
    if (this.held.includes(code)) return;
    this.held.push(code);
    this.pressed.set(code, (this.pressed.get(code) ?? 0) + 1);
  }

  /** Pressed and let go at once, like a click. */
  tap(code: string) {
    this.pressed.set(code, (this.pressed.get(code) ?? 0) + 1);
  }

  up(code: string) {
    this.held = this.held.filter((c) => c !== code);
  }

  /** Lets go of everything, for when the window loses focus. */
  clear() {
    this.held = [];
    this.pressed.clear();
  }

  /** Forgets presses nobody used, but not keys still held. For coming back from a pause. */
  flush() {
    this.pressed.clear();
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

  /**
   * One tick of input for a player. Each key press is used exactly once. `weapons` holds, for
   * each place in the weapon order, the keys that go straight to it.
   */
  sample(sets: PlayerKeys[], weapons: string[][] = []): number {
    // The direction pressed last wins, and a tap shorter than a tick still counts.
    let direction = 0;
    let newest = -1;
    DIRECTIONS.forEach((name, i) => {
      for (const keys of sets) {
        const at = this.held.indexOf(keys[name]);
        const tapped = this.take([keys[name]]);
        const age = at >= 0 ? at : tapped ? Infinity : -1;
        if (age > newest) {
          newest = age;
          direction = i + 1;
        }
      }
    });
    let btn = direction;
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

/** What to call a key on screen. */
export function keyName(code: string) {
  if (!code) return 'None';
  if (NAMES[code]) return NAMES[code];
  const printed = layout?.get(code);
  if (printed && !code.startsWith('Numpad')) return printed.toUpperCase();
  return code.replace(/^Key|^Digit/, '').replace(/^Numpad/, 'Num ');
}
