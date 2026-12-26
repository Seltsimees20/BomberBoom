import { describe, expect, it } from 'vitest';
import { OWN_SHOTS, addressesOf, soundOf } from '../src/audio/audio';
import { GUNSHOTS, gunshot } from '../src/audio/effects';
import type { SfxName } from '../src/audio/names';
import { DEFAULT_CONTROLS, allSlots, isOrder, keyAt, readControls, readSettings, rebind, settings } from '../src/app/settings';
import { DEFAULT_ORDER, INFINITE, WEAPON, WEAPONS } from '../src/game/constants';
import { GUNS } from '../src/game/plant';
import { BIG_MAPS } from '../src/game/sites';
import { BTN_FIRE, BTN_FREE, BTN_LOOK_AHEAD, BTN_NEXT, BTN_PACE, BTN_PREV, BTN_SECOND, BTN_STEP, BTN_TAKE, btnElse, btnLook, btnTile, btnWeapon, DX, DY } from '../src/game/types';
import { DEFAULT_PAD, PAD_ACTIONS } from '../src/input/gamepad';
import { Keyboard, keyName } from '../src/input/keyboard';
import { addressOf, isValidName } from '../src/net/mailbox';
import { MAPS } from '../src/game/maps';
import { HILL_MAPS, MODES } from '../src/game/modes';
import { DOWN, LEFT, RIGHT, UP } from './helpers';

const [p1, p2, , p4] = DEFAULT_CONTROLS.players;

/** One tick for the first of several players, without what is only for a crosshair. */
const first = (k: Keyboard, weapons?: string[][]) => k.sample(0, p1, 1, weapons) & ~BTN_STEP;

