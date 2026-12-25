import { describe, expect, it } from 'vitest';
import { BUY_TICKS, DEFAULT_ORDER, INFINITE, ITEM_FLAME, LOADOUT_SIZE, MAX_SLOTS, WEAPON, WEAPONS } from '../src/game/constants';
import { buyTime, changeLoadout, createWorld, loadoutFor, type GameOptions } from '../src/game/engine';
import { collect, offerFor } from '../src/game/player';
import { ABOUT, SHOP, slotsOf, trade } from '../src/game/shop';
import { BTN_FIRE, BTN_NEXT, BTN_PREV, BTN_SECOND, BTN_TAKE, btnWeapon, type World } from '../src/game/types';
import { at, mapIndex, of, place, rules, run } from './helpers';

const USUAL = DEFAULT_ORDER.slice(0, LOADOUT_SIZE);
const [BOMB, GUN, ROCKET, C4, STRIKE, TELEPORT, CARPET] = DEFAULT_ORDER;
const { kamikaze: KAMIKAZE, implosion: IMPLOSION, flashbang: FLASH } = WEAPON;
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
    expect(out.slice(0, 6)).toEqual([BOMB, GUN, KAMIKAZE, C4, STRIKE, TELEPORT]);
    expect(trade(out, KAMIKAZE, ROCKET)).toEqual(DEFAULT_ORDER);
    expect(trade(DEFAULT_ORDER, TELEPORT, BOMB).slice(0, 6)).toEqual([TELEPORT, GUN, ROCKET, C4, STRIKE, BOMB]);
  });

  it('gives you as many weapons as there are slots, and all of them if there is no limit', () => {
    const loadout = (slots: number, online = true, order = DEFAULT_ORDER) => loadoutFor(order, { slots, online, rules: rules('Normal') });
    for (let slots = 1; slots <= MAX_SLOTS; slots++) expect(loadout(slots)).toEqual(DEFAULT_ORDER.slice(0, slots));
    expect([slotsOf({ limited: true, slots: 4 }), slotsOf({ limited: false, slots: 4 })]).toEqual([4, WEAPONS.length]);
    expect(loadout(WEAPONS.length)).toEqual(DEFAULT_ORDER);
    // A flashbang does nothing on a screen that everybody shares, so there the next weapon moves up.
    const order = trade(DEFAULT_ORDER, GUN, FLASH);
    expect(loadout(6, true, order)).toEqual([BOMB, FLASH, ROCKET, C4, STRIKE, TELEPORT]);
    expect(loadout(6, false, order)).toEqual([BOMB, ROCKET, C4, STRIKE, TELEPORT, CARPET]);
    expect(loadout(WEAPONS.length, false)).toHaveLength(WEAPONS.length - 1);
  });

  it('never leaves you with nothing: in Hard you get a bomb if you have not taken any', () => {
    const none = [GUN, ROCKET, C4, STRIKE, TELEPORT, CARPET, BOMB];
    const loadout = (mode: string, slots: number) => loadoutFor(none, { slots, online: false, rules: rules(mode) });
    expect(loadout('Hard', 6)).toEqual([GUN, ROCKET, C4, STRIKE, TELEPORT, BOMB]);
    expect(loadout('Hard', 2)).toEqual([GUN, BOMB]);
    expect(loadout('Hard', 1)).toEqual([BOMB]);
    // In Normal there is something of everything, and without any bombs in the mode there is no help.
    expect(loadout('Normal', 6)).toEqual(none.slice(0, 6));
    const without = { start: rules('Hard').start.map(() => 0), drops: 80 };
    expect(loadoutFor(none, { slots: 6, online: false, rules: without })).toEqual(none.slice(0, 6));
    const w = createWorld(0, rules('Hard'), [{ name: 'A', order: none }], 1);
    expect([w.players[0].weapon, w.players[0].ammo[BOMB]]).toEqual([BOMB, 1]);
  });
});

