import { describe, expect, it, afterEach, beforeEach, vi } from 'vitest';
import { Crier, RoomList, guessPing, type OpenRoom, type Place, type Shout } from '../src/app/search';
import { Gate, WORKLET } from '../src/audio/audio';
import { Bot, recruit } from '../src/game/bots';
import { DEFAULT_ORDER, FATE, FATES, ITEM_FLAME, TPS, WEAPON, WEAPONS, MAX_PLAYERS } from '../src/game/constants';
import { MAPS } from '../src/game/maps';
import { MODES, type LiveRules } from '../src/game/modes';
import {
  AMMO, BLOCK, BURST_PISTOL, COUNTER, GRENADES, GUNS, KIT, MAIN_SLOT, MOST, PISTOLS, PISTOL_SLOT, REVOLVER, RIFLE, SHOTGUN, SNIPER, TERRORISTS, WARES,
  richOutfit, slotOf as armSlotOf,
} from '../src/game/plant';
import { punish } from '../src/game/engine';
import { trade } from '../src/game/shop';
import { BIG_MAPS, Zone, zoneAt } from '../src/game/sites';
import {
  BTN_FIRE, BTN_FREE, BTN_LOOK_AHEAD, BTN_NEXT, BTN_PACE, BTN_SECOND, BTN_STEP, BTN_TAKE, FLOOR, ShotKind, StrikeKind, USUAL, WALL, block, brick,
  btnElse, btnLook, btnTile, btnWeapon, columnOf, isBorder, packOrders, readOrders, rowOf, tileAt, type Dir, type GameEvent, type Item,
  type Orders, type Player, type World,
} from '../src/game/types';
import type { Signal } from '../src/net/direct';
import { Link, type CloseReason, type Roads } from '../src/net/link';
import {
  VOICE_PIECE, VOICE_RATE, VoicePacker, decodeKeys, decodeSnapshot, encodeKeys, encodeSnapshot, isVoice, signVoice, speakerOf, unpackVoice,
} from '../src/net/packets';
import type { Road, RoadEvents } from '../src/net/road';
import { GuestSession } from '../src/play/guest';
import { HostSession } from '../src/play/host';
import type { FromHost } from '../src/play/messages';
import { DOWN, EVERYTHING, LEFT, RIGHT, at, mapIndex, rules, world } from './helpers';

// --- Host and guest ------------------------------------------------------------------------------

// Plays whole online games between one host and several guests over a pretend internet
// connection with delay, jitter and packet loss, and checks that everybody sees the same game.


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

/** The same for bomb plant mode: in any direction, with the fire button and the interact button held for a while. */
function soldier(seed: number, fire = 0.3) {
  const rnd = random(seed);
  let now = { move: null as number | null, fire: false, use: false, pace: false, aim: 0, reach: 5 };
  let left = 0;
  return () => {
    if (--left <= 0) {
      now = { move: rnd() < 0.2 ? null : rnd() * 6.28, fire: rnd() < fire, use: rnd() < 0.2, pace: rnd() < 0.2, aim: rnd() * 6.28, reach: rnd() * 12 };
      left = 5 + Math.floor(rnd() * 60);
    }
    now.aim += (rnd() - 0.5) * 0.2; // nobody keeps the mouse perfectly still
    return packOrders({ ...now, second: rnd() < 0.01, change: rnd() < 0.02 ? 1 + Math.floor(rnd() * 7) : 0 });
  };
}

/** What lies on the floor, as far as guests know it. */
const things = (items: Item[]) => items.toSorted((a, b) => a.id - b.id).map(({ id, i, kind, n }) => [id, i, kind, n]);