describe('keyboard', () => {
  it('the direction pressed last wins, and the older one comes back', () => {
    const k = new Keyboard();
    k.down('KeyW');
    expect(first(k)).toBe(UP);
    k.down('KeyD');
    expect(first(k)).toBe(RIGHT);
    k.up('KeyD');
    expect(first(k)).toBe(UP);
    k.up('KeyW');
    expect(first(k)).toBe(0);
  });

  it('counts a tap that was over before the game looked', () => {
    const k = new Keyboard();
    k.down('KeyA');
    k.up('KeyA');
    expect(first(k)).toBe(LEFT);
    expect(first(k)).toBe(0);
  });

  it('fires once per press, however long the key is held', () => {
    const k = new Keyboard();
    for (const code of ['Space', 'KeyE', 'KeyR']) k.down(code);
    expect(first(k)).toBe(BTN_FIRE | BTN_TAKE | BTN_NEXT);
    expect(first(k)).toBe(0);
    k.up('Space');
    k.down('Space');
    expect(first(k)).toBe(BTN_FIRE);
  });

  it('goes straight to a weapon, one change per tick, and fires with it', () => {
    const k = new Keyboard();
    const weapons = DEFAULT_CONTROLS.weapons.map((key) => [key]);
    for (const code of ['Digit3', 'Space', 'KeyR', 'Digit6']) k.down(code);
    expect(first(k, weapons)).toBe(BTN_FIRE | BTN_NEXT);
    expect(first(k, weapons)).toBe(btnWeapon(2));
    expect(first(k, weapons)).toBe(btnWeapon(5));
    expect(first(k, weapons)).toBe(0);
    k.tap('Digit1');
    expect(first(k)).toBe(0); // another player's turn: the press is not theirs
    expect(first(k, weapons)).toBe(btnWeapon(0));
    expect(btnWeapon(9) | BTN_FIRE | 7).toBeLessThan(256); // still fits in a byte
  });

  it('works for four players at once, number pad included', () => {
    const k = new Keyboard();
    for (const code of ['KeyS', 'ArrowUp', 'KeyJ', 'Numpad6', 'Numpad0', 'KeyY']) k.down(code);
    expect(DEFAULT_CONTROLS.players.map((keys, nth) => k.sample(nth, keys) & ~BTN_STEP)).toEqual([DOWN, UP, LEFT | BTN_PREV, RIGHT | BTN_FIRE]);
    expect(p4.up).toBe('Numpad8');
  });

  it('everybody has their own keys for secondary fire and for taking things, once per press', () => {
    const k = new Keyboard();
    const all = () => DEFAULT_CONTROLS.players.map((keys, nth) => k.sample(nth, keys) & ~BTN_STEP);
    for (const [btn, codes] of [[BTN_SECOND, ['KeyF', 'Slash', 'KeyH', 'NumpadDecimal']], [BTN_TAKE, ['KeyE', 'Quote', 'KeyN', 'NumpadAdd']]] as const) {
      codes.forEach((code, player) => {
        k.down(code);
        expect(all()).toEqual([0, 1, 2, 3].map((i) => (i === player ? btn : 0)));
        expect(all()).toEqual([0, 0, 0, 0]);
      });
    }
  });

  it('moves the crosshair of each player with the keys that they walk with: one tile at once, and on and on', () => {
    const k = new Keyboard();
    const steps = (ticks: number, speed?: number, nth = 0) =>
      Array.from({ length: ticks }, () => (k.sample(nth, DEFAULT_CONTROLS.players[nth], speed) & BTN_STEP ? 1 : 0)).join('');
    k.down('KeyD');
    expect(steps(16)).toBe('1000010000100001');
    k.down('KeyW'); // another way: at once
    expect(steps(6)).toBe('100001');
    k.up('KeyW');
    k.up('KeyD');
    expect(steps(3)).toBe('000');
    k.down('KeyD');
    k.up('KeyD'); // over before the game looked
    expect(steps(3)).toBe('100');
    // Everybody in their own time.
    k.down('KeyD');
    expect(steps(3)).toBe('100');
    k.down('ArrowLeft');
    expect([steps(6, 1, 1), steps(3)]).toEqual(['100001', '001']);
    // Faster, but the first step is still just one tile for whoever only taps. Slower.
    k.clear();
    k.down('KeyA');
    expect(steps(15, 3)).toBe('100001010110101');
    k.up('KeyA');
    k.down('KeyA');
    expect(steps(31, 0.5).split('').flatMap((n, tick) => (n === '1' ? [tick] : []))).toEqual([0, 10, 20, 30]);
  });

  describe('for someone alone at it', () => {
    const start = (speed = 1, isFriendly = false) => {
      const k = new Keyboard();
      const next = () => {
        const btn = k.sampleFreeLook(p1, p2, speed, DEFAULT_CONTROLS.weapons.map((key) => [key]), isFriendly);
        expect(btn & BTN_FREE).toBe(BTN_FREE); // every single time
        return btn & ~BTN_FREE;
      };
      return { k, next };
    };
    const looksAt = (btn: number) => (btn >> 8) & 7;

    it('holds the walk button with either of the two keys for it, on its own or with everything else', () => {
      const { k, next } = start();
      for (const key of [p1.pace, p2.pace]) {
        expect(key).toMatch(/^Shift/);
        k.down(key);
        expect([next(), next()]).toEqual([BTN_PACE, BTN_PACE]);
        k.down('KeyD');
        k.down('Space');
        expect([next(), next()]).toEqual([BTN_PACE | RIGHT | BTN_FIRE, BTN_PACE | RIGHT]);
        k.up(key);
        k.up('Space');
        expect(next()).toBe(RIGHT);
        k.up('KeyD');
        expect(next()).toBe(0);
      }
      // With several at the keyboard everybody has a key of their own for it.
      const shared = new Keyboard();
      shared.down(p2.pace);
      expect([shared.sample(0, p1), shared.sample(1, p2)]).toEqual([0, BTN_PACE]);
    });

    describe('keyboard friendly', () => {
      const LOOK = 7 << 8;
      const looks = (btn: number) => btn & LOOK;

      it('looks where you walk as long as the mouse lies still, and only then', () => {
        const { k, next } = start(1, true);
        k.down('KeyD');
        expect([next(), next()]).toEqual([RIGHT | BTN_LOOK_AHEAD, RIGHT | BTN_LOOK_AHEAD]); // from the first moment
        k.down('KeyW');
        expect(next()).toBe(UP | btnElse(RIGHT) | BTN_LOOK_AHEAD);
        k.point(LEFT, 77);
        const after = Array.from({ length: 30 }, next);
        expect(after[0]).toBe(UP | btnElse(RIGHT) | btnLook(LEFT) | btnTile(77));
        // About a third of a second after it has stopped.
        const until = after.findIndex((btn) => looks(btn) === BTN_LOOK_AHEAD);
        expect(until).toBe(18);
        expect(after.slice(0, until).every((btn) => looks(btn) === btnLook(LEFT))).toBe(true);
        expect(after.slice(until).every((btn) => btn === (UP | btnElse(RIGHT) | BTN_LOOK_AHEAD))).toBe(true);
        expect(k.followsMouse).toBe(false);
        // Whoever stands still goes on looking there.
        k.up('KeyD');
        k.up('KeyW');
        expect([next(), next()]).toEqual([0, 0]);
      });

      it('looks at the mouse while it moves or clicks, but not when the hand on it only trembles', () => {
        const { k, next } = start(1, true);
        k.down('KeyD');
        k.point(UP, 5);
        for (let n = 0; n < 100; n++) {
          if (n % 10 === 0) k.point(UP, 5);
          expect(looks(next())).toBe(btnLook(UP));
        }
        for (let n = 0; n < 40; n++) {
          k.point(UP, 5, true);
          expect(looks(next())).toBe(n < 18 - 10 ? btnLook(UP) : BTN_LOOK_AHEAD);
        }
        // Every click goes where the mouse is, and for a moment they look there.
        k.point(DOWN, 9);
        k.shoot(9);
        expect(next()).toBe(RIGHT | btnLook(DOWN) | btnTile(9) | BTN_FIRE);
        expect(looks(next())).toBe(btnLook(DOWN));
        for (let n = 0; n < 20; n++) next();
        expect(next()).toBe(RIGHT | BTN_LOOK_AHEAD);
      });

      it('leaves the look keys alone, and the mouse of somebody who stands still', () => {
        const { k, next } = start(1, true);
        k.down('KeyD');
        k.down('ArrowUp');
        expect([looks(next()), looks(next())]).toEqual([btnLook(UP), btnLook(UP)]);
        k.up('ArrowUp');
        expect(looks(next())).toBe(BTN_LOOK_AHEAD);
        k.up('KeyD');
        k.point(LEFT, 3);
        for (let n = 0; n < 60; n++) expect(next()).toBe(btnLook(LEFT) | btnTile(3));
        k.turn(DOWN); // they were dragged past it, for example
        expect(next()).toBe(btnLook(DOWN) | btnTile(3));
        k.down('KeyA');
        expect(next()).toBe(LEFT | BTN_LOOK_AHEAD);
      });

      it('is only for those who want it', () => {
        const { k, next } = start();
        k.down('KeyD');
        for (let n = 0; n < 40; n++) expect(next()).toBe(RIGHT);
        k.point(UP, 5);
        for (let n = 0; n < 40; n++) expect(next()).toBe(RIGHT | btnLook(UP) | btnTile(5));
      });
    });

    it('walks with WASD, looks with the arrows, and both sets of the other keys work', () => {
      const { k, next } = start();
      for (const code of ['KeyD', 'ArrowUp', 'Enter', 'KeyR']) k.down(code);
      expect(next()).toBe(RIGHT | btnLook(UP) | BTN_STEP | BTN_FIRE | BTN_NEXT);
      expect(next()).toBe(RIGHT | btnLook(UP));
      for (const code of ['Space', 'Comma', 'Digit3']) k.down(code);
      expect(next()).toBe(RIGHT | btnLook(UP) | BTN_FIRE | BTN_PREV);
      expect(next()).toBe(RIGHT | btnLook(UP) | btnWeapon(2));
      expect(RIGHT | btnElse(4) | btnLook(4) | BTN_STEP | BTN_FREE | btnWeapon(9) | BTN_FIRE).toBeLessThan(65536); // fits in two bytes
    });

    it('passes on a second key held at the same time, unless it is the opposite one', () => {
      const { k, next } = start();
      k.down('KeyD');
      k.down('KeyW');
      expect(next()).toBe(UP | btnElse(RIGHT));
      k.down('KeyS');
      expect(next()).toBe(DOWN | btnElse(RIGHT));
      k.up('KeyD');
      expect(next()).toBe(DOWN);
    });

    it('moves a crosshair one tile per tap, and on and on while the key is held', () => {
      const { k, next } = start();
      const steps = (ticks: number) => Array.from({ length: ticks }, () => (next() & BTN_STEP ? 1 : 0)).join('');
      k.down('ArrowRight');
      expect(steps(8)).toBe('10000000');
      k.up('ArrowRight');
      expect(steps(4)).toBe('0000');
      k.down('ArrowRight'); // again, quickly
      expect(steps(25)).toBe('1000000000001000100010001');
      k.down('ArrowUp'); // another way: at once
      expect(steps(3)).toBe('100');
      k.up('ArrowUp');
      k.up('ArrowRight');
      k.down('ArrowLeft');
      k.up('ArrowLeft'); // over before the game looked
      expect(steps(3)).toBe('100');
    });

    it('moves a crosshair both ways when two look keys are down, each in its own time', () => {
      const { k, next } = start();
      /** Where a crosshair gets to in some ticks, sideways and down. */
      const travel = (ticks: number) => {
        let [x, y] = [0, 0];
        for (let t = 0; t < ticks; t++) {
          const btn = next();
          for (const d of [btn & BTN_STEP ? looksAt(btn) : 0, (btn >>> 26) & 7]) {
            x += DX[d];
            y += DY[d];
          }
        }
        return [x, y];
      };
      for (const code of ['ArrowLeft', 'ArrowDown']) {
        k.down(code);
        k.up(code);
      }
      expect(travel(3)).toEqual([-1, 1]); // two taps in the same moment: neither gets lost
      k.down('ArrowLeft');
      expect(travel(4)).toEqual([-1, 0]);
      k.down('ArrowDown'); // the second one before the first is let go: one tile each
      expect(travel(3)).toEqual([0, 1]);
      k.up('ArrowLeft');
      k.up('ArrowDown');
      expect(travel(30)).toEqual([0, 0]);
      k.down('ArrowRight');
      k.down('ArrowUp');
      const [x, y] = travel(72);
      expect([x, y]).toEqual([16, -16]);
      k.down('ArrowLeft'); // the opposite of a key that is still down: the newer one counts
      expect(travel(1)[0]).toBe(-1);
    });

    it('moves a crosshair as fast as they like, and a tap is always one tile', () => {
      const tilesIn = (speed: number, ticks: number) => {
        const { k, next } = start(speed);
        k.down('ArrowRight');
        return Array.from({ length: ticks }, () => Number((next() & BTN_STEP) !== 0)).reduce((a, b) => a + b, 0);
      };
      for (const speed of [0.25, 0.5, 1, 1.5, 2, 3]) {
        expect(tilesIn(speed, 7), `a tap at ${speed}`).toBe(1);
        // After the first moment: 15 tiles per second is the usual speed.
        expect((tilesIn(speed, 300) - tilesIn(speed, 60)) / 4, `${speed}`).toBeCloseTo(15 * speed, -0.5);
      }
      expect([0.25, 1, 3].map((speed) => tilesIn(speed, 60))).toEqual([4, 13, 40]);
    });

    it('tells where the mouse is for as long as it is used to aim, and never loses a click', () => {
      const { k, next } = start();
      expect(k.followsMouse).toBe(false);
      k.point(0, 7);
      k.point(0, 8);
      expect([next(), next(), next()]).toEqual([btnTile(8), btnTile(8), btnTile(8)]);
      k.point(LEFT, 9);
      k.shoot(9);
      k.point(LEFT, 10); // already moving on
      expect(next()).toBe(btnTile(9) | btnLook(LEFT) | BTN_FIRE);
      expect(next()).toBe(btnTile(10) | btnLook(LEFT));
      k.point(UP, null); // beside the board
      expect(next()).toBe(btnLook(UP));
      k.shoot(null);
      expect(next()).toBe(btnLook(UP) | BTN_FIRE);
      expect(k.followsMouse).toBe(true);
      k.shoot(3);
      k.clear();
      expect([next(), k.followsMouse]).toEqual([0, false]);
      k.shoot(3); // a finger
      expect([next(), next(), k.followsMouse]).toEqual([btnTile(3) | BTN_FIRE, 0, false]);
    });

    it('looks towards the mouse for as long as the look keys are not used', () => {
      const { k, next } = start();
      k.turn(UP);
      expect(next()).toBe(0); // nobody has touched the mouse yet
      k.point(LEFT, null);
      k.down('KeyD');
      expect(next()).toBe(RIGHT | btnLook(LEFT));
      k.turn(UP); // walked past it
      k.turn(0); // right on top of it: no change
      expect(Array.from({ length: 1000 }, next).every((btn) => btn === (RIGHT | btnLook(UP)))).toBe(true);
      k.clear(); // the window lost focus
      expect(next()).toBe(0);
    });

    it('whatever was used last counts, the look keys or the mouse', () => {
      const { k, next } = start();
      k.point(LEFT, 5);
      expect(next()).toBe(btnLook(LEFT) | btnTile(5));
      k.down('ArrowUp');
      expect(next()).toBe(btnLook(UP) | BTN_STEP);
      k.up('ArrowUp');
      k.turn(LEFT); // a mouse that lies still does not count
      expect([next(), k.followsMouse]).toEqual([0, false]);
      k.point(LEFT, 6);
      expect(next()).toBe(btnLook(LEFT) | btnTile(6));
    });

    it('secondary fire: both keys, or a right click, which does not count after a pause', () => {
      const { k, next } = start();
      for (const code of ['KeyF', 'Slash']) {
        k.down(code);
        expect([next(), next()]).toEqual([BTN_SECOND, 0]);
      }
      k.point(UP, 7);
      k.shootSecond();
      expect(next()).toBe(btnLook(UP) | btnTile(7) | BTN_SECOND);
      expect(next()).toBe(btnLook(UP) | btnTile(7));
      k.shootSecond();
      k.flush();
      expect(next()).toBe(btnLook(UP) | btnTile(7));
    });

    it('walking keys never say where to look', () => {
      const { k, next } = start();
      for (const code of ['KeyW', 'KeyA', 'KeyS', 'KeyD']) {
        k.down(code);
        expect(looksAt(next())).toBe(0);
      }
      k.down('ArrowLeft');
      expect(looksAt(next())).toBe(LEFT);
      k.up('ArrowLeft');
      k.down('ArrowRight');
      k.up('ArrowRight'); // over before the game looked
      expect([looksAt(next()), looksAt(next())]).toEqual([RIGHT, 0]);
    });
  });

  it('names keys in plain words', () => {
    expect(['KeyW', 'Digit1', 'ArrowUp', 'Numpad8', 'Space', 'Comma'].map(keyName)).toEqual(['W', '1', 'Up', 'Num 8', 'Space', ',']);
  });
});

