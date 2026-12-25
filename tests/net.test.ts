// Plays whole online games between one host and several guests over a pretend internet
// connection with delay, jitter and packet loss, and checks that everybody sees the same game.

import { describe, expect, it } from 'vitest';
import { DEFAULT_ORDER, ITEM_FLAME, WEAPON, WEAPONS } from '../src/game/constants';
import { MAPS, isBorder } from '../src/game/maps';
import type { LiveRules } from '../src/game/modes';
import { trade } from '../src/game/shop';
import { BTN_FIRE, BTN_FREE, BTN_LOOK_AHEAD, BTN_NEXT, BTN_PACE, BTN_SECOND, BTN_STEP, BTN_TAKE, FLOOR, ShotKind, WALL, brick, btnElse, btnLook, btnTile, btnWeapon, type Dir, type GameEvent } from '../src/game/types';
import { decodeKeys, decodeSnapshot, encodeKeys, encodeSnapshot } from '../src/net/packets';
import { GuestSession } from '../src/play/guest';
import { HostSession } from '../src/play/host';
import type { FromHost } from '../src/play/messages';
import { DOWN, EVERYTHING, LEFT, RIGHT, at, mapIndex, rules, world } from './helpers';

interface Conditions {
  /** One way, in milliseconds. */
  delay: number;
  jitter: number;
  loss: number;
}

function random(seed: number) {
  let r = seed + 1;
  return () => (r = (r * 48271) % 2147483647) / 2147483647;
}

/** Someone mashing keys: mostly walking and looking around, sometimes shooting or changing weapon. `pace` is
 *  how often they hold the walk button, and they look where they walk just as often. */
function player(seed: number, fire = 0.03, pace = 0) {
  const rnd = random(seed);
  const any = () => Math.floor(rnd() * 5) as Dir;
  let dir = 0;
  let left = 0;
  return () => {
    if (--left <= 0) {
      dir = any() | btnElse(any()) | (pace && rnd() < pace ? BTN_LOOK_AHEAD : btnLook(any())) | (pace && rnd() < pace ? BTN_PACE : 0);
      left = 5 + Math.floor(rnd() * 40);
    }
    return dir | (rnd() < 0.1 ? BTN_STEP : 0) | (rnd() < 0.1 ? btnTile(Math.floor(rnd() * 540)) : 0) | (rnd() < fire ? BTN_FIRE : 0) | (rnd() < fire / 2 ? (rnd() < 0.5 ? BTN_NEXT : btnWeapon(Math.floor(rnd() * 12))) : 0) | (rnd() < fire / 9 ? BTN_SECOND : 0) | (rnd() < fire ? BTN_TAKE : 0);
  };
}

/** Everything but the kamikaze, which would end every round within seconds. */
const PEACEFUL = EVERYTHING.filter((weapon) => weapon !== WEAPON.kamikaze);

class Table {
  now = 1000;
  private mail: { at: number; run: () => void }[] = [];
  private rnd: () => number;
  host: HostSession;
  guests: GuestSession[] = [];
  hostEvents: GameEvent[] = [];
  guestEvents: GameEvent[][] = [];
  corrections: number[] = [];

  constructor(
    count: number,
    private net: Conditions,
    keys: (slot: number) => () => number,
    options: { map?: string; mode?: string; seed?: number; freeLook?: (slot: number) => boolean; order?: number[]; slots?: number; teams?: number; friendlyFire?: boolean; party?: boolean } = {},
  ) {
    this.rnd = random(options.seed ?? 5);
    // Most people have a keyboard to themselves, some share one.
    const isFree = options.freeLook ?? ((slot: number) => slot % 3 !== 2);
    /** Like the keyboard and controllers do it: every tick says whether they look around on their own. */
    const keysOf = (slot: number) => {
      const read = keys(slot);
      return () => read() | (isFree(slot) ? BTN_FREE : 0);
    };
    const hostKeys = keysOf(0);
    this.host = new HostSession({
      round: 7,
      map: mapIndex(options.map ?? 'Classic'),
      rules: rules(options.mode ?? 'Normal'),
      seats: Array.from({ length: count }, (_, i) => ({
        name: `P${i}`,
        freeLook: isFree(i),
        order: options.order ?? PEACEFUL,
        team: options.teams && i % options.teams,
      })),
      teams: options.teams,
      friendlyFire: options.friendlyFire,
      online: true,
      ownScreens: !options.party,
      party: options.party,
      slots: options.slots ?? EVERYTHING.length,
      mine: [0],
      seed: options.seed ?? 5,
      keys: () => hostKeys(),
      onEvent: (e) => this.hostEvents.push(e),
      onEnd: () => {},
    });
    for (let g = 1; g < count; g++) this.join(g, keysOf(g));
  }

  join(id: number, keys: () => number, slots = [id]) {
    let lastReliable = 0;
    const events: GameEvent[] = [];
    this.guestEvents.push(events);
    let guest: GuestSession | null = null;
    const start = (m: FromHost & { t: 'start' }) => {
      guest = new GuestSession({
        round: m.round,
        mine: m.mine,
        world: m.world,
        keys: () => keys(),
        sendFast: (data) => this.fast(() => this.host.onKeys(id, data)),
        onEvent: (e) => events.push(e),
      });
      this.guests.push(guest);
      const correct = (guest as any).own[0]?.mover;
      if (!correct) return;
      const original = correct.correct.bind(correct);
      correct.correct = (x: number, y: number) => {
        this.corrections.push(Math.hypot(x - correct.x, y - correct.y));
        original(x, y);
      };
    };
    this.host.addGuest(
      id,
      {
        // Reliable: never lost, never out of order, but a lost packet arrives a round trip late.
        send: (message) => {
          const copy = JSON.parse(JSON.stringify(message)) as FromHost;
          const late = this.rnd() < this.net.loss ? this.net.delay * 2 + 30 : 0;
          lastReliable = Math.max(lastReliable, this.now + this.net.delay + this.rnd() * this.net.jitter + late);
          this.mail.push({ at: lastReliable, run: () => (copy.t === 'start' ? start(copy) : guest!.onMessage(copy)) });
        },
        sendFast: (data) => this.fast(() => guest?.onSnapshot(data, this.now)),
      },
      slots,
    );
  }

