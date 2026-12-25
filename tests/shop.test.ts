import { describe, expect, it } from 'vitest';
import { BUY_TICKS, DEFAULT_ORDER, INFINITE, ITEM_FLAME, LOADOUT_SIZE, MAX_SLOTS, WEAPON, WEAPONS } from '../src/game/constants';
import { buyTime, changeLoadout, createWorld, loadoutFor, type GameOptions } from '../src/game/engine';
import { collect, offerFor } from '../src/game/player';
import { MODES } from '../src/game/modes';
import { ABOUT, SHOP, slotsOf, trade } from '../src/game/shop';
import { BTN_FIRE, BTN_NEXT, BTN_PREV, BTN_SECOND, BTN_TAKE, btnWeapon, type World } from '../src/game/types';
import { at, mapIndex, of, place, rules, run } from './helpers';

const USUAL = DEFAULT_ORDER.slice(0, LOADOUT_SIZE);
const [BOMB, GUN, ROCKET, C4, TELEPORT, CARPET, FORTIFY] = DEFAULT_ORDER;
const { kamikaze: KAMIKAZE, implosion: IMPLOSION, flashbang: FLASH, airstrike: STRIKE } = WEAPON;
const start = (players = 2, mode = 'Normal', options: GameOptions = {}) =>
  createWorld(mapIndex('Empty Box'), rules(mode), Array.from({ length: players }, (_, i) => ({ name: `P${i}` })), 1, options);

describe('the buy menu', () => {
  it('offers every weapon exactly once, with a sentence about it, in five columns with number keys', () => {
    expect(SHOP.flatMap((column) => column.weapons).sort((a, b) => a - b)).toEqual(WEAPONS.map((_, i) => i));
    expect(SHOP).toHaveLength(5);
    for (const { weapons } of SHOP) expect(weapons.length >= 1 && weapons.length <= 9).toBe(true);
    for (const { id } of WEAPONS) expect(ABOUT[id].length, id).toBeGreaterThan(20);
    expect([...DEFAULT_ORDER].sort((a, b) => a - b)).toEqual(WEAPONS.map((_, i) => i));
  });

  it('lets two weapons trade places, whether both of them are carried or only one', () => {
    const out = trade(DEFAULT_ORDER, ROCKET, KAMIKAZE);
    expect(out.slice(0, 6)).toEqual([BOMB, GUN, KAMIKAZE, C4, TELEPORT, CARPET]);
    expect(trade(out, KAMIKAZE, ROCKET)).toEqual(DEFAULT_ORDER);
    expect(trade(DEFAULT_ORDER, CARPET, GUN).slice(0, 6)).toEqual([BOMB, CARPET, ROCKET, C4, TELEPORT, GUN]);
  });

  it('gives you as many weapons as there are slots, and all of them if there is no limit', () => {
    const loadout = (slots: number, ownScreens = true, order = DEFAULT_ORDER) => loadoutFor(order, { slots, ownScreens });
    for (let slots = 1; slots <= MAX_SLOTS; slots++) expect(loadout(slots)).toEqual(DEFAULT_ORDER.slice(0, slots));
    expect([slotsOf({ limited: true, slots: 4 }), slotsOf({ limited: false, slots: 4 })]).toEqual([4, WEAPONS.length]);
    expect(loadout(WEAPONS.length)).toEqual(DEFAULT_ORDER.slice(0, -1)); // only the airstrike has to be found
    // A flashbang does nothing on a screen that everybody shares, so there the next weapon moves up.
    const order = trade(DEFAULT_ORDER, GUN, FLASH);
    expect(loadout(6, true, order)).toEqual([BOMB, FLASH, ROCKET, C4, TELEPORT, CARPET]);
    expect(loadout(6, false, order)).toEqual([BOMB, ROCKET, C4, TELEPORT, CARPET, FORTIFY]);
    expect(loadout(WEAPONS.length, false)).toHaveLength(WEAPONS.length - 2);
  });

  it('always has the bomb in slot 1, and nothing else', () => {
    const others = DEFAULT_ORDER.filter((weapon) => weapon !== BOMB);
    for (const order of [others, [...others, BOMB], trade(DEFAULT_ORDER, BOMB, KAMIKAZE), [GUN]]) {
      for (let slots = 1; slots <= WEAPONS.length; slots++) {
        const loadout = loadoutFor(order, { slots, ownScreens: true });
        expect([loadout[0], loadout.lastIndexOf(BOMB)]).toEqual([BOMB, 0]);
        expect(loadout.slice(1)).toEqual(order.filter((weapon) => weapon !== BOMB && weapon !== STRIKE).slice(0, slots - 1));
      }
      const w = createWorld(0, rules('Hard'), [{ name: 'A', order }], 1);
      expect([w.players[0].loadout[0], w.players[0].weapon, w.players[0].ammo[BOMB]]).toEqual([BOMB, BOMB, 1]);
    }
  });
});

