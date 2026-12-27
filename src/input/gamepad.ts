// Controllers. The left stick or the D-pad walks, the right stick looks and aims.
//
// A browser tells nothing about a controller until a button on it has been pressed. After that it
// only answers questions, so everything here is asked for again and again.

import { DT, TPS } from '../game/constants';
import {
  BTN_FIRE,
  BTN_FREE,
  BTN_NEXT,
  BTN_PACE,
  BTN_PREV,
  BTN_SECOND,
  BTN_STEP,
  BTN_TAKE,
  btnElse,
  btnLook,
  btnStepToo,
  type Dir,
  type Point,
} from '../game/types';
import type { Sampled } from './keyboard';

export const PAD_ACTIONS = ['fire', 'second', 'take', 'prevWeapon', 'nextWeapon', 'pace', 'buy', 'pause'] as const;
export type PadAction = (typeof PAD_ACTIONS)[number];

/** The axes for left and right, and for up and down. One that is the wrong way round is ~axis. */
export type StickAxes = [sideways: number, upright: number];

export interface PadMap {
  walk: StickAxes;
  aim: StickAxes;
  /** Up to two buttons for everything. */
  buttons: Record<PadAction, number[]>;
}

/** Nearly all controllers number their sticks and buttons the same way: this one. */
export const DEFAULT_PAD: PadMap = {
  walk: [0, 1],
  aim: [2, 3],
  buttons: { fire: [7, 0], second: [6, 1], take: [2], prevWeapon: [4], nextWeapon: [5], pace: [10], buy: [3], pause: [9] },
};

/** How far a stick has to lean before it counts, and from where on it does not count any more. */
const DEAD = 0.35;
const RELEASED = 0.25;

const isSideways = (dir: Dir) => dir > 2;
const wayOf = (x: number, y: number): Dir => (x ? (x > 0 ? 4 : 3) : y ? (y > 0 ? 2 : 1) : 0);

/** The stick to walk with. Leaning it to a corner is like holding two keys: the direction that came
 *  last is the first choice, so that you turn as soon as it opens up. */
class WalkStick {
  private ways: Dir[] = [];

  read({ x, y }: Point): Dir[] {
    const size = Math.hypot(x, y);
    const [a, b] = [Math.abs(x), Math.abs(y)];
    let now: Dir[] = [];
    if (size >= (this.ways.length > 0 ? RELEASED : DEAD)) {
      const both = [wayOf(x, 0), wayOf(0, y)];
      if (b > a) both.reverse();
      // Only from about 30 degrees on. Nobody holds a stick perfectly straight.
      const isCorner = Math.min(a, b) > Math.max(a, b) * (this.ways.length > 1 ? 0.45 : 0.58);
      now = isCorner ? both : both.slice(0, 1);
    }
    this.ways = [...now.filter((way) => !this.ways.includes(way)), ...this.ways.filter((way) => now.includes(way))];
    return this.ways;
  }
}

/** Tiles per second for a crosshair when the stick leans all the way, and seconds until it is that fast.
 *  Up to three times that can be set. More than one tile per tick would not work. */
const CROSSHAIR_SPEED = 18;
const SPEED_UP = 0.25;

/** The stick to aim with. It turns the player, and moves a crosshair: one tile at once, so that a flick
 *  is exactly one, and then on and on, the faster the further it leans. */
class AimStick {
  private dir: Dir = 0;
  private ticks = 0;
  /** How far the crosshair still has to go, in tiles. */
  private rest: Point = { x: 0, y: 0 };

  sample({ x, y }: Point, speed: number): number {
    const size = Math.hypot(x, y);
    const isNew = this.dir === 0;
    if (size < (isNew ? DEAD : RELEASED)) {
      this.dir = 0;
      return 0;
    }
    // Near a diagonal, stick to the direction there is, so that the player does not twitch.
    const favour = isNew ? 1 : isSideways(this.dir) ? 1.2 : 1 / 1.2;
    const across = Math.abs(x) * favour > Math.abs(y);
    this.dir = across ? wayOf(x, 0) : wayOf(0, y);
    if (isNew) {
      this.ticks = 0;
      this.rest = across ? { x: Math.sign(x), y: 0 } : { x: 0, y: Math.sign(y) };
    } else {
      const lean = Math.min(1, (size - RELEASED) / (0.95 - RELEASED));
      const step = CROSSHAIR_SPEED * speed * lean ** 2 * Math.min(1, ++this.ticks / (SPEED_UP * TPS)) * DT;
      this.rest = { x: this.rest.x + (x / size) * step, y: this.rest.y + (y / size) * step };
    }
    const move = { x: Math.trunc(this.rest.x), y: Math.trunc(this.rest.y) };
    this.rest = { x: this.rest.x - move.x, y: this.rest.y - move.y };
    const [along, aside] = across ? [move.x, wayOf(0, move.y)] : [move.y, wayOf(move.x, 0)];
    return btnLook(this.dir) | (along ? BTN_STEP : 0) | btnStepToo(aside);
  }
}

/** Menus: holding a direction goes on after a moment, in milliseconds. */
const FIRST_REPEAT = 380;
const NEXT_REPEAT = 130;