  /** The host changes the rules in the middle of the round, and the guests hear of it with the room. */
  setRules(rules: LiveRules) {
    this.host.setRules(rules);
    for (const guest of this.guests) this.mail.push({ at: this.now + this.net.delay, run: () => guest.setRules(rules) });
  }

  private fast(run: () => void) {
    if (this.rnd() < this.net.loss) return;
    this.mail.push({ at: this.now + this.net.delay + this.rnd() * this.net.jitter, run });
  }

  /** Runs for some seconds; every computer has its own screen refresh, slightly out of step. */
  play(seconds: number, each?: () => void) {
    const end = this.now + seconds * 1000;
    while (this.now < end) {
      this.now += 1;
      const due = this.mail.filter((m) => m.at <= this.now).sort((a, b) => a.at - b.at);
      this.mail = this.mail.filter((m) => m.at > this.now);
      for (const m of due) m.run();
      if (Math.floor(this.now / 16.67) !== Math.floor((this.now - 1) / 16.67)) {
        this.host.advance(this.now);
        each?.();
      }
      this.guests.forEach((g, i) => {
        const shifted = this.now + 3 * (i + 1);
        if (Math.floor(shifted / 16.67) !== Math.floor((shifted - 1) / 16.67)) g.advance(this.now);
      });
    }
  }
}

const NETWORKS: Record<string, Conditions> = {
  'same city': { delay: 8, jitter: 4, loss: 0 },
  'across Europe on wifi': { delay: 35, jitter: 25, loss: 0.02 },
  'awful mobile connection': { delay: 90, jitter: 80, loss: 0.1 },
};

describe('packets', () => {
  it('survive the trip', () => {
    const ticks = [
      { seq: 70000, view: -3, btns: [1, 65535] },
      { seq: 70001, view: 123456, btns: [btnTile(539) | 65535, btnTile(0) | 9 | BTN_SECOND] },
      { seq: 70002, view: 1, btns: [BTN_SECOND | BTN_TAKE | 1, BTN_TAKE] },
      { seq: 70003, view: 1, btns: [BTN_FREE, btnTile(300) | BTN_FREE] },
      { seq: 70004, view: 1, btns: [BTN_PACE | BTN_LOOK_AHEAD | BTN_FREE | 3, BTN_PACE | BTN_TAKE | btnTile(539)] },
    ];
    expect(decodeKeys(encodeKeys(3, ticks))).toEqual({ round: 3, ticks, cursors: [null, null] });
    // At a party the crosshairs come along, anywhere on the board and up to its edges.
    for (const cursor of [{ x: 12.25, y: 7.75 }, { x: -0.5, y: -0.5 }, { x: 29.5, y: 17.5 }]) {
      expect(decodeKeys(encodeKeys(3, ticks, [null, cursor]))).toEqual({ round: 3, ticks, cursors: [null, cursor] });
      expect(decodeKeys(encodeKeys(3, ticks, [cursor, cursor])).cursors).toEqual([cursor, cursor]);
    }
    expect(decodeKeys(encodeKeys(3, ticks, [{ x: -9, y: 99 }, null])).cursors).toEqual([{ x: -0.5, y: 17.5 }, null]);

    const w = world(8, { mode: 'Infinite', online: true });
    w.tick = -17;
    w.players[5].loadout = [12, null, 0, 5, null];
    w.players[5].chosen = [12, 1, 0, 3, 2];
    Object.assign(w.players[5], { x: 12.34567, y: 3.3333, tx: 13, ty: 3, moving: true, dir: 4, aiming: true, ax: 29, ay: 17, weapon: 9, turnWait: 6 });
    w.players[2].alive = false;
    w.bombs.push({ id: 99999, x: 4.25, y: 6.5, range: 1, owner: 0, fuse: 9, hot: false, adrift: true });
    w.players[2].freeLook = true;
    [w.players[5].broken, w.players[2].broken] = [3, 400];
    const cursors = new Map([[0, { x: 3.5, y: 17.5 }], [7, { x: -0.5, y: 2 }]]);
    const s = decodeSnapshot(encodeSnapshot(3, w, 5, 77, [5, 2], cursors));
    expect(s.players.map((p) => p.cursor)).toEqual([{ x: 3.5, y: 17.5 }, null, null, null, null, null, null, { x: -0.5, y: 2 }]);
    expect(decodeSnapshot(encodeSnapshot(3, w, 5, 77, [5, 2])).players.every((p) => p.cursor === null)).toBe(true);
    expect(s.own.map((p) => p.freeLook)).toEqual([false, true]);
    expect(s.own.map((p) => p.broken)).toEqual([3, 255]); // nobody needs to know it better
    expect([s.round, s.tick, s.ack, s.sent]).toEqual([3, -17, 5, 77]);
    expect(s.players).toHaveLength(8);
    expect(s.players[5].x).toBeCloseTo(12.34567, 2);
    const { slot, x, y, tx, ty, weapon, ammo, loadout, chosen, aiming, ax, ay, moving, dir, turnWait } = w.players[5];
    expect(s.own[0]).toMatchObject({ slot, x, y, tx, ty, weapon, ammo, loadout, chosen, aiming, ax, ay, moving, dir, turnWait, alive: true });
    expect([s.own[1].loadout, s.own[1].chosen]).toEqual([EVERYTHING, w.players[2].chosen]);
    expect(s.own[1].alive).toBe(false);
    expect(s.bombs.get(99999)).toEqual({ x: 4.25, y: 6.5 });
  });
});

