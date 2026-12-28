// Reads the keyboard by physical key, not by the letter it types. That way the controls work
// the same with Shift or Caps Lock on, on any language layout, and on the number pad with
// Num Lock on or off. (In the first version Player 4's number pad never worked at all.)

import { MAX_LOCAL, TPS } from '../game/constants';
import { BTN_FIRE, BTN_FREE, BTN_LOOK_AHEAD, BTN_NEXT, BTN_PACE, BTN_PREV, BTN_SECOND, BTN_STEP, BTN_TAKE, btnElse, btnLook, btnStepToo, btnTile, btnWeapon, type Dir, type Orders } from '../game/types';

export interface PlayerKeys {
  up: string;
  down: string;
  left: string;
  right: string;
  action: string;
  /** Secondary fire. */
  second: string;
  /** Pick up what does not go into the loadout by itself. */
  take: string;
  prevWeapon: string;
  nextWeapon: string;
  /** The walk button: they move at another speed for as long as it is held. */
  pace: string;
}

/** What somebody does with their keys or their controller in one tick of bomb plant mode. */
export interface Sampled extends Omit<Orders, 'aim' | 'reach'> {
  /** Where the look keys or the right stick point, and for a stick how far. Null: they are not in use. */
  look: number | null;
  lean?: number;
}

const DIRECTIONS = ['up', 'down', 'left', 'right'] as const;
const isSideways = (dir: Dir) => dir > 2;

/** Moves a crosshair with keys: one tile at once, and while a key is held on and on. */
class Steps {
  /** For how many ticks the key for each direction has been down. -1: it is not. */
  private held = [-1, -1, -1, -1, -1];

  /** How many ticks it takes until the second step, and from then on. */
  constructor(private first: number, private next: number) {}

  /** One tick with these keys, at so many times the usual speed. Says for which directions it is time. */
  read(keys: { dir: Dir; fresh: boolean }[], speed: number) {
    this.held = this.held.map((ticks, dir) => {
      const key = keys.find((k) => k.dir === dir);
      return !key ? -1 : key.fresh ? 0 : ticks + 1;
    });
    // However fast it goes on after that, the first step is always just one tile.
    const first = Math.max(Math.min(TPS * 0.13, this.first), Math.min(TPS * 0.3, this.first / speed));
    const steps = (ticks: number) => (ticks < 0 ? 0 : ticks < first ? 1 : 2 + Math.floor(((ticks - first) * speed) / this.next));
    return (dir: Dir) => steps(this.held[dir]) > steps(this.held[dir] - 1);
  }
}

/** Keyboard friendly: the mouse counts as lying still when it has not been used for this long, in ticks. */
const STILL = TPS * 0.3;

export class Keyboard {
  /** Keys held down, oldest first. */
  private held: string[] = [];
  /** Presses that no tick has used yet. */
  private pressed = new Map<string, number>();
  /** For whoever has look keys. They leave more time before the second step, so that a tap is one tile. */
  private look = new Steps(TPS / 5, TPS / 15);
  /** For several players at this keyboard, who move it with the keys that they walk with. */
  private shared = Array.from({ length: MAX_LOCAL }, () => new Steps(TPS / 12, TPS / 12));
  /** Where the mouse is from the player, and the tile it is on. Null when the look keys were used
   *  after it: whatever was used last counts. */
  private mouse: { dir: Dir; tile: number | null } | null = null;
  /** Ticks since it was moved or clicked. */
  private rest = STILL;
  /** A click or tap since the last tick, and the tile it was on. */
  private shot: { tile: number | null } | null = null;
  /** A right click since the last tick. */
  private rightClick = false;
  /** The mouse button is still down. */
  private isShooting = false;

  /** Says whether that is a new press. */
  down(code: string) {
    if (this.held.includes(code)) return false;
    this.held.push(code);
    this.pressed.set(code, (this.pressed.get(code) ?? 0) + 1);
    return true;
  }

  /** Pressed and let go at once, like a click. */
  tap(code: string) {
    this.pressed.set(code, (this.pressed.get(code) ?? 0) + 1);
  }

  /** The mouse was moved. `dir` is 0 when it is right on the player. `isTremble`: so little that it might as
   *  well be a hand that only rests on it. */
  point(dir: Dir, tile: number | null, isTremble = false) {
    this.mouse = { dir: dir || this.mouse?.dir || 0, tile };
    if (!isTremble) this.rest = 0;
  }

  /** A click, or the tap of a finger: fires at once. */
  shoot(tile: number | null) {
    this.shot = { tile };
    this.isShooting = true;
  }