/** One controller, with the presses that nobody has used yet. */
export class Pad {
  private axes: readonly number[] = [];
  private held: boolean[] = [];
  private pressed = new Set<number>();
  /** Everything that is held down belongs to the game that was on screen until now. */
  private isLeftOver = false;
  /** How the axes were when `settle` was called last. */
  private rest: readonly number[] = [];
  /** Whether a stick has just moved, more than it trembles. Where it rests does not matter. */
  hasMoved = false;
  private seen: readonly number[] = [];
  private walk = new WalkStick();
  private aim = new AimStick();
  private menu = { dir: 0 as Dir, next: 0 };

  constructor(
    /** Its number in this browser, which stays the same until it is unplugged. */
    readonly index: number,
    readonly id: string,
    readonly isStandard: boolean,
  ) {}

  /** Takes over how it is right now. */
  read({ axes, buttons }: Pick<Gamepad, 'axes' | 'buttons'>) {
    this.axes = [...axes];
    this.hasMoved = axes.some((value, i) => Math.abs(value - (this.seen[i] ?? 0)) > 0.3);
    if (this.hasMoved) this.seen = this.axes;
    buttons.forEach((button, i) => {
      const isDown = button.pressed || button.value > 0.5;
      if (isDown && !this.held[i]) this.pressed.add(i);
      this.held[i] = isDown;
    });
    if (this.isLeftOver) {
      this.pressed.clear();
      // Unusual ones may have something else there, which never goes back to the middle.
      this.isLeftOver = this.held.includes(true) || (this.isStandard && axes.slice(0, 2).some((value) => Math.abs(value) > DEAD));
    }
  }

  /** The button that was pressed first, of those that nobody has used. */
  get fresh(): number | undefined {
    return this.pressed.values().next().value;
  }

  /** Whether one of these buttons was pressed. Every press counts once. */
  use(buttons: number[]) {
    return buttons.some((button) => this.pressed.delete(button));
  }

  /** Whether something that fires was pressed just now. */
  isShot({ buttons }: PadMap) {
    return [...buttons.fire, ...buttons.second].some((button) => this.pressed.has(button));
  }

  /** Forgets the presses that nobody has used. */
  flush() {
    this.pressed.clear();
  }

  /** A menu has opened. Whoever still plays has to let go of everything before it counts for the menu. */
  letGo() {
    this.isLeftOver = true;
  }

  stick([sideways, upright]: StickAxes): Point {
    const value = (axis: number) => (axis < 0 ? -(this.axes[~axis] ?? 0) : (this.axes[axis] ?? 0));
    return { x: value(sideways), y: value(upright) };
  }

  /** From now on the axes are taken to rest where they are. Not all of them do that in the middle: triggers
   *  can be axes as well, and stay at one end. */
  settle() {
    this.rest = this.axes;
  }

  /** The axis that leans the most, or null while they all rest. For finding out which one it is. */
  get leaning(): number | null {
    const lean = this.axes.map((value, i) => value - (this.rest[i] ?? 0));
    const most = lean.reduce((best, value, i) => (Math.abs(value) > Math.abs(lean[best]) ? i : best), 0);
    return Math.abs(lean[most] ?? 0) < 0.6 ? null : lean[most] > 0 ? most : ~most;
  }

  /** Where to walk: the D-pad, or else the stick. */
  private direction(map: PadMap): Point {
    const cross = this.isStandard ? [12, 13, 14, 15].map((button) => Number(this.held[button] ?? false)) : [];
    const [up = 0, down = 0, left = 0, right = 0] = cross;
    return cross.includes(1) ? { x: right - left, y: down - up } : this.stick(map.walk);
  }

  /** One tick of input for the game. `speed` is that of a crosshair, 1 is the usual one. */
  sample(map: PadMap, speed = 1): number {
    const { buttons } = map;
    const [way = 0, other = 0] = this.walk.read(this.direction(map));
    let btn = BTN_FREE | way | btnElse(other) | this.aim.sample(this.stick(map.aim), speed);
    if (this.use(buttons.fire)) btn |= BTN_FIRE;
    if (this.use(buttons.second)) btn |= BTN_SECOND;
    if (this.use(buttons.take)) btn |= BTN_TAKE;
    if (this.use(buttons.nextWeapon)) btn |= BTN_NEXT;
    else if (this.use(buttons.prevWeapon)) btn |= BTN_PREV;
    if (buttons.pace.some((button) => this.held[button])) btn |= BTN_PACE;
    this.forget(map);
    return btn;
  }

  /** Presses that nobody has used do nothing, or they are for a menu. */
  private forget({ buttons }: PadMap) {
    const others = [...buttons.buy, ...buttons.pause, ...buttons.nextWeapon, ...buttons.prevWeapon];
    for (const button of this.pressed) if (!others.includes(button)) this.pressed.delete(button);
  }