describe('online games', () => {
  const games = Object.entries(NETWORKS).flatMap(([name, net]) => [
    { name, net, options: { map: 'Crossroads', seed: 3 } },
    // With things falling at their feet all the time, which they pick up and swap for others.
    { name: `${name}, with three slots`, net, options: { map: 'Open Arena', seed: 8, order: DEFAULT_ORDER, slots: 3 } },
    { name: `${name}, with empty slots`, net, options: { map: 'Open Arena', seed: 9, order: DEFAULT_ORDER, slots: 9, mode: 'Hard' } },
  ]);
  for (const { name, net, options } of games) {
    it(`everyone ends up with the same game: ${name}`, () => {
      const table = new Table(8, net, (slot) => {
        const keys = player(slot * 31 + 7);
        return () => (table.now < 31_000 ? keys() : 0);
      }, options);
      const { world: w } = table.host;
      const rnd = random(77);
      let next = 60;
      table.play(38, () => {
        if (!('slots' in options) || w.tick < next || table.now > 31_000) return;
        next = w.tick + 20;
        const p = w.players[Math.floor(rnd() * 8)];
        const item = { id: w.nextId++, i: at(Math.round(p.x), Math.round(p.y)) + Math.floor(rnd() * 3) - 1, kind: Math.floor(rnd() * 14), n: 1 };
        w.items.push(item);
        (table.host as any).publish([['item', item.id, item.i, item.kind, 1]]);
      });
      expect(w.tick).toBeGreaterThan(1500);
      if ('slots' in options) {
        const swaps = table.hostEvents.filter((e) => e[0] === 'item' && e[4] !== 1); // put down with something else than one left
        const found = table.hostEvents.filter((e) => e[0] === 'item-' && e[4] < WEAPONS.length);
        expect(found.length).toBeGreaterThan(8);
        if (options.slots === 3) expect(swaps.length).toBeGreaterThan(0);
        // Whoever died has dropped what they had, and explosions have destroyed things.
        const deaths = table.hostEvents.filter((e) => e[0] === 'die').length;
        const burnt = table.hostEvents.filter((e) => e[0] === 'item-' && e[2] === -1).length;
        expect([deaths > 2, burnt > 8]).toEqual([true, true]);
      }
      expect(table.guests).toHaveLength(7);
      for (const g of table.guests) {
        const seen = g as any;
        expect([...seen.tiles]).toEqual([...w.tiles]);
        const byId = (a: { id: number }, b: { id: number }) => a.id - b.id;
        expect(seen.items.toSorted(byId)).toEqual(w.items.toSorted(byId));
        expect(seen.bombs.map((b: any) => [b.id, b.x, b.y])).toEqual(w.bombs.map((b) => [b.id, b.x, b.y]));
        expect(seen.alive).toEqual(w.players.map((p) => p.alive));
        expect(seen.winner).toBe(w.winner);
        expect(seen.shots.size).toBe(w.shots.length);
      expect(seen.charges.map((c: any) => [c.id, c.x, c.y, c.owner])).toEqual(w.charges.map((c) => [c.id, c.x, c.y, c.owner]));
        const me = seen.own[0].player;
        const host = w.players[me.slot];
        if (me.alive) expect([me.x, me.y, me.ammo, me.loadout, me.weapon, me.flame]).toEqual([host.x, host.y, host.ammo, host.loadout, host.weapon, host.flame]);
        expect(seen.grabbed.size).toBe(0);
      }
    });
  }

  it.each(MAPS.map((m, i) => [m.name, i] as const))('survives chaos with every weapon on %s', (name, i) => {
    const seconds = 6;
    const quiet = 1000 + seconds * 1000;
    const table = new Table(8, NETWORKS['across Europe on wifi'], (slot) => {
      const keys = player(slot * 13 + i * 97 + 1, 0.12);
      return () => (table.now < quiet ? keys() : 0);
    }, { map: name, mode: 'Infinite', seed: i + 1 });
    // Nobody dies, so that the shooting never stops.
    const w = table.host.world;
    const immortal = () => w.players.forEach((p) => (p.seen = Math.max(p.seen, w.tick + 1)));
    table.play(seconds, () => {
      immortal();
      for (const p of w.players) {
        expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
        if (p.alive) expect(w.tiles[Math.round(p.y) * 30 + Math.round(p.x)], `${p.name} in a wall`).not.toBe(WALL);
      }
      for (let c = 0; c < 540; c++) if (isBorder(c % 30, Math.floor(c / 30))) expect(w.tiles[c]).toBe(WALL);
    });
    table.play(9);
    for (const g of table.guests) {
      const seen = g as any;
      expect([...seen.tiles]).toEqual([...w.tiles]);
      expect(seen.items.map((it: any) => it.id).sort()).toEqual(w.items.map((it) => it.id).sort());
      expect(seen.bombs).toHaveLength(w.bombs.length);
      expect(seen.shots.size).toBe(w.shots.length);
      expect(seen.charges.map((c: any) => [c.id, c.x, c.y, c.owner])).toEqual(w.charges.map((c) => [c.id, c.x, c.y, c.owner]));
      expect(seen.alive).toEqual(w.players.map((p) => p.alive));
      expect(seen.ghosts).toHaveLength(0);
    }
  });

  it('your own player reacts to your keys at once and is hardly ever corrected', () => {
    const report: Record<string, string> = {};
    for (const [name, net] of Object.entries(NETWORKS)) {
      for (const free of [true, false]) {
        const options = { map: 'Open Arena', seed: 11, freeLook: () => free };
        const table = new Table(4, net, (slot) => player(slot * 17 + 3, 0.02), options);
        table.play(25);
        const big = table.corrections.filter((c) => c > 0.05).length;
        report[`${name}, ${free ? 'free look' : 'shared keyboard'}`] = `${big} of ${table.corrections.length}`;
        expect(big / table.corrections.length, name).toBeLessThan(0.02);
      }
    }
    console.log('corrections larger than 2 pixels:', report);
  });

  it('at any speed, with the walk button, and when the host changes it in the middle of the round', () => {
    for (const [name, net] of Object.entries(NETWORKS)) {
      for (const [speed, pace] of [[0.4, 0.5], [1, 0.7], [1.5, 2], [3, 3]]) {
        const usual = rules('Normal');
        const table = new Table(4, net, (slot) => {
          const keys = player(slot * 17 + 3, 0.01, 0.4);
          return () => (table.now < 13_000 ? keys() : 0);
        }, { map: 'Open Arena', seed: 11 });
        const w = table.host.world;
        const immortal = () => w.players.forEach((p) => (p.seen = Math.max(p.seen, w.tick + 1)));
        table.play(4, immortal);
        table.setRules({ ...usual, speed, pace });
        const before = table.corrections.length;
        table.play(1, immortal); // the change itself is a small jolt
        const from = table.corrections.length;
        expect(from).toBeGreaterThan(before);
        table.play(7, immortal);
        const step = (8 * speed * Math.max(1, pace)) / 60;
        const big = table.corrections.slice(from).filter((c) => c > Math.max(0.05, step / 2)).length;
        expect(big / (table.corrections.length - from), `${name} ${speed} ${pace}`).toBeLessThan(0.03);
        table.play(4, immortal);
        for (const g of table.guests) {
          const { player: me } = (g as any).own[0];
          const { x, y, dir } = w.players[me.slot];
          expect([me.x, me.y, me.dir], `${name} ${speed} ${pace}`).toEqual([x, y, dir]);
          // Everybody else is drawn where they are, too.
          for (const p of g.frame(table.now).players) expect(Math.hypot(p.x - w.players[p.slot].x, p.y - w.players[p.slot].y)).toBeLessThan(0.01);
        }
      }
    }
  });

  it('others move smoothly on your screen, however fast everybody is', () => {
    for (const [speed, pace] of [[0.5, 0.7], [1, 1], [2, 1.5], [3, 3]]) {
      let now = 1000;
      const rnd = random(7);
      const keys = () => (Math.floor(now / 800) % 2 === 0 ? RIGHT : LEFT) | btnLook(RIGHT) | BTN_PACE | BTN_FREE;
      let mail: { at: number; run: () => void }[] = [];
      const post = (run: () => void) => mail.push({ at: now + 8 + rnd() * 4, run });
      let guest: GuestSession | undefined;
      const seats = [{ name: 'A', freeLook: true }, { name: 'B', freeLook: true }];
      const host: HostSession = new HostSession({
        round: 1, map: mapIndex('Empty Box'), rules: { ...rules('Normal'), speed, pace }, seats, mine: [0], seed: 1, online: true, keys, onEvent: () => {}, onEnd: () => {},
      });
      const join = ({ mine, world: copy }: FromHost & { t: 'start' }) =>
        new GuestSession({ round: 1, mine, world: copy, keys, sendFast: (data) => post(() => host.onKeys(1, data)), onEvent: () => {} });
      host.addGuest(1, {
        send: (message) => {
          const copy = JSON.parse(JSON.stringify(message)) as FromHost;
          post(() => (copy.t === 'start' ? (guest = join(copy)) : guest!.onMessage(copy)));
        },
        sendFast: (data) => post(() => guest?.onSnapshot(data, now)),
      }, [1]);
      const step = (8 * speed * pace) / 60;
      const steps: number[][] = [[], []];
      let last = [NaN, NaN];
      for (let n = 0; n < 600; n++) {
        now += 1000 / 60;
        const due = mail.filter((m) => m.at <= now).sort((x, y) => x.at - y.at);
        mail = mail.filter((m) => m.at > now);
        for (const m of due) m.run();
        host.advance(now);
        guest?.advance(now);
        if (!guest) continue;
        // The host's player on the screen of the guest, and the other way round.
        const seen = [guest.frame(now).players[0].x, host.frame(now).players[1].x];
        if (n > 200) seen.forEach((x, i) => Math.abs(x - last[i]) > 0.01 && steps[i].push(Math.abs(x - last[i]) / step));
        last = seen;
      }
      // From one picture to the next they get as far as they walk in that time.
      for (const list of steps) {
        expect(list.length).toBeGreaterThan(80);
        expect(Math.max(...list), `${speed} x ${pace}`).toBeLessThan(2.2);
        expect(list.filter((moved) => moved > 1.3).length / list.length, `${speed} x ${pace}`).toBeLessThan(0.15);
      }
    }
  });

  it('an airstrike unlocks for a guest with the fifth block, and not a moment before', () => {
    let press = false;
    const table = new Table(2, NETWORKS['across Europe on wifi'], (slot) => () => {
      if (slot === 0 || !press) return 0;
      press = false;
      return BTN_FIRE | btnTile(at(20, 12));
    }, { map: 'Empty Box', order: [0, WEAPON.airstrike, 1], slots: 3 });
    table.play(3);
    const w = table.host.world;
    const [g] = table.guests;
    const [me] = (g as any).own.map((own: any) => own.player);
    w.players[1].weapon = WEAPON.airstrike;
    table.play(0.5);
    expect([me.weapon, me.ammo[WEAPON.airstrike], me.broken, me.aiming]).toEqual([WEAPON.airstrike, 1, 0, false]);
    for (const broken of [4, 5]) {
      w.players[1].broken = broken;
      table.play(0.5);
      expect(g.hud().players[1].broken).toBe(broken);
      press = true;
      table.play(0.03);
      expect(me.ammo[WEAPON.airstrike]).toBe(5 - broken); // known at once, before the host has said anything
      table.play(0.5);
      expect(w.players[1].ammo[WEAPON.airstrike]).toBe(5 - broken);
    }
    expect(table.guestEvents[0].filter((e) => e[0] === 'strike')).toHaveLength(1);
  });

  it('a bomb appears the moment you drop it, once, and never flickers', () => {
    let press = false;
    const table = new Table(2, NETWORKS['across Europe on wifi'], (slot) => () => {
      if (slot === 0 || !press) return 0;
      press = false;
      return BTN_FIRE;
    }, { map: 'Empty Box' });
    table.play(3);
    const [g] = table.guests;
    const mine = () => g.frame(table.now).bombs.length;
    expect(mine()).toBe(0);
    press = true;
    table.play(0.035);
    const counts = new Set<number>();
    table.play(2.7, () => counts.add(mine()));
    expect([...counts]).toEqual([1]);
    table.play(1);
    expect(mine()).toBe(0);
    expect(table.host.world.players[1].alive).toBe(false);
    expect(g.hud().players[1].alive).toBe(false);
  });

  it.each([
    ['without teams', {}],
    ['with the kamikaze', { order: EVERYTHING }],
    ['with what everybody carries at first', { order: DEFAULT_ORDER, slots: 6 }],
    ['in teams', { teams: 2 }],
    ['in teams with friendly fire and the kamikaze', { teams: 2, friendlyFire: true, order: EVERYTHING }],
  ])('what you saw is what happened: deaths on your screen match the host, %s', (_, options) => {
    let shown = 0;
    let wrong = 0;
    const winners = new Set<number>();
    for (let seed = 1; seed <= 12; seed++) {
      const table = new Table(4, NETWORKS['across Europe on wifi'], (slot) => player(slot * 7 + seed * 100, 0.05), { map: 'Open Arena', mode: 'Infinite', seed, ...options });
      table.play(20, () => {
        table.guests.forEach((g) => {
          const me = (g as any).own[0];
          if (me.doomed === null || me.checked) return;
          me.checked = true;
          shown++;
        });
      });
      table.play(1);
      for (const g of table.guests) {
        const me = (g as any).own[0];
        if (me.checked && table.host.world.players[me.player.slot].alive) wrong++;
        expect(g.hud().winner).toBe(table.host.world.winner);
        expect(g.hud().players.map((p) => p.alive)).toEqual(table.host.world.players.map((p) => p.alive));
      }
      if (table.host.world.winner !== null) winners.add(table.host.world.winner);
    }
    console.log(`deaths shown early: ${shown}, taken back: ${wrong}, winners: ${[...winners].sort()}`);
    expect(shown).toBeGreaterThan(10);
    expect(wrong).toBe(0);
    expect(winners.size).toBeGreaterThan(1);
    if ('teams' in options) expect([-1, 0, 1]).toEqual(expect.arrayContaining([...winners]));
  });

  it('your screen answers a key in the same tick, however slow the connection', () => {
    let key = 0;
    const table = new Table(2, NETWORKS['awful mobile connection'], (slot) => () => (slot === 1 ? key : 0), { map: 'Empty Box' });
    table.play(3);
    const [g] = table.guests;
    const seen = () => g.frame(table.now).players[1];
    const { x } = seen();
    key = LEFT | btnLook(DOWN);
    table.play(0.034); // two refreshes of the screen: the key, and the step it caused
    expect(seen().x).toBeLessThan(x);
    expect(seen()).toMatchObject({ dir: DOWN, moving: true });
  });

  it.each([true, false])('walking against a brick that breaks does not jerk you around (free look: %s)', (free) => {
    const options = { map: 'Empty Box', freeLook: () => free };
    const table = new Table(3, NETWORKS['across Europe on wifi'], (slot) => () => (slot === 1 ? LEFT : 0), options);
    const w = table.host.world;
    table.play(0.5);
    for (const tiles of [w.tiles, ...table.guests.map((g) => (g as any).tiles)]) tiles[at(20, 1)] = brick(5);
    table.play(3);
    expect(w.players[1].x).toBe(21);
    table.corrections = [];
    w.shots.push({ id: 7777, kind: ShotKind.Blockbuster, x: 12, y: 1, dir: 4, owner: 0, hp: 2, clear: true, wait: 0, hit: [] });
    table.play(2.5);
    expect(w.tiles[at(20, 1)]).toBe(FLOOR);
    expect(w.players[1].x).toBeLessThan(18);
    expect(Math.max(...table.corrections)).toBeLessThan(0.05);
  });

  it('the buy menu works for guests: at once in buy time, and not after it', () => {
    const table = new Table(3, NETWORKS['across Europe on wifi'], () => () => 0, { map: 'Empty Box', order: DEFAULT_ORDER, slots: 6 });
    table.play(2);
    const g = table.guests.find((other) => (other as any).own[0].player.slot === 1)!;
    const carried = () => [table.host.world.players[1].loadout, g.hud().players[1].loadout];
    const usual = DEFAULT_ORDER.slice(0, 6);
    expect(g.hud().buyTime).toBe(10);
    expect(carried()).toEqual([usual, usual]);
    const order = trade(DEFAULT_ORDER, WEAPON.gun, WEAPON.kamikaze);
    const next = order.slice(0, 6);
    table.host.setOrders(1, [order]);
    table.play(0.5);
    expect(carried()).toEqual([next, next]);
    expect(g.hud().players[1].ammo[WEAPON.kamikaze]).toBe(1);
    expect(table.host.world.players[0].loadout).toEqual(usual);
    table.play(10);
    expect([g.hud().buyTime, table.host.hud().buyTime]).toEqual([0, 0]);
    table.host.setOrders(1, [DEFAULT_ORDER]);
    table.host.setOrders(9, [DEFAULT_ORDER]); // somebody who is not there
    table.play(0.5);
    expect(carried()).toEqual([next, next]);
  });

  it.each(Object.entries(NETWORKS))('a guest takes something from the floor at once, and the host agrees: %s', (_, net) => {
    let press = 0;
    const table = new Table(3, net, (slot) => () => {
      if (slot !== 1) return 0;
      const btn = press;
      press = 0;
      return btn;
    }, { map: 'Empty Box', order: DEFAULT_ORDER, slots: 6 });
    table.play(3);
    const g = table.guests.find((other) => (other as any).own[0].player.slot === 1)!;
    const w = table.host.world;
    const [, p] = w.players;
    const me = () => g.hud().players[1];
    expect(me().offer).toBeNull();
    // Something falls on the floor right where the guest stands.
    const here = at(Math.round(p.x), Math.round(p.y));
    const drop = (kind: number) => {
      w.items.push({ id: w.nextId, i: here, kind, n: 1 });
      (table.host as any).publish([['item', w.nextId++, here, kind, 1]]);
      table.play(1);
    };
    drop(WEAPON.fortify);
    // The bomb always stays, so it would take the last slot.
    expect(me().offer).toEqual({ i: here, kind: WEAPON.fortify, instead: WEAPON.carpet });
    press = btnWeapon(1);
    table.play(1);
    expect(me().offer).toEqual({ i: here, kind: WEAPON.fortify, instead: WEAPON.gun });
    press = BTN_TAKE;
    table.play(0.034); // two refreshes of the screen
    expect([me().weapon, me().ammo[WEAPON.fortify], me().loadout[1]]).toEqual([WEAPON.fortify, 1, WEAPON.fortify]);
    expect(p.weapon).toBe(WEAPON.gun); // the host has not even heard of it
    const weapons = new Set<number>();
    table.play(2, () => weapons.add(me().weapon));
    expect([...weapons]).toEqual([WEAPON.fortify]); // it never goes back and forth
    expect([p.weapon, p.loadout]).toEqual([WEAPON.fortify, me().loadout]);
    // What they put down is there for everybody.
    for (const other of table.guests) expect((other as any).items).toEqual(w.items);
    expect(w.items).toEqual([{ id: expect.any(Number), i: here, kind: WEAPON.gun, n: 25 }]);
    expect(me().offer).toEqual({ i: here, kind: WEAPON.gun, instead: WEAPON.fortify });
    press = BTN_TAKE;
    table.play(2);
    expect([p.weapon, me().weapon, p.loadout]).toEqual([WEAPON.gun, WEAPON.gun, DEFAULT_ORDER.slice(0, 6)]);
  });

  /** Every value in a row that is not the same as the one before it. */
  const changes = <T>(values: T[]) => values.filter((value, i) => i === 0 || value !== values[i - 1]);

  it.each(Object.entries(NETWORKS))('a guest picks things up the moment they touch them, once, and nothing flickers: %s', (_, net) => {
    let walk = 0;
    const table = new Table(3, net, (slot) => () => (slot === 1 ? walk : 0), { map: 'Empty Box', order: DEFAULT_ORDER, slots: 6 });
    table.play(3);
    const n = table.guests.findIndex((other) => (other as any).own[0].player.slot === 1);
    const g = table.guests[n];
    const w = table.host.world;
    const [, p] = w.players;
    for (const [i, kind] of [[at(p.x - 4, p.y), WEAPON.gun], [at(p.x - 7, p.y), ITEM_FLAME]]) {
      w.items.push({ id: w.nextId, i, kind, n: 1 });
      (table.host as any).publish([['item', w.nextId++, i, kind, 1]]);
    }
    table.play(1);
    walk = LEFT;
    const seen: { bullets: number; flame: number; items: number; host: number }[] = [];
    table.play(2, () => {
      const { ammo, flame } = g.hud().players[1];
      seen.push({ bullets: ammo[WEAPON.gun], flame, items: g.frame(table.now).items.length, host: p.ammo[WEAPON.gun] });
    });
    expect(changes(seen.map((s) => s.bullets))).toEqual([25, 26]);
    expect(changes(seen.map((s) => s.flame))).toEqual([1, 2]);
    expect(changes(seen.map((s) => s.items))).toEqual([2, 1, 0]);
    // It does not have to wait for the host.
    expect(seen.findIndex((s) => s.bullets === 26)).toBeLessThan(seen.findIndex((s) => s.host === 26));
    expect(table.guestEvents[n].filter((e) => e[0] === 'item-').map((e) => e.slice(2))).toEqual([[1, at(24, 1), WEAPON.gun, 1], [1, at(21, 1), ITEM_FLAME, 1]]);
    expect((g as any).grabbed.size).toBe(0);
  });

  it.each(Object.entries(NETWORKS))('whoever dies leaves everything behind, and the next blast takes it, in the same picture on every screen: %s', (_, net) => {
    const table = new Table(4, net, () => () => 0, { map: 'Empty Box', order: DEFAULT_ORDER, slots: 6 });
    table.play(3);
    const w = table.host.world;
    const bomb = (x: number, y: number, fuse: number) => {
      const b = { id: w.nextId++, x, y, range: 3, owner: 0, fuse, hot: false, adrift: false };
      w.bombs.push(b);
      (table.host as any).publish([['bomb', b.id, x, y, 0, fuse]]);
    };
    const victim = w.players[3];
    const [x, y] = [victim.x, victim.y];
    // With a slow connection the guests do not always get there in order.
    const eventsOf = (g: GuestSession) => table.guestEvents[(g as any).own[0].player.slot - 1];
    const screens = [[table.host, table.hostEvents] as const, ...table.guests.map((g) => [g, eventsOf(g)] as const)];
    bomb(x, y, 60);
    bomb(x - 1, y - 1, 240); // out of its reach, or it would go off as well
    let isBetween = 0;
    table.play(6, () => {
      for (const [screen, events] of screens) {
        const { items, blasts, players } = screen.frame(table.now);
        const seen = events.flatMap((e) => (e[0] === 'blast' ? [e[2]] : []));
        const count = seen.length;
        if (count === 2) expect(items.filter((item) => seen[1].includes(item.i))).toEqual([]);
        if (count === 1 && items.length > 0) {
          expect([items.length, players[3].alive]).toEqual([7, false]);
          expect(new Set(items.map((item) => item.i)).size).toBe(7);
          isBetween++;
        }
        if (count === 0) expect([items, blasts]).toEqual([[], []]);
      }
    });
    expect(isBetween).toBeGreaterThan(300);
    expect(table.hostEvents.filter((e) => e[0] === 'blast')).toHaveLength(2);
    const burnt = table.hostEvents.filter((e) => e[0] === 'item-');
    expect([burnt.length > 2, w.items.length > 1, burnt.length + w.items.length]).toEqual([true, true, 7]);
    expect(burnt.every((e) => e[2] === -1)).toBe(true);
    for (const g of table.guests) {
      expect(eventsOf(g).filter((e) => e[0] === 'item-')).toEqual(burnt);
      expect((g as any).items).toEqual(w.items);
    }
  });

  it('two people reach for the same thing: the host decides, and both screens agree', () => {
    let isOff = false;
    const table = new Table(2, NETWORKS['across Europe on wifi'], (slot) => () => (isOff ? (slot === 0 ? RIGHT : LEFT) : 0), { map: 'Empty Box', order: DEFAULT_ORDER, slots: 6 });
    table.play(3);
    const w = table.host.world;
    const [g] = table.guests;
    // One on either side of it.
    const [a, b] = w.players;
    Object.assign(a, { x: 9, y: 5, tx: 9, ty: 5 });
    Object.assign(b, { x: 11, y: 5, tx: 11, ty: 5 });
    w.items.push({ id: 900, i: at(10, 5), kind: WEAPON.gun, n: 1 });
    (table.host as any).publish([['item', 900, at(10, 5), WEAPON.gun, 1]]);
    table.play(1);
    isOff = true;
    let most = 0;
    table.play(1.5, () => (most = Math.max(most, g.hud().players[1].ammo[WEAPON.gun])));
    expect(most).toBe(26); // for a moment they thought it was theirs
    expect([a.ammo[WEAPON.gun], b.ammo[WEAPON.gun], g.hud().players[1].ammo[WEAPON.gun]]).toEqual([26, 25, 25]);
    expect([w.items, (g as any).items, (g as any).grabbed.size]).toEqual([[], [], 0]);
  });

  it('carries on when a guest leaves, and lets a late guest watch', () => {
    const table = new Table(3, NETWORKS['same city'], (slot) => player(slot + 40, 0), { map: 'The Grid' });
    table.play(4);
    table.host.removeGuest(1);
    table.play(1);
    expect(table.host.world.players.map((p) => p.alive)).toEqual([true, false, true]);
    expect(table.hostEvents.some((e) => e[0] === 'die' && e[3] === 'left')).toBe(true);

    let copy: any;
    table.host.addGuest(9, { send: (m) => m.t === 'start' && (copy = JSON.parse(JSON.stringify(m))), sendFast: () => {} }, []);
    const watcher = new GuestSession({ round: 7, mine: [], world: copy.world, keys: () => 0, sendFast: () => {}, onEvent: () => {} });
    const frame = watcher.frame(table.now);
    expect(frame.players).toHaveLength(3);
    expect([...frame.tiles]).toEqual([...table.host.world.tiles]);
  });

  it('people who join in the middle of a wild round see the same game', () => {
    const table = new Table(4, NETWORKS['same city'], (slot) => {
      const keys = player(slot + 70, 0.15);
      return () => (table.now < 13_000 ? keys() : 0);
    }, { map: 'The Quarry', mode: 'Infinite', seed: 8 });
    for (let id = 10; id < 40; id++) {
      table.play(0.3 + (id % 7) * 0.0123);
      table.join(id, () => 0, []);
    }
    table.play(9);
    const { world: w } = table.host;
    expect(table.guests).toHaveLength(33);
    for (const g of table.guests) {
      const seen = g as any;
      expect([...seen.tiles]).toEqual([...w.tiles]);
      expect(seen.items.map((i: any) => i.id).sort()).toEqual(w.items.map((i) => i.id).sort());
      expect(seen.bombs).toHaveLength(w.bombs.length);
      expect(seen.shots.size).toBe(w.shots.length);
      expect(seen.charges.map((c: any) => [c.id, c.x, c.y, c.owner])).toEqual(w.charges.map((c) => [c.id, c.x, c.y, c.owner]));
      expect(seen.alive).toEqual(w.players.map((p) => p.alive));
    }
  });

  it('pauses for everyone and resumes in step', () => {
    const table = new Table(2, NETWORKS['same city'], (slot) => player(slot + 9, 0), { map: 'Empty Box' });
    table.play(3);
    table.host.setPaused(true);
    table.play(5);
    const { tick } = table.host.world;
    expect(table.guests[0].hud()).toMatchObject({ paused: true, waiting: false });
    table.host.setPaused(false);
    table.play(2);
    expect(table.host.world.tick - tick).toBeCloseTo(120, -1);
    expect(table.guests[0].hud().paused).toBe(false);
    expect(Math.abs((table.guests[0] as any).screen - table.host.world.tick)).toBeLessThan(8);
  });

  it('recovers quickly when the host computer stalls for a moment', () => {
    const table = new Table(3, NETWORKS['same city'], (slot) => player(slot + 9, 0), { map: 'Empty Box' });
    table.play(4);
    const { advance } = table.host;
    table.host.advance = () => {};
    table.play(0.6);
    table.host.advance = advance;
    table.play(1.2);
    for (const g of table.guests) {
      const behind = table.host.world.tick - (g as any).screen;
      expect(behind).toBeGreaterThan(2);
      expect(behind).toBeLessThan(8);
    }
  });

  it('bombs keep their fuse while the game is paused', () => {
    const table = new Table(2, NETWORKS['same city'], () => () => 0, { map: 'Empty Box' });
    table.play(2);
    table.host.world.players[0].weapon = WEAPON.bomb;
    table.host.world.bombs.push({ id: 1, x: 10, y: 10, range: 1, owner: 0, fuse: 100, hot: false, adrift: false });
    table.host.setPaused(true);
    table.play(10);
    expect(table.host.world.bombs[0].fuse).toBe(100);
  });
});

