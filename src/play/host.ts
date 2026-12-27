// Runs the real game. Used for local games (no guests) and by the player who hosts online.

import { DT, TPS } from '../game/constants';
import { buyItem, buyTime, changeLoadout, changeRules, createWorld, punish, removePlayer, sellItem, shotSpeed, stepWorld, strikeSpeed, type GameOptions, type Seat } from '../game/engine';
import type { LiveRules, Rules } from '../game/modes';
import { FREEZE_TICKS, REST_TICKS, SPEED, WARES, canReturn, gunOffer, isInstant, jobOf, refusal } from '../game/plant';
import { offerFor, strikePosition } from '../game/player';
import { isAwaited } from '../game/teams';
import { DX, DY, type Ending, type GameEvent, type Point, type TickInput, type World } from '../game/types';
import { decodeKeys, encodeSnapshot, type KeyTick } from '../net/packets';
import {
  BlastList,
  COUNTDOWN_TICKS,
  Follower,
  Mover,
  farthest,
  frozen,
  secondsUntil,
  showFate,
  showHill,
  showPlant,
  type EventSink,
  type Frame,
  type Hud,
  type KeySource,
  type Session,
  type Spot,
} from './session';
import type { FromHost, WorldCopy } from './messages';

/** The connection to one guest, as far as the game cares. */
export interface GuestPipe {
  send(message: FromHost): void;
  sendFast(data: ArrayBuffer): void;
  /** Goes through the relay, where fewer messages are better. */
  readonly viaRelay?: boolean;
}

interface Guest {
  pipe: GuestPipe;
  slots: number[];
  queue: KeyTick[];
  /** Last key tick used, and last one received. */
  ack: number;
  received: number;
  quiet: number;
  /** Events waiting for the next update, and how many event messages went out so far. */
  outbox: [tick: number, events: GameEvent[]][];
  sent: number;
}

/** Plays instead of a person: looks at the world in every tick, and says which buttons it presses. In bomb plant mode
 *  also what it buys right now. */
export interface Mind {
  slot: number;
  think(w: World): number;
  shop?(w: World): number[];
}

/** Ticks from one update to the next. */
const UPDATE_EVERY = 2;
const UPDATE_EVERY_VIA_RELAY = 3;
/** With no keys arriving for this long, a guest's player stands still but stays in the game. */
const QUIET_TICKS = 15;

export interface HostOptions extends GameOptions {
  round: number;
  map: number;
  rules: Rules;
  seats: Seat[];
  /** Which slots are played on this keyboard. */
  mine: number[];
  seed: number;
  /** Everybody looks at one big screen, see Room.party. */
  party?: boolean;
  keys: KeySource;
  onEvent: EventSink;
  onEnd: (winner: number, how?: Ending) => void;
  /** The players that nobody plays. */
  bots?: Mind[];
  /** A board of its own instead of one of the maps, for the tutorial. */
  world?: World;
  /** Bomb plant mode: it is time for the next round. */
  onRested?: () => void;
}

/** Somebody who only tries it out does not want to wait. */
const SHORT_FREEZE = 3 * TPS;

export class HostSession implements Session {
  readonly round: number;
  readonly map: number;
  readonly party: boolean;
  readonly isPlant: boolean;
  readonly world: World;
  private guests = new Map<number, Guest>();
  private movers: Mover[];
  /** In a party: everybody's crosshair by slot, and how those of the guests move on this screen. */
  private cursors = new Map<number, Point>();
  private followers = new Map<number, Follower>();
  private blasts = new BlastList();
  private last: number | null = null;
  private behind = 0;
  private paused = false;
  private how: Ending | null = null;
  /** The tick at which the round was over. */
  private overAt = Infinity;
  private bots: Mind[];

