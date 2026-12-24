import { describe, expect, it } from 'vitest';
import { DEFAULT_CONTROLS, isOrder, keyAt, rebind, settings } from '../src/app/settings';
import { BTN_FIRE, BTN_NEXT, BTN_PREV } from '../src/game/types';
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

  it('works for four players at once, number pad included', () => {
    const k = new Keyboard();
    for (const code of ['KeyS', 'ArrowUp', 'KeyJ', 'Numpad6', 'Numpad0', 'KeyY']) k.down(code);
    expect(DEFAULT_CONTROLS.players.map((keys) => k.sample([keys]))).toEqual([DOWN, UP, LEFT | BTN_PREV, RIGHT | BTN_FIRE]);
    expect(p4.up).toBe('Numpad8');
  });

  it('lets a single player use WASD and the arrows', () => {
    const k = new Keyboard();
    k.down('ArrowLeft');
    k.down('Enter');
    expect(k.sample([p1, p2])).toBe(LEFT | BTN_FIRE);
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