  stopShooting() {
    this.isShooting = false;
  }

  /** A right click: secondary fire. */
  shootSecond() {
    this.rightClick = true;
  }

  /** The mouse lies still, but the player has moved, so it is in another direction now. */
  turn(dir: Dir) {
    if (dir && this.mouse) this.mouse.dir = dir;
  }

  /** Whether the mouse is what this player aims with at the moment. */
  get followsMouse() {
    return this.mouse !== null;
  }

  /** Somebody aims with something else now. The mouse counts again as soon as it moves. */
  leaveMouse() {
    this.mouse = null;
  }

  up(code: string) {
    this.held = this.held.filter((c) => c !== code);
  }

  /** Lets go of everything, for when the window loses focus. */
  clear() {
    this.held = [];
    this.pressed.clear();
    this.mouse = this.shot = null;
    this.rest = STILL;
    this.rightClick = false;
    this.isShooting = false;
  }

  /** Forgets presses nobody used, but not keys still held. For coming back from a pause. */
  flush() {
    this.pressed.clear();
    this.shot = null;
    this.rightClick = false;
  }

  private use(codes: string[]) {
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
  private directions(keys: PlayerKeys) {
    const found: { dir: Dir; age: number; fresh: boolean }[] = [];
    DIRECTIONS.forEach((name, i) => {
      const at = this.held.indexOf(keys[name]);
      const fresh = this.use([keys[name]]);
      if (at >= 0 || fresh) found.push({ dir: (i + 1) as Dir, age: at >= 0 ? at : Infinity, fresh });
    });
    found.sort((a, b) => b.age - a.age);
    const dir = found[0]?.dir ?? 0;
    /** One that goes with it: sideways while the first is up or down, or the other way round. */
    const across = found.find((f) => isSideways(f.dir) !== isSideways(dir))?.dir ?? 0;
    return { dir, across, found };
  }

  /**
   * One tick of input for the nth player of several at this keyboard, each with a set of keys. Every
   * key press is used exactly once. `speed` is that of a crosshair, 1 is the usual one. `weapons`
   * holds, for each place in the weapon order, the keys that go straight to it.
   */
  sample(nth: number, keys: PlayerKeys, speed = 1, weapons: string[][] = []): number {
    const { dir, found } = this.directions(keys);
    const isStep = this.shared[nth].read(found, speed);
    return dir | (isStep(dir) ? BTN_STEP : 0) | this.actions([keys], weapons);
  }

  /**
   * The same for a player who walks with one set of keys, and looks and aims with the other or
   * with the mouse. The game remembers where they looked last, so silence means: no change.
   * `isFriendly`: they look where they walk, for as long as neither of the two is in use.
   */
  sampleFreeLook(walkKeys: PlayerKeys, lookKeys: PlayerKeys, speed = 1, weapons: string[][] = [], isFriendly = false): number {
    // Holding a second key means: take that way until the first one opens up.
    const walk = this.directions(walkKeys);

    // Every look key keeps its own time, so that two of them move a crosshair both ways.
    const { dir, across, found } = this.directions(lookKeys);
    const isStep = this.look.read(found, speed);
    const steps = (isStep(dir) ? BTN_STEP : 0) | (isStep(across) ? btnStepToo(across) : 0);
    this.rest = this.shot ? 0 : this.rest + 1;
    const isAhead = isFriendly && walk.dir > 0 && !dir && this.rest > STILL;
    if (dir || isAhead) this.leaveMouse(); // whatever was used last counts: these keys or the mouse

    const { mouse, shot, rightClick } = this;
    this.shot = null;
    this.rightClick = false;
    const tile = (shot ?? mouse)?.tile ?? null;
    const pointed = (tile === null ? 0 : btnTile(tile)) | (shot ? BTN_FIRE : 0) | (rightClick ? BTN_SECOND : 0);
    const look = isAhead ? BTN_LOOK_AHEAD : btnLook(dir || mouse?.dir || 0);
    return BTN_FREE | walk.dir | btnElse(walk.across) | look | steps | pointed | this.actions([walkKeys, lookKeys], weapons);
  }

  /**
   * One tick of input for bomb plant mode, where people move in any direction and hold the fire button down.
   * `sets` are the keys of this player: the first one to move with, and if there is another one that is for
   * aiming. The mouse belongs to whoever is alone here, `hasMouse`.
   */
  sampleSoldier(sets: PlayerKeys[], weapons: string[][], hasMouse: boolean): Sampled {
    const wayOf = (keys: PlayerKeys | undefined) => {
      if (!keys) return null;
      const { found } = this.directions(keys);
      const has = (dir: Dir) => Number(found.some((f) => f.dir === dir));
      const [x, y] = [has(4) - has(3), has(2) - has(1)];
      return x || y ? Math.atan2(y, x) : null;
    };
    const isDown = (action: 'pace' | 'action' | 'take') => sets.some((k) => this.held.includes(k[action]));
    const move = wayOf(sets[0]);
    const look = wayOf(sets[1]);
    this.rest = this.shot ? 0 : this.rest + 1;
    if (look !== null) this.leaveMouse();
    const isClick = hasMouse && (this.shot !== null || this.isShooting);
    const isRightClick = hasMouse && this.rightClick;
    this.shot = null;
    this.rightClick = false;
    const btn = this.actions(sets, weapons);
    return {
      move,
      look,
      fire: isClick || isDown('action') || (btn & BTN_FIRE) !== 0,
      second: isRightClick || (btn & BTN_SECOND) !== 0,
      use: isDown('take') || (btn & BTN_TAKE) !== 0,
      pace: isDown('pace'),
      change: (btn >> 4) & 15,
    };
  }

  /** Whether the mouse has been lying still for a while. */
  get isResting() {
    return this.rest > STILL;
  }

  /** Everything besides the directions. */
  private actions(sets: PlayerKeys[], weapons: string[][]) {
    let btn = sets.some((k) => this.held.includes(k.pace)) ? BTN_PACE : 0;
    if (this.use(sets.map((k) => k.action))) btn |= BTN_FIRE;
    if (this.use(sets.map((k) => k.second))) btn |= BTN_SECOND;
    if (this.use(sets.map((k) => k.take))) btn |= BTN_TAKE;
    // One change of weapon per tick. Another press waits for the next tick.
    if (this.use(sets.map((k) => k.nextWeapon))) btn |= BTN_NEXT;
    else if (this.use(sets.map((k) => k.prevWeapon))) btn |= BTN_PREV;
    else {
      const place = weapons.findIndex((keys) => this.use(keys));
      if (place >= 0) btn |= btnWeapon(place);
    }
    return btn;
  }
}

/** Whoever clicks faster than this, in a second, and as evenly as a clock ticks, lets a program do it. */
export const EVEN_CLICKS = 10;
/** And so does whoever clicks faster than this, however evenly, for longer than anybody can drag a finger over a
 *  mouse button. That makes 30 clicks in a second and more, but not for much longer without a break. */
export const MOST_CLICKS = 20;

// Everything in milliseconds.
const LONGEST_DRAG = 1200;
/** Nor does any drag have so many clicks in it, however short it was. */
const LARGEST_DRAG = 80;
const BREAK = 100; // while the finger goes back for the next drag
/** From one click to the next, people are 5 to 20 percent off, and programs hardly at all. But a few clicks in a row
 *  can be even by chance, and those of a drag as well: with a slow mouse, all of them come 16 ms apart. */
const EVEN = { gaps: 24, time: 1500, off: 0.04, least: 2, share: 0.85 };
const WINDOWS_TICK = 1000 / 64;

const gapsOf = (times: number[]) => times.slice(1).map((time, n) => time - times[n]);
const perSecond = (gaps: number[]) => (gaps.length * 1000) / gaps.reduce((sum, gap) => sum + gap, 0);
/** The last of these times that is so long ago. */
const ago = (times: number[], ms: number) => times.findLastIndex((time) => times.at(-1)! - time >= ms);

function isEndless(times: number[]) {
  const from = Math.max(ago(times, LONGEST_DRAG), times.length - LARGEST_DRAG);
  const gaps = gapsOf(times.slice(Math.max(0, from)));
  // All the time, and not only in a short moment while they click as usual before it.
  const half = gaps.length >> 1;
  return from >= 0 && [gaps.slice(0, half), gaps.slice(half)].every((part) => perSecond(part) > MOST_CLICKS) && gaps.every((gap) => gap <= BREAK);
}

/** Hardly anybody is less than so much off, compared with the time from one click to the next. */
const PERSON = 0.08;
/** It is a program if a person would need more luck than 1 to e^16 for that. */
const SURE = 16;
/** A mouse that only looks at its button every so often: then a person has the very same gap again and again. */
const SLOW_MICE = [7.5, 8, 11.25, 1000 / 64];
/** No clock is trusted any further than this. */
const FINEST = 2;
/** So many of the last clicks can matter. */
const MOST_GAPS = 60;
/** Fast clicks can come from a drag. Those of a good program are caught after this time, and not sooner. */
const DRAG = { gap: 40, time: 600 };

/** The more even the last few clicks are, the fewer of them it takes to know that nobody can do that. */
function isClock(times: number[], isExact: boolean) {
  for (let n = 6; n <= MOST_GAPS && n < times.length; n++) {
    const gaps = gapsOf(times.slice(-n - 1));
    const usual = 1000 / perSecond(gaps);
    if (usual >= 1000 / EVEN_CLICKS || gaps[0] > BREAK) return false;
    if (usual < DRAG.gap && usual * n < DRAG.time) continue;
    const off = Math.max(...gaps.map((gap) => Math.abs(gap - usual)));
    const step = isExact ? 0 : Math.max(...SLOW_MICE.filter((ms) => Math.abs(usual - Math.round(usual / ms) * ms) < 0.35), 0);
    // How often a gap of a person would be as close to the others as these are.
    const chance = Math.max(2 * off, step, FINEST) / (2.5 * PERSON * usual * (step ? 1.25 : 1));
    if (chance < 1 && -n * Math.log(chance) >= (step ? SURE + 2 : SURE)) return true;
  }
  return false;
}

const lastGaps = (times: number[]) => gapsOf(times.slice(Math.max(0, Math.min(times.length - 1 - EVEN.gaps, ago(times, EVEN.time)))));

function isEven(times: number[]) {
  const gaps = lastGaps(times);
  if (gaps.length < EVEN.gaps || times.at(-1)! - times[0] < EVEN.time || perSecond(gaps) <= EVEN_CLICKS) return false;
  const usual = gaps.toSorted((a, b) => a - b)[gaps.length >> 1];
  if (gaps.some((gap) => gap > Math.max(BREAK, 2 * usual))) return false;
  const off = Math.max(EVEN.least, usual * EVEN.off);
  return gaps.filter((gap) => Math.abs(gap - usual) <= off).length >= gaps.length * EVEN.share;
}

/** Firefox on Windows only knows to 16 ms when a click was, and with such a clock everybody looks even. */
const isCoarse = (times: number[]) => lastGaps(times).every((gap) => Math.abs(gap - Math.round(gap / WINDOWS_TICK) * WINDOWS_TICK) <= 1.1);
/** And some browsers round every time, so that nobody can be recognised by it. */
const isRounded = (time: number) => [1000 / 60, 100].some((step) => Math.abs(time / step - Math.round(time / step)) < 0.001);

/** Finds out from its movements whether a mouse is a quick one. Then even clicks are not the fault of the mouse. */
export class MouseClock {
  isExact = false;
  private times: number[] = [];