  constructor(private options: HostOptions) {
    this.round = options.round;
    this.map = options.map;
    this.party = options.party ?? false;
    this.world = options.world ?? createWorld(options.map, options.rules, options.seats, options.seed, options);
    this.isPlant = this.world.plant !== null;
    if (!options.world) this.world.tick = -(!this.isPlant ? COUNTDOWN_TICKS : options.seats.length > 1 ? FREEZE_TICKS : SHORT_FREEZE);
    this.movers = this.world.players.map((p) => new Mover(p.x, p.y, !options.mine.includes(p.slot)));
    this.bots = options.bots ?? [];
  }

  // --- Guests ---------------------------------------------------------------

  /** Adds a guest. With no slots they just watch, for example when they join mid-round. */
  addGuest(id: number, pipe: GuestPipe, slots: number[]) {
    this.guests.set(id, { pipe, slots, queue: [], ack: 0, received: 0, quiet: 0, outbox: [], sent: 0 });
    pipe.send({ t: 'start', round: this.round, mine: slots, world: this.copyWorld() });
    if (this.paused) pipe.send({ t: 'pause', on: true });
  }

  removeGuest(id: number) {
    const guest = this.guests.get(id);
    if (!guest) return;
    this.guests.delete(id);
    for (const slot of guest.slots) {
      this.cursors.delete(slot);
      this.publish(removePlayer(this.world, slot));
    }
  }

  onKeys(id: number, data: ArrayBuffer) {
    const guest = this.guests.get(id);
    if (!guest) return;
    const { round, ticks, cursors } = decodeKeys(data);
    if (round !== this.round) return;
    for (const tick of ticks) {
      if (tick.seq <= guest.received) continue;
      guest.received = tick.seq;
      guest.queue.push(tick);
      // Not from a packet that comes in after a newer one.
      if (tick === ticks.at(-1)) guest.slots.forEach((slot, i) => this.point(slot, cursors[i]));
    }
  }

  private point(slot: number, cursor: Point | null | undefined) {
    if (cursor && this.party) this.cursors.set(slot, cursor);
    else this.cursors.delete(slot);
  }

  share(cursors: Spot[]) {
    for (const slot of this.options.mine) this.point(slot, cursors.find((cursor) => cursor.slot === slot));
  }

  /** From the buy menu of one of the computers, 0 is this one: an order for each player there. */
  setOrders(computer: number, orders: number[][]) {
    const slots = computer === 0 ? this.options.mine : (this.guests.get(computer)?.slots ?? []);
    slots.forEach((slot, i) => orders[i] && changeLoadout(this.world, slot, orders[i]));
  }

  /** Bomb plant mode: a player at this computer, or at that of a guest, buys something or gives it back. */
  trade(what: 'buy' | 'refund', computer: number, index: number, item: number) {
    const slots = computer === 0 ? this.options.mine : (this.guests.get(computer)?.slots ?? []);
    if (slots[index] !== undefined) this.publish((what === 'buy' ? buyItem : sellItem)(this.world, slots[index], item));
  }

  /** A computer has noticed that one of its players lets a program click for them. */
  punish(computer: number, index: number) {
    const slots = computer === 0 ? this.options.mine : (this.guests.get(computer)?.slots ?? []);
    if (slots[index] !== undefined) this.publish(punish(this.world, slots[index]));
  }

  /** The guests hear of it with the room. */
  setRules(rules: LiveRules) {
    changeRules(this.world, rules);
  }

  private copyWorld(): WorldCopy {
    const w = this.world;
    return {
      tick: w.tick,
      map: w.map,
      teams: w.teams,
      friendlyFire: w.friendlyFire,
      isWipeout: w.isWipeout,
      party: this.party,
      rules: w.rules,
      tiles: [...w.tiles],
      players: w.players,
      bombs: w.bombs,
      charges: w.charges,
      shots: w.shots,
      strikes: w.strikes,
      vortexes: w.vortexes,
      items: w.items,
      hill: w.hill,
      plant: w.plant,
      winner: w.winner,
    };
  }

  // --- Time -----------------------------------------------------------------

  setPaused(on: boolean) {
    if (this.paused === on) return;
    this.paused = on;
    for (const g of this.guests.values()) g.pipe.send({ t: 'pause', on });
  }

