import { describe, expect, it } from 'vitest';
import { BUY_TICKS, DEFAULT_ORDER, INFINITE, ITEM_FLAME, LOADOUT_SIZE, MAX_SLOTS, WEAPON, WEAPONS } from '../src/game/constants';
import { changeLoadout, createWorld, loadoutFor, type GameOptions } from '../src/game/engine';
import { offerFor } from '../src/game/player';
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

describe('changing the loadout in a round', () => {
  const other = trade(DEFAULT_ORDER, TELEPORT, KAMIKAZE);
  const loadouts = (w: World) => w.players.map((p) => p.loadout);

  it('counts at once during buy time, and not after it', () => {
    const w = start();
    changeLoadout(w, 0, other);
    expect(loadouts(w)).toEqual([other.slice(0, 6), USUAL]);
    const [p, q] = w.players;
    expect([p.ammo[KAMIKAZE], p.ammo[TELEPORT]]).toEqual([1, 0]);
    run(w, 1, () => [btnWeapon(5)]);
    expect(p.weapon).toBe(KAMIKAZE);
    w.tick = BUY_TICKS - 1;
    changeLoadout(w, 1, other);
    expect(q.loadout).toEqual(other.slice(0, 6));
    w.tick = BUY_TICKS;
    changeLoadout(w, 1, DEFAULT_ORDER);
    expect(q.loadout).toEqual(other.slice(0, 6));
    // Putting them in another order is always fine.
    changeLoadout(w, 1, trade(other, BOMB, KAMIKAZE));
    expect(q.loadout).toEqual([KAMIKAZE, GUN, ROCKET, C4, STRIKE, BOMB]);
    changeLoadout(w, 7, other); // nobody there
  });

  it('takes a weapon out of your hand if it is gone, and the crosshair with it', () => {
    const w = start();
    Object.assign(place(w, 0, 5, 5), { weapon: STRIKE, aiming: true });
    changeLoadout(w, 0, trade(DEFAULT_ORDER, STRIKE, CARPET));
    expect(w.players[0]).toMatchObject({ weapon: BOMB, aiming: false });
    changeLoadout(w, 0, trade(DEFAULT_ORDER, BOMB, CARPET));
    expect(w.players[0].weapon).toBe(CARPET);
  });

  it('never lets you trade in what you have already used', () => {
    const w = start();
    Object.assign(place(w, 0, 5, 5), { weapon: ROCKET });
    run(w, 1, () => [BTN_FIRE]);
    expect(w.shots).toHaveLength(1);
    changeLoadout(w, 0, trade(DEFAULT_ORDER, ROCKET, CARPET));
    expect(w.players[0].loadout).toEqual(USUAL);
    // Something else can still go.
    changeLoadout(w, 0, trade(DEFAULT_ORDER, C4, CARPET));
    expect(w.players[0].loadout).toEqual([BOMB, GUN, ROCKET, CARPET, STRIKE, TELEPORT]);
    expect(w.players[0].ammo[ROCKET]).toBe(1);
    // Never running out means never used.
    const infinite = start(2, 'Infinite');
    Object.assign(place(infinite, 0, 5, 5), { weapon: ROCKET });
    run(infinite, 1, () => [BTN_FIRE]);
    changeLoadout(infinite, 0, trade(DEFAULT_ORDER, ROCKET, CARPET));
    expect([infinite.players[0].loadout[2], infinite.players[0].ammo[ROCKET], infinite.players[0].ammo[CARPET]]).toEqual([CARPET, 0, INFINITE]);
  });

  it('gives you nothing for free, however often you change your mind', () => {
    const w = start();
    const before = [...w.players[0].ammo];
    for (let n = 0; n < 5; n++) for (const order of [other, trade(other, BOMB, IMPLOSION), DEFAULT_ORDER]) changeLoadout(w, 0, order);
    expect(w.players[0].ammo).toEqual(before);
    expect(loadouts(w)).toEqual([USUAL, USUAL]);
  });

  it('has no end in practice', () => {
    const w = start(1);
    w.tick = BUY_TICKS * 9;
    w.players[0].ammo[TELEPORT] = 0;
    changeLoadout(w, 0, other);
    expect(w.players[0].loadout).toEqual(other.slice(0, 6));
  });

  it('works with any number of slots: the keys of places that are not there do nothing', () => {
    const w = start(2, 'Normal', { slots: 3 });
    const p = place(w, 0, 5, 5);
    changeLoadout(w, 0, [GUN, ROCKET, C4, ...DEFAULT_ORDER.filter((weapon) => ![GUN, ROCKET, C4].includes(weapon))]);
    expect([p.loadout, p.weapon]).toEqual([[GUN, ROCKET, C4], GUN]);
    const events = run(w, 2, (t) => [btnWeapon(t ? 5 : 3)]);
    expect([p.weapon, of(events, 'sfx')]).toEqual([GUN, []]);
    const seen = [];
    for (let n = 0; n < 4; n++) {
      run(w, 1, () => [BTN_NEXT]);
      seen.push(p.weapon);
    }
    run(w, 1, () => [BTN_PREV]);
    expect([...seen, p.weapon]).toEqual([ROCKET, C4, GUN, ROCKET, GUN]);

    const all = start(1, 'Normal', { slots: WEAPONS.length, online: true });
    for (const [n, weapon] of [...DEFAULT_ORDER.entries()].slice(1)) {
      run(all, 1, () => [btnWeapon(n)]);
      expect(all.players[0].weapon).toBe(weapon);
    }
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

  it('is only needed for what you do not carry: the rest you pick up by walking over it', () => {
    for (const mode of ['Normal', 'Hard', 'Infinite']) {
      for (let kind = 0; kind <= ITEM_FLAME; kind++) {
        const w = start(2, mode, { online: true });
        const p = at5(w);
        const before = [...p.ammo, p.flame];
        drop(w, kind);
        run(w, 3);
        const isCarried = kind === ITEM_FLAME || USUAL.includes(kind);
        expect(w.items, `${mode} ${kind}`).toHaveLength(isCarried ? 0 : 1);
        expect([...p.ammo, p.flame]).toEqual(before.map((n, i) => (isCarried && i === kind ? n + 1 : n)));
        expect(offerFor(p, w.items, w.slots)?.kind).toBe(isCarried ? undefined : kind);
      }
    }
  });

  it('puts it in place of the weapon in your hand, which stays on the floor with what is left of it', () => {
    const w = start();
    const p = at5(w);
    p.weapon = GUN;
    p.ammo[GUN] = 17;
    drop(w, CARPET);
    expect(offerFor(p, w.items, w.slots)).toEqual({ i: HERE, kind: CARPET, instead: GUN });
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

  it('fills a slot with nothing left in it first, and then you keep what is in your hand', () => {
    // In Hard you start with a bomb, and five weapons that have nothing in them.
    const w = start(2, 'Hard', { online: true });
    const p = at5(w);
    expect([p.loadout, p.ammo.filter((n) => n > 0)]).toEqual([USUAL, [1]]);
    for (const kind of [CARPET, KAMIKAZE, IMPLOSION, FLASH, WEAPON.fortify]) {
      drop(w, kind);
      expect(offerFor(p, w.items, w.slots)?.instead).toBeNull();
      take(w);
      expect([p.weapon, p.ammo[kind], w.items]).toEqual([BOMB, 1, []]);
    }
    // The ones you want most were the last to go.
    expect(p.loadout).toEqual([BOMB, WEAPON.fortify, FLASH, IMPLOSION, KAMIKAZE, CARPET]);
    drop(w, GUN);
    expect(offerFor(p, w.items, w.slots)?.instead).toBe(BOMB);
    take(w);
    expect([p.loadout[0], p.weapon]).toEqual([GUN, GUN]);
    expect(floor(w)).toEqual([[HERE, BOMB, 1]]);
  });

  it('takes the place of the weapon in your hand if that one is used up, and leaves nothing behind', () => {
    const w = start();
    const p = at5(w);
    p.weapon = STRIKE;
    p.ammo[STRIKE] = p.ammo[TELEPORT] = 0;
    drop(w, CARPET);
    expect(offerFor(p, w.items, w.slots)?.instead).toBeNull();
    take(w);
    expect([p.loadout[4], p.weapon, p.loadout[5], w.items]).toEqual([CARPET, CARPET, TELEPORT, []]);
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
    expect(offerFor(p, w.items, w.slots)).toBeNull();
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
      expect(offerFor(p, w.items, w.slots)).toBeNull();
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

  it('closes the buy menu for this round, or you could have both', () => {
    const w = start();
    const p = at5(w);
    p.weapon = ROCKET;
    drop(w, CARPET);
    take(w);
    expect(p.swapped).toBe(true);
    const before = [...p.loadout];
    changeLoadout(w, 0, trade(DEFAULT_ORDER, C4, KAMIKAZE));
    expect(p.loadout).toEqual(before);
    // Not in practice, where you can have anything at any time.
    const alone = start(1);
    at5(alone).weapon = ROCKET;
    drop(alone, CARPET);
    take(alone);
    changeLoadout(alone, 0, trade(DEFAULT_ORDER, C4, KAMIKAZE));
    expect(alone.players[0].loadout).toEqual([BOMB, GUN, ROCKET, KAMIKAZE, STRIKE, TELEPORT]);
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