describe('keyboard in bomb plant mode', () => {
  const both = [p1, p2];
  const EVERY = Math.PI / 4;

  it('moves in eight directions, and aims in eight with the arrow keys', () => {
    const k = new Keyboard();
    const now = () => k.sampleSoldier(both, [], true);
    expect(now()).toMatchObject({ move: null, look: null, fire: false, use: false, second: false, pace: false, change: 0 });
    for (const [codes, n] of [[['KeyD'], 0], [['KeyD', 'KeyS'], 1], [['KeyS'], 2], [['KeyS', 'KeyA'], 3], [['KeyA'], 4], [['KeyA', 'KeyW'], -3], [['KeyW'], -2], [['KeyW', 'KeyD'], -1]] as const) {
      codes.forEach((code) => k.down(code));
      expect(now().move, codes.join()).toBeCloseTo(n * EVERY);
      codes.forEach((code) => k.up(code));
    }
    k.down('KeyA');
    k.down('KeyD'); // both at once: nowhere
    expect(now().move).toBe(null);
    k.clear();
    k.down('ArrowUp');
    k.down('ArrowLeft');
    expect(now()).toMatchObject({ move: null, look: expect.closeTo(-3 * EVERY) });
  });

  it('holds fire and the interact key for as long as they are down, also a press that was over at once', () => {
    const k = new Keyboard();
    const now = () => k.sampleSoldier(both, [], true);
    for (const code of ['Space', 'KeyE', 'ShiftLeft', 'KeyF']) k.down(code);
    expect(now()).toMatchObject({ fire: true, use: true, pace: true, second: true });
    expect(now()).toMatchObject({ fire: true, use: true, pace: true, second: false }); // satchels go off once per press
    for (const code of ['Space', 'KeyE', 'ShiftLeft', 'KeyF']) k.up(code);
    expect(now()).toMatchObject({ fire: false, use: false, pace: false });
    k.tap('Enter');
    k.tap('KeyE');
    expect(now()).toMatchObject({ fire: true, use: true });
    expect(now()).toMatchObject({ fire: false, use: false });
  });

  it('the mouse button fires until it is let go, but only for whoever has the mouse', () => {
    const k = new Keyboard();
    k.shoot(null);
    expect([1, 2, 3].map(() => k.sampleSoldier(both, [], true).fire)).toEqual([true, true, true]);
    k.stopShooting();
    expect(k.sampleSoldier(both, [], true).fire).toBe(false);
    k.shoot(null);
    k.stopShooting(); // faster than a tick
    expect([1, 2].map(() => k.sampleSoldier(both, [], true).fire)).toEqual([true, false]);
    k.shoot(null);
    expect(k.sampleSoldier([p2], [], false).fire).toBe(false);
    k.clear(); // the window has lost the focus
    expect(k.sampleSoldier(both, [], true).fire).toBe(false);
  });

  it('several at one keyboard each have their own keys', () => {
    const k = new Keyboard();
    for (const code of ['KeyW', 'ArrowRight', 'ArrowDown', 'Enter', 'Quote', 'Digit4']) k.down(code);
    const weapons = DEFAULT_CONTROLS.weapons.map((key) => [key]);
    expect(k.sampleSoldier([p1], weapons, false)).toMatchObject({ move: expect.closeTo(-2 * EVERY), look: null, fire: false, use: false, change: 6 });
    expect(k.sampleSoldier([p2], [], false)).toMatchObject({ move: expect.closeTo(EVERY), look: null, fire: true, use: true, change: 0 });
  });
});