  advance(now: number) {
    const passed = this.last === null ? 0 : now - this.last;
    this.last = now;
    if (this.paused) return;
    // After a hiccup, carry on from where we were instead of jumping ahead.
    this.behind = Math.min(this.behind + (passed * TPS) / 1000, 15);
    while (this.behind >= 1) {
      this.behind--;
      this.tick();
    }
  }

  private tick() {
    const w = this.world;
    const inputs: (TickInput[] | undefined)[] = [];
    const ready = w.tick >= 0;

    this.options.mine.forEach((slot, i) => {
      const btn = this.options.keys(i);
      inputs[slot] = [{ btn: ready ? btn : frozen(btn, this.isPlant), view: w.tick + 1 }];
    });

    for (const bot of this.bots) {
      inputs[bot.slot] = [{ btn: ready ? bot.think(w) : 0, view: w.tick + 1 }];
      for (const item of bot.shop?.(w) ?? []) this.publish(buyItem(w, bot.slot, item));
    }
    for (const g of this.guests.values()) {
      // Normally one tick of keys per tick of game. If some piled up, catch up gently.
      const due = g.queue.splice(0, g.queue.length > 12 ? 4 : g.queue.length > 4 ? 2 : 1);
      if (due.length > 0) {
        g.ack = due[due.length - 1].seq;
        g.quiet = 0;
        g.slots.forEach((slot, i) => {
          inputs[slot] = due.map((t) => ({ btn: t.view >= 0 ? (t.btns[i] ?? 0) : frozen(t.btns[i] ?? 0, this.isPlant), view: t.view }));
        });
      } else if (++g.quiet > QUIET_TICKS) {
        for (const slot of g.slots) inputs[slot] = [{ btn: 0, view: w.tick - (QUIET_TICKS >> 1) }];
      }
    }

    const events = stepWorld(w, inputs);
    const reach = farthest(w.rules);
    w.players.forEach((p, i) => this.movers[i].step(p.x, p.y, reach));
    this.moveCursors();
    this.publish(events);
    if (this.isPlant && w.tick === this.overAt + REST_TICKS) this.options.onRested?.();

    for (const g of this.guests.values()) {
      if (w.tick % (g.pipe.viaRelay ? UPDATE_EVERY_VIA_RELAY : UPDATE_EVERY) === 0) this.sendUpdate(g);
    }
  }

  private moveCursors() {
    for (const slot of this.followers.keys()) if (!this.cursors.has(slot)) this.followers.delete(slot);
    for (const [slot, cursor] of this.cursors) {
      if (this.options.mine.includes(slot)) continue; // on this screen those are always up to date
      const follower = this.followers.get(slot);
      if (follower) follower.step(cursor);
      else this.followers.set(slot, new Follower(cursor));
    }
  }

  /** Shows events here and queues them for the guests. */
  private publish(events: GameEvent[]) {
    if (events.length === 0) return;
    const w = this.world;
    const forGuests = events.filter((e) => !isPrivate(e));
    if (forGuests.length > 0) for (const g of this.guests.values()) g.outbox.push([w.tick, forGuests]);
    for (const e of events) {
      if (e[0] === 'blast') this.blasts.add(e, w.tick);
      if (isPrivate(e) && !this.options.mine.includes(e[2])) continue;
      this.options.onEvent(e);
      if (e[0] !== 'end') continue;
      this.how = e[2] ?? null;
      this.overAt = w.tick;
      this.options.onEnd(e[1], e[2]);
    }
  }

  private sendUpdate(g: Guest) {
    if (g.outbox.length > 0) {
      g.pipe.send({ t: 'ev', round: this.round, list: g.outbox });
      g.sent++;
      g.outbox = [];
    }
    g.pipe.sendFast(encodeSnapshot(this.round, this.world, g.ack, g.sent, g.slots, this.cursors));
  }

  // --- Picture --------------------------------------------------------------