describe('the slots at the start', () => {
  const slotsIn = (start: Record<number, number>, options: GameOptions = {}, order?: number[]) => {
    const all = WEAPONS.map((_, weapon) => start[weapon] ?? 0);
    return createWorld(mapIndex('Empty Box'), { start: [...all, 1], drops: 80 }, [{ name: 'A', order }, { name: 'B' }], 1, options).players[0];
  };

  it('are empty where the mode has nothing for you, and everything else is in its place', () => {
    const p = slotsIn({ [BOMB]: 1, [ROCKET]: 2, [CARPET]: 1, [FORTIFY]: 9 });
    expect(p.loadout).toEqual([BOMB, null, ROCKET, null, null, CARPET]);
    expect(p.chosen).toEqual(USUAL);
    expect([p.ammo[FORTIFY], p.ammo[ROCKET], p.weapon]).toEqual([0, 2, BOMB]);
    const hard = start(2, 'Hard');
    expect(hard.players.map((q) => q.loadout)).toEqual([[BOMB, null, null, null, null, null], [BOMB, null, null, null, null, null]]);
  });

  it('are as many as the host wants, or as there are weapons that work here', () => {
    expect(slotsIn({ [BOMB]: 1 }, { slots: 3 }).loadout).toEqual([BOMB, null, null]);
    expect(slotsIn({ [BOMB]: 1 }, { slots: 13 }).loadout).toHaveLength(12);
    expect(slotsIn({ [BOMB]: 1 }, { slots: 13, online: true }).loadout).toHaveLength(13);
  });

  it('may all be empty, if the mode is like that: then the first thing you find is in your hand', () => {
    const p = slotsIn({});
    expect(p.loadout).toEqual(Array(6).fill(null));
    const w = createWorld(mapIndex('Empty Box'), { start: Array(WEAPONS.length + 1).fill(0), drops: 80 }, [{ name: 'A' }, { name: 'B' }], 1);
    const q = place(w, 0, 5, 5);
    expect(of(run(w, 1, () => [BTN_FIRE | BTN_NEXT]), 'sfx')).toEqual([['sfx', 'weaponEmpty', 0]]);
    w.items.push({ id: 900, i: at(5, 5), kind: FORTIFY, n: 1 });
    run(w, 1);
    // Slot 1 waits for a bomb, and what was not chosen starts from the other end.
    expect([q.weapon, q.loadout, q.ammo[FORTIFY]]).toEqual([FORTIFY, [null, null, null, null, null, FORTIFY], 1]);
    w.items.push({ id: 901, i: at(5, 5), kind: BOMB, n: 1 });
    run(w, 1);
    expect([q.weapon, q.loadout, q.ammo[BOMB]]).toEqual([FORTIFY, [BOMB, null, null, null, null, FORTIFY], 1]);
  });

  it('are skipped when you change the weapon, and their keys do nothing', () => {
    const w = createWorld(mapIndex('Empty Box'), { start: WEAPONS.map((_, i) => ([BOMB, ROCKET, CARPET].includes(i) ? 1 : 0)).concat(1), drops: 80 }, [{ name: 'A' }, { name: 'B' }], 1);
    const [p] = w.players;
    const press = (btn: number) => {
      const events = run(w, 1, () => [btn]);
      return [p.weapon, of(events, 'sfx').length];
    };
    expect([BTN_NEXT, BTN_NEXT, BTN_NEXT, BTN_PREV, BTN_PREV].map(press)).toEqual([[ROCKET, 1], [CARPET, 1], [BOMB, 1], [CARPET, 1], [ROCKET, 1]]);
    expect(press(btnWeapon(1))).toEqual([ROCKET, 0]);
    expect(press(btnWeapon(5))).toEqual([CARPET, 1]);
    expect(press(btnWeapon(9))).toEqual([CARPET, 0]);
  });
});

