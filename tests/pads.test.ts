import { afterEach, describe, expect, it, vi } from 'vitest';
import { changePadMap, changePads, padMapOf, settings, withButton } from '../src/app/settings';
import { TPS, WEAPON } from '../src/game/constants';
import {
  BTN_FIRE, BTN_FREE, BTN_NEXT, BTN_PACE, BTN_PREV, BTN_SECOND, BTN_STEP, BTN_TAKE, DX, DY, btnElse, btnLook, btnTile, mergeInput,
} from '../src/game/types';
import { DEFAULT_PAD, Pad, Pads, buttonName, padLabel, padName, stickName, type PadMap } from '../src/input/gamepad';
import { Hands, atKeyboard, describePad, findWishes, type ChosenPad } from '../src/input/hands';
import { DOWN, LEFT, RIGHT, UP, place, run, world } from './helpers';

/** A controller in somebody's hands. */
class Hold {
  pad = new Pad(0, 'Xbox Wireless Controller (STANDARD GAMEPAD)', true);
  axes = [0, 0, 0, 0];
  down = new Map<number, number>();
  map: PadMap = DEFAULT_PAD;
  speed = 1;

  /** One tick with the sticks and buttons like this. */
  tick() {
    const buttons = Array.from({ length: 17 }, (_, i) => ({ pressed: this.down.get(i) === 1, touched: false, value: this.down.get(i) ?? 0 }));
    this.pad.read({ axes: this.axes, buttons });
    return this.pad.sample(this.map, this.speed);
  }
  /** Without what is always there. */
  next() {
    const btn = this.tick();
    expect(btn & BTN_FREE).toBe(BTN_FREE);
    return btn & ~BTN_FREE;
  }
  walk(x: number, y: number) {
    this.axes = [x, y, this.axes[2], this.axes[3]];
    return this.next() & (7 | (7 << 11));
  }
  aim(x: number, y: number) {
    this.axes = [this.axes[0], this.axes[1], x, y];
    return (this.next() >> 8) & 7;
  }
  /** How far a crosshair gets in so many ticks. */
  travel(ticks: number) {
    let [x, y] = [0, 0];
    for (let t = 0; t < ticks; t++) {
      const btn = this.next();
      for (const d of [btn & BTN_STEP ? (btn >> 8) & 7 : 0, (btn >>> 26) & 7]) {
        x += DX[d];
        y += DY[d];
      }
    }
    return [x, y];
  }
}

describe('a controller in bomb plant mode', () => {
  const read = (hold: Hold) => {
    hold.tick(); // so that the pad has seen it
    return hold.pad.sampleSoldier(DEFAULT_PAD);
  };

  it('moves and aims in any direction, and says how far the right stick leans', () => {
    const hold = new Hold();
    expect(read(hold)).toMatchObject({ move: null, look: null, fire: false, use: false, change: 0 });
    hold.axes = [0.6, -0.5, -0.3, 0.8];
    const { move, look, lean } = read(hold);
    expect([move, look]).toEqual([expect.closeTo(Math.atan2(-0.5, 0.6)), expect.closeTo(Math.atan2(0.8, -0.3))]);
    expect(lean).toBeGreaterThan(0.7);
    hold.axes = [0, 0, 1, 0];
    expect(read(hold)).toMatchObject({ move: null, look: 0, lean: 1 });
    hold.axes = [0, 0, 0.4, 0];
    expect(read(hold).lean).toBeLessThan(0.3);
  });

  it('holds the trigger and the interact button', () => {
    const hold = new Hold();
    const [fire] = DEFAULT_PAD.buttons.fire;
    const [take] = DEFAULT_PAD.buttons.take;
    hold.down.set(fire, 1).set(take, 1);
    const held = [1, 2, 3].map(() => {
      const { fire: isFiring, use } = hold.pad.sampleSoldier(DEFAULT_PAD);
      hold.pad.read({ axes: hold.axes, buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: hold.down.get(i) === 1, touched: false, value: hold.down.get(i) ?? 0 })) });
      return isFiring && use;
    });
    expect(held.slice(1)).toEqual([true, true]);
    hold.down.clear();
    read(hold);
    expect(read(hold)).toMatchObject({ fire: false, use: false });
  });
});