describe('the slots at the start', () => {
  const slotsIn = (start: Record<number, number>, options: GameOptions = {}, order?: number[]) => {
    const all = WEAPONS.map((_, weapon) => start[weapon] ?? 0);
    return createWorld(mapIndex('Empty Box'), { start: [...all, 1], drops: 80 }, [{ name: 'A', order }, { name: 'B' }], 1, options).players[0];
  };

  it('are empty where the mode has nothing for you, and everything else is in its place', () => {
    const p = slotsIn({ [BOMB]: 1, [ROCKET]: 2, [TELEPORT]: 1, [CARPET]: 9 });
    expect(p.loadout).toEqual([BOMB, null, ROCKET, null, null, TELEPORT]);
    expect(p.chosen).toEqual(USUAL);
    expect([p.ammo[CARPET], p.ammo[ROCKET], p.weapon]).toEqual([0, 2, BOMB]);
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
    w.items.push({ id: 900, i: at(5, 5), kind: CARPET, n: 1 });
    run(w, 1);
    expect([q.weapon, q.loadout, q.ammo[CARPET]]).toEqual([CARPET, [CARPET, null, null, null, null, null], 1]);
  });

  it('are skipped when you change the weapon, and their keys do nothing', () => {
    const w = createWorld(mapIndex('Empty Box'), { start: WEAPONS.map((_, i) => ([BOMB, ROCKET, TELEPORT].includes(i) ? 1 : 0)).concat(1), drops: 80 }, [{ name: 'A' }, { name: 'B' }], 1);
    const [p] = w.players;
    const press = (btn: number) => {
      const events = run(w, 1, () => [btn]);
      return [p.weapon, of(events, 'sfx').length];
    };
    expect([BTN_NEXT, BTN_NEXT, BTN_NEXT, BTN_PREV, BTN_PREV].map(press)).toEqual([[ROCKET, 1], [TELEPORT, 1], [BOMB, 1], [TELEPORT, 1], [ROCKET, 1]]);
    expect(press(btnWeapon(1))).toEqual([ROCKET, 0]);
    expect(press(btnWeapon(5))).toEqual([TELEPORT, 1]);
    expect(press(btnWeapon(9))).toEqual([TELEPORT, 0]);
  });
});