describe('settings', () => {
  it('swaps two actions instead of giving both the same key', () => {
    rebind({ player: 0, action: 'action' }, 'Enter');
    const { controls } = settings.get();
    expect(keyAt(controls, { player: 0, action: 'action' })).toBe('Enter');
    expect(keyAt(controls, { player: 1, action: 'action' })).toBe('Space');
  });

  it('can change weapon keys, also to and from other actions', () => {
    rebind({ weapon: 0 }, 'KeyG');
    rebind({ weapon: 1 }, 'KeyP');
    const { controls } = settings.get();
    expect(keyAt(controls, { weapon: 0 })).toBe('KeyG');
    expect(keyAt(controls, { weapon: 1 })).toBe('KeyP');
    expect(controls.pause).toBe('Digit2');
  });

  it('gives every action its own key from the start', () => {
    const codes = allSlots(DEFAULT_CONTROLS).map((slot) => keyAt(DEFAULT_CONTROLS, slot)).filter(Boolean);
    expect(new Set(codes).size).toBe(codes.length);
    // Except for the 11th weapon and the two after it: there are only ten number keys.
    expect(DEFAULT_CONTROLS.weapons.slice(-4)).toEqual(['Digit0', '', '', '']);
    expect(DEFAULT_CONTROLS.weapons).toHaveLength(WEAPONS.length);
  });

  it('moves pause and sound off the number keys in settings saved by the first version', () => {
    const { players } = DEFAULT_CONTROLS;
    const old = { players, pause: 'Digit1', mute: 'Digit2' };
    expect(readControls(old)).toEqual(DEFAULT_CONTROLS);
    // Keys someone chose themselves stay, and win over the new weapon keys.
    const own = [{ ...players[0], action: 'Digit5' }, ...players.slice(1)];
    const read = readControls({ players: own, pause: 'KeyX', mute: 'Digit2' });
    expect([read.players[0].action, read.pause, read.mute]).toEqual(['Digit5', 'KeyX', 'KeyM']);
    expect(read.weapons).toEqual(['Digit1', 'Digit2', 'Digit3', 'Digit4', '', 'Digit6', 'Digit7', 'Digit8', 'Digit9', 'Digit0', '', '', '']);
    expect(readControls({ pause: 5 } as never)).toEqual(DEFAULT_CONTROLS);
  });

  it('gives the 7th weapon and the ones after it their keys in settings from when there were only six, but never takes one away', () => {
    const six = DEFAULT_CONTROLS.weapons.slice(0, 6);
    expect(readControls({ ...DEFAULT_CONTROLS, weapons: six })).toEqual(DEFAULT_CONTROLS);
    // Their own keys stay, and so does an 8 that already does something else.
    const own = [...six.slice(0, 5), 'KeyT'];
    const read = readControls({ ...DEFAULT_CONTROLS, weapons: own, mute: 'Digit8' });
    expect([read.weapons, read.mute]).toEqual([[...own, 'Digit7', '', 'Digit9', 'Digit0', '', '', ''], 'Digit8']);
    // Somebody who uses 7 for the first weapon keeps it there.
    const seven = readControls({ ...DEFAULT_CONTROLS, weapons: ['Digit7', ...six.slice(1)] });
    expect(seven.weapons).toEqual(['Digit7', ...six.slice(1), '', 'Digit8', 'Digit9', 'Digit0', '', '', '']);
  });

  it('gives secondary fire a key in settings from before there was any, but never takes one away', () => {
    const { players, weapons: ten, pause, mute } = DEFAULT_CONTROLS;
    const before = players.map(({ second, ...keys }) => keys);
    // As version 5 saved it: no secondary fire, and ten weapon keys.
    expect(readControls({ players: before, weapons: ten, pause, mute } as never)).toEqual(DEFAULT_CONTROLS);
    // F already does something else, and H is a weapon key.
    const own = [{ ...before[0], action: 'KeyF' }, ...before.slice(1)];
    const read = readControls({ players: own, weapons: ['KeyH', ...ten.slice(1)], pause, mute } as never);
    expect(read.players.map((keys) => keys.second)).toEqual(['', 'Slash', '', 'NumpadDecimal']);
    expect([read.players[0].action, read.weapons[0]]).toEqual(['KeyF', 'KeyH']);
    // The same goes for the buy menu.
    expect(read.buy).toBe('KeyB');
    expect(readControls({ players: before, weapons: ten, pause: 'KeyB', mute } as never)).toMatchObject({ buy: '', pause: 'KeyB' });
    // Somebody who wants no key for it keeps it that way.
    const none = [{ ...players[0], second: '' }, ...players.slice(1)];
    expect(readControls({ ...DEFAULT_CONTROLS, players: none }).players[0].second).toBe('');
  });

  it('only accepts orders of weapons that exist, each of them once', () => {
    for (const good of [DEFAULT_ORDER, [5, 4, 3, 2, 1, 0], [12, 1, 11, 3, 10, 0], [7]]) expect(isOrder(good)).toBe(true);
    const wrong = [null, 5, 'x', [], [0, 0, 1, 2, 3, 4], [0, 1, 2, 3, 4, 13], [0, 1, 2, 3, 4, '5'], [0, 1, 2, 3, 4, 5.5], [0, 1, 2, 3, 4, -1], [...DEFAULT_ORDER, 0]];
    for (const bad of wrong) expect(isOrder(bad), JSON.stringify(bad)).toBe(false);
  });

  it('gives E to taking things, which used to be the next weapon, and R to the next weapon', () => {
    const { players } = DEFAULT_CONTROLS;
    expect([players[0].take, players[0].nextWeapon]).toEqual(['KeyE', 'KeyR']);
    // As version 6 saved it: with secondary fire, and six weapon keys.
    const before = players.map(({ take, ...keys }, i) => ({ ...keys, nextWeapon: i === 0 ? 'KeyE' : keys.nextWeapon }));
    const six = DEFAULT_CONTROLS.weapons.slice(0, 6);
    expect(readControls({ ...DEFAULT_CONTROLS, players: before, weapons: six } as never)).toEqual(DEFAULT_CONTROLS);
    // Whoever had changed those keys keeps them.
    const own = [{ ...before[0], nextWeapon: 'KeyX' }, { ...before[1], action: 'Quote' }, ...before.slice(2)];
    const read = readControls({ ...DEFAULT_CONTROLS, players: own } as never).players;
    expect(read.map((keys) => [keys.take, keys.nextWeapon])).toEqual([['KeyE', 'KeyX'], ['', 'Period'], ['KeyN', 'KeyO'], ['NumpadAdd', 'Numpad9']]);
    // R for a weapon stays what it is too, and then the next weapon has to do without a key.
    const withR = readControls({ ...DEFAULT_CONTROLS, players: before, weapons: [...six.slice(0, 5), 'KeyR'] } as never);
    expect([withR.players[0].take, withR.players[0].nextWeapon, withR.weapons[5]]).toEqual(['KeyE', '', 'KeyR']);
    // E for something else than the next weapon stays what it is.
    const [first] = readControls({ ...DEFAULT_CONTROLS, players: [{ ...before[0], action: 'KeyE', nextWeapon: 'Space' }, ...before.slice(1)] } as never).players;
    expect([first.action, first.take, first.nextWeapon]).toEqual(['KeyE', '', 'Space']);
    // And once E takes things, giving it back to the next weapon is up to them.
    const later = [{ ...players[0], take: 'KeyR', nextWeapon: 'KeyE' }, ...players.slice(1)];
    expect(readControls({ ...DEFAULT_CONTROLS, players: later }).players[0]).toEqual(later[0]);
  });

  it('gives V to talking, unless it does something else already', () => {
    const { talk, ...before } = DEFAULT_CONTROLS;
    expect(talk).toBe('KeyV');
    expect(readControls(before)).toEqual(DEFAULT_CONTROLS);
    expect(readControls({ ...before, weapons: ['KeyV', ...before.weapons.slice(1)] })).toMatchObject({ talk: '', weapons: ['KeyV', ...before.weapons.slice(1)] });
    expect(readControls({ ...DEFAULT_CONTROLS, talk: 'KeyT' }).talk).toBe('KeyT');
    expect(readControls({ ...DEFAULT_CONTROLS, talk: '' }).talk).toBe(''); // somebody wants no key for it
    // Voices are loud enough at first, and everybody in a room hears everybody.
    expect(readSettings({})).toMatchObject({ voices: 0.8, voice: 'all' });
    expect(readSettings({ voices: 0.3, voice: 'team' })).toMatchObject({ voices: 0.3, voice: 'team' });
    expect(readSettings({ voices: 7, voice: 'nobody' } as never)).toMatchObject({ voices: 0.8, voice: 'all' });
  });

  it('understands what earlier versions have saved', () => {
    const fresh = readSettings({});
    expect(fresh.orders).toEqual(Array(4).fill(DEFAULT_ORDER));
    expect(DEFAULT_ORDER.slice(0, 6)).toEqual([0, 1, 2, 11, 8, 5]);
    expect(fresh.modes).toEqual([null, null, null, null, null]);
    expect([fresh.limited, fresh.slots]).toEqual([true, 6]);

    // One order of ten weapons for everybody at the keyboard, and one drop chance.
    const first = readSettings({ order: [9, 8, 7, 6, 5, 4, 3, 2, 1, 0], drops: 45, name: 'Martin' } as never);
    expect(first.orders).toEqual(Array(4).fill([0, 9, 8, 7, 6, 5, 4, 3, 2, 1, 11, 10, 12])); // the bomb always comes first
    expect(first.modes[0]).toEqual({ ...MODES[0].rules, drops: 45 });
    expect(first.name).toBe('Martin');
    // Never changed: then the new choice is better than the first six of the old one.
    expect(readSettings({ order: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] } as never).orders).toEqual(fresh.orders);

    // Modes from when there were ten weapons, and the blast size.
    const old = { start: [3, 60, 2, 5, 1, 1, 1, 0, 999, 2, 4], drops: 35 };
    const second = readSettings({ mode: 3, modes: [null, null, null, old, { start: [1], drops: 5 }] } as never);
    expect(second.mode).toBe(3);
    const { weights, speed, pace } = MODES[3].rules;
    expect(second.modes).toEqual([null, null, null, { start: [3, 60, 2, 5, 1, 1, 1, 0, 999, 2, 1, 2, 2, 4], drops: 35, weights, speed, pace }, null]);

    // And from now on: everything comes back as it was.
    const own = readSettings({ loadouts: [[5, 4, 3, 2, 1, 0], [10, 1], 'x', [1, 1]], modes: second.modes, limited: false, slots: 9 } as never);
    const with5 = [0, 5, 4, 3, 2, 1, 11, 8, 7, 9, 10, 12, 6];
    expect(own.orders).toEqual([with5, [0, 10, 1, 2, 11, 8, 5, 7, 9, 3, 4, 12, 6], DEFAULT_ORDER, DEFAULT_ORDER]);
    for (const order of own.orders) expect(new Set(order).size).toBe(WEAPONS.length);
    expect([own.limited, own.slots]).toEqual([false, 9]);
    expect(readSettings(JSON.parse(JSON.stringify(own)))).toEqual(own);
    for (const slots of [0, 13, 2.5, '6', null]) expect(readSettings({ slots } as never).slots).toBe(6);
    // Random maps came with version 11: at first off, and with all of them.
    expect([fresh.random, fresh.pool]).toEqual([false, MAPS.map((_, map) => map)]);
    expect(readSettings({ random: true, pool: [4, 0, 13] } as never)).toMatchObject({ random: true, pool: [4, 0, 13, ...HILL_MAPS] });
    expect(readSettings({ pool: [] } as never).pool).toEqual(HILL_MAPS);
    for (const pool of [null, 'x', [1, 1], [20], [-1], [0.5], ['0']]) expect(readSettings({ random: 'yes', pool } as never)).toMatchObject({ random: false, pool: fresh.pool });
    // King of the hill came with version 18, and so did its maps. Whoever selects some of them keeps those.
    expect(readSettings({ random: true, pool: [4, 14, 16] } as never).pool).toEqual([4, 14, 16]);
    expect(fresh.hill).toEqual({ goal: 60, back: 5, isSecret: false });
    expect(readSettings({ game: 'hill', hill: { goal: 90, back: 0, isSecret: true } } as never)).toMatchObject({ game: 'hill', hill: { goal: 90, back: 0, isSecret: true } });
    for (const hill of [null, 'x', { goal: 5, back: -1, isSecret: 1 }, { goal: 301, back: 31 }, { goal: '60', back: null }]) expect(readSettings({ hill } as never).hill).toEqual(fresh.hill);
    // The aiming speed came with version 10, and in version 12 every player got a controller of their own.
    expect([fresh.keyAim, fresh.friendly]).toEqual([1, false]);
    expect(fresh.pads).toEqual(Array(4).fill({ device: null, maps: {}, aim: 1 }));
    expect(readSettings({ keyAim: 2.5, friendly: true } as never)).toMatchObject({ keyAim: 2.5, friendly: true });
    for (const wrong of [0, 0.2, 3.1, NaN, '2', null]) {
      const read = readSettings({ keyAim: wrong, padAim: wrong, friendly: wrong } as never);
      expect([read.keyAim, read.friendly, read.pads.map((pad) => pad.aim)]).toEqual([1, false, [1, 1, 1, 1]]);
    }
  });

  it('find the sound files in src/audio by their name, also here, where there is no browser', () => {
    expect(typeof location).toBe('undefined');
    expect(addressesOf({})).toEqual({});
    const online = 'https://bomberboom.pages.dev/assets/defused-B3xQ.mp3';
    const found = addressesOf({ './Planted.WAV': '/src/audio/Planted.WAV', './defused.mp3': online, './planting.ogg': 'data:audio/ogg;base64,T2dnUw==' });
    expect(found).toEqual({ planted: expect.stringMatching(/^file:.*Planted\.WAV$/), defused: online, planting: 'data:audio/ogg;base64,T2dnUw==' });
    expect(addressesOf({ './Sniper.mp3': online })).toEqual({ sniper: online });
  });

  it('remember bomb plant mode, and put right whatever makes no sense', () => {
    const plant = { map: 1, target: 5, speed: 1.2, pace: 2, friendlyFire: true };
    expect(readSettings({ isPlant: true, plant } as never)).toMatchObject({ game: 'plant', plant }); // that is how version 13 saved it
    for (const game of ['last', 'wipeout', 'plant']) expect(readSettings({ game } as never).game).toBe(game);
    const usual = { map: 0, target: 13, speed: 0.8, pace: 0.7, friendlyFire: false };
    for (const wrong of [undefined, null, 'x', {}, { map: BIG_MAPS.length, target: 4, speed: 0, pace: 99, friendlyFire: 'yes' }, { map: -1, target: '5', speed: '1', pace: null }]) {
      expect(readSettings({ isPlant: 'yes', plant: wrong } as never)).toMatchObject({ game: 'last', plant: usual });
    }
    for (const game of [undefined, null, 1, 'other']) expect(readSettings({ game } as never).game).toBe('last');
    expect([0, 2, 3, -1, 1.5, '2'].map((bot) => readSettings({ bot } as never).bot)).toEqual([0, 2, 1, 1, 1, 1]);
  });

  it('gives everybody the controller buttons that they shared in versions 10 and 11', () => {
    const { pace: _, ...before } = DEFAULT_PAD.buttons;
    const own = { walk: [2, 3], aim: [0, 1], buttons: { ...before, fire: [5], nextWeapon: [7] } };
    const taken = { ...own, buttons: { ...own.buttons, buy: [10] } };
    const read = readSettings({ padAim: 1.5, pads: { standard: own, 'USB Joystick': taken, broken: { walk: [1] } } } as never);
    expect(read.pads).toHaveLength(4);
    for (const { device, maps, aim } of read.pads) {
      expect([device, aim]).toEqual([null, 1.5]);
      expect(Object.keys(maps)).toEqual(['standard', 'USB Joystick']);
      // There was no walk button. It gets its usual one, unless that does something else.
      expect(maps.standard).toEqual({ ...own, buttons: { ...own.buttons, pace: [10] } });
      expect(maps['USB Joystick'].buttons.pace).toEqual([]);
      expect(Object.keys(maps.standard.buttons).sort()).toEqual([...PAD_ACTIONS].sort());
    }
    // From now on everybody has their own, and what is damaged goes back to how it comes.
    const device = { id: 'Xbox', isStandard: true, nth: 1 };
    const pads = [{ device, maps: { standard: DEFAULT_PAD }, aim: 2 }, { device: 'keyboard', maps: {}, aim: 0.5 }, { device: { id: 5 }, aim: 9 }];
    const next = readSettings({ pads } as never);
    expect(next.pads).toEqual([pads[0], pads[1], { device: null, maps: {}, aim: 1 }, { device: null, maps: {}, aim: 1 }]);
    expect(readSettings(JSON.parse(JSON.stringify(next)))).toEqual(next);
  });

  it('gives back the airstrike that nobody could choose in versions 10 and 11', () => {
    const { start, drops } = MODES[0].rules;
    const without = (n: number) => ({ start: start.with(WEAPON.airstrike, 0).with(WEAPON.gun, n), drops });
    const orders = [[0, 6, 1, 2, 11, 8, 5, 7, 9, 3, 4, 10, 12], DEFAULT_ORDER, DEFAULT_ORDER, DEFAULT_ORDER];
    const old = { orders, modes: [without(50), without(1), without(2), without(3), null] };
    const read = readSettings({ ...old, pads: {}, padAim: 1 } as never);
    expect(read.modes.map((rules) => rules?.start[WEAPON.airstrike])).toEqual([1, INFINITE, 0, 1, undefined]);
    expect(read.modes.map((rules) => rules?.start[WEAPON.gun])).toEqual([50, 1, 2, 3, undefined]);
    // The loadout stays as it was, and the airstrike is there to be chosen.
    expect(read.orders[0]).toEqual([0, 1, 2, 11, 8, 5, 7, 9, 3, 4, 10, 12, 6]);
    // Before that, and since then, it is what they have chosen.
    const chosen = { ...old, modes: [without(50), null, null, null, null] };
    for (const saved of [chosen, { ...chosen, pads: read.pads }]) {
      const same = readSettings(saved as never);
      expect([same.modes[0]!.start[WEAPON.airstrike], same.orders[0]]).toEqual([0, orders[0]]);
    }
  });

  it('gets a walk button for everybody at the keyboard, unless that key is taken', () => {
    const before = DEFAULT_CONTROLS.players.map(({ pace: _, ...keys }) => keys);
    expect(readControls({ ...DEFAULT_CONTROLS, players: before } as never)).toEqual(DEFAULT_CONTROLS);
    const [first, ...others] = before;
    const read = readControls({ ...DEFAULT_CONTROLS, players: [{ ...first, action: 'ShiftLeft' }, ...others] } as never);
    expect([read.players[0].action, read.players[0].pace, read.players[1].pace]).toEqual(['ShiftLeft', '', 'ShiftRight']);
    expect(DEFAULT_CONTROLS.players.map((keys) => keyName(keys.pace))).toEqual(['L Shift', 'R Shift', ';', 'Num Enter']);
  });
});