describe('the airstrike', () => {
  it('is in nobody\'s loadout, whatever the mode and however much they want it', () => {
    const order = [STRIKE, ...DEFAULT_ORDER.filter((weapon) => weapon !== STRIKE)];
    for (const mode of MODES) {
      expect(mode.rules.start[STRIKE]).toBe(0);
      for (const slots of [2, LOADOUT_SIZE, MAX_SLOTS, WEAPONS.length]) {
        // Also not with rules from before.
        const old = { ...mode.rules, start: mode.rules.start.with(STRIKE, 5) };
        const [p] = createWorld(0, old, [{ name: 'A', order }], 1, { slots, online: true }).players;
        expect([p.loadout.includes(STRIKE), p.chosen.includes(STRIKE), p.ammo[STRIKE]]).toEqual([false, false, 0]);
      }
    }
    // In practice you can have everything else at any time.
    const alone = start(1, 'Normal', { slots: WEAPONS.length, online: true });
    changeLoadout(alone, 0, trade(order, BOMB, STRIKE));
    expect(alone.players[0].loadout).toEqual([BOMB, ...DEFAULT_ORDER.slice(1, -1), null]);
  });

  it('goes into an empty slot when you find it, or waits for the key', () => {
    const drop = (w: World) => w.items.push({ id: w.nextId++, i: at(5, 5), kind: STRIKE, n: 1 });
    const hard = start(2, 'Hard');
    place(hard, 0, 5, 5);
    drop(hard);
    run(hard, 1);
    expect([hard.players[0].loadout, hard.players[0].ammo[STRIKE]]).toEqual([[BOMB, null, null, null, null, STRIKE], 1]);
    // Without a limit there is a slot for it, right after everything else.
    const all = start(2, 'Normal', { slots: WEAPONS.length });
    place(all, 0, 5, 5);
    drop(all);
    run(all, 1);
    expect([all.players[0].loadout.at(-1), all.players[0].loadout.includes(null)]).toEqual([STRIKE, false]);

    const full = start(2);
    const p = Object.assign(place(full, 0, 5, 5), { weapon: C4 });
    drop(full);
    run(full, 1);
    expect(offerFor(p, full.items)).toEqual({ i: at(5, 5), kind: STRIKE, instead: C4 });
    run(full, 1, () => [BTN_TAKE]);
    expect([p.loadout, p.weapon, p.ammo[STRIKE]]).toEqual([[BOMB, GUN, ROCKET, STRIKE, TELEPORT, CARPET], STRIKE, 1]);
    // It stays when the loadout changes, and is not there any more in the next round.
    changeLoadout(full, 0, trade(DEFAULT_ORDER, CARPET, KAMIKAZE));
    expect(p.loadout).toEqual([BOMB, GUN, ROCKET, STRIKE, TELEPORT, KAMIKAZE]);
  });
});