describe('changing the loadout in a round', () => {
  const other = trade(DEFAULT_ORDER, TELEPORT, KAMIKAZE);
  const online = (mode = 'Normal') => start(2, mode, { online: true });

  it('counts at once during buy time, and not after it', () => {
    const w = online();
    changeLoadout(w, 0, other);
    expect(w.players.map((p) => p.loadout)).toEqual([other.slice(0, 6), USUAL]);
    const [p, q] = w.players;
    expect([p.ammo[KAMIKAZE], p.ammo[TELEPORT]]).toEqual([1, 0]);
    run(w, 1, () => [btnWeapon(5)]);
    expect(p.weapon).toBe(KAMIKAZE);
    w.tick = BUY_TICKS - 1;
    changeLoadout(w, 1, other);
    expect(q.loadout).toEqual(other.slice(0, 6));
    w.tick = BUY_TICKS;
    changeLoadout(w, 1, DEFAULT_ORDER);
    expect([q.loadout, q.chosen]).toEqual([other.slice(0, 6), other.slice(0, 6)]);
    // Putting them in another order is always fine.
    changeLoadout(w, 1, trade(other, BOMB, KAMIKAZE));
    expect(q.loadout).toEqual([KAMIKAZE, GUN, ROCKET, C4, STRIKE, BOMB]);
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
    Object.assign(place(w, 0, 5, 5), { weapon: STRIKE, aiming: true });
    changeLoadout(w, 0, trade(DEFAULT_ORDER, STRIKE, CARPET));
    expect(w.players[0]).toMatchObject({ weapon: BOMB, aiming: false });
    changeLoadout(w, 0, trade(DEFAULT_ORDER, BOMB, CARPET));
    expect(w.players[0].weapon).toBe(CARPET);
  });

  it('never lets you trade in what you have already used, but everything else', () => {
    for (const w of [online(), start()]) {
      const p = Object.assign(place(w, 0, 5, 5), { weapon: ROCKET });
      run(w, 1, () => [BTN_FIRE]);
      expect(w.shots).toHaveLength(1);
      const order = trade(DEFAULT_ORDER, ROCKET, CARPET);
      changeLoadout(w, 0, order);
      expect([p.loadout, p.chosen, p.ammo[CARPET]]).toEqual([USUAL, USUAL, 0]);
      // Something else can still go, although the menu still has the carpet bomb in it.
      changeLoadout(w, 0, trade(order, C4, KAMIKAZE));
      expect(p.loadout).toEqual([BOMB, GUN, ROCKET, KAMIKAZE, STRIKE, TELEPORT]);
      expect([p.ammo[ROCKET], p.ammo[KAMIKAZE], p.ammo[C4], p.ammo[CARPET]]).toEqual([1, 1, 0, 0]);
    }
    // Never running out means never used.
    const infinite = online('Infinite');
    const q = Object.assign(place(infinite, 0, 5, 5), { weapon: ROCKET });
    run(infinite, 1, () => [BTN_FIRE]);
    changeLoadout(infinite, 0, trade(DEFAULT_ORDER, ROCKET, CARPET));
    expect([q.loadout[2], q.ammo[ROCKET], q.ammo[CARPET]]).toEqual([CARPET, 0, INFINITE]);
  });

  it('gives you nothing for free, however often you change your mind', () => {
    for (const w of [online(), start(), online('Hard'), start(2, 'Hard')]) {
      const before = structuredClone(w.players);
      const orders = [other, trade(other, BOMB, IMPLOSION), trade(trade(other, GUN, FLASH), STRIKE, CARPET), DEFAULT_ORDER];
      for (let n = 0; n < 5; n++) for (const order of orders) changeLoadout(w, 0, order);
      expect(w.players).toEqual(before);
    }
  });

  it('is a fresh start in practice, whatever you have used', () => {
    const w = start(1);
    const [p] = w.players;
    p.ammo[TELEPORT] = 0;
    changeLoadout(w, 0, other);
    expect([p.loadout, p.ammo[KAMIKAZE]]).toEqual([other.slice(0, 6), 1]);
    p.ammo[GUN] = 3;
    changeLoadout(w, 0, DEFAULT_ORDER);
    expect([p.loadout, p.ammo[GUN], p.ammo[TELEPORT]]).toEqual([USUAL, 25, 1]);
  });

  it('works with any number of slots', () => {
    const w = start(2, 'Normal', { slots: 3 });
    const p = place(w, 0, 5, 5);
    changeLoadout(w, 0, [GUN, ROCKET, C4, ...DEFAULT_ORDER.filter((weapon) => ![GUN, ROCKET, C4].includes(weapon))]);
    expect([p.loadout, p.weapon]).toEqual([[GUN, ROCKET, C4], GUN]);
    const all = start(1, 'Normal', { slots: WEAPONS.length, online: true });
    for (const [n, weapon] of [...DEFAULT_ORDER.entries()].slice(1)) {
      run(all, 1, () => [btnWeapon(n)]);
      expect(all.players[0].weapon).toBe(weapon);
    }
  });

  it('leaves what you have found where it is', () => {
    const w = online('Hard');
    const p = place(w, 0, 5, 5);
    for (const kind of [CARPET, STRIKE]) w.items.push({ id: w.nextId++, i: at(5, 5), kind, n: 1 });
    run(w, 1);
    expect(p.loadout).toEqual([BOMB, CARPET, null, null, STRIKE, null]);
    // The airstrike moves to its new place, the carpet bomb has none and takes what is left.
    changeLoadout(w, 0, trade(DEFAULT_ORDER, GUN, STRIKE));
    expect(p.loadout).toEqual([BOMB, STRIKE, CARPET, null, null, null]);
    expect([p.ammo[CARPET], p.ammo[STRIKE]]).toEqual([1, 1]);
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
    const found = [CARPET, STRIKE, KAMIKAZE, GUN, FLASH];
    for (const kind of found) {
      drop(w, kind);
      expect(offerFor(p, w.items)).toBeNull();
      run(w, 1);
      expect([w.items, p.ammo[kind], p.weapon]).toEqual([[], 1, BOMB]);
    }
    // The airstrike has a place of its own. That of the gun was taken, so it went into the next empty one.
    expect(p.loadout).toEqual([BOMB, CARPET, KAMIKAZE, GUN, STRIKE, FLASH]);
    drop(w, CARPET);
    drop(w, IMPLOSION);
    run(w, 1);
    expect([p.ammo[CARPET], floor(w), offerFor(p, w.items)]).toEqual([2, [[HERE, IMPLOSION, 1]], { i: HERE, kind: IMPLOSION, instead: BOMB }]);
  });

  it('fills the last empty slot with the closest thing, and leaves the rest', () => {
    const w = start(2, 'Hard', { slots: 2 });
    const p = place(w, 0, 5.4, 5);
    Object.assign(p, { tx: 6, moving: true });
    w.items.push({ id: 900, i: at(6, 5), kind: CARPET, n: 1 }, { id: 901, i: at(5, 5), kind: STRIKE, n: 1 });
    run(w, 1, () => [0]);
    expect(p.loadout).toEqual([BOMB, p.x > 5.5 ? CARPET : STRIKE]);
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
    for (const kind of [GUN, CARPET]) {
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
    drop(w, CARPET);
    expect(offerFor(p, w.items)).toEqual({ i: HERE, kind: CARPET, instead: GUN });
    const events = take(w);
    expect(p.loadout).toEqual([BOMB, CARPET, ROCKET, C4, STRIKE, TELEPORT]);
    expect([p.weapon, p.ammo[CARPET], p.ammo[GUN]]).toEqual([CARPET, 1, 0]);
    expect(floor(w)).toEqual([[HERE, GUN, 17]]);
    expect(of(events, 'item-').map((e) => e.slice(2))).toEqual([[0, HERE, CARPET, 1]]);
    expect(of(events, 'item').map((e) => e.slice(2))).toEqual([[HERE, GUN, 17]]);
    // It does not jump back into your pocket. The same key gets it back.
    run(w, 5);
    expect(p.ammo[GUN]).toBe(0);
    take(w);
    expect([p.loadout, p.weapon, p.ammo[GUN]]).toEqual([USUAL, GUN, 17]);
    expect(floor(w)).toEqual([[HERE, CARPET, 1]]);
  });

  it('takes the slot of a weapon that is used up, if there is one, and leaves nothing behind', () => {
    const w = start();
    const p = at5(w);
    p.weapon = STRIKE;
    p.ammo[STRIKE] = p.ammo[TELEPORT] = p.ammo[ROCKET] = 0;
    // First the one in your hand, then the last one.
    for (const [kind, slot, hand] of [[CARPET, 4, CARPET], [KAMIKAZE, 5, CARPET], [IMPLOSION, 2, CARPET]]) {
      drop(w, kind);
      run(w, 2);
      expect(w.items).toHaveLength(1); // a used up weapon still has its slot
      expect(offerFor(p, w.items)?.instead).toBeNull();
      take(w);
      expect([p.loadout[slot], p.weapon, w.items]).toEqual([kind, hand, []]);
    }
    expect(p.loadout).toEqual([BOMB, GUN, IMPLOSION, C4, CARPET, KAMIKAZE]);
  });

  it('puts the crosshair away with the weapon it belongs to', () => {
    const w = start();
    const p = at5(w);
    Object.assign(p, { weapon: STRIKE, aiming: true });
    drop(w, CARPET);
    take(w);
    expect([p.weapon, p.aiming]).toEqual([CARPET, false]);
  });

  it('goes round everything that lies on one tile', () => {
    const w = start();
    const p = at5(w);
    p.weapon = GUN;
    drop(w, CARPET);
    drop(w, KAMIKAZE);
    const hands = [];
    for (let n = 0; n < 4; n++) {
      take(w);
      hands.push(p.weapon);
    }
    expect(hands).toEqual([CARPET, KAMIKAZE, GUN, CARPET]);
    expect(w.items).toHaveLength(2);
  });

  it('gives whoever comes along all of what you put down', () => {
    const w = start();
    const p = at5(w);
    p.weapon = GUN;
    drop(w, CARPET);
    take(w);
    place(w, 0, 20, 5);
    const q = place(w, 1, 5, 5);
    run(w, 1);
    expect([q.ammo[GUN], w.items]).toEqual([50, []]);
    // Something that never runs out stays that way.
    const endless = start(2, 'Infinite');
    const r = at5(endless);
    r.weapon = ROCKET;
    drop(endless, CARPET);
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
    w.items.push({ id: 900, i: at(6, 5), kind: CARPET, n: 1 });
    expect(take(w)).toEqual([]);
    drop(w, ITEM_FLAME);
    expect(offerFor(p, w.items)).toBeNull();
    run(w, 1);
    expect(p.flame).toBe(2);
    place(w, 0, 6, 5);
    p.alive = false;
    expect(take(w)).toEqual([]);
    expect(floor(w)).toEqual([[at(6, 5), CARPET, 1]]);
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
      const w = createWorld(mapIndex('Empty Box'), rules('Normal'), [{ name: 'A', order: [kind === GUN ? BOMB : GUN] }, { name: 'B' }], 1, { online: true, slots: 1 });
      place(w, 0, 8, 8, 4);
      place(w, 1, 28, 16);
      drop(w, kind);
      take(w);
      const p = w.players[0];
      expect([p.weapon, p.loadout]).toEqual([kind, [kind]]);
      // The ones with a crosshair aim with the first press and go off with the second.
      const events = run(w, 40, (t) => [t === 0 || t === 30 ? BTN_FIRE : t < 20 ? 4 : 0]);
      // A bomb only counts as gone for as long as it lies there.
      expect(kind === BOMB ? of(events, 'bomb').length : p.ammo[kind], WEAPONS[kind].name).toBe(kind === BOMB ? 1 : 0);
    }
  });

  it('still sets off C4 that lies around after you have put the rest down', () => {
    const w = start();
    const p = at5(w);
    p.weapon = C4;
    run(w, 1, () => [BTN_FIRE]);
    place(w, 0, 15, 12);
    drop(w, CARPET);
    take(w);
    expect(p.loadout).not.toContain(C4);
    const events = run(w, 3, (t) => [t === 0 ? BTN_SECOND : 0]);
    expect(of(events, 'blast').map((e) => e[1])).toEqual(['c4']);
  });

  it('cannot be used to get two for one in the buy menu', () => {
    const w = start();
    const p = at5(w);
    p.weapon = ROCKET;
    drop(w, CARPET);
    take(w);
    // The rocket lies on the floor, so there is nothing to trade in for it.
    changeLoadout(w, 0, trade(DEFAULT_ORDER, ROCKET, KAMIKAZE));
    expect([p.loadout, p.ammo[KAMIKAZE], p.ammo[ROCKET]]).toEqual([[BOMB, GUN, CARPET, C4, STRIKE, TELEPORT], 0, 0]);
    // The C4 is still there. Trading it in for another carpet bomb leaves its slot empty.
    changeLoadout(w, 0, trade(DEFAULT_ORDER, C4, CARPET));
    expect([p.loadout, p.ammo[CARPET], p.ammo[C4]]).toEqual([[BOMB, GUN, null, CARPET, STRIKE, TELEPORT], 2, 0]);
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