describe('a controller', () => {
  it('walks with the left stick, in the direction it leans the most', () => {
    const hold = new Hold();
    expect(hold.walk(0, 0)).toBe(0);
    expect(hold.walk(0.2, -0.15)).toBe(0); // no stick rests exactly in the middle
    expect([hold.walk(1, 0), hold.walk(-1, 0.1), hold.walk(0.2, 1), hold.walk(-0.3, -0.9)]).toEqual([RIGHT, LEFT, DOWN, UP]);
    // It has to come back further than it had to lean, so that nothing flickers at the edge.
    expect([hold.walk(0, 0), hold.walk(0.3, 0), hold.walk(0.4, 0), hold.walk(0.3, 0), hold.walk(0.2, 0)]).toEqual([0, 0, RIGHT, RIGHT, 0]);
  });

  it('leaning to a corner is like holding two keys: the newer direction comes first', () => {
    const hold = new Hold();
    expect(hold.walk(1, 0)).toBe(RIGHT);
    expect(hold.walk(0.9, 0.35)).toBe(RIGHT); // not quite straight, but nobody is that exact
    expect(hold.walk(0.7, 0.6)).toBe(DOWN | btnElse(RIGHT)); // on the way down: at the next opening
    expect(hold.walk(0.6, 0.7)).toBe(DOWN | btnElse(RIGHT));
    expect(hold.walk(0.1, 1)).toBe(DOWN);
    expect(hold.walk(-0.6, 0.7)).toBe(LEFT | btnElse(DOWN));
    expect(hold.walk(0, 0)).toBe(0);
    expect(hold.walk(0.8, -0.6)).toBe(RIGHT | btnElse(UP)); // both at once: the stronger one
  });

  it('walks with the D-pad too', () => {
    const hold = new Hold();
    hold.down.set(15, 1);
    expect(hold.walk(0, 0)).toBe(RIGHT);
    hold.down.set(12, 1);
    expect(hold.walk(0, 0)).toBe(UP | btnElse(RIGHT));
    hold.down.delete(15);
    expect(hold.walk(0, 0)).toBe(UP);
    hold.down.clear();
    expect(hold.walk(0, 0)).toBe(0);
  });

  it('aims with the right stick, while the left one walks another way', () => {
    const hold = new Hold();
    hold.axes = [1, 0, 0, -1];
    expect(hold.next()).toBe(RIGHT | btnLook(UP) | BTN_STEP);
    expect([hold.aim(-1, 0), hold.aim(0, 1), hold.aim(1, 0.2)]).toEqual([LEFT, DOWN, RIGHT]);
    // Near the diagonal it stays as it is, and does not twitch.
    expect([hold.aim(0.7, 0.75), hold.aim(0.75, 0.7), hold.aim(0.6, 0.8), hold.aim(0.7, 0.75), hold.aim(0.8, 0.6)]).toEqual([RIGHT, RIGHT, DOWN, DOWN, RIGHT]);
    expect(hold.aim(0, 0)).toBe(0); // silence: the game remembers where they looked
  });

  it('a flick moves a crosshair by exactly one tile, in every direction', () => {
    for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1], [0.95, 0.2]]) {
      for (const ticks of [1, 4, 9]) {
        const hold = new Hold();
        hold.axes = [0, 0, x, y];
        const there = hold.travel(ticks);
        hold.axes = [0, 0, 0, 0];
        const back = hold.travel(20);
        expect([there, back], `${x}, ${y} for ${ticks} ticks`).toEqual([[Math.round(x), Math.round(y)], [0, 0]]);
      }
    }
  });

  it('holding the stick moves it on and on, the faster the further it leans, and diagonally too', () => {
    const inOneSecond = (x: number, y: number) => {
      const hold = new Hold();
      hold.axes = [0, 0, x, y];
      return hold.travel(TPS);
    };
    const [full] = inOneSecond(1, 0);
    expect(full).toBeGreaterThan(13); // half the board
    expect(full).toBeLessThan(19);
    const [half] = inOneSecond(0.6, 0);
    expect(half).toBeGreaterThan(2);
    expect(half).toBeLessThan(full / 2);
    // The settings say how fast: a flick stays one tile.
    const at = (speed: number, ticks: number) => {
      const hold = new Hold();
      hold.speed = speed;
      hold.axes = [0, 0, 1, 0];
      return hold.travel(ticks)[0];
    };
    expect([at(3, 4), at(0.25, 4), at(1, TPS)]).toEqual([1, 1, full]);
    expect(Math.abs(at(3, TPS) - 3 * full)).toBeLessThan(3);
    expect(Math.abs(at(0.5, TPS) - full / 2)).toBeLessThan(1.5);
    const [x, y] = inOneSecond(-0.7, -0.7);
    expect(x).toBeLessThan(-7);
    expect(Math.abs(x - y)).toBeLessThan(2);
  });

  it('every press counts once, on any of the buttons for it, and triggers from halfway on', () => {
    const hold = new Hold();
    const all = [[7, BTN_FIRE], [0, BTN_FIRE], [6, BTN_SECOND], [1, BTN_SECOND], [2, BTN_TAKE], [5, BTN_NEXT], [4, BTN_PREV]];
    for (const [button, btn] of all) {
      hold.down.set(button, 1);
      expect([hold.next(), hold.next()], `button ${button}`).toEqual([btn, 0]);
      hold.down.delete(button);
      expect(hold.next()).toBe(0);
    }
    expect([0.2, 0.4, 0.6, 0.9, 0.1, 0.7].map((value) => (hold.down.set(7, value), hold.next()))).toEqual([0, 0, BTN_FIRE, 0, 0, BTN_FIRE]);
    // One change of weapon in a tick, like with the keys.
    hold.down = new Map([[4, 1], [5, 1]]);
    expect([hold.next(), hold.next(), hold.next()]).toEqual([BTN_NEXT, BTN_PREV, 0]);
  });

  it('holds the walk button for as long as it is pressed, and forgets presses that do nothing', () => {
    const hold = new Hold();
    hold.down.set(10, 1);
    expect([hold.next(), hold.next(), hold.walk(1, 0), hold.next() & BTN_PACE]).toEqual([BTN_PACE, BTN_PACE, RIGHT, BTN_PACE]);
    expect(hold.pad.fresh).toBeUndefined();
    hold.down.delete(10);
    expect(hold.next()).toBe(RIGHT);
    // Back has no use, and the ones for the buy menu and the pause are not for the player.
    hold.down = new Map([[8, 1]]);
    hold.next();
    expect(hold.pad.fresh).toBeUndefined();
    hold.down = new Map([[3, 1], [9, 1]]);
    hold.next();
    expect([hold.pad.use([3]), hold.pad.use([9]), hold.pad.fresh]).toEqual([true, true, undefined]);
    hold.map = { ...DEFAULT_PAD, buttons: { ...DEFAULT_PAD.buttons, pace: [] } };
    hold.down = new Map([[10, 1]]);
    expect(hold.next()).toBe(RIGHT);
  });

  it('plays the game: strafes past, turns and shoots, and puts an airstrike where it aims', () => {
    const w = world(2);
    const p = place(w, 0, 5, 8, DOWN);
    p.weapon = WEAPON.gun;
    const hold = new Hold();
    const play = (ticks: number) => run(w, ticks, () => [hold.tick()]);
    hold.axes = [1, 0, 0, -1];
    play(30);
    hold.down.set(7, 1);
    const [shot] = play(1).filter((e) => e[0] === 'shot');
    expect([shot[5], p.dir, p.freeLook, p.x > 8]).toEqual([UP, UP, true, true]);
    hold.axes = [0, 0, 0, 0];
    p.weapon = WEAPON.airstrike;
    play(1);
    const from = [p.ax, p.ay];
    hold.axes = [0, 0, 1, 0];
    play(1);
    expect([p.ax, p.ay]).toEqual([from[0] + 1, from[1]]);
    expect(p.dir).toBe(UP); // moving a crosshair does not turn anybody
  });

  it('goes through menus step by step, and faster when the stick is held', () => {
    const { pad, map, ...hold } = new Hold();
    const at = (now: number, x: number, y: number) => {
      pad.read({ axes: [x, y, 0, 0], buttons: [] });
      return pad.step(map, now);
    };
    expect(hold.axes).toEqual([0, 0, 0, 0]);
    expect([at(0, 0.4, 0), at(10, 1, 0), at(20, 1, 0), at(300, 1, 0), at(400, 1, 0), at(450, 1, 0), at(540, 1, 0)]).toEqual([0, RIGHT, 0, 0, RIGHT, 0, RIGHT]);
    expect([at(550, 0, 1), at(560, 0, 0), at(570, 0, 1)]).toEqual([DOWN, 0, DOWN]);
    // Whoever is still playing when a menu opens has to let go first.
    pad.letGo();
    expect([at(2000, 0, 1), at(3000, 0, 1), at(3100, 0, 0), at(3200, 0, 1)]).toEqual([0, 0, 0, DOWN]);
    pad.letGo();
    const press = (pressed: boolean) => pad.read({ axes: [0, 0, 0, 0], buttons: [{ pressed, touched: pressed, value: Number(pressed) }] });
    press(true);
    expect(pad.fresh).toBeUndefined();
    press(false);
    press(true);
    expect(pad.fresh).toBe(0);
  });

  it('knows which stick is being pushed, also when something else never rests in the middle', () => {
    const pad = new Pad(0, 'Unusual', false);
    const read = (...axes: number[]) => pad.read({ axes, buttons: [] });
    // Two triggers that are axes: they rest at one end.
    read(0, 0, -1, 0, 0, -1);
    expect(pad.hasMoved).toBe(true); // this is the first time that anybody sees them
    read(0.05, 0, -1, 0, 0, -1);
    expect(pad.hasMoved).toBe(false);
    pad.settle();
    expect(pad.leaning).toBe(null);
    read(0, 0, -1, 0.9, 0.1, -1);
    expect([pad.leaning, pad.hasMoved]).toEqual([3, true]);
    read(0, 0, -1, 0.1, -0.8, -1);
    expect(pad.leaning).toBe(~4);
    read(0, 0, 1, 0, 0, -1);
    expect(pad.leaning).toBe(2);
    // Such a thing does not keep a menu waiting for ever either.
    const throttle = (pressed: boolean) => pad.read({ axes: [-1, 0], buttons: [{ pressed, touched: pressed, value: Number(pressed) }] });
    throttle(false);
    pad.letGo();
    throttle(false);
    throttle(true);
    expect(pad.fresh).toBe(0);
  });

  it('does what its settings say', () => {
    const map = withButton(DEFAULT_PAD, 'fire', 0, 5);
    expect([map.buttons.fire, map.buttons.nextWeapon]).toEqual([[5, 0], [7]]); // the two swap
    expect(withButton(map, 'fire', 1, 5).buttons.fire).toEqual([0, 5]);
    expect(withButton(DEFAULT_PAD, 'take', 1, 11).buttons.take).toEqual([2, 11]);
    expect(withButton(DEFAULT_PAD, 'take', 1, 0).buttons).toMatchObject({ take: [2, 0], fire: [7] });
    expect(withButton(DEFAULT_PAD, 'take', 0, 2)).toEqual(DEFAULT_PAD);
    const hold = new Hold();
    hold.map = { ...map, walk: [2, ~3], aim: [0, 1] };
    hold.down.set(5, 1);
    hold.axes = [0, 1, 0, 1];
    expect(hold.next()).toBe(UP | btnLook(DOWN) | BTN_STEP | BTN_FIRE);
  });

  it('is called what is printed on it', () => {
    const name = (id: string, isStandard = true) => ({ id, isStandard });
    const xbox = name('Xbox 360 Controller (XInput STANDARD GAMEPAD)');
    const names = ['Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)', 'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)', 'Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)', 'Pro Controller (STANDARD GAMEPAD Vendor: 057e Product: 2009)', 'Something (STANDARD GAMEPAD)', '045e-02e0-Xbox Wireless Controller', 'DualShock 4 Wireless Controller Extended Gamepad'];
    expect(names.map((id) => buttonName(name(id), 7))).toEqual(['RT', 'R2', 'R2', 'ZR', 'RT', 'RT', 'R2']);
    expect(names.map((id) => buttonName(name(id), 0))).toEqual(['A', 'Cross', 'Cross', 'B', 'A', 'A', 'Cross']);
    expect(names.map((id) => padName(name(id)))).toEqual(['Xbox Wireless Controller', 'DualSense Wireless Controller', 'Wireless Controller', 'Pro Controller', 'Something', 'Xbox Wireless Controller', 'DualShock 4 Wireless Controller']);
    const two = [new Pad(0, xbox.id, true), new Pad(1, 'DualSense', true), new Pad(3, 'Xbox 360 Controller', true)];
    expect(two.map((pad) => padLabel(pad, two))).toEqual(['Xbox 360 Controller 1', 'DualSense', 'Xbox 360 Controller 2']);
    expect([buttonName(name('USB Joystick', false), 3), buttonName(xbox, undefined), buttonName(undefined, 9), padName(name(' ()'))]).toEqual(['Button 4', 'None', 'Start', 'Controller']);
    expect([stickName(xbox, [0, 1]), stickName(xbox, [2, 3]), stickName(xbox, [2, ~3]), stickName(name('x', false), [0, 1])]).toEqual(['Left stick', 'Right stick', 'Axes 3 and 4', 'Axes 1 and 2']);
  });
});