describe('changing the loadout in a round', () => {
  const other = trade(DEFAULT_ORDER, CARPET, KAMIKAZE);
  const online = (mode = 'Normal') => start(2, mode, { online: true });

  it('counts at once during buy time, and not after it', () => {
    const w = online();
    changeLoadout(w, 0, other);
    expect(w.players.map((p) => p.loadout)).toEqual([other.slice(0, 6), USUAL]);
    const [p, q] = w.players;
    expect([p.ammo[KAMIKAZE], p.ammo[CARPET]]).toEqual([1, 0]);
    run(w, 1, () => [btnWeapon(5)]);
    expect(p.weapon).toBe(KAMIKAZE);
    w.tick = BUY_TICKS - 1;
    changeLoadout(w, 1, other);
    expect(q.loadout).toEqual(other.slice(0, 6));
    w.tick = BUY_TICKS;
    changeLoadout(w, 1, DEFAULT_ORDER);
    expect([q.loadout, q.chosen]).toEqual([other.slice(0, 6), other.slice(0, 6)]);
    // Putting them in another order is always fine.
    changeLoadout(w, 1, trade(other, GUN, KAMIKAZE));
    expect(q.loadout).toEqual([BOMB, KAMIKAZE, ROCKET, C4, TELEPORT, GUN]);
    changeLoadout(w, 1, trade(other, BOMB, KAMIKAZE)); // only the bomb never moves
    expect(q.loadout).toEqual([BOMB, KAMIKAZE, GUN, ROCKET, C4, TELEPORT]);
    changeLoadout(w, 7, other); // nobody there
  });

  it('counts at any time when everybody is at one computer', () => {
    expect([buyTime(true, 0), buyTime(true, BUY_TICKS), buyTime(false, BUY_TICKS * 50)]).toEqual([10, 0, Infinity]);
    for (const players of [1, 2, 4]) {
      const w = start(players);
      w.tick = BUY_TICKS * 9;
      for (let slot = 0; slot < players; slot++) changeLoadout(w, slot, trade(DEFAULT_ORDER, USUAL[slot + 1], KAMIKAZE));
      w.players.forEach((p, slot) => {
        expect(p.loadout).toEqual(USUAL.map((weapon, i) => (i === slot + 1 ? KAMIKAZE : weapon)));
        expect([p.ammo[KAMIKAZE], p.ammo[USUAL[slot + 1]]]).toEqual([1, 0]);
      });
    }
  });

  it('takes a weapon out of your hand if it is gone, and the crosshair with it', () => {
    const w = online();
    Object.assign(place(w, 0, 5, 5), { weapon: TELEPORT, aiming: true });
    changeLoadout(w, 0, trade(DEFAULT_ORDER, TELEPORT, FORTIFY));
    expect(w.players[0]).toMatchObject({ weapon: BOMB, aiming: false });
    // Without any bombs in the mode it is the next best thing.
    const none = createWorld(mapIndex('Empty Box'), { ...rules('Normal'), start: rules('Normal').start.with(BOMB, 0) }, [{ name: 'A' }, { name: 'B' }], 1);
    none.players[0].weapon = TELEPORT;
    changeLoadout(none, 0, trade(DEFAULT_ORDER, TELEPORT, FORTIFY));
    expect([none.players[0].weapon, none.players[0].loadout[0]]).toEqual([GUN, null]);
  });

  it('never lets you trade in what you have already used, but everything else', () => {
    for (const w of [online(), start()]) {
      const p = Object.assign(place(w, 0, 5, 5), { weapon: ROCKET });
      run(w, 1, () => [BTN_FIRE]);
      expect(w.shots).toHaveLength(1);
      const order = trade(DEFAULT_ORDER, ROCKET, FORTIFY);
      changeLoadout(w, 0, order);
      expect([p.loadout, p.chosen, p.ammo[FORTIFY]]).toEqual([USUAL, USUAL, 0]);
      // Something else can still go, although the menu still has the carpet bomb in it.
      changeLoadout(w, 0, trade(order, C4, KAMIKAZE));
      expect(p.loadout).toEqual([BOMB, GUN, ROCKET, KAMIKAZE, TELEPORT, CARPET]);
      expect([p.ammo[ROCKET], p.ammo[KAMIKAZE], p.ammo[C4], p.ammo[FORTIFY]]).toEqual([1, 1, 0, 0]);
    }
    // Never running out means never used.
    const infinite = online('Infinite');
    const q = Object.assign(place(infinite, 0, 5, 5), { weapon: ROCKET });
    run(infinite, 1, () => [BTN_FIRE]);
    changeLoadout(infinite, 0, trade(DEFAULT_ORDER, ROCKET, FORTIFY));
    expect([q.loadout[2], q.ammo[ROCKET], q.ammo[FORTIFY]]).toEqual([FORTIFY, 0, INFINITE]);
  });

  it('gives you nothing for free, however often you change your mind', () => {
    for (const w of [online(), start(), online('Hard'), start(2, 'Hard')]) {
      const before = structuredClone(w.players);
      const orders = [other, trade(other, BOMB, IMPLOSION), trade(trade(other, GUN, FLASH), TELEPORT, FORTIFY), trade(DEFAULT_ORDER, BOMB, GUN), DEFAULT_ORDER];
      for (let n = 0; n < 5; n++) for (const order of orders) changeLoadout(w, 0, order);
      expect(w.players).toEqual(before);
    }
  });

  it('is a fresh start in practice, whatever you have used', () => {
    const w = start(1);
    const [p] = w.players;
    p.ammo[CARPET] = 0;
    changeLoadout(w, 0, other);
    expect([p.loadout, p.ammo[KAMIKAZE]]).toEqual([other.slice(0, 6), 1]);
    p.ammo[GUN] = 3;
    changeLoadout(w, 0, DEFAULT_ORDER);
    expect([p.loadout, p.ammo[GUN], p.ammo[CARPET]]).toEqual([USUAL, 25, 1]);
  });

  it('works with any number of slots', () => {
    const w = start(2, 'Normal', { slots: 3 });
    const p = place(w, 0, 5, 5);
    changeLoadout(w, 0, trade(DEFAULT_ORDER, GUN, C4));
    expect([p.loadout, p.weapon]).toEqual([[BOMB, C4, ROCKET], BOMB]);
    const all = start(1, 'Normal', { slots: WEAPONS.length, online: true });
    for (const [n, weapon] of [...DEFAULT_ORDER.entries()].slice(1, -1)) {
      run(all, 1, () => [btnWeapon(n)]);
      expect(all.players[0].weapon).toBe(weapon);
    }
    // The last slot is for an airstrike.
    run(all, 1, () => [btnWeapon(WEAPONS.length - 1)]);
    expect([all.players[0].weapon, all.players[0].loadout.at(-1)]).toEqual([FLASH, null]);
  });

  it('leaves what you have found where it is', () => {
    const w = online('Hard');
    const p = place(w, 0, 5, 5);
    for (const kind of [FORTIFY, TELEPORT]) w.items.push({ id: w.nextId++, i: at(5, 5), kind, n: 1 });
    run(w, 1);
    expect(p.loadout).toEqual([BOMB, null, null, null, TELEPORT, FORTIFY]);
    // The teleport moves to its new place, the fortification has none and stays at the end.
    changeLoadout(w, 0, trade(DEFAULT_ORDER, GUN, TELEPORT));
    expect(p.loadout).toEqual([BOMB, TELEPORT, null, null, null, FORTIFY]);
    expect([p.ammo[FORTIFY], p.ammo[TELEPORT]]).toEqual([1, 1]);
  });
});