describe('usernames', () => {
  it('accepts sensible names in any language', () => {
    for (const name of ['Martin', 'Jüri', 'Õnne-Mall', 'x_X.7', 'Влад', '123']) expect(isValidName(name), name).toBe(true);
    for (const name of ['ab', 'thirteenchars', 'a b c', '-abc', 'abc-', '<b>hi</b>', '']) expect(isValidName(name), name).toBe(false);
  });

  it('ignores upper and lower case, and gives a plain address the matchmaker accepts', () => {
    expect(addressOf('MARTIN')).toBe(addressOf('martin'));
    expect(addressOf('Jüri')).toMatch(/^[A-Za-z0-9]+(?:[ _-][A-Za-z0-9]+)*$/);
    expect(addressOf('Jüri')).not.toBe(addressOf('Juri'));
  });
});

describe('the sounds of the guns', () => {
  const RATE = 24_000;
  const takesOf = (name: SfxName) => Array.from({ length: GUNSHOTS[name]!.takes }, (_, take) => gunshot(GUNSHOTS[name]!, take, RATE));
  const loudestOf = (samples: Float32Array) => samples.reduce((most, v) => Math.max(most, Math.abs(v)), 0);
  /** After so many seconds it is never again louder than a part of its loudest moment. */
  const lasts = (samples: Float32Array, part: number) => {
    const least = part * loudestOf(samples);
    return samples.findLastIndex((v) => Math.abs(v) > least) / RATE;
  };
  const names = Object.keys(GUNSHOTS) as SfxName[];

  it('there is one for every gun, and somebody can have a file of their own for each', () => {
    const fired = [...Object.values(GUNS).map((gun) => gun!.sound), 'shootRocket'];
    expect([...new Set(fired)].sort()).toEqual([...names].sort());
    expect(OWN_SHOTS.map(soundOf).sort()).toEqual([...names].sort());
  });

  it.each(names)('%s begins at once, ends in silence and is as loud as it should be', (name) => {
    const gun = GUNSHOTS[name]!;
    for (const [left, right] of takesOf(name)) {
      expect([left.length, right.length]).toEqual(Array(2).fill(Math.round(gun.length * RATE)));
      expect([...left, ...right].every(Number.isFinite)).toBe(true);
      expect(Math.max(loudestOf(left), loudestOf(right))).toBeCloseTo(gun.volume, 3);
      for (const side of [left, right]) {
        const loud = loudestOf(side);
        expect(side.findIndex((v) => Math.abs(v) > 0.3 * loud) / RATE).toBeLessThan(0.004);
        expect(loudestOf(side.slice(-RATE / 200))).toBeLessThan(0.01 * loud);
      }
    }
  });

  it('begins with the sharpest moment and falls from there, only the rocket takes longer', () => {
    const level = (samples: Float32Array, from: number, to: number) => {
      const part = samples.slice(from * RATE, to * RATE);
      return 10 * Math.log10(part.reduce((sum, v) => sum + v * v, 0) / part.length);
    };
    for (const name of names) {
      if (name === 'shootRocket') continue;
      const [[left]] = takesOf(name);
      const start = level(left, 0, 0.01);
      expect(level(left, 0.02, 0.04), name).toBeLessThan(start - 1.5);
      expect(level(left, 0.06, 0.1), name).toBeLessThan(start - 5);
    }
  });

  it('no two shots are the same, but they are the same on every computer', () => {
    for (const name of names) {
      const gun = GUNSHOTS[name]!;
      const [one, other] = takesOf(name);
      expect(gun.takes).toBeGreaterThan(1);
      expect(one[0].some((v, i) => Math.abs(v - other[0][i]) > 0.1 * gun.volume)).toBe(true);
      expect(gunshot(gun, 0, RATE)).toEqual(one);
    }
  });

  it('the sniper rifle rolls on for much longer than the pistol, and the submachine gun is the shortest', () => {
    const [sniper, pistol, smg] = (['shootSniper', 'shootGun', 'shootSmg'] as const).map((name) => lasts(takesOf(name)[0][0], 0.03));
    expect(sniper).toBeGreaterThan(1.5 * pistol);
    expect(smg).toBeLessThan(pistol);
  });
});