describe('all controllers of a computer', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('come and go, and keep their number', () => {
    const list: unknown[] = [null, null, null, null];
    vi.stubGlobal('navigator', { getGamepads: () => list });
    const plugIn = (index: number, id: string) => (list[index] = { index, id, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: [] });
    const pads = new Pads();
    pads.read(0);
    expect(pads.all).toEqual([]);
    plugIn(0, 'A');
    plugIn(2, 'C');
    pads.read(1); // only just asked
    expect(pads.all).toEqual([]);
    pads.read(10);
    expect(pads.all.map((pad) => [pad.index, pad.id])).toEqual([[0, 'A'], [2, 'C']]);
    const before = pads.at(2);
    list[0] = null;
    pads.read(20);
    expect([pads.at(0), pads.at(2) === before, pads.at(null), pads.at(undefined)]).toEqual([undefined, true, undefined, undefined]);
    plugIn(2, 'another one');
    pads.read(30);
    expect(pads.at(2)).not.toBe(before);
  });

  it('are none in a browser without them, or on a page that is not allowed to ask', () => {
    for (const getGamepads of [undefined, () => { throw new Error('SecurityError'); }]) {
      vi.stubGlobal('navigator', { getGamepads });
      const pads = new Pads();
      pads.read(10);
      expect(pads.all).toEqual([]);
    }
  });
});

