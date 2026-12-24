import { describe, expect, it } from 'vitest';
import { DEFAULT_CONTROLS, allSlots, isOrder, keyAt, readControls, rebind, settings } from '../src/app/settings';
import { BTN_FIRE, BTN_NEXT, BTN_PREV, BTN_STEP, btnElse, btnLook, btnTile, btnWeapon } from '../src/game/types';
import { Keyboard, keyName } from '../src/input/keyboard';
import { addressOf, isValidName } from '../src/net/mailbox';
import { DOWN, LEFT, RIGHT, UP } from './helpers';

const [p1, p2, , p4] = DEFAULT_CONTROLS.players;

describe('keyboard', () => {
  it('the direction pressed last wins, and the older one comes back', () => {
    const k = new Keyboard();
    k.down('KeyW');
    expect(k.sample([p1])).toBe(UP);
    k.down('KeyD');
    expect(k.sample([p1])).toBe(RIGHT);
    k.up('KeyD');
    expect(k.sample([p1])).toBe(UP);
    k.up('KeyW');
    expect(k.sample([p1])).toBe(0);
  });

  it('counts a tap that was over before the game looked', () => {
    const k = new Keyboard();
    k.down('KeyA');
    k.up('KeyA');
    expect(k.sample([p1])).toBe(LEFT);
    expect(k.sample([p1])).toBe(0);
  });

  it('fires once per press, however long the key is held', () => {
    const k = new Keyboard();
    k.down('Space');
    k.down('KeyE');
    expect(k.sample([p1])).toBe(BTN_FIRE | BTN_NEXT);
    expect(k.sample([p1])).toBe(0);
    k.up('Space');
    k.down('Space');
    expect(k.sample([p1])).toBe(BTN_FIRE);
  });

  it('goes straight to a weapon, one change per tick, and fires with it', () => {
    const k = new Keyboard();
    const weapons = DEFAULT_CONTROLS.weapons.map((key) => [key]);
    for (const code of ['Digit3', 'Space', 'KeyE', 'Digit0']) k.down(code);
    expect(k.sample([p1], weapons)).toBe(BTN_FIRE | BTN_NEXT);
    expect(k.sample([p1], weapons)).toBe(btnWeapon(2));
    expect(k.sample([p1], weapons)).toBe(btnWeapon(9));
    expect(k.sample([p1], weapons)).toBe(0);
    k.tap('Digit1');
    expect(k.sample([p1])).toBe(0); // another player's turn: the press is not theirs
    expect(k.sample([p1], weapons)).toBe(btnWeapon(0));
    expect(btnWeapon(9) | BTN_FIRE | 7).toBeLessThan(256); // still fits in a byte
  });

  it('works for four players at once, number pad included', () => {
    const k = new Keyboard();
    for (const code of ['KeyS', 'ArrowUp', 'KeyJ', 'Numpad6', 'Numpad0', 'KeyY']) k.down(code);
    expect(DEFAULT_CONTROLS.players.map((keys) => k.sample([keys]))).toEqual([DOWN, UP, LEFT | BTN_PREV, RIGHT | BTN_FIRE]);
    expect(p4.up).toBe('Numpad8');
  });

  describe('for someone alone at it', () => {
    const start = () => {
      const k = new Keyboard();
      return { k, next: () => k.sampleFreeLook(p1, p2, DEFAULT_CONTROLS.weapons.map((key) => [key])) };
    };
    const looksAt = (btn: number) => (btn >> 8) & 7;

    it('walks with WASD, looks with the arrows, and both sets of the other keys work', () => {
      const { k, next } = start();
      for (const code of ['KeyD', 'ArrowUp', 'Enter', 'KeyE']) k.down(code);
      expect(next()).toBe(RIGHT | btnLook(UP) | BTN_STEP | BTN_FIRE | BTN_NEXT);
      expect(next()).toBe(RIGHT | btnLook(UP));
      for (const code of ['Space', 'Comma', 'Digit3']) k.down(code);
      expect(next()).toBe(RIGHT | btnLook(UP) | BTN_FIRE | BTN_PREV);
      expect(next()).toBe(RIGHT | btnLook(UP) | btnWeapon(2));
      expect(RIGHT | btnElse(4) | btnLook(4) | BTN_STEP | btnWeapon(9) | BTN_FIRE).toBeLessThan(65536); // fits in two bytes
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

    it('passes on where the mouse is once, and never loses a click', () => {
      const { k, next } = start();
      k.point(0, 7, false);
      k.point(0, 8, false);
      expect(next()).toBe(btnTile(8));
      expect(next()).toBe(0);
      k.point(0, 9, true);
      k.point(0, 10, false); // already moving on
      expect(next()).toBe(btnTile(9) | BTN_FIRE);
      k.point(0, null, true); // a weapon without a crosshair
      expect(next()).toBe(BTN_FIRE);
      k.point(0, 10, true);
      k.clear();
      expect(next()).toBe(0);
    });

    it('looks towards the mouse, also while walking, until it has been still for a while', () => {
      const { k, next } = start();
      k.point(LEFT, null, false);
      k.down('KeyD');
      expect(next()).toBe(RIGHT | btnLook(LEFT));
      k.turn(UP); // walked past it
      expect(next()).toBe(RIGHT | btnLook(UP));
      const ticks = Array.from({ length: 300 }, () => looksAt(next())).filter((dir) => dir === UP).length;
      expect(ticks).toBe(148);
      k.point(DOWN, null, true);
      expect(next()).toBe(RIGHT | btnLook(DOWN) | BTN_FIRE);
    });

    it('whatever was used last counts, the look keys or the mouse', () => {
      const { k, next } = start();
      k.point(LEFT, null, false);
      expect(looksAt(next())).toBe(LEFT);
      k.down('ArrowUp');
      expect(looksAt(next())).toBe(UP);
      k.turn(LEFT); // lying still does not count
      k.up('ArrowUp');
      expect(looksAt(next())).toBe(UP);
      k.point(LEFT, null, false);
      expect(looksAt(next())).toBe(LEFT);
    });

    it('keeps looking for a moment after a tap, until you walk another way', () => {
      const { k, next } = start();
      k.down('KeyD');
      next();
      k.down('ArrowUp');
      next();
      k.up('ArrowUp');
      const kept = Array.from({ length: 40 }, () => looksAt(next())).filter((dir) => dir === UP).length;
      expect(kept).toBe(24);
      k.down('ArrowUp');
      next();
      k.up('ArrowUp');
      expect(looksAt(next())).toBe(UP);
      k.down('KeyS');
      expect(looksAt(next())).toBe(0);
      k.down('ArrowLeft'); // but a look key that is held wins over walking
      k.down('KeyA');
      expect(looksAt(next())).toBe(LEFT);
      k.clear();
      expect(next()).toBe(0);
    });
  });

  it('names keys in plain words', () => {
    expect(['KeyW', 'Digit1', 'ArrowUp', 'Numpad8', 'Space', 'Comma'].map(keyName)).toEqual(['W', '1', 'Up', 'Num 8', 'Space', ',']);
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
    rebind({ weapon: 0 }, 'KeyF');
    rebind({ weapon: 1 }, 'KeyP');
    const { controls } = settings.get();
    expect(keyAt(controls, { weapon: 0 })).toBe('KeyF');
    expect(keyAt(controls, { weapon: 1 })).toBe('KeyP');
    expect(controls.pause).toBe('Digit2');
  });

  it('gives every action its own key from the start', () => {
    const codes = allSlots(DEFAULT_CONTROLS).map((slot) => keyAt(DEFAULT_CONTROLS, slot));
    expect(new Set(codes).size).toBe(codes.length);
  });

  it('moves pause and sound off the number keys in settings saved by the first version', () => {
    const { players } = DEFAULT_CONTROLS;
    const old = { players, pause: 'Digit1', mute: 'Digit2' };
    expect(readControls(old)).toEqual(DEFAULT_CONTROLS);
    // Keys someone chose themselves stay, and win over the new weapon keys.
    const own = [{ ...players[0], action: 'Digit5' }, ...players.slice(1)];
    const read = readControls({ players: own, pause: 'KeyX', mute: 'Digit2' });
    expect([read.players[0].action, read.pause, read.mute]).toEqual(['Digit5', 'KeyX', 'KeyM']);
    expect(read.weapons).toEqual(['Digit1', 'Digit2', 'Digit3', 'Digit4', '', 'Digit6', 'Digit7', 'Digit8', 'Digit9', 'Digit0']);
    expect(readControls({ pause: 5 } as never)).toEqual(DEFAULT_CONTROLS);
  });

  it('only accepts complete weapon orders', () => {
    expect(isOrder([9, 8, 7, 6, 5, 4, 3, 2, 1, 0])).toBe(true);
    expect(isOrder([0, 0, 1, 2, 3, 4, 5, 6, 7, 8])).toBe(false);
    expect(isOrder([0, 1])).toBe(false);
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