/** Somebody who does nothing at all in bomb plant mode. */
const STILL: Orders = { move: null, fire: false, second: false, use: false, pace: false, change: 0, aim: 0, reach: 5 };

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
    options: { map?: string; mode?: string; seed?: number; freeLook?: (slot: number) => boolean; order?: number[]; slots?: number; teams?: number; friendlyFire?: boolean; isWipeout?: boolean; hill?: { goal: number; back: number }; bots?: number[]; party?: boolean; big?: number } = {},
  ) {
    this.rnd = random(options.seed ?? 5);
    // Most people have a keyboard to themselves, some share one.
    const isFree = options.freeLook ?? ((slot: number) => slot % 3 !== 2);
    /** Like the keyboard and controllers do it: every tick says whether they look around on their own. */
    const keysOf = (slot: number) => {
      const read = keys(slot);
      return () => read() | (isFree(slot) && options.big === undefined ? BTN_FREE : 0);
    };
    const hostKeys = keysOf(0);
    const bots = options.bots?.map((level, i) => {
      const slot = count - options.bots!.length + i;
      return { slot, level, team: slot % 2 };
    });
    this.host = new HostSession({
      round: 7,
      map: options.big ?? mapIndex(options.map ?? 'Classic'),
      outfits: options.big === undefined ? undefined : Array.from({ length: count }, richOutfit),
      rules: options.big === undefined ? rules(options.mode ?? 'Normal') : { ...rules('Normal'), drops: 0, speed: 0.8, pace: 0.7 },
      seats: Array.from({ length: count }, (_, i) => ({
        name: `P${i}`,
        freeLook: isFree(i),
        order: options.order ?? PEACEFUL,
        team: options.teams && i % options.teams,
      })),
      teams: options.teams,
      friendlyFire: options.friendlyFire,
      isWipeout: options.isWipeout,
      hill: options.hill,
      bots: bots && (options.big === undefined ? bots.map(({ slot, level }) => new Bot(slot, level, 5)) : recruit(bots, options.seed ?? 5)),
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
    for (let g = 1; g < count - (options.bots?.length ?? 0); g++) this.join(g, keysOf(g));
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
    expect(decodeKeys(encodeKeys(3, ticks, [{ x: -9, y: 99 }, null])).cursors).toEqual([{ x: -9, y: 99 }, null]);

    const w = world(8, { mode: 'Infinite', online: true });
    w.tick = -17;
    w.players[5].loadout = [12, null, 0, 5, null];
    w.players[5].chosen = [12, 1, 0, 3, 2];
    Object.assign(w.players[5], { x: 12.34567, y: 3.3333, tx: 13, ty: 3, moving: true, dir: 4, aiming: true, ax: 29, ay: 17, weapon: 9, turnWait: 6, fate: { kind: 7, spin: 180, left: 480 } });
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
    const { slot, x, y, tx, ty, weapon, ammo, loadout, chosen, aiming, ax, ay, moving, dir, turnWait, fate } = w.players[5];
    expect(s.own[0]).toMatchObject({ slot, x, y, tx, ty, weapon, ammo, loadout, chosen, aiming, ax, ay, moving, dir, turnWait, fate, alive: true });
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
        expect(things(seen.items)).toEqual(things(w.items));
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
      for (let c = 0; c < 540; c++) if (isBorder(USUAL, c % 30, Math.floor(c / 30))) expect(w.tiles[c]).toBe(WALL);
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
    expect(w.items).toEqual([{ id: expect.any(Number), i: here, kind: WEAPON.gun, n: 10 }]);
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
    expect(changes(seen.map((s) => s.bullets))).toEqual([10, 11]);
    expect(changes(seen.map((s) => s.flame))).toEqual([1, 2]);
    expect(changes(seen.map((s) => s.items))).toEqual([2, 1, 0]);
    // It does not have to wait for the host.
    expect(seen.findIndex((s) => s.bullets === 11)).toBeLessThan(seen.findIndex((s) => s.host === 11));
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
      expect(things((g as any).items)).toEqual(things(w.items));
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
    expect(most).toBe(11); // for a moment they thought it was theirs
    expect([a.ammo[WEAPON.gun], b.ammo[WEAPON.gun], g.hud().players[1].ammo[WEAPON.gun]]).toEqual([11, 10, 10]);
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

describe('Team wipeout online', () => {
  it.each(Object.entries(NETWORKS))('everybody comes back on every screen, and it ends the same for all: %s', (_, net) => {
    const table = new Table(8, net, (slot) => {
      const keys = player(slot * 19 + 4, 0.001);
      return () => (table.now < 40_000 ? keys() : 0);
    }, { map: 'Crossroads', seed: 21, teams: 2, isWipeout: true, order: DEFAULT_ORDER.filter((weapon) => weapon !== WEAPON.kamikaze), slots: 6 });
    const { world: w } = table.host;
    // Now and then somebody is hit, but nobody who is the last one of their team.
    const rnd = random(5);
    let next = 200;
    table.play(52, () => {
      if (w.tick < next || table.now > 40_000 || w.winner !== null) return;
      next += 130;
      const p = w.players[Math.floor(rnd() * 8)];
      if (!p.alive || w.players.filter((q) => q.alive && q.team === p.team).length < 2) return;
      w.bombs.push({ id: w.nextId++, x: Math.round(p.x), y: Math.round(p.y), range: 1, owner: p.slot, fuse: 2, hot: false, adrift: false });
    });
    const count = (events: GameEvent[], type: GameEvent[0]) => events.filter((e) => e[0] === type).length;
    const deaths = count(table.hostEvents, 'die');
    expect(deaths).toBeGreaterThan(6);
    expect(count(table.hostEvents, 'spawn')).toBeGreaterThan(5);
    table.guests.forEach((g, i) => {
      const seen = g as any;
      expect(count(table.guestEvents[i], 'spawn')).toBe(count(table.hostEvents, 'spawn'));
      expect(count(table.guestEvents[i], 'die')).toBe(deaths);
      expect(seen.alive).toEqual(w.players.map((p) => p.alive));
      expect(seen.winner).toBe(w.winner);
      expect([...seen.tiles]).toEqual([...w.tiles]);
      expect(things(seen.items)).toEqual(things(w.items));
      const [me, host] = [seen.own[0].player, w.players[seen.own[0].player.slot]];
      if (me.alive) expect([me.x, me.y, me.ammo, me.loadout, me.weapon, me.flame]).toEqual([host.x, host.y, host.ammo, host.loadout, host.weapon, host.flame]);
    });
  });

  it('shows the same seconds everywhere, and the shield afterwards', () => {
    const table = new Table(4, NETWORKS['across Europe on wifi'], () => () => 0, { map: 'Empty Box', teams: 2, isWipeout: true });
    const { world: w } = table.host;
    table.play(2);
    const { x, y } = w.players[1];
    w.bombs.push({ id: w.nextId++, x, y, range: 1, owner: 0, fuse: 2, hot: false, adrift: false });
    table.play(1);
    const [guest, other] = table.guests;
    const back = (hud = guest.hud()) => hud.players[1].back;
    expect(w.players[1].alive).toBe(false);
    for (const screen of [table.host, guest, other]) expect([screen.hud().isWipeout, back(screen.hud()), screen.hud().players[0].back]).toEqual([true, 5, null]);
    table.play(3);
    for (const screen of [table.host, guest, other]) expect(back(screen.hud())).toBe(2);
    // The guest is back in the moment in which their own screen gets there, and can go at once.
    let waited = 0;
    while (!guest.hud().players[1].alive && waited < 3000) {
      table.play(1 / TPS);
      waited += 1000 / TPS;
    }
    expect(waited).toBeLessThan(2100);
    table.play(0.3);
    for (const screen of [table.host, guest, other]) expect([screen.hud().players[1].alive, back(screen.hud()), screen.frame(table.now).players[1].isSafe]).toEqual([true, null, true]);
    table.play(2.2);
    for (const screen of [table.host, guest, other]) expect(screen.frame(table.now).players[1].isSafe).toBe(false);
  });

  it('who comes in to watch sees who is out, and when they are back', () => {
    const table = new Table(4, NETWORKS['same city'], () => () => 0, { map: 'Empty Box', teams: 2, isWipeout: true });
    const { world: w } = table.host;
    table.play(2);
    const { x, y } = w.players[2];
    w.bombs.push({ id: w.nextId++, x, y, range: 1, owner: 1, fuse: 2, hot: false, adrift: false });
    table.play(1);
    table.join(9, () => 0, []);
    table.play(0.5);
    const watcher = table.guests.at(-1)!;
    expect(watcher.hud().players.map((p) => [p.alive, p.back])).toEqual([[true, null], [true, null], [false, 4], [true, null]]);
    table.play(5.2);
    expect(watcher.hud().players.map((p) => p.alive)).toEqual([true, true, true, true]);
  });
});

describe('the wheel for auto clickers online', () => {
  const fates = (table: Table, slot: number) => [table.host, ...table.guests].map((screen) => screen.hud().players[slot].fate);

  it.each(Object.entries(NETWORKS).flatMap(([name, net]) => FATES.map((fate, kind) => [fate.name, name, kind, net] as const)))('%s: the same on every screen, %s', (_, name, kind, net) => {
    const isAwful = net.loss > 0.05;
    let isQuiet = false;
    const table = new Table(4, net, (slot) => {
      const read = player(slot * 31 + kind, kind === FATE.cage ? 0 : 0.02);
      return () => (isQuiet ? 0 : read());
    }, { map: 'Open Arena', seed: 3 + kind, order: PEACEFUL, slots: 6 });
    const { world: w } = table.host;
    table.play(2.5);
    const guest = table.guests.find((g) => (g as any).isMine(2)) as any;
    for (const p of w.players) Object.assign(p, { safeUntil: w.tick + 10_000 }); // from the others
    if (kind === FATE.cage) w.players[2].safeUntil = 0;
    for (const g of table.guests as any[]) g.safe = w.players.map((p) => p.safeUntil);
    // The one with the auto clicker is a guest, and the host decides.
    const publish = vi.spyOn(table.host as any, 'publish');
    (table.host as any).publish(punish(w, 2, kind));
    expect(publish).toHaveBeenCalledTimes(1);
    table.play(1);
    // Everybody sees that it turns, and for whom.
    for (const [screen, fate] of fates(table, 2).entries()) expect(fate, `${name}, screen ${screen}`).toEqual({ kind, hasStopped: false, left: null });
    for (const slot of [0, 1, 3]) expect(fates(table, slot)).toEqual([null, null, null, null]);
    const at = { x: w.players[2].x, y: w.players[2].y };
    const mine = guest.own[0].player;
    expect(Math.abs(mine.fate.spin - (w.players[2].fate!.spin - (isAwful ? 25 : 8)))).toBeLessThan(isAwful ? 30 : 12);
    table.play(1.7);
    expect([w.players[2].x, w.players[2].y]).toEqual([at.x, at.y]);
    expect([mine.x, mine.y]).toEqual([at.x, at.y]);
    for (const fate of fates(table, 2)) expect(fate?.hasStopped).toBe(true);
    // And then what it has brought them.
    table.corrections = [];
    table.play(FATES[kind].ticks / TPS + 2);
    expect(fates(table, 2)).toEqual([null, null, null, null]);
    expect(w.players[2].alive).toBe(kind !== FATE.cage);
    isQuiet = true;
    table.play(6); // until everything that was on its way is over
    for (const guest of table.guests) {
      expect((guest as any).alive).toEqual(w.players.map((p) => p.alive));
      expect([...(guest as any).tiles]).toEqual([...w.tiles]);
      expect(things((guest as any).items)).toEqual(things(w.items));
    }
    // What they do themselves happens at once on their own screen, and the host agrees with it.
    const wrong = table.corrections.filter((distance) => distance > 0.02).length / table.corrections.length;
    expect(wrong).toBeLessThan(isAwful ? 0.1 : 0.02);
    const count = (events: GameEvent[], type: GameEvent[0]) => events.filter((e) => e[0] === type).length;
    for (const events of table.guestEvents) for (const type of ['fate', 'die', 'strike', 'bomb', 'item'] as const) expect(count(events, type), type).toBe(count(table.hostEvents, type));
    expect(count(table.hostEvents, 'fate')).toBe(1);
  });

  it('a computer can only tell on its own players', () => {
    const table = new Table(3, NETWORKS['same city'], () => () => 0, { map: 'Empty Box' });
    table.host.punish(1, 0);
    table.host.punish(2, 1); // there is no second one
    table.host.punish(9, 0);
    expect(table.host.world.players.map((p) => p.fate !== null)).toEqual([false, false, false]); // it has not even begun
    table.play(2);
    table.host.punish(1, 0);
    table.host.punish(2, 1);
    table.host.punish(9, 0);
    expect(table.host.world.players.map((p) => p.fate !== null)).toEqual([false, true, false]);
    table.host.punish(0, 0);
    expect(table.host.world.players.map((p) => p.fate !== null)).toEqual([true, true, false]);
  });

  it('whoever comes in to watch sees it too, and what is still to come', () => {
    const table = new Table(3, NETWORKS['same city'], () => () => 0, { map: 'Empty Box' });
    table.play(2);
    (table.host as any).publish(punish(table.host.world, 1, FATE.snail));
    table.play(1);
    table.join(9, () => 0, []);
    table.play(0.5);
    const watcher = table.guests.at(-1)!;
    expect(watcher.hud().players[1].fate).toEqual({ kind: FATE.snail, hasStopped: false, left: null });
    const [seen, real] = [watcher.frame(table.now).players[1].fate!, table.host.frame(table.now).players[1].fate!];
    expect(Math.abs(seen.spin - real.spin)).toBeLessThan(12);
    table.play(3);
    table.join(10, () => 0, []); // and somebody else when the wheel is long gone
    table.play(0.5);
    for (const screen of [table.host, ...table.guests]) expect(screen.hud().players[1].fate).toMatchObject({ kind: FATE.snail, hasStopped: true });
    const left = [table.host, ...table.guests].map((screen) => screen.hud().players[1].fate!.left!);
    expect(Math.max(...left) - Math.min(...left)).toBeLessThanOrEqual(1);
  });

  it('works the same on the big maps', () => {
    for (const kind of FATES.keys()) {
      const table = new Table(4, NETWORKS['across Europe on wifi'], (slot) => soldier(slot * 7 + kind, 0), { big: 1, teams: 2, seed: 4 });
      const { world: w } = table.host;
      w.tick = -10;
      table.play(1.5);
      (table.host as any).publish(punish(w, 2, kind));
      table.play(1.5);
      expect(fates(table, 2)).toEqual(Array(4).fill({ kind, hasStopped: false, left: null }));
      table.play(2 + FATES[kind].ticks / TPS + 2);
      expect(fates(table, 2)).toEqual([null, null, null, null]);
      for (const guest of table.guests) expect((guest as any).alive, FATES[kind].name).toEqual(w.players.map((p) => p.alive));
      if (kind === FATE.cage) expect(w.players[2].alive).toBe(false);
      for (const slot of [0, 1, 3]) expect(w.players[slot].alive).toBe(true);
      const mine = (table.guests.find((g) => (g as any).isMine(2)) as any).own[0].player;
      expect(mine.loadout).toEqual(w.players[2].loadout);
    }
  });
});

describe('King of the hill online', () => {
  const ORDER = DEFAULT_ORDER.filter((weapon) => weapon !== WEAPON.kamikaze);
  const stand = (w: World, slot: number, dx = 0) => {
    const { left, top, right, bottom } = w.hill!.area;
    const [x, y] = [Math.floor((left + right) / 2) + dx, Math.floor((top + bottom) / 2)];
    Object.assign(w.players[slot], { x, y, tx: x, ty: y, moving: false });
  };
  const hills = (table: Table) => [table.host, ...table.guests].map((screen) => screen.hud().hill!);

  it.each(Object.entries(NETWORKS))('the timers run the same on every screen, and it ends the same for all: %s', (_, net) => {
    const table = new Table(7, net, (slot) => player(slot * 23 + 3, 0.01), { map: 'Crossing', seed: 11, teams: 2, hill: { goal: 20 * TPS, back: 3 * TPS }, order: ORDER, slots: 6, bots: [1, 1, 2, 2] });
    const { world: w } = table.host;
    let most = 0;
    let checks = 0;
    for (let s = 0; s < 240 && w.winner === null; s++) {
      table.play(1);
      const [real, ...seen] = hills(table);
      for (const { held } of w.winner === null ? seen : []) most = Math.max(most, ...held.map((time, team) => Math.abs(time - real.held[team])));
      checks++;
    }
    expect(w.winner).not.toBe(null);
    expect(checks).toBeGreaterThan(20);
    // A friend sees everything a moment later, and with a bad connection some more.
    expect(most).toBeLessThan(net.loss > 0.05 ? 1.2 : 0.4);
    table.play(2);
    const [real, ...seen] = hills(table);
    expect(real.held[w.winner!]).toBe(20);
    expect(real.held[1 - w.winner!]).toBeLessThan(20);
    table.guests.forEach((g, i) => {
      expect((g as any).winner).toBe(w.winner);
      expect(seen[i]).toEqual(real);
      expect((g as any).alive).toEqual(w.players.map((p) => p.alive));
      expect([...(g as any).tiles]).toEqual([...w.tiles]);
    });
    const count = (events: GameEvent[], type: GameEvent[0]) => events.filter((e) => e[0] === type).length;
    for (const events of table.guestEvents) for (const type of ['die', 'spawn', 'hill', 'end'] as const) expect(count(events, type), type).toBe(count(table.hostEvents, type));
    expect(count(table.hostEvents, 'end')).toBe(1);
  });

  it.each([[0, 'Roundabout'], [4, 'Fort']] as const)('with %i teams everybody has the same timers too', (teams, map) => {
    const net = NETWORKS['across Europe on wifi'];
    const table = new Table(8, net, (slot) => player(slot * 11 + teams, 0.01), { map, seed: 5, teams, hill: { goal: 8 * TPS, back: 3 * TPS }, order: ORDER, slots: 6, bots: [1, 1, 1, 1, 1] });
    const { world: w } = table.host;
    let most = 0;
    for (let s = 0; s < 400 && w.winner === null; s++) {
      table.play(1);
      const [real, ...seen] = hills(table);
      expect(real.held).toHaveLength(teams || 8);
      for (const { held } of w.winner === null ? seen : []) most = Math.max(most, ...held.map((time, side) => Math.abs(time - real.held[side])));
    }
    expect(w.winner).not.toBe(null);
    expect(most).toBeLessThan(0.4);
    table.play(2);
    const [real, ...seen] = hills(table);
    expect(real.held[w.winner!]).toBe(8);
    for (const [i, g] of table.guests.entries()) {
      expect(g.hud().winner).toBe(w.winner);
      expect(seen[i]).toEqual(real);
      expect(g.frame(table.now).teams).toBe(teams);
    }
    expect(w.players.filter((p) => p.team === w.winner).length).toBe(teams ? 2 : 1);
  });

  it('who comes in to watch sees both timers, whoever is out, and when they are back', () => {
    const table = new Table(4, NETWORKS['same city'], () => () => 0, { map: 'Old Town', teams: 2, hill: { goal: 30 * TPS, back: 5 * TPS } });
    const { world: w } = table.host;
    table.play(1);
    stand(w, 0);
    table.play(4);
    stand(w, 1, 2);
    table.play(3); // nobody's timer runs, because both of them are there
    const { x, y } = w.players[0];
    w.bombs.push({ id: w.nextId++, x, y, range: 1, owner: 3, fuse: 2, hot: false, adrift: false });
    table.play(1);
    expect(w.players.map((p) => p.alive)).toEqual([false, true, true, true]);
    table.join(9, () => 0, []);
    table.play(1);
    const watcher = table.guests.at(-1)!;
    const [real, seen] = [table.host.hud(), watcher.hud()];
    expect(seen.hill!.there).toEqual([1]);
    expect(seen.hill!.goal).toBe(30);
    seen.hill!.held.forEach((time, team) => expect(time).toBeCloseTo(real.hill!.held[team], 0));
    expect(real.hill!.held[0]).toBeGreaterThan(3.9);
    expect(real.hill!.held[0]).toBeLessThan(4.2);
    expect(seen.players.map((p) => p.back)).toEqual(real.players.map((p) => p.back));
    expect(seen.players[0].back).toBe(4);
    table.play(3.5);
    for (const screen of [table.host, ...table.guests]) expect(screen.hud().players.map((p) => p.alive)).toEqual([true, true, true, true]);
  });

  it('what is left of a team goes on when somebody leaves', () => {
    const table = new Table(4, NETWORKS['same city'], () => () => 0, { map: 'Canyon', teams: 2, hill: { goal: 6 * TPS, back: 2 * TPS } });
    const { world: w } = table.host;
    table.play(1);
    stand(w, 2);
    table.play(2);
    table.host.removeGuest(2);
    table.play(1);
    expect(w.winner).toBe(null);
    for (const { there } of [table.host.hud().hill!, table.guests[0].hud().hill!]) expect(there).toEqual([]);
    stand(w, 0);
    table.play(5);
    expect(w.winner).toBe(0);
    expect(table.guests[0].hud().winner).toBe(0);
  });
});

describe('bots in an online game', () => {
  it.each(Object.entries(NETWORKS))('soldiers play Bomb plant on every screen: %s', (_, net) => {
    // Six bots and two people: one who does nothing, and one with the C4 who knows what to do. The bots go with them.
    const [person] = recruit([{ slot: 0, level: 1, team: 0 }], 8);
    const table = new Table(8, net, (slot) => () => (slot === 0 ? person.think(table.host.world) : packOrders(STILL)), { big: 2, teams: 2, seed: 3, bots: [1, 1, 2, 1, 1, 2] });
    const { world: w } = table.host;
    expect(w.plant!.carrier).toBe(0);
    let s = 0;
    while (w.winner === null && s++ < 180) table.play(1);
    expect(w.winner).not.toBe(null);
    table.play(3);
    const seen = new Set(table.hostEvents.map((e) => e[0]));
    for (const type of ['shot', 'hurt', 'die', 'end'] as const) expect([...seen], type).toContain(type);
    const [guest] = table.guests as any[];
    expect(guest.winner).toBe(w.winner);
    expect(guest.alive).toEqual(w.players.map((p) => p.alive));
    expect([...guest.tiles]).toEqual([...w.tiles]);
    expect(things(guest.items)).toEqual(things(w.items));
    for (const type of ['hurt', 'die', 'planted', 'defused', 'end'] as const) {
      const count = (events: GameEvent[]) => events.filter((e) => e[0] === type).length;
      expect(count(table.guestEvents[0]), type).toBe(count(table.hostEvents));
    }
  });

  it('play on the screens of all friends, and make their moves without any help from outside', () => {
    const table = new Table(5, NETWORKS['across Europe on wifi'], (slot) => player(slot * 7 + 2, 0.02), { map: 'Crossroads', seed: 6, order: DEFAULT_ORDER, slots: 6, bots: [0, 1, 2] });
    const { world: w } = table.host;
    const start = w.players.map(({ x, y }) => ({ x, y }));
    let furthest = [0, 0, 0];
    table.play(24, () => {
      furthest = furthest.map((most, i) => Math.max(most, Math.hypot(w.players[i + 2].x - start[i + 2].x, w.players[i + 2].y - start[i + 2].y)));
    });
    expect(Math.min(...furthest)).toBeGreaterThan(2);
    expect(table.guests).toHaveLength(1);
    const [guest] = table.guests;
    const bombs = (events: GameEvent[]) => events.filter((e) => e[0] === 'bomb').length;
    expect(bombs(table.hostEvents)).toBeGreaterThan(6);
    // Three bots at least once each, whatever the people do.
    expect(new Set(table.hostEvents.flatMap((e) => (e[0] === 'bomb' && e[4] >= 2 ? [e[4]] : []))).size).toBe(3);
    table.play(1);
    expect((guest as any).alive).toEqual(w.players.map((p) => p.alive));
    const [seen, real] = [guest.frame(table.now).players, table.host.frame(table.now).players];
    seen.forEach((p, slot) => p.alive && slot !== 1 && expect(Math.hypot(p.x - real[slot].x, p.y - real[slot].y), p.name).toBeLessThan(2.5));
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

describe('bomb plant mode', () => {
  const FREEZE = 10;
  const slotOf = (g: GuestSession) => (g as any).own[0].player.slot as number;
  const places = (w: World) => [...w.tiles.keys()].filter((i) => w.tiles[i] === FLOOR).map((i) => ({ x: columnOf(w, i), y: rowOf(w, i) }));
  const put = (w: World, slot: number, x: number, y: number) => Object.assign(w.players[slot], { x, y, tx: x, ty: y });

  for (const [name, net] of Object.entries(NETWORKS)) {
    it.each([0, 1])(`everyone ends up with the same game: ${name}, map %i`, (big) => {
      const quiet = 1000 + (FREEZE + 16) * 1000;
      const table = new Table(8, net, (slot) => {
        const keys = soldier(slot * 29 + 5 + big);
        return () => {
          if (table.now >= quiet) return packOrders({ ...STILL, aim: slot });
          // Half of them aim at somebody, and the others just shoot around.
          const { players } = table.host.world;
          const [me, other] = [players[slot], players[(slot + 1) % 8]];
          return slot % 2 ? keys() : packOrders({ ...readOrders(keys())!, aim: Math.atan2(other.y - me.y, other.x - me.x) });
        };
      }, { big, teams: 2, seed: 4 + big });
      const { world: w } = table.host;
      const from = w.players.map(({ x, y }) => [x, y]);
      table.play(FREEZE - 0.5);
      expect(w.players.map(({ x, y }) => [x, y])).toEqual(from); // nobody gets away before the start
      table.play(1);
      // All of them close together, with everything there is.
      const middle = places(w).filter(({ x, y }) => Math.abs(x - 42) < 10 && Math.abs(y - 28) < 8);
      const mains = Object.keys(GUNS).map(Number).filter((kind) => armSlotOf(kind) === MAIN_SLOT);
      w.players.forEach((p, slot) => {
        const { x, y } = middle[(slot * 37) % middle.length];
        put(w, slot, x, y);
        for (const { item } of WARES) if (item !== KIT) p.ammo[item] = 3;
        const [gun, pistol] = [mains[(slot + 8 * big) % mains.length], PISTOLS[(slot + 3 * big) % PISTOLS.length]];
        p.loadout = [gun, pistol, WEAPON.bomb, GRENADES[slot % 4], slot % 2 ? WEAPON.satchel : BLOCK];
        p.weapon = p.loadout[slot % 4 > 1 ? 3 : 0]!;
        for (const kind of [gun, pistol, WEAPON.gun]) p.ammo[kind] = MOST[kind];
      });
      for (const [ex, ey] of [[42, 28], [37, 26]]) w.strikes.push({ id: w.nextId++, kind: StrikeKind.Fire, sx: ex, sy: ey, ex, ey, owner: 7, t0: w.tick, t1: w.tick + 9 });
      let next = w.tick + 200;
      table.play(16, () => {
        // Somebody drops something now and then, and a few of them are hard to kill.
        w.players.forEach((p) => p.slot < 5 && Object.assign(p.soldier!, { health: 100 }));
        w.players.forEach((p) => p.slot < 5 && (p.seen = Math.max(p.seen, w.tick + 1)));
        if (w.tick < next) return;
        next = w.tick + 90;
        const p = w.players[(next / 10) % 8 | 0];
        const item = { id: w.nextId++, i: tileAt(w, Math.round(p.x), Math.round(p.y)), kind: [RIFLE, REVOLVER, KIT, WEAPON.satchel][(next / 90) % 4 | 0], n: 1 };
        w.items.push(item);
        (table.host as any).publish([['item', item.id, item.i, item.kind, 1]]);
      });
      table.play(8);
      const seen = new Set(table.hostEvents.map((e) => e[0]));
      for (const type of ['shot', 'hurt', 'blast', 'item-', 'smoke', 'fire', 'flash', 'tile', 'block', 'die'] as const) expect([...seen], type).toContain(type);
      expect(new Set(table.hostEvents.flatMap((e) => (e[0] === 'shot' ? [e[8]] : e[0] === 'ray' ? [e[6]] : []))).size).toBeGreaterThan(7); // of all kinds of guns
      for (const g of table.guests) {
        const s = g as any;
        expect([...s.tiles]).toEqual([...w.tiles]);
        expect(things(s.items)).toEqual(things(w.items));
        expect(s.alive).toEqual(w.players.map((p) => p.alive));
        expect(s.winner).toBe(w.winner);
        expect(s.shots.size).toBe(0);
        expect(s.charges.map((c: any) => [c.id, c.x, c.y])).toEqual(w.charges.map((c) => [c.id, c.x, c.y]));
        expect(s.blocks).toEqual(w.plant!.blocks);
        const { carrier, end, x, y } = g.frame(table.now).plant!;
        const { plant } = w;
        expect([carrier, end, ...(carrier === null ? [x, y] : [])]).toEqual([plant!.carrier, plant!.end, ...(plant!.carrier === null ? [plant!.x, plant!.y] : [])]);
        const me = s.own[0].player as Player;
        const host = w.players[me.slot];
        if (!me.alive) continue;
        expect([me.ammo, me.loadout, me.weapon]).toEqual([host.ammo, host.loadout, host.weapon]);
        expect([me.x, me.y]).toEqual([expect.closeTo(host.x, 2), expect.closeTo(host.y, 2)]);
        const { health, money, kit, shown, bought } = host.soldier!;
        expect(me.soldier).toMatchObject({ health, money, kit, shown, bought });
        // And where everybody else is.
        for (const p of g.frame(table.now).players) if (p.alive) expect(Math.hypot(p.x - w.players[p.slot].x, p.y - w.players[p.slot].y)).toBeLessThan(0.05);
      }
    });
  }

  it('your own player goes in every direction at once, and is hardly ever corrected', () => {
    const report: Record<string, string> = {};
    for (const [name, net] of Object.entries(NETWORKS)) {
      const table = new Table(6, net, (slot) => soldier(slot * 17 + 3, 0), { big: 0, teams: 2 });
      const { world: w } = table.host;
      table.play(FREEZE + 0.3);
      const from = w.players.map(({ x, y }) => ({ x, y }));
      const before = table.corrections.length;
      table.play(20);
      const list = table.corrections.slice(before);
      const large = list.filter((c) => c > 0.05).length;
      report[name] = `${large} of ${list.length}`;
      expect(large / list.length, name).toBeLessThan(0.02);
      expect(w.players.filter((p, i) => Math.hypot(p.x - from[i].x, p.y - from[i].y) > 1).length).toBeGreaterThan(3);
    }
    console.log('corrections larger than 2 pixels, in bomb plant mode:', report);
  });

  it.each(Object.entries(NETWORKS))('a guest hits what they aim at on their own screen, also somebody who runs: %s', (name, net) => {
    let last: { x: number; y: number; at: number } | null = null;
    let fired = 0;
    const table = new Table(2, net, (slot) => () => {
      const t = table.now;
      if (slot === 0) return packOrders({ ...STILL, move: Math.floor(t / 1400) % 2 ? Math.PI / 2 : -Math.PI / 2 }); // up and down
      const frame = table.guests[0].frame(t);
      const [target, me] = frame.players;
      // They see how fast the other one is, and aim at where that takes them.
      const speed = last && t > last.at ? { x: (target.x - last.x) / (t - last.at), y: (target.y - last.y) / (t - last.at) } : { x: 0, y: 0 };
      last = { x: target.x, y: target.y, at: t };
      const time = (Math.hypot(target.x - me.x, target.y - me.y) / 20) * 1000;
      const turnsSoon = 1400 - (t % 1400) < time + 450 || t % 1400 < 350;
      const isTime = frame.tick > 30 && t - fired > 500 && !turnsSoon;
      if (isTime) fired = t;
      return packOrders({ ...STILL, aim: Math.atan2(target.y + speed.y * time - me.y, target.x + speed.x * time - me.x), fire: isTime });
    }, { big: 0, teams: 2 });
    const { world: w } = table.host;
    table.play(FREEZE);
    for (let i = 0; i < w.tiles.length; i++) if (!isBorder(w, columnOf(w, i), rowOf(w, i))) w.tiles[i] = FLOOR;
    w.players.forEach((p) => (p.loadout = p.loadout.with(PISTOL_SLOT, WEAPON.gun)) && (p.weapon = WEAPON.gun));
    put(w, 0, 48, 28);
    put(w, 1, 40, 28);
    table.play(14, () => Object.assign(w.players[0].soldier!, { health: 100 }));
    const shots = table.hostEvents.filter((e) => e[0] === 'shot' && e[6] === 1).length;
    const hits = table.hostEvents.filter((e) => e[0] === 'hurt' && e[1] === 0).length;
    console.log(`${hits} of ${shots} shots at a running player hit`);
    expect(shots).toBeGreaterThan(7);
    // Nobody is put back by more than a quarter of a second, so with a very bad connection there are misses.
    expect(hits / shots).toBeGreaterThan(name.startsWith('awful') ? 0.3 : 0.8);
  });

  it.each(Object.entries(NETWORKS))('the sniper rifle hits what a guest aims at, and everybody sees that once: %s', (name, net) => {
    let fired = 0;
    let isOver = false;
    const table = new Table(3, net, (slot) => () => {
      const t = table.now;
      if (slot === 0) return packOrders({ ...STILL, move: Math.floor(t / 1400) % 2 ? Math.PI / 2 : -Math.PI / 2 }); // up and down
      if (slot === 2) return packOrders(STILL);
      const frame = table.guests[0].frame(t);
      const [target, me] = frame.players;
      const isTime = frame.tick > 30 && t - fired > 1500 && !isOver;
      if (isTime) fired = t;
      return packOrders({ ...STILL, aim: Math.atan2(target.y - me.y, target.x - me.x), fire: isTime }); // straight at them
    }, { big: 0, teams: 2 });
    const { world: w } = table.host;
    table.play(FREEZE);
    for (let i = 0; i < w.tiles.length; i++) if (!isBorder(w, columnOf(w, i), rowOf(w, i))) w.tiles[i] = FLOOR;
    for (const guest of table.guests as any[]) guest.tiles.set(w.tiles);
    const [, me] = w.players;
    Object.assign(me, { loadout: me.loadout.with(MAIN_SLOT, SNIPER), weapon: SNIPER });
    put(w, 0, 60, 28);
    put(w, 1, 20, 28);
    put(w, 2, 20, 50);
    table.play(24, () => {
      Object.assign(w.players[0].soldier!, { health: 1000 });
      me.ammo[SNIPER] = 9;
    });
    isOver = true;
    table.play(1);
    const rays = (events: GameEvent[]) => events.flatMap((e) => (e[0] === 'ray' ? [e] : []));
    const shots = rays(table.hostEvents).length;
    const hits = table.hostEvents.filter((e) => e[0] === 'hurt' && e[1] === 0).length;
    console.log(`${hits} of ${shots} shots at a running player 40 tiles away hit`);
    expect(shots).toBeGreaterThan(12);
    // Nobody is put back by more than a quarter of a second. With a very bad connection that is not enough here.
    if (!name.startsWith('awful')) expect(hits / shots).toBeGreaterThan(0.9);
    // Their own ones come from the prediction, the others get them from the host. The bang is there just as often.
    for (const events of table.guestEvents) {
      expect(rays(events)).toHaveLength(shots);
      expect(events.filter((e) => e[0] === 'sfx' && e[1] === 'shootSniper')).toHaveLength(shots);
    }
    expect(rays(table.guestEvents[1])).toEqual(rays(table.hostEvents));
    expect(new Set(table.guestEvents.flatMap(rays).map((e) => e[6]))).toEqual(new Set([SNIPER]));
  });

  it.each(Object.entries(NETWORKS))('a guest sees their own seven bullets from a shotgun at once, and each of them only once: %s', (_, net) => {
    let isFiring = false;
    const table = new Table(2, net, (slot) => () => packOrders({ ...STILL, fire: slot === 1 && isFiring }), { big: 0, teams: 2 });
    const { world: w } = table.host;
    table.play(FREEZE + 1);
    for (let i = 0; i < w.tiles.length; i++) if (!isBorder(w, columnOf(w, i), rowOf(w, i))) w.tiles[i] = FLOOR;
    const [guest] = table.guests;
    (guest as any).tiles.set(w.tiles);
    put(w, 0, 20, 50);
    put(w, 1, 30, 30);
    const p = w.players[1];
    p.loadout = p.loadout.with(MAIN_SLOT, SHOTGUN);
    Object.assign(p, { weapon: SHOTGUN });
    p.ammo[SHOTGUN] = 5;
    table.play(1);
    const pressed = table.now;
    isFiring = true;
    const ids = new Set<number>();
    const counts: number[] = [];
    let first = Infinity;
    table.play(1.2, () => {
      if (table.now > pressed + 60) isFiring = false;
      const { shots } = guest.frame(table.now);
      if (shots.length > 0) first = Math.min(first, table.now - pressed);
      counts.push(shots.length);
      for (const s of shots) {
        ids.add(s.id);
        expect([s.weapon, s.flown! <= 10]).toEqual([SHOTGUN, true]); // and that is how far they get
      }
    });
    expect(Math.max(...counts)).toBe(7);
    expect(ids.size).toBe(7);
    expect(first).toBeLessThan(80); // without waiting for the host
    expect([counts.at(-1), p.ammo[SHOTGUN], guest.hud().players[1].ammo[SHOTGUN]]).toEqual([0, 4, 4]);
  });

  it.each(Object.entries(NETWORKS))('one press of the burst pistol: a guest sees their own three bullets once each, and the host counts them too: %s', (_, net) => {
    let isFiring = false;
    const table = new Table(2, net, (slot) => () => packOrders({ ...STILL, fire: slot === 1 && isFiring }), { big: 0, teams: 2 });
    const { world: w } = table.host;
    table.play(FREEZE + 1);
    for (let i = 0; i < w.tiles.length; i++) if (!isBorder(w, columnOf(w, i), rowOf(w, i))) w.tiles[i] = FLOOR;
    const [guest] = table.guests;
    (guest as any).tiles.set(w.tiles);
    put(w, 0, 20, 50);
    put(w, 1, 30, 30);
    const p = w.players[1];
    p.loadout = p.loadout.with(PISTOL_SLOT, BURST_PISTOL);
    Object.assign(p, { weapon: BURST_PISTOL });
    p.ammo[BURST_PISTOL] = 36;
    table.play(1);
    const before = table.guestEvents[0].length;
    const pressed = table.now;
    isFiring = true;
    const ids = new Set<number>();
    table.play(1.6, () => {
      if (table.now > pressed + 40) isFiring = false;
      for (const s of guest.frame(table.now).shots) ids.add(s.id);
    });
    expect(ids.size).toBe(3);
    expect(table.guestEvents[0].slice(before).filter((e) => e[0] === 'sfx' && e[1] === GUNS[BURST_PISTOL].sound)).toHaveLength(3);
    expect([p.ammo[BURST_PISTOL], guest.hud().players[1].ammo[BURST_PISTOL]]).toEqual([33, 33]);
  });

  it.each(Object.entries(NETWORKS))('a guest builds a wall of blocks, and everybody has the same one: %s', (name, net) => {
    const orders: Partial<Orders>[] = [{}, {}, {}];
    const table = new Table(3, net, (slot) => () => packOrders({ ...STILL, ...orders[slot] }), { big: 0, teams: 2 });
    const { world: w } = table.host;
    table.play(FREEZE + 1);
    for (let i = 0; i < w.tiles.length; i++) if (!isBorder(w, columnOf(w, i), rowOf(w, i))) w.tiles[i] = FLOOR;
    for (const guest of table.guests as any[]) guest.tiles.set(w.tiles);
    put(w, 0, 60, 20);
    put(w, 1, 30, 30);
    put(w, 2, 60, 50);
    const p = w.players[1];
    Object.assign(p, { loadout: p.loadout.with(4, BLOCK), weapon: BLOCK });
    p.ammo[BLOCK] = 8;
    table.play(1);
    const guest = table.guests.find((g) => slotOf(g) === 1)!;
    const mine = table.guestEvents[0]; // of player 1
    const wall = [0, 1, 2, 3].map((n) => tileAt(w, 30, 30 + n));
    const pressed = table.now;
    const heard = () => mine.filter((e) => e[0] === 'sfx' && e[1] === 'putBlock').length;
    // One right where they are, and three more while they walk down, as they see it on their own screen.
    let last = -1;
    let until = 0;
    let first = Infinity;
    let isDone = false;
    table.play(1.4, () => {
      const me = guest.frame(table.now).players[1];
      const here = tileAt(w, me.x, me.y);
      isDone ||= me.y > 34.4;
      if (here !== last && wall.includes(here)) until = table.now + 40; // nobody presses a button any shorter
      last = here;
      orders[1] = { move: isDone ? null : Math.PI / 2, fire: table.now < until };
      if (heard() > 0) first = Math.min(first, table.now - pressed);
    });
    table.play(1);
    expect(first, name).toBeLessThan(60); // without waiting for the host
    expect(wall.map((i) => w.tiles[i])).toEqual(Array(4).fill(block(5)));
    for (const g of table.guests) {
      const frame = g.frame(table.now);
      expect(wall.map((i) => frame.tiles[i])).toEqual(Array(4).fill(block(5)));
      expect(frame.plant!.blocks).toEqual([]);
    }
    expect([p.ammo[BLOCK], guest.hud().players[1].ammo[BLOCK], heard()]).toEqual([4, 4, 4]);
    // Everybody has seen each of them on the floor first, and then it was solid.
    for (const events of [table.hostEvents, ...table.guestEvents]) {
      expect(events.filter((e) => e[0] === 'block').map((e) => e.slice(1))).toEqual(wall.map((i) => [i, 1]));
      expect(events.filter((e) => e[0] === 'tile' && e[2] === block(5)).map((e) => e[1])).toEqual(wall);
    }
    // It is in the way of whoever has built it, too, and they are not thrown back.
    const before = table.corrections.length;
    orders[1] = { move: -Math.PI / 2 };
    table.play(1);
    expect(Math.max(...table.corrections.slice(before))).toBeLessThan(0.05);
    expect([p.y, guest.frame(table.now).players[1].y]).toEqual([expect.closeTo(33.86, 1), expect.closeTo(33.86, 1)]);
  });

  it('whoever comes in the middle of a round sees the blocks that are not solid yet, and what is in a box of ammo is a surprise', () => {
    const orders: Partial<Orders>[] = [{}, {}];
    const table = new Table(2, NETWORKS['same city'], (slot) => () => packOrders({ ...STILL, ...orders[slot] }), { big: 0, teams: 2 });
    const { world: w } = table.host;
    table.play(FREEZE + 1);
    const p = w.players[1];
    const i = tileAt(w, p.x, p.y);
    Object.assign(p, { loadout: [RIFLE, WEAPON.gun, WEAPON.bomb, null, BLOCK], weapon: BLOCK });
    Object.assign(p.ammo, { [BLOCK]: 8, [RIFLE]: 0 });
    orders[1] = { fire: true };
    table.play(0.5);
    table.join(7, () => 0, []);
    table.play(0.5);
    const late = table.guests[1];
    expect([late.frame(table.now).plant!.blocks, w.plant!.blocks]).toEqual([[{ i, by: 1 }], [{ i, by: 1 }]]);
    // They stand on it, and find ammo for their empty rifle at the same time.
    const item = { id: w.nextId++, i, kind: AMMO, n: 1 };
    w.items.push(item);
    (table.host as any).publish([['item', item.id, item.i, item.kind, 1]]);
    table.play(0.5);
    const found = table.guestEvents[0].flatMap((e) => (e[0] === 'item-' ? [e.slice(2)] : []));
    expect(found).toEqual([[1, i, RIFLE, 30]]);
    expect([table.guests[0].hud().players[1].ammo[RIFLE], w.items]).toEqual([30, []]);
  });

  it('a guest gives back what they have just bought', () => {
    const table = new Table(2, NETWORKS['same city'], () => () => packOrders(STILL), { big: 2, teams: 2 });
    const { world: w } = table.host;
    w.players[1].soldier!.money = 5000;
    const mine = () => table.guests[0].hud().players[1];
    const can = (item: number) => mine().refunds[WARES.findIndex((ware) => ware.item === item)];
    table.play(1);
    expect([can(SNIPER), mine().refunds.some(Boolean)]).toEqual([false, false]);
    table.host.trade('buy', 1, 0, SNIPER);
    table.play(0.5);
    expect([mine().soldier!.money, mine().weapon, can(SNIPER), can(RIFLE)]).toEqual([250, SNIPER, true, false]);
    table.host.trade('refund', 1, 0, SNIPER);
    table.host.trade('refund', 1, 0, SNIPER);
    table.play(0.5);
    expect([mine().soldier!.money, mine().weapon, mine().loadout[MAIN_SLOT], can(SNIPER)]).toEqual([5000, WEAPON.gun, null, false]);
    expect(table.guestEvents[0].filter((e) => e[0] === 'refund')).toEqual([['refund', 1, SNIPER]]);
  });

  it.each(Object.entries(NETWORKS))('a guest buys, plants, and somebody else defuses: %s', (_, net) => {
    const orders: Partial<Orders>[] = [{}, {}, {}];
    const table = new Table(3, net, (slot) => () => packOrders({ ...STILL, ...orders[slot] }), { big: 1, teams: 2, seed: 2 });
    const { world: w } = table.host;
    expect(w.players.map((p) => p.team)).toEqual([TERRORISTS, COUNTER, TERRORISTS]);
    w.plant!.carrier = 2;
    w.players.forEach((p) => (p.soldier!.money = 5000));
    table.play(1);
    const [counter, terrorist] = table.guests.toSorted((a, b) => slotOf(a) - slotOf(b));
    table.host.trade('buy', 1, 0, KIT);
    table.host.trade('buy', 2, 0, RIFLE);
    table.host.trade('buy', 2, 0, KIT); // not for them
    table.play(1);
    const mine = (g: GuestSession) => g.hud().players[slotOf(g)];
    expect([mine(counter).soldier, mine(terrorist).soldier]).toEqual([{ health: 100, money: 4600, kit: true }, { health: 100, money: 2300, kit: false }]);
    expect([mine(terrorist).weapon, mine(terrorist).ammo[RIFLE]]).toEqual([RIFLE, 90]);
    expect(counter.hud().players[2].soldier!.money).toBe(2300); // the screen decides whether it shows that
    table.play(FREEZE);

    const [site] = BIG_MAPS[1].middles;
    const spot = places(w).filter(({ x, y }) => zoneAt(BIG_MAPS[1], x, y) === Zone.A).sort((a, b) => Math.hypot(a.x - site.x, a.y - site.y) - Math.hypot(b.x - site.x, b.y - site.y))[0];
    put(w, 2, spot.x, spot.y);
    put(w, 1, spot.x, spot.y);
    table.play(1);
    expect([mine(terrorist).job, mine(counter).job]).toEqual(['plant', null]);
    orders[2] = { use: true };
    table.play(1);
    expect(terrorist.frame(table.now).players[2].soldier!.work).toBeGreaterThan(30);
    orders[2] = {}; // let go too early
    table.play(1);
    expect(w.plant!.end).toBe(null);
    orders[2] = { use: true };
    table.play(3.6);
    orders[2] = {};
    for (const g of table.guests) expect(g.hud().plant).toMatchObject({ site: 'A', carrier: null, how: null });
    expect(w.plant!.end).not.toBe(null);
    const [a, b] = [counter, terrorist].map((g) => g.hud().plant!.left);
    expect([Math.abs(a - b) <= 1, a > 36 && a <= 40]).toEqual([true, true]);

    expect([mine(terrorist).job, mine(counter).job]).toEqual([null, 'defuse']);
    orders[1] = { use: true };
    table.play(5.8); // with a kit
    expect(w.winner).toBe(COUNTER);
    for (const g of table.guests) expect([g.hud().winner, g.hud().plant!.how]).toEqual([COUNTER, 'defused']);
    expect(table.guestEvents.map((list) => list.filter((e) => e[0] === 'planted' || e[0] === 'defused').map((e) => e[0]))).toEqual([['planted', 'defused'], ['planted', 'defused']]);
  });

  it.each(Object.entries(NETWORKS))('what a guest puts between two tiles is there at once, only once, and stays there: %s', (_, net) => {
    const at = { x: 0, y: 0 };
    let isFiring = false;
    // They keep walking while they put something down, all the time in another direction.
    const table = new Table(2, net, (slot) => () => packOrders({ ...STILL, move: slot ? table.now / 900 : null, fire: slot === 1 && isFiring }), { big: 0, teams: 2 });
    const { world: w } = table.host;
    table.play(FREEZE + 1);
    for (let i = 0; i < w.tiles.length; i++) if (!isBorder(w, columnOf(w, i), rowOf(w, i))) w.tiles[i] = FLOOR;
    const [guest] = table.guests;
    (guest as any).tiles.set(w.tiles);
    put(w, 1, 40, 30);
    const p = w.players[1];
    const jumps: number[] = [];
    const lags: number[] = [];
    for (let n = 0; n < 6; n++) {
      Object.assign(p, { weapon: WEAPON.bomb });
      table.play(0.6);
      const pressed = table.now;
      let seen: { x: number; y: number } | null = null;
      isFiring = true;
      table.play(3, () => {
        if (table.now > pressed + 60) isFiring = false;
        w.players.forEach((q) => (q.seen = w.tick + 99)); // nothing hurts them
        const { bombs } = guest.frame(table.now);
        expect(bombs.length).toBeLessThan(2);
        if (bombs.length === 0) return;
        if (!seen) lags.push(table.now - pressed);
        jumps.push(seen ? Math.hypot(bombs[0].x - seen.x, bombs[0].y - seen.y) : 0);
        seen = { x: bombs[0].x, y: bombs[0].y };
      });
      Object.assign(at, seen);
      p.alive = true;
    }
    const placed = table.hostEvents.filter((e) => e[0] === 'bomb');
    expect(placed.length).toBe(6);
    expect(placed.filter(([, , x, y]) => !Number.isInteger(x) || !Number.isInteger(y)).length).toBe(6);
    expect(at).toEqual({ x: placed[5][2], y: placed[5][3] });
    expect(Math.max(...jumps)).toBeLessThan(0.02);
    expect(Math.max(...lags)).toBeLessThan(80); // without waiting for the host
    table.play(1); // the last one takes a moment longer
    const blasts = table.guestEvents[0].filter((e) => e[0] === 'blast');
    expect(blasts.map((e) => e[4])).toEqual(placed.map(([, , x, y]) => ({ x, y, reach: 4, isCross: true })));
  });

  it('whoever comes in later sees the C4, the smoke and everybody where they are', () => {
    const table = new Table(3, NETWORKS['same city'], (slot) => () => packOrders({ ...STILL, move: slot ? null : 0 }), { big: 0, teams: 2 });
    const { world: w } = table.host;
    table.play(FREEZE + 1);
    Object.assign(w.plant!, { carrier: null, x: 30.47, y: 8.91, end: w.tick + 1000 });
    w.strikes.push({ id: w.nextId++, kind: StrikeKind.Smoke, sx: 40, sy: 30, ex: 41, ey: 30, owner: 0, t0: w.tick, t1: w.tick + 5 });
    w.strikes.push({ id: w.nextId++, kind: StrikeKind.Fire, sx: 50, sy: 33, ex: 50, ey: 33, owner: 0, t0: w.tick, t1: w.tick + 5 });
    table.play(1);
    table.join(9, () => 0, []);
    table.play(0.5);
    const late = table.guests.at(-1)!;
    const frame = late.frame(table.now);
    expect(frame.plant).toMatchObject({ x: 30.47, y: 8.91, end: w.plant!.end, carrier: null });
    expect(frame.plant!.smokes.map(({ x, y }) => [x, y])).toEqual([[41, 30]]);
    expect(frame.plant!.fires).toEqual(w.plant!.fires);
    expect(frame.plant!.fires.map(({ x, y, by }) => [x, y, by])).toEqual([[50, 33, 0]]);
    expect(frame.players.map(({ x, y }) => [x, y])).toEqual(w.players.map((p) => [expect.closeTo(p.x, 0), expect.closeTo(p.y, 0)]));
    expect(late.hud().plant!.site).toBe('B');
    expect([late.hud().players.some((p) => p.mine), frame.width, frame.height]).toEqual([false, 84, 56]);
  });
});

// --- Voice chat ----------------------------------------------------------------------

/** Runs what runs next to the page in a browser, at a computer whose sound has so many samples in a second. */
function besideThePage(sampleRate: number) {
  class Beside {
    sent: unknown[] = [];
    port = { onmessage: (_: { data: unknown }) => {}, postMessage: (data: Float32Array) => void this.sent.push(data.slice()) };
  }
  interface Worker extends Beside {
    process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean;
    /** Of the one that plays. */
    wanted: number;
  }
  const kinds: Record<string, new () => Worker> = {};
  new Function('AudioWorkletProcessor', 'registerProcessor', 'sampleRate', WORKLET)(Beside, (name: string, kind: new () => Worker) => (kinds[name] = kind), sampleRate);
  return { ear: new kinds.ear(), mouth: new kinds.mouth(), blocks: (seconds: number) => Math.round((seconds * sampleRate) / 128) };
}

const strength = (samples: ArrayLike<number>) => Math.sqrt(Array.from(samples).reduce((sum, v) => sum + v * v, 0) / samples.length);
/** Something like a vowel, which goes up and down. */
const vowel = (t: number) => [1, 2, 3, 5, 9, 14].reduce((sum, n) => sum + Math.sin(2 * Math.PI * n * (140 * t + 1.5 * Math.sin(4 * t))) / (n + 3), 0) * 0.35;

/** Somebody talks for so long at one computer, and what comes out of the speakers at another one. `trip` tells how many seconds
 *  each piece takes, and null means that it gets lost. */
function call(seconds: number, trip: (n: number) => number | null, rates = [48_000, 48_000], voice = vowel) {
  const [here, there] = rates.map(besideThePage);
  const packer = new VoicePacker();
  const post: { at: number; data: ArrayBuffer }[] = [];
  let n = 0;
  for (let block = 0; block < here.blocks(seconds); block++) {
    const start = (block * 128) / rates[0];
    here.ear.process([[Float32Array.from({ length: 128 }, (_, i) => voice(start + i / rates[0]))]], []);
    for (const samples of here.ear.sent.splice(0) as Float32Array[]) {
      const takes = trip(n++);
      const isLast = n === Math.floor(seconds / 0.04);
      const data = packer.pack(samples, isLast);
      if (takes !== null) post.push({ at: start + 128 / rates[0] + takes, data });
    }
  }
  post.sort((a, b) => a.at - b.at);
  const heard: number[] = [];
  for (let block = 0; block < there.blocks(seconds + 1); block++) {
    while (post[0]?.at <= (block * 128) / rates[1]) there.mouth.port.onmessage({ data: unpackVoice(post.shift()!.data) });
    const out = new Float32Array(128);
    there.mouth.process([], [[out]]);
    heard.push(...out);
  }
  const loud = Array.from({ length: Math.floor(heard.length / rates[1] / 0.01) }, (_, i) => strength(heard.slice(Math.round(i * 0.01 * rates[1]), Math.round((i + 1) * 0.01 * rates[1]))));
  const first = loud.findIndex((v) => v > 0.02);
  const last = loud.findLastIndex((v) => v > 0.02);
  return { heard, loud, begins: first / 100, ends: (last + 1) / 100, gaps: loud.slice(first + 2, last - 1).filter((v) => v < 0.02).length, wanted: there.mouth.wanted };
}

/** How much of a voice arrives the way it was said, in decibels, if it is played `delay` seconds later. */
function likeness(heard: number[], rate: number, from: number, to: number, voice = vowel) {
  let best = -Infinity;
  for (let delay = 0.02; delay < 0.3; delay += 1 / rate) {
    if (Math.abs(voice(from) - heard[Math.round((from + delay) * rate)]) > 0.08) continue; // saves most of the work
    let [sound, off] = [0, 0];
    for (let i = Math.round(from * rate); i < to * rate; i += 7) {
      const said = voice(i / rate);
      sound += said ** 2;
      off += (said - heard[i + Math.round(delay * rate)]) ** 2;
      if (i > (from + 0.05) * rate && off > sound) break;
    }
    best = Math.max(best, 10 * Math.log10(sound / off));
  }
  return best;
}

describe('voice chat', () => {
  const tone = (t: number) => 0.4 * Math.sin(2 * Math.PI * 440 * t);

  it('a piece of voice says whose it is, and does not need the one before it', () => {
    const packer = new VoicePacker();
    const said = (n: number) => Float32Array.from({ length: VOICE_PIECE }, (_, i) => vowel((n * VOICE_PIECE + i) / VOICE_RATE));
    const pieces = Array.from({ length: 20 }, (_, n) => packer.pack(said(n), n === 19));
    signVoice(pieces[12], 5);
    expect(pieces.every(isVoice)).toBe(true);
    expect(pieces[0].byteLength).toBeLessThan(330);
    expect(speakerOf(pieces[12])).toBe(5);
    const { from, n, isLast, samples } = unpackVoice(pieces[12]);
    expect({ from, n, isLast }).toEqual({ from: 5, n: 12, isLast: false });
    expect(unpackVoice(pieces[19]).isLast).toBe(true);
    const off = samples.map((v, i) => v - said(12)[i]);
    expect(20 * Math.log10(strength(said(12)) / strength(off))).toBeGreaterThan(20);
    // Whatever somebody sends instead does no harm.
    expect(isVoice(new ArrayBuffer(3))).toBe(false);
    expect(isVoice(new ArrayBuffer(328))).toBe(false);
    const nonsense = Uint8Array.from({ length: 328 }, (_, i) => (i === 0 ? 3 : (i * 97) & 255)).buffer;
    expect(unpackVoice(nonsense).samples.every((v) => Math.abs(v) <= 1.03)).toBe(true);
  });

  it.each([[48_000, 48_000], [44_100, 48_000], [16_000, 44_100], [96_000, 48_000], [8000, 48_000]])('arrives as it was said, from %i to %i samples a second', (from, to) => {
    const { heard, begins, ends, gaps } = call(2, () => 0.03, [from, to]);
    expect(begins).toBeLessThan(0.2);
    expect(ends - begins).toBeCloseTo(2, 1);
    expect(gaps).toBe(0);
    expect(likeness(heard, to, 0.8, 1.2)).toBeGreaterThan(14);
  });

  it('what is too high for it becomes silent, and does not turn into something else', () => {
    const { ear, blocks } = besideThePage(48_000);
    for (const [pitch, most] of [[10_000, 0.06], [13_000, 0.02], [3000, 1]]) {
      ear.sent = [];
      for (let block = 0; block < blocks(0.5); block++) {
        ear.process([[Float32Array.from({ length: 128 }, (_, i) => Math.sin((2 * Math.PI * pitch * (block * 128 + i)) / 48_000))]], []);
      }
      expect(strength(ear.sent.at(-1) as Float32Array) / Math.SQRT1_2, `${pitch} Hz`).toBeLessThan(most * 1.02);
      if (most === 1) expect(strength(ear.sent.at(-1) as Float32Array)).toBeGreaterThan(0.65);
    }
  });

  it('nobody hears a gap when pieces get lost, or come late and in the wrong order', () => {
    const lossy = call(6, (n) => (n % 11 === 7 ? null : 0.04));
    expect(lossy.gaps).toBe(0);
    expect(lossy.ends - lossy.begins).toBeCloseTo(6, 1);
    // Now and then there is a hiccup. Next time it waits a little longer before it begins.
    const shaky = call(12, (n) => 0.04 + 0.05 * ((n * 7919) % 13) / 13 + (n % 40 === 39 ? 0.09 : 0));
    expect(shaky.gaps).toBe(0);
    expect(shaky.wanted).toBe(4);
    expect(call(12, () => 0.04).wanted).toBe(2);
  });

  it('it never falls behind for long, and stops when somebody has stopped', () => {
    // For a second nothing gets through, and then everything at once.
    const { loud, ends } = call(6, (n) => (n >= 50 && n < 75 ? 0.04 + (75 - n) * 0.04 : 0.04));
    expect(ends).toBeLessThan(6.7);
    expect(loud.slice(-20).every((v) => v < 0.001)).toBe(true);
    // The one that says that it was the last one gets lost.
    const cut = call(2, (n) => (n > 47 ? null : 0.04));
    expect(cut.loud.slice(-30).every((v) => v < 0.001)).toBe(true);
    expect(cut.ends).toBeLessThan(2.3);
  });

  it('there is no click when a voice begins, is cut, or ends', () => {
    const jumps = (heard: number[]) => heard.reduce((most, v, i) => Math.max(most, i > 1 ? Math.abs(v - 2 * heard[i - 1] + heard[i - 2]) : 0), 0);
    const usual = jumps(call(1, () => 0.04, undefined, tone).heard.slice(20_000, 40_000));
    for (const { heard } of [call(1, () => 0.04, undefined, tone), call(1, (n) => (n % 6 === 3 ? null : 0.04), undefined, tone)]) expect(jumps(heard)).toBeLessThan(usual + 0.02);
  });

  it('opens when somebody speaks, and not for a fan', () => {
    const gate = new Gate();
    let seed = 9;
    const noise = () => (seed = (seed * 16_807) % 2_147_483_647) / 2_147_483_647;
    const piece = (loud: number) => Float32Array.from({ length: VOICE_PIECE }, () => loud * (2 * noise() - 1) * 1.73);
    const open = (seconds: number, loud: number) => Array.from({ length: Math.round(seconds / 0.04) }, () => gate.isOpen(piece(loud)));
    expect(open(3, 0.001)).not.toContain(true);
    expect(open(0.2, 0.05)).not.toContain(false); // from the first moment on
    const after = open(2, 0.001);
    expect([after.indexOf(false), after.lastIndexOf(true)]).toEqual([9, 8]); // 0.36 seconds later it is closed
    // A fan is switched on. After a while it does not count any more, but a voice does.
    expect(open(12, 0.012).slice(-100)).not.toContain(true);
    expect(open(0.2, 0.05)).not.toContain(false);
    // Somebody who talks for a minute, with short pauses between the words, is never cut off.
    open(1, 0.001);
    expect(Array.from({ length: 100 }, () => [open(0.48, 0.06), open(0.12, 0.003)]).flat(2)).not.toContain(false);
  });
});

// --- The connection between two browsers ---------------------------------------------------------

// The connection between two browsers, over roads that come and go.


/** The internet between two players. */
class Net {
  /** Whether a direct connection can come about, whether it works right now, and the relay. */
  direct = true;
  directUp = true;
  relay = true;
  relayUp = true;
  mailUp = true;
  /** The next messages to swallow, against all rules. */
  losing = 0;
  /** What each side has put on the road so far, in letters. */
  used = { direct: 0, relay: 0 };
  private ends: Record<'direct' | 'relay', (End | null)[]> = { direct: [null, null], relay: [null, null] };

  constructor(private random: () => number = () => 0.5) {}

  private pair(kind: 'direct' | 'relay') {
    return this.ends[kind];
  }

  /** Brings both ends of a road together, once they are there. */
  meet(kind: 'direct' | 'relay') {
    const [a, b] = this.pair(kind);
    if (!a || !b || a.closed || b.closed) return;
    if (kind === 'direct' ? !this.direct || !this.directUp : !this.relayUp) return;
    setTimeout(() => {
      for (const end of [a, b]) {
        if (end.closed || a.closed || b.closed) return;
        end.ready = true;
        end.events.onReady();
      }
    }, 100);
  }

  set(change: Partial<Pick<Net, 'directUp' | 'relayUp'>>) {
    Object.assign(this, change);
    if (change.relayUp === false) for (const end of this.ends.relay) if (end) end.ready = false;
    if (change.relayUp) this.meet('relay');
    if (change.directUp) for (const end of this.ends.direct) end?.flush();
  }

  end(kind: 'direct' | 'relay', side: 0 | 1, events: RoadEvents): End {
    const net = this;
    const end: End = {
      ready: false,
      closed: false,
      events,
      waiting: [],
      line: [],
      get broken() {
        return !net.directUp;
      },
      signal: () => {},
      restart: () => {},
      flush() {
        for (const text of end.waiting.splice(0)) end.send(text);
      },
      send(text) {
        net.used[kind]++;
        const other = net.pair(kind)[1 - side];
        const up = kind === 'direct' ? net.directUp : net.relayUp;
        // A direct connection repeats what got lost until it arrives. The relay forgets it.
        if (!up) return void (kind === 'direct' && end.waiting.push(text));
        if (net.losing-- > 0) return;
        end.line.push(text);
        const arrival = Math.max(performance.now() + 20 + net.random() * 60, end.last ?? 0);
        end.last = arrival;
        setTimeout(() => {
          const next = end.line.shift()!; // in the order they were sent
          if (other && !other.closed && !end.closed) other.events.onText(next);
        }, arrival - performance.now());
      },
      sendFast(data) {
        const other = net.pair(kind)[1 - side];
        if (kind === 'direct' ? !net.directUp : !net.relayUp) return;
        setTimeout(() => other && !other.closed && other.events.onFast(data), 30);
      },
      sendVoice: (data) => end.sendFast(data),
      close() {
        end.closed = true;
        end.ready = false;
        const other = net.pair(kind)[1 - side];
        if (kind === 'direct') setTimeout(() => other && !other.closed && other.events.onGone(), 30);
      },
    };
    this.pair(kind)[side] = end;
    this.meet(kind);
    return end;
  }

  roads(side: 0 | 1): Roads {
    return {
      direct: (_, events) => this.end('direct', side, events),
      hasRelay: async () => this.relay,
      relay: (_, __, events) => this.end('relay', side, events),
    };
  }
}

interface End extends Road {
  ready: boolean;
  closed: boolean;
  events: RoadEvents;
  waiting: string[];
  line: string[];
  last?: number;
  readonly broken: boolean;
  signal(): void;
  restart(): void;
  flush(): void;
}

interface Side {
  link: Link<number, number>;
  open: number;
  got: number[];
  fast: number;
  closed: CloseReason | null;
}

function connect(net: Net, roads = [net.roads(0), net.roads(1)]) {
  const sides = [] as unknown as [guest: Side, host: Side];
  for (const n of [0, 1] as const) {
    const side = { open: 0, got: [], fast: 0, closed: null } as unknown as Side;
    sides[n] = side;
    side.link = new Link<number, number>(n === 0, 'room', {
      onSignal: (s: Signal) => net.mailUp && setTimeout(() => sides[1 - n].link.signal(s), 200),
      onOpen: () => side.open++,
      onMessage: (m) => side.got.push(m),
      onFast: () => side.fast++,
      onClose: (why) => (side.closed = why),
    }, roads[n]);
  }
  return sides;
}

const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

describe('a connection that finds its own way', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('goes directly when it can, without ever touching the relay', async () => {
    const net = new Net();
    const [guest, host] = connect(net);
    host.link.send(1); // before it is even open
    await wait(1500);
    expect([guest.open, host.open, guest.link.viaRelay, host.link.viaRelay]).toEqual([1, 1, false, false]);
    guest.link.send(2);
    guest.link.sendFast(new ArrayBuffer(4));
    await wait(30_000);
    expect([guest.got, host.got, host.fast, net.used.relay]).toEqual([[1], [2], 1, 0]);
    expect(guest.link.ping).toBeGreaterThan(20);
  });

  it('takes the relay after a few seconds when the networks refuse', async () => {
    const net = new Net();
    net.direct = false;
    const [guest, host] = connect(net);
    host.link.send(1);
    await wait(3000);
    expect([guest.open, host.open]).toEqual([0, 0]);
    await wait(1500);
    expect([guest.open, host.open, guest.link.viaRelay, host.link.viaRelay, guest.got]).toEqual([1, 1, true, true, [1]]);
    await wait(60_000);
    expect([guest.closed, host.closed]).toEqual([null, null]);
  });

  it('works when only one side notices, and when one browser has no direct connections at all', async () => {
    const net = new Net();
    net.direct = false;
    const [guest, host] = connect(net, [{ ...net.roads(0), direct: () => null }, net.roads(1)]);
    await wait(900); // no point in waiting for anything
    expect([guest.open, host.open, host.link.viaRelay]).toEqual([1, 1, true]);

    const late = new Net();
    late.direct = late.mailUp = false;
    const both = connect(late);
    await wait(4000);
    expect(both.map((s) => s.open)).toEqual([1, 1]);
  });

  it('says so when there is no way at all', async () => {
    const net = new Net();
    net.direct = net.relay = false;
    const [guest, host] = connect(net);
    await wait(22_000);
    expect([guest.closed, host.closed]).toEqual(['unreachable', 'unreachable']);
  });

  it('does not get confused by a change of mind that arrives late', async () => {
    const net = new Net();
    net.direct = false;
    const [guest, host] = connect(net);
    await wait(5000);
    // A direct connection comes about after all, but breaks before the host hears that it counts.
    net.direct = true;
    net.meet('direct');
    await wait(99);
    net.directUp = false;
    let n = 0;
    const talk = setInterval(() => {
      guest.link.send(++n);
      host.link.send(n);
    }, 100);
    await wait(8000);
    expect([guest.link.viaRelay, host.link.viaRelay]).toEqual([true, true]);
    net.set({ directUp: true }); // now it does hear it
    await wait(4000);
    clearInterval(talk);
    await wait(1000);
    const all = Array.from({ length: n }, (_, i) => i + 1);
    expect([guest.got, host.got]).toEqual([all, all]);
    expect(guest.link.viaRelay).toBe(host.link.viaRelay);
  });

  it('changes over in the middle of a game, and back again', async () => {
    const net = new Net();
    const [guest, host] = connect(net);
    await wait(1000);
    let n = 0;
    const talk = setInterval(() => {
      guest.link.send(++n);
      host.link.send(n);
    }, 50);
    await wait(3000);
    net.set({ directUp: false });
    await wait(9000);
    expect([guest.link.viaRelay, host.link.viaRelay]).toEqual([true, true]);
    clearInterval(talk);
    await wait(3000);
    const all = Array.from({ length: n }, (_, i) => i + 1);
    expect(guest.got).toEqual(all);
    expect(host.got).toEqual(all);
    expect([guest.closed, host.closed]).toEqual([null, null]);
  });

  it('the relay itself may drop out for a moment', async () => {
    const net = new Net();
    net.direct = false;
    const [guest, host] = connect(net);
    await wait(5000);
    net.set({ relayUp: false });
    for (let n = 1; n <= 40; n++) {
      guest.link.send(n);
      host.link.send(n);
      await wait(100);
    }
    net.set({ relayUp: true });
    await wait(3000);
    const all = Array.from({ length: 40 }, (_, i) => i + 1);
    expect([guest.got, host.got]).toEqual([all, all]);
  });

  it('gets over a message that disappears without a trace', async () => {
    const net = new Net();
    const [guest, host] = connect(net);
    await wait(1100);
    net.losing = 1;
    for (let n = 1; n <= 30; n++) {
      host.link.send(n);
      await wait(30);
    }
    await wait(1500);
    expect(guest.got).toEqual(Array.from({ length: 30 }, (_, i) => i + 1));
  });

  it('ends when the other side leaves, and when it goes silent', async () => {
    const net = new Net();
    const [guest, host] = connect(net);
    await wait(1000);
    guest.link.close();
    await wait(300);
    expect(host.closed).toBe('closed');

    const silent = new Net();
    const [, other] = connect(silent);
    await wait(1000);
    silent.relay = false;
    silent.set({ directUp: false });
    await wait(16_000);
    expect(other.closed).toBe('lost');
  });

  it('never loses, repeats or mixes up a message, however wild the roads are', async () => {
    let detours = 0;
    for (let seed = 1; seed <= 60; seed++) {
      let r = seed * 7919;
      const random = () => (r = (r * 48271) % 2147483647) / 2147483647;
      const net = new Net(random);
      net.direct = random() < 0.7;
      const [guest, host] = connect(net);
      let n = 0;
      for (let t = 0; t < 90; t++) {
        await wait(1000 * random());
        // One road at a time breaks, or both for a few seconds.
        if (random() < 0.15) net.set({ directUp: !net.directUp });
        if (random() < 0.15) net.set({ relayUp: !net.relayUp });
        if (!net.directUp && !net.relayUp && random() < 0.6) net.set({ relayUp: true });
        for (let k = Math.floor(random() * 5); k > 0; k--) {
          guest.link.send(++n);
          host.link.send(n);
        }
        if (guest.link.viaRelay) detours++;
        if (guest.closed || host.closed) break;
      }
      net.set({ directUp: true, relayUp: true });
      await wait(20_000);
      const all = Array.from({ length: n }, (_, i) => i + 1);
      if (!guest.closed && !host.closed) {
        expect(guest.got, `seed ${seed}`).toEqual(all);
        expect(host.got, `seed ${seed}`).toEqual(all);
        expect(guest.link.viaRelay).toBe(host.link.viaRelay);
      } else {
        // Given up after a long outage. What did arrive is still in order.
        expect(guest.got).toEqual(all.slice(0, guest.got.length));
        expect(host.got).toEqual(all.slice(0, host.got.length));
      }
      guest.link.close();
      host.link.close();
      await wait(1000);
    }
    expect(detours).toBeGreaterThan(300);
  });
});

// --- The room browser ----------------------------------------------------------------------------

// Open rooms: who tells whom, and what the room browser lists.


const CITIES: Record<string, [center: string, country: string, zone: number, echo: [frankfurt: number, oregon: number, singapore: number]]> = {
  Tallinn: ['TLL', 'EE', 120, [35, 170, 210]],
  Tartu: ['TLL', 'EE', 120, [38, 173, 212]],
  Helsinki: ['HEL', 'FI', 120, [33, 168, 205]],
  Berlin: ['TXL', 'DE', 60, [12, 155, 165]],
  Madrid: ['MAD', 'ES', 60, [30, 160, 190]],
  'New York': ['EWR', 'US', -300, [90, 70, 240]],
  Seattle: ['SEA', 'US', -480, [150, 8, 170]],
  Tokyo: ['NRT', 'JP', 540, [230, 100, 70]],
};
const placeOf = (city: string): Place => {
  const [center, country, zone, [frankfurt, oregon, singapore]] = CITIES[city];
  return { center, country, zone, echo: { frankfurt, oregon, singapore } };
};
const roomOf = (host: string, city = 'Tallinn', change: Partial<OpenRoom> = {}): OpenRoom => ({
  host, code: 'abc123', map: 2, random: false, mode: 0, game: 'last', plant: null, teams: 0, players: 1, playing: false, place: placeOf(city), ...change,
});
const chance = (seed: number) => () => (seed = (seed * 48271) % 2147483647) / 2147483647;

describe('the host of an open room', () => {
  const start = () => {
    const said: Shout[] = [];
    return { said, crier: new Crier((shout) => said.push(shout), chance(3)) };
  };

  it('tells about it at once, and then every few seconds', () => {
    const { said, crier } = start();
    for (let now = 1000; now < 33_000; now += 400) crier.look(roomOf('Martin'), now);
    expect(said).toHaveLength(4);
    expect(said[0]).toEqual({ k: 'room', ...roomOf('Martin') });
  });

  it('tells about changes soon, but never in a rush', () => {
    const { said, crier } = start();
    // Somebody slides the drop chance about, or players come and go: the room changes all the time.
    for (let now = 0; now < 4000; now += 20) crier.look(roomOf('Martin', 'Tallinn', { players: 1 + ((now / 20) % 7) }), now);
    expect(said.length).toBeGreaterThan(8);
    expect(said.length).toBeLessThan(12);
    crier.look(roomOf('Martin', 'Tallinn', { players: 8 }), 5000);
    expect(said.at(-1)).toMatchObject({ players: 8 });
  });

  it('says goodbye when it is closed, and under the old name after changing it', () => {
    const { said, crier } = start();
    crier.look(null, 0);
    expect(said).toEqual([]);
    crier.look(roomOf('Martin'), 1000);
    crier.look(null, 1100);
    crier.look(null, 2000);
    expect(said.slice(1)).toEqual([{ k: 'gone', host: 'Martin' }]);
    crier.look(roomOf('Martin'), 3000);
    crier.look(roomOf('Kevin'), 9000);
    expect(said.slice(3)).toEqual([{ k: 'gone', host: 'Martin' }, { k: 'room', ...roomOf('Kevin') }]);
  });

  it('answers once when several people ask at the same time', () => {
    const { said, crier } = start();
    crier.look(roomOf('Martin'), 0);
    for (let n = 0; n < 10; n++) crier.hear({ k: 'ask' }, 2000 + n);
    for (const nonsense of [null, 5, 'ask', {}, { k: 'room' }]) crier.hear(nonsense, 2000);
    for (let now = 2000; now < 3000; now += 100) crier.look(roomOf('Martin'), now);
    expect(said).toHaveLength(2);
  });
});

describe('the room browser', () => {
  const hear = (list: RoomList, room: OpenRoom, now = 0) => list.hear({ k: 'room', ...room }, now);

  it('lists the nearest room first, and full ones last', () => {
    const list = new RoomList();
    for (const [host, city] of [['Aki', 'Tokyo'], ['Lucia', 'Madrid'], ['Tartu1', 'Tartu'], ['Emma', 'New York'], ['Finn', 'Helsinki']]) hear(list, roomOf(host, city));
    hear(list, roomOf('Full', 'Tallinn', { players: MAX_PLAYERS }));
    const rooms = list.list(placeOf('Tallinn'), 0);
    expect(rooms.map((r) => r.host)).toEqual(['Tartu1', 'Finn', 'Lucia', 'Emma', 'Aki', 'Full']);
    expect(rooms[0].ping).toBe(10);
    expect(rooms.every((r) => Number.isInteger(r.ping))).toBe(true);
  });

  it('keeps one room per host, always the latest news', () => {
    const list = new RoomList();
    hear(list, roomOf('Martin'));
    hear(list, roomOf('Martin', 'Tallinn', { players: 3, playing: true, map: 5 }));
    expect(list.list(placeOf('Berlin'), 0)).toHaveLength(1);
    expect(list.list(placeOf('Berlin'), 0)[0]).toMatchObject({ players: 3, playing: true, map: 5 });
  });

  it('forgets rooms that say goodbye, went silent, or did not let us in', () => {
    const list = new RoomList();
    for (const host of ['Martin', 'Kevin', 'Laura']) hear(list, roomOf(host), 0);
    list.hear({ k: 'gone', host: 'martin' }, 100);
    list.forget('KEVIN');
    expect(list.list(placeOf('Berlin'), 200).map((r) => r.host)).toEqual(['Laura']);
    expect(list.list(placeOf('Berlin'), 25_000)).toHaveLength(1);
    expect(list.list(placeOf('Berlin'), 27_000)).toHaveLength(0);
  });

  it('does not list nonsense that somebody shouts', () => {
    const list = new RoomList();
    const good = roomOf('Martin');
    const wrong: unknown[] = [
      null, 7, 'room', {}, { k: 'room' }, { ...good }, { k: 'room', ...good, host: '<b>x</b>' }, { k: 'room', ...good, host: 5 },
      { k: 'room', ...good, code: 'A B' }, { k: 'room', ...good, code: undefined }, { k: 'room', ...good, map: MAPS.length }, { k: 'room', ...good, map: 1.5 },
      { k: 'room', ...good, map: -1 }, { k: 'room', ...good, random: undefined }, { k: 'room', ...good, mode: MODES.length }, { k: 'room', ...good, mode: '0' }, { k: 'room', ...good, plant: 2 }, { k: 'room', ...good, plant: undefined }, { k: 'room', ...good, teams: 1 }, { k: 'room', ...good, teams: undefined },
      { k: 'room', ...good, players: MAX_PLAYERS + 1 }, { k: 'room', ...good, playing: 'yes' }, { k: 'room', ...good, place: null }, { k: 'room', ...good, place: { center: 'TLL' } },
      { k: 'gone' }, { k: 'gone', host: {} },
    ];
    for (const shout of wrong) list.hear(shout, 0);
    expect(list.list(placeOf('Berlin'), 0)).toEqual([]);
    list.hear({ k: 'room', ...good, extra: 'x'.repeat(1000) }, 0);
    expect(list.list(placeOf('Berlin'), 0)).toEqual([{ ...good, ping: guessPing(placeOf('Berlin'), good.place) }]);
    for (let n = 0; n < 5000; n++) hear(list, roomOf(`Flood${n}`));
    expect(list.list(placeOf('Berlin'), 0).length).toBeLessThanOrEqual(200);
  });

  it('is nearly complete at once and complete soon, with 60 rooms and a service that loses one message in eight', () => {
    const rnd = chance(77);
    let now = 0;
    let due: { at: number; run: () => void }[] = [];
    let shouts = 0;
    const listeners: ((shout: unknown) => void)[] = [];
    const shout = (s: Shout) => {
      shouts++;
      const copy = JSON.parse(JSON.stringify(s));
      for (const listener of listeners) if (rnd() > 0.125) due.push({ at: now + 30 + rnd() * 200, run: () => listener(copy) });
    };
    const cities = Object.keys(CITIES);
    const hosts = Array.from({ length: 60 }, (_, n) => {
      const crier = new Crier(shout, rnd);
      listeners.push((s) => crier.hear(s, now));
      return { crier, room: roomOf(`Host${n}`, cities[n % cities.length]) as OpenRoom | null, from: rnd() * 400 };
    });
    const step = () => {
      now += 100;
      const ready = due.filter((d) => d.at <= now);
      due = due.filter((d) => d.at > now);
      for (const { run } of ready) run();
      for (const h of hosts) if (now >= h.from && Math.floor((now - h.from) / 400) !== Math.floor((now - 100 - h.from) / 400)) h.crier.look(h.room, now);
    };
    while (now < 60_000) step();
    expect(shouts).toBeLessThan(60 * 9); // quiet while nobody is looking

    const list = new RoomList();
    listeners.push((s) => list.hear(s, now));
    const start = now;
    for (const at of [300, 1100, 2700, 5100]) {
      while (now < start + at) step();
      shout({ k: 'ask' });
    }
    while (now < start + 6000) step();
    expect(list.list(placeOf('Tallinn'), now).length).toBeGreaterThanOrEqual(57);
    const seen = new Set<string>();
    while (now < start + 20_000) {
      step();
      for (const room of list.list(placeOf('Tallinn'), now)) seen.add(room.host);
    }
    expect(seen.size).toBe(60);
    // One closes its room, one starts to play.
    hosts[3].room = null;
    hosts[4].room = { ...hosts[4].room!, playing: true };
    while (now < start + 50_000) step();
    const rooms = list.list(placeOf('Tallinn'), now);
    expect(rooms.map((r) => r.host)).not.toContain('Host3');
    expect(rooms.find((r) => r.host === 'Host4')?.playing ?? true).toBe(true);
    expect(rooms.length).toBeGreaterThanOrEqual(57); // very rarely one is missing for a few seconds
  });
});