describe('who plays with what', () => {
  const isThere = () => true;

  it('somebody alone has the keyboard and a controller, until a second player gets one of the two', () => {
    const hands = new Hands();
    hands.follow([11]);
    expect([hands.list, atKeyboard(hands.list)]).toEqual([[null], [0]]);
    expect(hands.pickUp(0, isThere)).toBe(0);
    expect([hands.list, atKeyboard(hands.list)]).toEqual([[0], [0]]);
    // "Add player": whoever has just used the mouse for that keeps it.
    hands.follow([11, 12]);
    expect([hands.list, atKeyboard(hands.list)]).toEqual([[null, 0], [0]]);
    // And everybody after that is at the keyboard.
    hands.follow([11, 12, 13]);
    expect([hands.list, atKeyboard(hands.list)]).toEqual([[null, 0, null], [0, 2]]);
  });

  it('a controller nobody has goes to the last one at the keyboard, or asks for another player', () => {
    const hands = new Hands();
    hands.follow([1, 2, 3]);
    expect([hands.pickUp(4, isThere), hands.pickUp(5, isThere)]).toEqual([2, 1]);
    expect(hands.list).toEqual([null, 5, 4]);
    expect(hands.pickUp(6, isThere)).toBe(0);
    expect([hands.pickUp(7, isThere), hands.list]).toEqual([null, [6, 5, 4]]);
    expect(hands.follow([1, 2, 3, 9])).toBe(3);
    expect([hands.list, atKeyboard(hands.list)]).toEqual([[6, 5, 4, 7], []]);
    expect(hands.follow([1, 2, 3, 9])).toBe(null); // nobody new
  });

  it('in the middle of a round nobody loses the keyboard to it, if they have that to themselves', () => {
    const hands = new Hands();
    hands.follow([1, 2]);
    // Two of them share the keyboard: one of the two takes the controller.
    expect([hands.pickUp(0, isThere, { isPlaying: true }), hands.list]).toEqual([1, [null, 0]]);
    // Another one is for somebody new.
    expect([hands.pickUp(1, isThere, { isPlaying: true }), hands.list]).toEqual([null, [null, 0]]);
    expect([hands.follow([1, 2, 3]), hands.list]).toEqual([2, [null, 0, 1]]);
    // Unless somebody has lost theirs.
    expect([hands.pickUp(2, (pad) => pad !== 0, { isPlaying: true }), hands.list]).toEqual([1, [null, 2, 1]]);
    // Alone it is always for them.
    const alone = new Hands();
    alone.follow([1]);
    expect([alone.pickUp(0, isThere, { isPlaying: true }), alone.list]).toEqual([0, [0]]);
    // And a second one for somebody else. Whoever plays with the keys by then goes on with them.
    expect(alone.pickUp(1, isThere, { isPlaying: true })).toBe(null);
    alone.keepKeyboard();
    alone.follow([1, 2]);
    expect([alone.list, atKeyboard(alone.list)]).toEqual([[null, 1], [0]]);
  });

  it('on a screen without players the first one is for a new player as well', () => {
    const hands = new Hands();
    hands.follow([]);
    expect(hands.pickUp(3, isThere)).toBe(null);
    expect([hands.follow([7]), hands.list]).toEqual([0, [3]]);
  });

  it('people take what they have with them when somebody leaves', () => {
    const hands = new Hands();
    hands.follow([1, 2, 3]);
    hands.pickUp(0, isThere);
    hands.follow([1, 3]);
    expect(hands.list).toEqual([null, 0]);
    hands.follow([3]);
    expect(hands.list).toEqual([0]);
    hands.follow([]);
    expect([hands.list, atKeyboard(hands.list)]).toEqual([[], []]);
    // In the next room they go on with it.
    hands.follow([20]);
    expect(hands.list).toEqual([0]);
  });

  it('whoever has lost a controller is the first to get another one', () => {
    const hands = new Hands();
    hands.follow([1, 2, 3]);
    hands.pickUp(0, isThere);
    hands.pickUp(1, isThere);
    expect(hands.list).toEqual([null, 1, 0]);
    expect(hands.pickUp(2, (pad) => pad !== 1)).toBe(1);
    expect(hands.list).toEqual([null, 2, 0]);
    // Or they go on with the keyboard.
    hands.putDown([0, 7]);
    expect(hands.list).toEqual([null, 2, null]);
    hands.follow([]);
    hands.putDown([2]);
    hands.follow([5]);
    expect(hands.list).toEqual([null]);
  });

  it('can be changed: the next thing for this player, and whoever had it gets the other one', () => {
    const hands = new Hands();
    hands.follow([1, 2]);
    hands.pickUp(3, isThere);
    expect(hands.list).toEqual([null, 3]);
    hands.change(0, [3]);
    expect(hands.list).toEqual([3, null]);
    hands.change(0, [3]);
    expect(hands.list).toEqual([null, null]);
    hands.change(1, [3, 4]);
    hands.change(0, [3, 4]);
    expect(hands.list).toEqual([3, null]);
    hands.change(0, [3, 4]);
    expect(hands.list).toEqual([4, null]);
  });
});