  /** When it has moved, as exactly as the computer knows that. */
  move(times: number[]) {
    if (this.isExact) return;
    // Two at the same moment have only been waiting for each other.
    for (const time of times) if (time - (this.times.at(-1) ?? -Infinity) > 0.2) this.times.push(time);
    this.times = this.times.slice(-31);
    const gaps = gapsOf(this.times);
    this.isExact = gaps.length >= 30 && gaps.toSorted((a, b) => a - b)[24] < 5;
  }
}

/** Finds out whether somebody lets a program click for them. */
export class ClickGuard {
  private clicks: { heard: number; made: number }[] = [];

  /** One more click. Says whether only a program clicks like that. `heard` is when the game has noticed it, and `made`
   *  is when the computer says that it was. Without that, nobody can tell how even they are. `isExact`: see MouseClock. */
  click(heard: number, made?: number, isExact = false) {
    this.clicks = [...this.clicks.filter((click) => heard - click.heard < 3000), { heard, made: made ?? heard }];
    const times = this.clicks.map((click) => click.made);
    const isClockwork = () => (!isCoarse(times) && isClock(times, isExact)) || isEven(isCoarse(times) ? this.clicks.map((click) => click.heard) : times);
    if (!isEndless(times) && (made === undefined || isRounded(heard) || !isClockwork())) return false;
    this.clicks = [];
    return true;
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
  // Not for the number pad, whose digits look like the other ones, nor for an accent on its own.
  const printed = layout?.get(code);
  if (printed && !code.startsWith('Numpad') && !/\p{M}/u.test(printed)) return printed.toUpperCase();
  return NAMES[code] ?? code.replace(/^Key|^Digit/, '').replace(/^Numpad/, 'Num ');
}
