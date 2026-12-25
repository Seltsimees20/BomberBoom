// Plays whole online games between one host and several guests over a pretend internet
// connection with delay, jitter and packet loss, and checks that everybody sees the same game.

import { describe, expect, it } from 'vitest';
import { DEFAULT_ORDER, WEAPON, WEAPONS } from '../src/game/constants';
import { MAPS, isBorder } from '../src/game/maps';
import { trade } from '../src/game/shop';
import { BTN_FIRE, BTN_NEXT, BTN_SECOND, BTN_STEP, BTN_TAKE, FLOOR, ShotKind, WALL, brick, btnElse, btnLook, btnTile, btnWeapon, type Dir, type GameEvent } from '../src/game/types';
import { decodeKeys, decodeSnapshot, encodeKeys, encodeSnapshot } from '../src/net/packets';
import { GuestSession } from '../src/play/guest';
import { HostSession } from '../src/play/host';
import type { FromHost } from '../src/play/messages';
import { DOWN, EVERYTHING, LEFT, at, mapIndex, rules, world } from './helpers';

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

/** Someone mashing keys: mostly walking and looking around, sometimes shooting or changing weapon. */
function player(seed: number, fire = 0.03) {
  const rnd = random(seed);
  const any = () => Math.floor(rnd() * 5) as Dir;
  let dir = 0;
  let left = 0;
  return () => {
    if (--left <= 0) {
      dir = any() | btnElse(any()) | btnLook(any());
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
    options: { map?: string; mode?: string; seed?: number; freeLook?: (slot: number) => boolean; order?: number[]; slots?: number; teams?: number; friendlyFire?: boolean } = {},
  ) {
    this.rnd = random(options.seed ?? 5);
    const hostKeys = keys(0);
    this.host = new HostSession({
      round: 7,
      map: mapIndex(options.map ?? 'Classic'),
      rules: rules(options.mode ?? 'Normal'),
      // Most people have a keyboard to themselves, some share one.
      seats: Array.from({ length: count }, (_, i) => ({
        name: `P${i}`,
        freeLook: (options.freeLook ?? ((slot) => slot % 3 !== 2))(i),
        order: options.order ?? PEACEFUL,
        team: options.teams && i % options.teams,
      })),
      teams: options.teams,
      friendlyFire: options.friendlyFire,
      online: true,
      slots: options.slots ?? EVERYTHING.length,
      mine: [0],
      seed: options.seed ?? 5,
      keys: () => hostKeys(),
      onEvent: (e) => this.hostEvents.push(e),
      onEnd: () => {},
    });
    for (let g = 1; g < count; g++) this.join(g, keys(g));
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
    const ticks = [{ seq: 70000, view: -3, btns: [1, 32767] }, { seq: 70001, view: 123456, btns: [btnTile(539) | 32767, btnTile(0) | 9 | BTN_SECOND] }, { seq: 70002, view: 1, btns: [BTN_SECOND | BTN_TAKE | 1, BTN_TAKE] }];
    expect(decodeKeys(encodeKeys(3, ticks))).toEqual({ round: 3, ticks });

    const w = world(8, { mode: 'Infinite', online: true });
    w.tick = -17;
    w.players[5].loadout = [12, 0, 5];
    w.players[5].swapped = true;
    Object.assign(w.players[5], { x: 12.34567, y: 3.3333, tx: 13, ty: 3, moving: true, dir: 4, aiming: true, ax: 29, ay: 17, weapon: 9, turnWait: 6 });
    w.players[2].alive = false;
    w.bombs.push({ id: 99999, x: 4.25, y: 6.5, range: 1, owner: 0, fuse: 9, hot: false, adrift: true });
    const s = decodeSnapshot(encodeSnapshot(3, w, 5, 77, [5, 2]));
    expect([s.round, s.tick, s.ack, s.sent]).toEqual([3, -17, 5, 77]);
    expect(s.players).toHaveLength(8);
    expect(s.players[5].x).toBeCloseTo(12.34567, 2);
    const { slot, x, y, tx, ty, weapon, ammo, loadout, aiming, ax, ay, moving, dir, turnWait } = w.players[5];
    expect(s.own[0]).toMatchObject({ slot, x, y, tx, ty, weapon, ammo, loadout, aiming, ax, ay, moving, dir, turnWait, alive: true, swapped: true });
    expect([s.own[1].loadout, s.own[1].swapped]).toEqual([EVERYTHING, false]);
    expect(s.own[1].alive).toBe(false);
    expect(s.bombs.get(99999)).toEqual({ x: 4.25, y: 6.5 });
  });
});

describe('online games', () => {
  const games = Object.entries(NETWORKS).flatMap(([name, net]) => [
    { name, net, options: { map: 'Crossroads', seed: 3 } },
    // With few slots they take things from the floor and put others down all the time.
    { name: `${name}, with three slots`, net, options: { map: 'The Quarry', seed: 8, order: DEFAULT_ORDER, slots: 3 } },
  ]);
  for (const { name, net, options } of games) {
    it(`everyone ends up with the same game: ${name}`, () => {
      const table = new Table(8, net, (slot) => {
        const keys = player(slot * 31 + 7);
        return () => (table.now < 31_000 ? keys() : 0);
      }, options);
      table.play(38);
      const { world: w } = table.host;
      expect(w.tick).toBeGreaterThan(1500);
      if ('slots' in options) {
        const taken = table.hostEvents.filter((e) => e[0] === 'item-' && !DEFAULT_ORDER.slice(0, 3).includes(e[4]) && e[4] < WEAPONS.length);
        expect(taken.length).toBeGreaterThan(3);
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
        if (me.alive) expect([me.x, me.y, me.ammo, me.loadout, me.weapon, me.swapped]).toEqual([host.x, host.y, host.ammo, host.loadout, host.weapon, host.swapped]);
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
    const order = trade(DEFAULT_ORDER, WEAPON.bomb, WEAPON.kamikaze);
    const next = order.slice(0, 6);
    table.host.setOrders(1, [order]);
    table.play(0.5);
    expect(carried()).toEqual([next, next]);
    expect(g.hud().players[1].weapon).toBe(WEAPON.gun); // the bomb it had in hand is gone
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
    drop(WEAPON.carpet);
    expect(me().offer).toEqual({ i: here, kind: WEAPON.carpet, instead: WEAPON.bomb });
    press = BTN_TAKE;
    table.play(0.034); // two refreshes of the screen
    expect([me().weapon, me().ammo[WEAPON.carpet], me().loadout[0]]).toEqual([WEAPON.carpet, 1, WEAPON.carpet]);
    expect(p.weapon).toBe(WEAPON.bomb); // the host has not even heard of it
    const weapons = new Set<number>();
    table.play(2, () => weapons.add(me().weapon));
    expect([...weapons]).toEqual([WEAPON.carpet]); // it never goes back and forth
    expect([p.weapon, p.loadout, p.swapped]).toEqual([WEAPON.carpet, me().loadout, true]);
    expect(me().swapped).toBe(true);
    // What they put down is there for everybody.
    for (const other of table.guests) expect((other as any).items).toEqual(w.items);
    expect(w.items).toEqual([{ id: expect.any(Number), i: here, kind: WEAPON.bomb, n: 1 }]);
    expect(me().offer).toEqual({ i: here, kind: WEAPON.bomb, instead: WEAPON.carpet });
    press = BTN_TAKE;
    table.play(2);
    expect([p.weapon, me().weapon, p.loadout]).toEqual([WEAPON.bomb, WEAPON.bomb, DEFAULT_ORDER.slice(0, 6)]);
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