describe('taking things from the floor', () => {
  /** Puts something under the first player. */
  const drop = (w: World, kind: number, n = 1) => {
    const { x, y } = w.players[0];
    w.items.push({ id: w.nextId++, i: at(x, y), kind, n });
  };
  const at5 = (w: World) => place(w, 0, 5, 5, 4);
  const take = (w: World) => run(w, 1, () => [BTN_TAKE]);
  const floor = (w: World) => w.items.map(({ i, kind, n }) => [i, kind, n]);
  const HERE = at(5, 5);

  it('happens by itself as long as there is an empty slot, whatever it is', () => {
    const w = start(2, 'Hard', { online: true });
    const p = at5(w);
    const found = [FORTIFY, TELEPORT, KAMIKAZE, GUN, FLASH];
    for (const kind of found) {
      drop(w, kind);
      expect(offerFor(p, w.items)).toBeNull();
      run(w, 1);
      expect([w.items, p.ammo[kind], p.weapon]).toEqual([[], 1, BOMB]);
    }
    // What they had chosen has a place of its own, and everything else goes into the last empty one.
    expect(p.loadout).toEqual([BOMB, GUN, FLASH, KAMIKAZE, TELEPORT, FORTIFY]);
    drop(w, FORTIFY);
    drop(w, IMPLOSION);
    run(w, 1);
    expect([p.ammo[FORTIFY], floor(w), offerFor(p, w.items)]).toEqual([2, [[HERE, IMPLOSION, 1]], { i: HERE, kind: IMPLOSION, instead: FORTIFY }]);
  });

  it('fills the last empty slot with the closest thing, and leaves the rest', () => {
    const w = start(2, 'Hard', { slots: 2 });
    const p = place(w, 0, 5.4, 5);
    Object.assign(p, { tx: 6, moving: true });
    w.items.push({ id: 900, i: at(6, 5), kind: FORTIFY, n: 1 }, { id: 901, i: at(5, 5), kind: TELEPORT, n: 1 });
    run(w, 1, () => [0]);
    expect(p.loadout).toEqual([BOMB, p.x > 5.5 ? FORTIFY : TELEPORT]);
    expect(w.items).toHaveLength(1);
  });

  it('needs the key once all slots are full, for everything that you do not carry', () => {
    for (const mode of ['Normal', 'Infinite']) {
      for (let kind = 0; kind <= ITEM_FLAME; kind++) {
        const w = start(2, mode, { online: true });
        const p = at5(w);
        const before = [...p.ammo, p.flame];
        drop(w, kind);
        run(w, 3);
        const isCarried = kind === ITEM_FLAME || USUAL.includes(kind);
        expect(w.items, `${mode} ${kind}`).toHaveLength(isCarried ? 0 : 1);
        expect([...p.ammo, p.flame]).toEqual(before.map((n, i) => (isCarried && i === kind ? n + 1 : n)));
        expect(offerFor(p, w.items)?.kind).toBe(isCarried ? undefined : kind);
      }
    }
  });

  it('works from as far away as you can touch it, and no further', () => {
    const reaches = (x: number, y: number, kind: number) => {
      const w = start(2);
      const p = place(w, 0, x, y);
      w.items.push({ id: 900, i: at(10, 8), kind, n: 1 });
      return kind === GUN ? collect(p, w.items).length > 0 : offerFor(p, w.items) !== null;
    };
    for (const kind of [GUN, FORTIFY]) {
      const near = [[10, 8], [9.3, 8], [10.7, 8], [10, 7.3], [10, 8.7], [9.5, 8]];
      for (const [x, y] of near) expect(reaches(x, y, kind), `${x}, ${y}`).toBe(true);
      const far = [[9.2, 8], [9, 8], [11, 8], [10, 7], [10, 9], [9, 7]];
      for (const [x, y] of far) expect(reaches(x, y, kind), `${x}, ${y}`).toBe(false);
    }
    // Walking towards it, they have it long before they stand on it.
    const w = start(2);
    const p = place(w, 0, 5, 5, 4);
    w.items.push({ id: 900, i: at(6, 5), kind: GUN, n: 1 });
    let ticks = 0;
    while (w.items.length > 0 && ticks < 30) ticks += run(w, 1, () => [4]).length >= 0 ? 1 : 0;
    expect(p.x).toBeGreaterThan(5.2);
    expect(p.x).toBeLessThan(5.5);
  });

  it('puts it in place of the weapon in your hand, which stays on the floor with what is left of it', () => {
    const w = start();
    const p = at5(w);
    p.weapon = GUN;
    p.ammo[GUN] = 17;
    drop(w, FORTIFY);
    expect(offerFor(p, w.items)).toEqual({ i: HERE, kind: FORTIFY, instead: GUN });
    const events = take(w);
    expect(p.loadout).toEqual([BOMB, FORTIFY, ROCKET, C4, TELEPORT, CARPET]);
    expect([p.weapon, p.ammo[FORTIFY], p.ammo[GUN]]).toEqual([FORTIFY, 1, 0]);
    expect(floor(w)).toEqual([[HERE, GUN, 17]]);
    expect(of(events, 'item-').map((e) => e.slice(2))).toEqual([[0, HERE, FORTIFY, 1]]);
    expect(of(events, 'item').map((e) => e.slice(2))).toEqual([[HERE, GUN, 17]]);
    // It does not jump back into your pocket. The same key gets it back.
    run(w, 5);
    expect(p.ammo[GUN]).toBe(0);
    take(w);
    expect([p.loadout, p.weapon, p.ammo[GUN]]).toEqual([USUAL, GUN, 17]);
    expect(floor(w)).toEqual([[HERE, FORTIFY, 1]]);
  });

  it('takes the slot of a weapon that is used up, if there is one, and leaves nothing behind', () => {
    const w = start();
    const p = at5(w);
    p.weapon = TELEPORT;
    p.ammo[TELEPORT] = p.ammo[CARPET] = p.ammo[ROCKET] = 0;
    // First the one in your hand, then the last one.
    for (const [kind, slot, hand] of [[FORTIFY, 4, FORTIFY], [KAMIKAZE, 5, FORTIFY], [IMPLOSION, 2, FORTIFY]]) {
      drop(w, kind);
      run(w, 2);
      expect(w.items).toHaveLength(1); // a used up weapon still has its slot
      expect(offerFor(p, w.items)?.instead).toBeNull();
      take(w);
      expect([p.loadout[slot], p.weapon, w.items]).toEqual([kind, hand, []]);
    }
    expect(p.loadout).toEqual([BOMB, GUN, IMPLOSION, C4, FORTIFY, KAMIKAZE]);
  });

  it('never puts down the bomb: with that in your hand, the last slot is the one', () => {
    const w = start();
    const p = at5(w);
    expect(p.weapon).toBe(BOMB);
    drop(w, FORTIFY);
    expect(offerFor(p, w.items)).toEqual({ i: HERE, kind: FORTIFY, instead: CARPET });
    take(w);
    expect([p.loadout, p.weapon, p.ammo[BOMB]]).toEqual([[BOMB, GUN, ROCKET, C4, TELEPORT, FORTIFY], BOMB, 1]);
    expect(floor(w)).toEqual([[HERE, CARPET, 1]]);
    // Used up ones go first here as well.
    p.ammo[ROCKET] = 0;
    expect(offerFor(p, w.items)).toEqual({ i: HERE, kind: CARPET, instead: null });
    take(w);
    expect([p.loadout, p.weapon, w.items]).toEqual([[BOMB, GUN, CARPET, C4, TELEPORT, FORTIFY], BOMB, []]);
    // With just one slot there is only the bomb.
    const one = start(2, 'Normal', { slots: 1 });
    const q = at5(one);
    drop(one, FORTIFY);
    drop(one, BOMB);
    expect(offerFor(q, one.items)).toBeNull();
    expect(take(one).filter((e) => e[0] === 'item-').map((e) => e[4])).toEqual([BOMB]);
    expect([q.loadout, q.ammo[BOMB], floor(one)]).toEqual([[BOMB], 2, [[HERE, FORTIFY, 1]]]);
  });

  it('puts the crosshair away with the weapon it belongs to', () => {
    const w = start();
    const p = at5(w);
    Object.assign(p, { weapon: TELEPORT, aiming: true });
    drop(w, FORTIFY);
    take(w);
    expect([p.weapon, p.aiming]).toEqual([FORTIFY, false]);
  });

  it('goes round everything that lies on one tile', () => {
    const w = start();
    const p = at5(w);
    p.weapon = GUN;
    drop(w, FORTIFY);
    drop(w, KAMIKAZE);
    const hands = [];
    for (let n = 0; n < 4; n++) {
      take(w);
      hands.push(p.weapon);
    }
    expect(hands).toEqual([FORTIFY, KAMIKAZE, GUN, FORTIFY]);
    expect(w.items).toHaveLength(2);
  });

  it('gives whoever comes along all of what you put down', () => {
    const w = start();
    const p = at5(w);
    p.weapon = GUN;
    drop(w, FORTIFY);
    take(w);
    place(w, 0, 20, 5);
    const q = place(w, 1, 5, 5);
    run(w, 1);
    expect([q.ammo[GUN], w.items]).toEqual([50, []]);
    // Something that never runs out stays that way.
    const endless = start(2, 'Infinite');
    const r = at5(endless);
    r.weapon = ROCKET;
    drop(endless, FORTIFY);
    take(endless);
    expect(floor(endless)).toEqual([[HERE, ROCKET, INFINITE]]);
    r.weapon = GUN;
    take(endless);
    expect(r.ammo[ROCKET]).toBe(INFINITE);
  });

  it('does nothing where there is nothing to take, or for somebody who is dead', () => {
    const w = start(3);
    const p = at5(w);
    expect(take(w)).toEqual([]);
    w.items.push({ id: 900, i: at(6, 5), kind: FORTIFY, n: 1 });
    expect(take(w)).toEqual([]);
    drop(w, ITEM_FLAME);
    expect(offerFor(p, w.items)).toBeNull();
    run(w, 1);
    expect(p.flame).toBe(2);
    place(w, 0, 6, 5);
    p.alive = false;
    expect(take(w)).toEqual([]);
    expect(floor(w)).toEqual([[at(6, 5), FORTIFY, 1]]);
  });

  it('is never needed when everybody has everything', () => {
    const w = start(2, 'Normal', { slots: WEAPONS.length, online: true });
    const p = at5(w);
    for (const kind of WEAPONS.keys()) {
      drop(w, kind);
      expect(offerFor(p, w.items)).toBeNull();
    }
    run(w, 1);
    expect([w.items, p.ammo]).toEqual([[], WEAPONS.map((weapon) => weapon.start + 1)]);
  });

  it('works with every weapon: whatever you take can be used at once', () => {
    for (const kind of WEAPONS.keys()) {
      if (kind === BOMB) continue; // nobody is ever without
      const w = createWorld(mapIndex('Empty Box'), rules('Normal'), [{ name: 'A', order: [kind === GUN ? ROCKET : GUN] }, { name: 'B' }], 1, { online: true, slots: 2 });
      place(w, 0, 8, 8, 4);
      place(w, 1, 28, 16);
      const [p] = w.players;
      p.weapon = p.loadout[1]!;
      drop(w, kind);
      take(w);
      expect([p.weapon, p.loadout]).toEqual([kind, [BOMB, kind]]);
      // The ones with a crosshair aim with the first press and go off with the second.
      run(w, 40, (t) => [t === 0 || t === 30 ? BTN_FIRE : t < 20 ? 4 : 0]);
      expect(p.ammo[kind], WEAPONS[kind].name).toBe(0);
    }
  });

  it('still sets off C4 that lies around after you have put the rest down', () => {
    const w = start();
    const p = at5(w);
    p.weapon = C4;
    run(w, 1, () => [BTN_FIRE]);
    place(w, 0, 15, 12);
    drop(w, FORTIFY);
    take(w);
    expect(p.loadout).not.toContain(C4);
    const events = run(w, 3, (t) => [t === 0 ? BTN_SECOND : 0]);
    expect(of(events, 'blast').map((e) => e[1])).toEqual(['c4']);
  });

  it('cannot be used to get two for one in the buy menu', () => {
    const w = start();
    const p = at5(w);
    p.weapon = ROCKET;
    drop(w, FORTIFY);
    take(w);
    // The rocket lies on the floor, so there is nothing to trade in for it.
    changeLoadout(w, 0, trade(DEFAULT_ORDER, ROCKET, KAMIKAZE));
    expect([p.loadout, p.ammo[KAMIKAZE], p.ammo[ROCKET]]).toEqual([[BOMB, GUN, FORTIFY, C4, TELEPORT, CARPET], 0, 0]);
    // The C4 is still there. Trading it in for another carpet bomb leaves its slot empty.
    changeLoadout(w, 0, trade(DEFAULT_ORDER, C4, FORTIFY));
    expect([p.loadout, p.ammo[FORTIFY], p.ammo[C4]]).toEqual([[BOMB, GUN, null, FORTIFY, TELEPORT, CARPET], 2, 0]);
    // And then the rocket is picked up by walking, into its own place.
    run(w, 1);
    expect([p.loadout[2], p.ammo[ROCKET], w.items]).toEqual([ROCKET, 2, []]);
  });

  it('is kept in practice when you start again, filled up like the rest', () => {
    const w = start(1);
    const p = at5(w);
    p.weapon = ROCKET;
    drop(w, IMPLOSION);
    take(w);
    p.ammo[GUN] = 0;
    w.bombs.push({ id: 77, x: 5, y: 5, range: 1, owner: 0, fuse: 1, hot: false, adrift: false });
    run(w, 300);
    expect([p.alive, p.ammo[GUN], p.ammo[IMPLOSION], p.ammo[ROCKET], p.loadout[2]]).toEqual([true, 25, 2, 0, IMPLOSION]);
  });
});