describe('a controller that somebody has chosen in the settings', () => {
  const isThere = () => true;
  const pad = (index: number, id = 'Xbox', isStandard = true) => ({ index, id, isStandard });
  const chosen = (nth: number, id = 'Xbox'): ChosenPad => ({ id, isStandard: true, nth });

  it('is found again by its name, and by its number if there are several of them', () => {
    const all = [pad(0), pad(1, 'DualSense'), pad(2)];
    expect(all.map((one) => describePad(one, all))).toEqual([chosen(0), chosen(0, 'DualSense'), chosen(1)]);
    const find = (list: Parameters<typeof findWishes>[0], pads = all, before: Parameters<typeof findWishes>[2] = [], hands: (number | null)[] = []) => findWishes(list, pads, before, hands);
    expect(find([chosen(1), 'keyboard', null, chosen(0, 'DualSense')])).toEqual([2, null, undefined, 1]);
    // Never the same one for two of them, and one that is not there is not there.
    expect(find([chosen(0), chosen(1), chosen(0, 'Pro Controller')])).toEqual([0, 2, undefined]);
    expect(find([chosen(0)], [pad(0, 'Xbox', false)])).toEqual([undefined]);
    // With just one of the two, whoever had that number gets it, and otherwise any of them will do.
    expect(find([chosen(1), chosen(0)], [pad(4)])).toEqual([undefined, 4]);
    expect(find([chosen(1)], [pad(4)])).toEqual([4]);
    expect(find([null, chosen(1)], [pad(4)], [], [4, null])).toEqual([undefined, undefined]); // somebody plays with it
  });

  it('stays with them when another one of the same kind comes or goes', () => {
    const both = [chosen(0), chosen(1)];
    let wishes = findWishes(both, [pad(0), pad(1)], [], [null, null]);
    expect(wishes).toEqual([0, 1]);
    wishes = findWishes(both, [pad(1)], wishes, [0, 1]);
    expect(wishes).toEqual([undefined, 1]);
    wishes = findWishes(both, [pad(0), pad(1)], wishes, [0, 1]);
    expect(wishes).toEqual([0, 1]);
    // Something else in the same place is not the same one.
    expect(findWishes(both, [pad(0, 'DualSense'), pad(1)], wishes, [0, 1])).toEqual([undefined, 1]);
  });

  it('goes to them by itself as soon as it turns up, but does not take another one out of their hands', () => {
    const hands = new Hands();
    hands.follow([1, 2, 3]);
    expect(hands.wish([undefined, undefined, undefined], isThere)).toEqual([]);
    expect(hands.wish([undefined, 5, undefined], isThere)).toEqual([1]);
    expect(hands.list).toEqual([null, 5, null]);
    expect(hands.wish([undefined, 5, undefined], isThere)).toEqual([]); // that is no news
    hands.change(1, [5]); // a click on the sign in the lobby counts too
    expect([hands.wish([undefined, 5, undefined], isThere), hands.list]).toEqual([[], [null, null, null]]);
    hands.pickUp(7, isThere);
    expect(hands.list).toEqual([null, null, 7]);
    expect([hands.wish([undefined, 5, 6], isThere), hands.list]).toEqual([[], [null, null, 7]]);
    // Whoever has lost theirs gets it, like whoever has none.
    expect([hands.wish([8, 5, 9], (index) => index !== 7), hands.list]).toEqual([[0, 2], [8, null, 9]]);
    // Not what somebody else is playing with.
    expect([hands.wish([8, 9, undefined], isThere), hands.list]).toEqual([[], [8, null, 9]]);
  });

  it('is there for a new player, whoever had it until then', () => {
    const hands = new Hands();
    hands.wish([undefined, 4], isThere);
    hands.follow([1]);
    expect(hands.list).toEqual([null]);
    // It is not for whoever is alone here, but for a second player.
    expect([hands.pickUp(4, isThere), hands.follow([1, 2]), hands.list]).toEqual([null, 1, [null, 4]]);
    // In the next room they do not get it either, just because it was used last.
    hands.follow([]);
    hands.follow([3]);
    expect(hands.list).toEqual([null]);
    // Unless there is no space for anybody else.
    expect([hands.pickUp(4, isThere, { canJoin: false }), hands.list]).toEqual([0, [4]]);
    hands.follow([3, 5]); // "Add player"
    expect(hands.list).toEqual([null, 4]);
    // Somebody who wants the keyboard gets that, and the other one keeps what they have.
    const other = new Hands();
    other.wish([undefined, null], isThere);
    other.follow([1]);
    other.pickUp(0, isThere);
    other.follow([1, 2]);
    expect(other.list).toEqual([0, null]);
  });

  it('goes to the right player, in whatever order they press a button', () => {
    const wishes = [0, 1, 2, 3];
    const orders = [[1, 2, 3], [3, 2, 1], [2, 3, 1], [3, 1, 2]];
    for (const order of orders) {
      const hands = new Hands();
      hands.wish(wishes, isThere);
      const seats = [100];
      hands.follow([...seats]);
      for (const index of order) {
        if (hands.pickUp(index, isThere) !== null) continue;
        seats.push(100 + seats.length);
        hands.follow([...seats]);
      }
      expect(hands.list, order.join()).toEqual([0, 1, 2, 3]);
    }
    // Somebody at the keyboard gets the one that they have chosen when it is not needed any more.
    const freed = new Hands();
    freed.wish(wishes, isThere);
    freed.follow([1, 2, 3]);
    freed.choose(1, 2);
    freed.choose(2, null);
    expect([freed.list, freed.pickUp(1, isThere), freed.list]).toEqual([[0, 2, null], 1, [0, 1, 2]]);
    // Not in the middle of a round: then everybody goes on with what they have.
    const hands = new Hands();
    hands.wish(wishes, isThere);
    hands.follow([1]);
    hands.pickUp(2, isThere, { isPlaying: true });
    hands.follow([1, 2]);
    expect(hands.list).toEqual([0, 2]);
    expect([hands.pickUp(1, isThere, { isPlaying: true }), hands.follow([1, 2, 3]), hands.list]).toEqual([null, 2, [0, 2, 1]]);
    // And with four players here nobody can move up.
    const full = new Hands();
    full.wish([0, 1, undefined, undefined], isThere);
    full.follow([1, 2, 3, 4]);
    for (const [player, index] of [[1, 5], [2, 6], [3, 7]]) full.choose(player, index);
    expect([full.pickUp(1, isThere, { canJoin: false }), full.list]).toEqual([1, [0, 1, 6, 7]]);
  });

  it('never goes to somebody who only wants the keyboard', () => {
    const hands = new Hands();
    hands.wish([null], isThere);
    hands.follow([1]);
    expect([hands.pickUp(0, isThere), hands.list]).toEqual([null, [null]]);
    expect([hands.follow([1, 2]), hands.list]).toEqual([1, [null, 0]]);
    // The next one goes to somebody else at the keyboard, if there is anybody.
    hands.follow([1, 2, 3]);
    expect([hands.pickUp(1, isThere), hands.list]).toEqual([2, [null, 0, 1]]);
    // Two at the keyboard, and one of them takes a controller in the middle of a round.
    const pair = new Hands();
    pair.wish([null], isThere);
    pair.follow([1, 2]);
    expect([pair.pickUp(0, isThere, { isPlaying: true }), pair.list]).toEqual([1, [null, 0]]);
  });

  it('counts at once, and whoever had it gets what the other one had', () => {
    const hands = new Hands();
    hands.follow([1, 2]);
    hands.pickUp(0, isThere);
    hands.pickUp(1, isThere);
    expect(hands.list).toEqual([1, 0]);
    hands.choose(0, 0);
    expect(hands.list).toEqual([0, 1]);
    hands.choose(1, null);
    expect(hands.list).toEqual([0, null]);
    // For somebody who is not here yet it is put aside.
    hands.choose(2, 0);
    expect(hands.list).toEqual([null, null]);
    // Alone with a controller that they have chosen, nobody takes it away for a second player.
    const alone = new Hands();
    alone.wish([4], isThere);
    alone.follow([1]);
    alone.keepKeyboard();
    alone.follow([1, 2]);
    expect(alone.list).toEqual([4, null]);
  });

  it('has buttons of its own for every player, by its kind', () => {
    const before = settings.get();
    const xbox = pad(0);
    const odd = pad(1, 'USB Joystick', false);
    changePadMap(1, xbox, withButton(DEFAULT_PAD, 'fire', 0, 5));
    changePadMap(1, odd, withButton(DEFAULT_PAD, 'fire', 0, 1));
    changePads(1, { aim: 2 });
    expect([0, 1, 2, 3].map((player) => padMapOf(player, xbox).buttons.fire[0])).toEqual([7, 5, 7, 7]);
    expect([padMapOf(1, odd).buttons.fire[0], padMapOf(0, odd), padMapOf(1).buttons.fire[0]]).toEqual([1, DEFAULT_PAD, 5]);
    expect(settings.get().pads.map(({ aim }) => aim)).toEqual([1, 2, 1, 1]);
    settings.update(before);
  });
});

describe('two things to play with at the same time', () => {
  it('add up, and where both say something the first one counts', () => {
    const keys = BTN_FREE | UP | btnElse(LEFT) | btnLook(LEFT) | btnTile(77) | BTN_NEXT | BTN_FIRE;
    expect(mergeInput(BTN_FREE, keys)).toBe(keys);
    expect(mergeInput(keys, 0)).toBe(keys);
    const pad = BTN_FREE | RIGHT | BTN_SECOND;
    expect(mergeInput(pad, keys)).toBe(BTN_FREE | RIGHT | btnLook(LEFT) | btnTile(77) | BTN_NEXT | BTN_FIRE | BTN_SECOND);
    const aiming = BTN_FREE | btnLook(DOWN) | BTN_STEP | BTN_PREV | BTN_TAKE;
    expect(mergeInput(aiming, keys)).toBe(BTN_FREE | UP | btnElse(LEFT) | btnLook(DOWN) | BTN_STEP | BTN_PREV | BTN_TAKE | BTN_FIRE);
  });
});