  /** The same for bomb plant mode, where the sticks point in any direction, and the fire button can be held. */
  sampleSoldier(map: PadMap): Sampled {
    const { buttons } = map;
    const isDown = (list: number[]) => list.some((button) => this.held[button]);
    const point = ({ x, y }: Point) => (Math.hypot(x, y) < DEAD ? null : Math.atan2(y, x));
    const aim = this.stick(map.aim);
    const sampled = {
      move: point(this.direction(map)),
      look: point(aim),
      lean: Math.min(1, (Math.hypot(aim.x, aim.y) - DEAD) / (0.95 - DEAD)),
      fire: this.use(buttons.fire) || isDown(buttons.fire),
      second: this.use(buttons.second),
      use: this.use(buttons.take) || isDown(buttons.take),
      pace: isDown(buttons.pace),
      change: this.use(buttons.nextWeapon) ? 1 : this.use(buttons.prevWeapon) ? 2 : 0,
    };
    this.forget(map);
    return sampled;
  }

  /** One step through a menu, at this time in milliseconds. 0: none right now. */
  step(map: PadMap, now: number): Dir {
    if (this.isLeftOver) return 0;
    const { x, y } = this.direction(map);
    const isIn = Math.hypot(x, y) >= (this.menu.dir ? DEAD : 0.55);
    const dir = !isIn ? 0 : Math.abs(x) > Math.abs(y) ? wayOf(x, 0) : wayOf(0, y);
    const isNew = dir !== this.menu.dir;
    if (!dir || (!isNew && now < this.menu.next)) {
      this.menu.dir = dir;
      return 0;
    }
    this.menu = { dir, next: now + (isNew ? FIRST_REPEAT : NEXT_REPEAT) };
    return dir;
  }
}

/** All controllers at this computer. */
export class Pads {
  private pads = new Map<number, Pad>();
  private time = -Infinity;

  /** Asks how they are, unless that was only just now. */
  read(now: number) {
    if (now - this.time < 4) return;
    this.time = now;
    const there = new Set<number>();
    for (const gamepad of ask()) {
      if (!gamepad?.connected) continue;
      const { index, id, mapping } = gamepad;
      there.add(index);
      let pad = this.pads.get(index);
      if (pad?.id !== id) this.pads.set(index, (pad = new Pad(index, id, mapping === 'standard')));
      pad!.read(gamepad);
    }
    for (const index of this.pads.keys()) if (!there.has(index)) this.pads.delete(index);
  }

  get all() {
    return [...this.pads.values()].sort((a, b) => a.index - b.index);
  }

  at(index: number | null | undefined) {
    return typeof index === 'number' ? this.pads.get(index) : undefined;
  }

  flush() {
    for (const pad of this.pads.values()) pad.flush();
  }

  letGo() {
    for (const pad of this.pads.values()) pad.letGo();
  }
}

function ask() {
  try {
    return navigator.getGamepads?.() ?? [];
  } catch {
    return []; // the page around the game does not allow it
  }
}

// --- What to call them on screen --------------------------------------------------

const XBOX = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'Back', 'Start', 'L3', 'R3', 'Up', 'Down', 'Left', 'Right'];
const NAMES: [make: RegExp, names: string[]][] = [
  [/xbox|xinput|045e/i, XBOX],
  [/054c|playstation|dualshock|dualsense|wireless controller/i, ['Cross', 'Circle', 'Square', 'Triangle', 'L1', 'R1', 'L2', 'R2', 'Share', 'Options', ...XBOX.slice(10)]],
  [/057e|nintendo|pro controller|joy-con/i, ['B', 'A', 'Y', 'X', 'L', 'R', 'ZL', 'ZR', '-', '+', ...XBOX.slice(10)]],
];

type Kind = Pick<Pad, 'id' | 'isStandard'>;

export function buttonName(pad: Kind | undefined, button: number | undefined) {
  if (button === undefined) return 'None';
  if (pad && !pad.isStandard) return `Button ${button + 1}`;
  const names = NAMES.find(([make]) => make.test(pad?.id ?? ''))?.[1] ?? XBOX;
  return names[button] ?? `Button ${button + 1}`;
}

export function stickName(pad: Kind | undefined, [sideways, upright]: StickAxes) {
  const name = pad?.isStandard === false ? undefined : ({ '0,1': 'Left stick', '2,3': 'Right stick' } as Record<string, string>)[`${sideways},${upright}`];
  const number = (axis: number) => (axis < 0 ? ~axis : axis) + 1;
  return name ?? `Axes ${number(sideways)} and ${number(upright)}`;
}

/** "Xbox 360 Controller (XInput STANDARD GAMEPAD)" and "054c-09cc-Wireless Controller" say more than anybody wants to know. */
export const padName = ({ id }: Pick<Pad, 'id'>) => id.replace(/^[0-9a-f]{1,4}-[0-9a-f]{1,4}-/i, '').replace(/\s*(\(|extended gamepad).*$/i, '').trim() || 'Controller';

/** With a number, if there are several with the same name. */
export function padLabel(pad: Pad, all: Pad[]) {
  const name = padName(pad);
  const twins = all.filter((other) => padName(other) === name);
  return twins.length > 1 ? `${name} ${twins.indexOf(pad) + 1}` : name;
}