  frame(now: number): Frame {
    const w = this.world;
    const since = this.last === null || this.paused ? 0 : ((now - this.last) * TPS) / 1000;
    const alpha = Math.min(1, this.behind + Math.max(0, since));
    const tick = w.tick - 1 + alpha;
    return {
      tick,
      width: w.width,
      height: w.height,
      tiles: w.tiles,
      items: w.items,
      bombs: w.bombs.map((b) => ({ x: b.x, y: b.y, fuse: b.fuse + 1 - alpha, hot: b.hot, owner: b.owner })),
      charges: w.charges,
      shots: w.shots.filter((s) => !isInstant(s.weapon)).map((s) => {
        if (s.angle !== undefined) {
          const back = Math.min(s.flown ?? 0, (1 - alpha) * SPEED[s.kind]! * DT);
          const { id, kind, dir, angle, weapon } = s;
          return { id, kind, dir, x: s.x - Math.cos(angle) * back, y: s.y - Math.sin(angle) * back, angle, flown: (s.flown ?? 0) - back, weapon };
        }
        const back = (1 - alpha) * shotSpeed(s.kind) * DT;
        return { id: s.id, kind: s.kind, dir: s.dir, x: s.x - DX[s.dir] * back, y: s.y - DY[s.dir] * back };
      }),
      strikes: w.strikes
        .filter((s) => w.tick < s.t1)
        .map((s) => ({ ...s, ...strikePosition(s, tick, strikeSpeed(s.kind)) })),
      vortexes: w.vortexes.filter((v) => w.tick <= v.t1).map((v) => ({ x: v.x, y: v.y, left: v.t1 - tick })),
      blasts: this.blasts.visible(tick),
      teams: w.teams,
      friendlyFire: w.friendlyFire,
      players: w.players.map((p, i) => ({ ...p, ...this.movers[i].at(alpha), mine: this.options.mine.includes(p.slot), isSafe: w.tick < p.safeUntil })),
      map: w.map,
      hill: w.hill,
      plant: w.plant,
      party: this.party,
      sights: [],
      pointers: [...this.followers].map(([slot, follower]) => ({ slot, ...follower.at(alpha) })),
      reach: [],
    };
  }

  hud(): Hud {
    const w = this.world;
    return {
      countdown: Math.max(0, -w.tick / TPS),
      paused: this.paused,
      waiting: false,
      buyTime: Math.ceil(buyTime(w.online, w.tick)),
      winner: w.winner,
      teams: w.teams,
      isWipeout: w.isWipeout,
      hill: showHill(w.hill),
      plant: showPlant(w.plant, w.map, w.tick, this.how),
      players: w.players.map((p) => ({
        slot: p.slot,
        team: p.team,
        name: p.name,
        color: p.color,
        mine: this.options.mine.includes(p.slot),
        alive: p.alive,
        back: !p.alive && isAwaited(w, p.team) && Number.isFinite(p.respawnAt) ? secondsUntil(p.respawnAt, w.tick) : null,
        weapon: p.weapon,
        ammo: p.ammo,
        flame: p.flame,
        freeLook: p.freeLook,
        broken: p.broken,
        loadout: p.loadout,
        chosen: p.chosen,
        offer: !p.alive ? null : p.soldier ? gunOffer(w, p) : offerFor(w, p),
        hasCharges: w.charges.some((c) => c.owner === p.slot),
        soldier: p.soldier && { health: p.soldier.health, money: p.soldier.money, kit: p.soldier.kit },
        job: p.alive ? jobOf(w, p) : null,
        fate: p.alive ? showFate(p.fate) : null,
        wares: p.soldier && this.options.mine.includes(p.slot) ? WARES.map((ware) => refusal(w, p, ware)) : [],
        refunds: p.soldier && this.options.mine.includes(p.slot) ? WARES.map((ware) => canReturn(w, p, ware)) : [],
      })),
    };
  }
}

const PRIVATE = ['weaponSwitch', 'weaponEmpty', 'placeSatchel'] as const;
/** Sounds that only matter to the person pressing the keys, or are nobody else's business. */
const isPrivate = (e: GameEvent): e is ['sfx', (typeof PRIVATE)[number], number] => e[0] === 'sfx' && PRIVATE.some((name) => name === e[1]);
