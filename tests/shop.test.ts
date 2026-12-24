import { describe, expect, it } from 'vitest';
import { isLoadout } from '../src/app/settings';
import { BUY_TICKS, DEFAULT_LOADOUT, LOADOUT_SIZE, WEAPON, WEAPONS } from '../src/game/constants';
import { changeLoadout, createWorld } from '../src/game/engine';
import { ABOUT, SHOP, putIn, toLoadout, toSlots } from '../src/game/shop';
import { BTN_FIRE, BTN_NEXT, BTN_PREV, btnWeapon } from '../src/game/types';
import { mapIndex, of, place, rules, run } from './helpers';

const [BOMB, GUN, ROCKET, C4, STRIKE, TELEPORT] = DEFAULT_LOADOUT;
const start = (players = 2, mode = 'Normal') =>
  createWorld(mapIndex('Empty Box'), rules(mode), Array.from({ length: players }, (_, i) => ({ name: `P${i}` })), 1);

describe('the buy menu', () => {
  it('offers every weapon exactly once, with a sentence about it, in five columns with number keys', () => {
    expect(SHOP.flatMap((column) => column.weapons).sort((a, b) => a - b)).toEqual(WEAPONS.map((_, i) => i));
    expect(SHOP).toHaveLength(5);
    for (const { weapons } of SHOP) expect(weapons.length >= 1 && weapons.length <= 9).toBe(true);
    for (const { id } of WEAPONS) expect(ABOUT[id].length, id).toBeGreaterThan(20);
  });

  it('keeps the other weapons in their slots when one is taken out and another one put in', () => {
    const slots = toSlots(DEFAULT_LOADOUT);
    expect(slots).toHaveLength(LOADOUT_SIZE);
    const out = putIn(slots, 2, null);
    expect(out).toEqual([BOMB, GUN, null, C4, STRIKE, TELEPORT]);
    expect(toLoadout(out)).toEqual([BOMB, GUN, C4, STRIKE, TELEPORT]);
    const swapped = toLoadout(putIn(out, 2, WEAPON.kamikaze));
    expect(swapped).toEqual([BOMB, GUN, WEAPON.kamikaze, C4, STRIKE, TELEPORT]);
    for (const loadout of [toLoadout(out), swapped, [GUN]]) expect(isLoadout(loadout)).toBe(true);
    expect(isLoadout([])).toBe(false);
    expect(toSlots([GUN])).toEqual([GUN, null, null, null, null, null]);
  });
});

describe('changing the loadout in a round', () => {
  const other = [BOMB, GUN, ROCKET, C4, STRIKE, WEAPON.kamikaze];

  it('counts at once during buy time, and not after it', () => {
    const w = start();
    expect(changeLoadout(w, 0, other)).toEqual([['loadout', 0, other]]);
    expect(w.players.map((p) => p.loadout)).toEqual([other, DEFAULT_LOADOUT]);
    run(w, 1, () => [btnWeapon(5)]);
    expect([w.players[0].weapon, w.players[0].ammo[WEAPON.kamikaze]]).toEqual([WEAPON.kamikaze, 1]);
    w.tick = BUY_TICKS - 1;
    expect(changeLoadout(w, 1, other)).toHaveLength(1);
    w.tick = BUY_TICKS;
    expect(changeLoadout(w, 1, DEFAULT_LOADOUT)).toEqual([]);
    expect(w.players[1].loadout).toEqual(other);
    // Putting them in another order is always fine.
    const turned = [...other].reverse();
    expect(changeLoadout(w, 1, turned)).toEqual([['loadout', 1, turned]]);
    expect(changeLoadout(w, 1, turned)).toEqual([]); // nothing new
    expect(changeLoadout(w, 7, other)).toEqual([]); // nobody there
  });

  it('takes a weapon out of your hand if it is gone, and the crosshair with it', () => {
    const w = start();
    Object.assign(place(w, 0, 5, 5), { weapon: STRIKE, aiming: true });
    changeLoadout(w, 0, [ROCKET, BOMB, C4]);
    expect(w.players[0]).toMatchObject({ weapon: BOMB, aiming: false });
    changeLoadout(w, 0, [WEAPON.gun, ROCKET]);
    expect(w.players[0].weapon).toBe(WEAPON.gun);
  });

  it('never lets you trade in what you have already used', () => {
    const w = start();
    Object.assign(place(w, 0, 5, 5), { weapon: ROCKET });
    run(w, 1, () => [BTN_FIRE]);
    expect(w.shots).toHaveLength(1);
    expect(changeLoadout(w, 0, [BOMB, GUN, WEAPON.carpet, C4, STRIKE, TELEPORT])).toEqual([]);
    expect(w.players[0].loadout).toEqual(DEFAULT_LOADOUT);
    // Something else can still go.
    expect(changeLoadout(w, 0, [BOMB, GUN, ROCKET, WEAPON.carpet, STRIKE, TELEPORT])).toHaveLength(1);
    // Never running out means never used.
    const infinite = start(2, 'Infinite');
    Object.assign(place(infinite, 0, 5, 5), { weapon: ROCKET });
    run(infinite, 1, () => [BTN_FIRE]);
    expect(changeLoadout(infinite, 0, other.filter((weapon) => weapon !== ROCKET))).toHaveLength(1);
  });

  it('never leaves you with nothing: in Hard you get a bomb if you have not taken any', () => {
    const none = [GUN, ROCKET, C4, STRIKE, TELEPORT, WEAPON.carpet];
    const w = createWorld(0, rules('Hard'), [{ name: 'A', loadout: none }, { name: 'B', loadout: [GUN] }, { name: 'C' }], 1);
    expect(w.players.map((p) => p.loadout)).toEqual([[GUN, ROCKET, C4, STRIKE, TELEPORT, BOMB], [GUN, BOMB], DEFAULT_LOADOUT]);
    expect(w.players.map((p) => p.weapon)).toEqual([BOMB, BOMB, BOMB]);
    changeLoadout(w, 2, none);
    expect(w.players[2].loadout).toEqual([GUN, ROCKET, C4, STRIKE, TELEPORT, BOMB]);
    // In Normal there is something of everything, and without any bombs in the mode there is no help.
    const [a] = createWorld(0, rules('Normal'), [{ name: 'A', loadout: none }], 1).players;
    const [b] = createWorld(0, { start: rules('Hard').start.map((n, item) => (item === BOMB ? 0 : n)), drops: 80 }, [{ name: 'B', loadout: none }], 1).players;
    expect([a.loadout, b.loadout]).toEqual([none, none]);
  });

  it('has no end in practice', () => {
    const w = start(1);
    w.tick = BUY_TICKS * 9;
    w.players[0].ammo[TELEPORT] = 0;
    expect(changeLoadout(w, 0, other)).toHaveLength(1);
  });

  it('works with fewer than six weapons: the keys of empty slots do nothing', () => {
    const w = start();
    const p = place(w, 0, 5, 5);
    changeLoadout(w, 0, [GUN, ROCKET, C4]);
    expect(p.weapon).toBe(GUN);
    const events = run(w, 2, (t) => [btnWeapon(t ? 5 : 3)]);
    expect([p.weapon, of(events, 'sfx')]).toEqual([GUN, []]);
    const seen = [];
    for (let n = 0; n < 4; n++) {
      run(w, 1, () => [BTN_NEXT]);
      seen.push(p.weapon);
    }
    run(w, 1, () => [BTN_PREV]);
    expect([...seen, p.weapon]).toEqual([ROCKET, C4, GUN, ROCKET, GUN]);
  });
});