describe('a party', () => {
  /** Everybody draws circles with their mouse, each in a place of their own. */
  const circle = (slot: number, time: number) => {
    const angle = (time / 1000) * 3 + slot;
    return { x: 6 + 6 * (slot % 4) + 4 * Math.cos(angle), y: 8.5 + 5 * Math.sin(angle) };
  };
  const start = (net: Conditions, party: boolean, players = 4) => {
    const table = new Table(players, net, () => () => 0, { map: 'Empty Box', party });
    const slotOf = (g: GuestSession) => (g as any).own[0].player.slot as number;
    const point = (isPointing: (slot: number) => boolean = () => true) => {
      const own = (slot: number) => (isPointing(slot) ? [{ slot, ...circle(slot, table.now) }] : []);
      table.host.share(own(0));
      for (const g of table.guests) g.share(own(slotOf(g)));
    };
    const screens = () => [[0, table.host] as const, ...table.guests.map((g) => [slotOf(g), g] as const)];
    return { table, point, screens };
  };

  it.each(Object.entries(NETWORKS))('shows everybody the crosshairs of everybody else, smoothly and a moment later: %s', (name, net) => {
    const { table, point, screens } = start(net, true);
    table.play(3, point);
    /** How late they are: the moment on their circle that is closest to what is on screen. */
    const late: Record<'host' | 'guest', number[]> = { host: [], guest: [] };
    const last = new Map<string, { x: number; y: number }>();
    let farthest = 0;
    let jump = 0;
    table.play(4, () => {
      point();
      for (const [own, screen] of screens()) {
        const { pointers } = screen.frame(table.now);
        expect(pointers.map((p) => p.slot).sort()).toEqual([0, 1, 2, 3].filter((slot) => slot !== own));
        for (const { slot, x, y } of pointers) {
          let best = { delay: 0, off: Infinity };
          for (let delay = 0; delay <= 1000; delay += 5) {
            const from = circle(slot, table.now - delay);
            const off = Math.hypot(x - from.x, y - from.y);
            if (off < best.off) best = { delay, off };
          }
          farthest = Math.max(farthest, best.off);
          late[own === 0 ? 'host' : 'guest'].push(best.delay);
          const before = last.get(`${own} ${slot}`);
          if (before) jump = Math.max(jump, Math.hypot(x - before.x, y - before.y));
          last.set(`${own} ${slot}`, { x, y });
        }
      }
    });
    const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;
    console.log(`crosshairs, ${name}: ${mean(late.host).toFixed(0)} ms late at the host, ${mean(late.guest).toFixed(0)} ms at the guests, up to ${jump.toFixed(2)} tiles from picture to picture`);
    expect(farthest).toBeLessThan(0.4);
    // They move 0.25 tiles from one picture to the next.
    expect(jump).toBeLessThan(name === 'awful mobile connection' ? 3 : 0.75);
    if (name === 'same city') expect([mean(late.host) < 60, mean(late.guest) < 110]).toEqual([true, true]);
  });

  it('forgets the crosshair of whoever does not point any more, or leaves', () => {
    const { table, point, screens } = start(NETWORKS['same city'], true);
    table.play(2, point);
    table.play(1, () => point((slot) => slot !== 1 && slot !== 0));
    for (const [own, screen] of screens()) expect(screen.frame(table.now).pointers.map((p) => p.slot).sort()).toEqual([2, 3].filter((slot) => slot !== own));
    table.host.removeGuest(3);
    table.play(1, () => point((slot) => slot === 2));
    for (const [own, screen] of screens().filter(([slot]) => slot !== 3)) expect(screen.frame(table.now).pointers.map((p) => p.slot)).toEqual(own === 2 ? [] : [2]);
  });

  it('is the only time anybody hears about it', () => {
    const { table, point, screens } = start(NETWORKS['same city'], false);
    table.play(2, point);
    for (const [, screen] of screens()) {
      expect(screen.party).toBe(false);
      expect(screen.frame(table.now).pointers).toEqual([]);
    }
  });

  it('has no flashbangs, but the buy time of every online game', () => {
    const { table } = start(NETWORKS['same city'], true, 2);
    table.play(2);
    const { world } = table.host;
    expect([world.online, world.ownScreens, world.rules.start[WEAPON.flashbang]]).toEqual([true, false, 0]);
    for (const p of world.players) expect([p.chosen.includes(WEAPON.flashbang), p.ammo[WEAPON.flashbang]]).toEqual([false, 0]);
    expect(table.guests[0].hud().buyTime).toBe(10);
  });
});
