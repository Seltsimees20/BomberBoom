// Runs the real game. Used for local games (no guests) and by the player who hosts online.

import { DT, TPS } from '../game/constants';
import { createWorld, removePlayer, shotSpeed, stepWorld, strikeSpeed, type Seat } from '../game/engine';
import { strikePosition } from '../game/player';
import { DX, DY, type GameEvent, type TickInput, type World } from '../game/types';
import { decodeKeys, encodeSnapshot, type KeyTick } from '../net/packets';
import {
  BlastList,
  COUNTDOWN_TICKS,
  Mover,
  type EventSink,
  type Frame,
  type Hud,
  type KeySource,
  type Session,
} from './session';
import type { FromHost, WorldCopy } from './messages';

/** The connection to one guest, as far as the game cares. */
export interface GuestPipe {
  send(message: FromHost): void;
  sendFast(data: ArrayBuffer): void;
}

interface Guest {
  pipe: GuestPipe;
  slots: number[];
  queue: KeyTick[];
  /** Last key tick used, and last one received. */
  ack: number;
  received: number;
  quiet: number;
  /** Event messages sent so far. */
  sent: number;
}

const SNAPSHOT_EVERY = 2;
/** With no keys arriving for this long, a guest's player stands still but stays in the game. */
const QUIET_TICKS = 15;

export interface HostOptions {
  round: number;
  map: number;
  infinite: boolean;
  seats: Seat[];
  /** Which slots are played on this keyboard. */
  mine: number[];
  seed: number;
  keys: KeySource;
  onEvent: EventSink;
  onEnd: (winner: number) => void;
}

export class HostSession implements Session {
  readonly round: number;
  readonly map: number;
  readonly world: World;
  private guests = new Map<number, Guest>();
  private outbox: [tick: number, events: GameEvent[]][] = [];
  private movers: Mover[];
  private blasts = new BlastList();
  private last: number | null = null;
  private behind = 0;
  private paused = false;

  constructor(private options: HostOptions) {
    this.round = options.round;
    this.map = options.map;
    this.world = createWorld(options.map, options.infinite, options.seats, options.seed);
    this.world.tick = -COUNTDOWN_TICKS;
    this.movers = this.world.players.map((p) => new Mover(p.x, p.y, !options.mine.includes(p.slot)));
  }

  // --- Guests ---------------------------------------------------------------

  /** Adds a guest. With no slots they just watch, for example when they join mid-round. */
  addGuest(id: number, pipe: GuestPipe, slots: number[]) {
    // The copy below already contains what is still waiting to be sent, so send that first.
    if (this.outbox.length > 0) this.sendUpdates();
    this.guests.set(id, { pipe, slots, queue: [], ack: 0, received: 0, quiet: 0, sent: 0 });
    pipe.send({ t: 'start', round: this.round, mine: slots, world: this.copyWorld() });
    if (this.paused) pipe.send({ t: 'pause', on: true });
  }

  removeGuest(id: number) {
    const guest = this.guests.get(id);
    if (!guest) return;
    this.guests.delete(id);
    for (const slot of guest.slots) this.publish(removePlayer(this.world, slot));
  }

  onKeys(id: number, data: ArrayBuffer) {
    const guest = this.guests.get(id);
    if (!guest) return;
    const { round, ticks } = decodeKeys(data);
    if (round !== this.round) return;
    for (const tick of ticks) {
      if (tick.seq <= guest.received) continue;
      guest.received = tick.seq;
      guest.queue.push(tick);
    }
  }

  private copyWorld(): WorldCopy {
    const w = this.world;
    return {
      tick: w.tick,
      map: w.map,
      infinite: w.infinite,
      tiles: [...w.tiles],
      players: w.players,
      bombs: w.bombs,
      shots: w.shots,
      strikes: w.strikes,
      vortexes: w.vortexes,
      items: w.items,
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
      inputs[slot] = [{ btn: ready ? btn : 0, view: w.tick + 1 }];
    });

    for (const g of this.guests.values()) {
      // Normally one tick of keys per tick of game. If some piled up, catch up gently.
      const due = g.queue.splice(0, g.queue.length > 12 ? 4 : g.queue.length > 4 ? 2 : 1);
      if (due.length > 0) {
        g.ack = due[due.length - 1].seq;
        g.quiet = 0;
        g.slots.forEach((slot, i) => {
          inputs[slot] = due.map((t) => ({ btn: t.view >= 0 ? (t.btns[i] ?? 0) : 0, view: t.view }));
        });
      } else if (++g.quiet > QUIET_TICKS) {
        for (const slot of g.slots) inputs[slot] = [{ btn: 0, view: w.tick - (QUIET_TICKS >> 1) }];
      }
    }

    const events = stepWorld(w, inputs);
    w.players.forEach((p, i) => this.movers[i].step(p.x, p.y));
    this.publish(events);

    if (w.tick % SNAPSHOT_EVERY === 0) this.sendUpdates();
  }

  /** Shows events here and queues them for the guests. */
  private publish(events: GameEvent[]) {
    if (events.length === 0) return;
    const w = this.world;
    const forGuests = events.filter((e) => !isPrivate(e));
    if (this.guests.size > 0 && forGuests.length > 0) this.outbox.push([w.tick, forGuests]);
    for (const e of events) {
      if (e[0] === 'blast') this.blasts.add(e[1], e[2], w.tick);
      if (isPrivate(e) && !this.options.mine.includes(e[2])) continue;
      this.options.onEvent(e);
      if (e[0] === 'end') this.options.onEnd(e[1]);
    }
  }

  private sendUpdates() {
    if (this.outbox.length > 0) {
      const message: FromHost = { t: 'ev', round: this.round, list: this.outbox };
      for (const g of this.guests.values()) {
        g.pipe.send(message);
        g.sent++;
      }
      this.outbox = [];
    }
    for (const g of this.guests.values()) {
      g.pipe.sendFast(encodeSnapshot(this.round, this.world, g.ack, g.sent, g.slots));
    }
  }

  // --- Picture --------------------------------------------------------------

  frame(now: number): Frame {
    const w = this.world;
    const since = this.last === null || this.paused ? 0 : ((now - this.last) * TPS) / 1000;
    const alpha = Math.min(1, this.behind + Math.max(0, since));
    const tick = w.tick - 1 + alpha;
    return {
      tick,
      tiles: w.tiles,
      items: w.items,
      bombs: w.bombs.map((b) => ({ x: b.x, y: b.y, fuse: b.fuse + 1 - alpha, hot: b.hot, owner: b.owner })),
      shots: w.shots.map((s) => {
        const back = (1 - alpha) * shotSpeed(s.kind) * DT;
        return { kind: s.kind, dir: s.dir, x: s.x - DX[s.dir] * back, y: s.y - DY[s.dir] * back };
      }),
      strikes: w.strikes
        .filter((s) => w.tick < s.t1)
        .map((s) => ({ ...s, ...strikePosition(s, tick, strikeSpeed(s.kind)) })),
      vortexes: w.vortexes.filter((v) => w.tick <= v.t1).map((v) => ({ x: v.x, y: v.y, left: v.t1 - tick })),
      blasts: this.blasts.visible(tick),
      players: w.players.map((p, i) => ({ ...p, ...this.movers[i].at(alpha), mine: this.options.mine.includes(p.slot) })),
    };
  }

  hud(): Hud {
    const w = this.world;
    return {
      countdown: Math.max(0, -w.tick / TPS),
      paused: this.paused,
      waiting: false,
      winner: w.winner,
      players: w.players.map((p) => ({
        slot: p.slot,
        name: p.name,
        color: p.color,
        mine: this.options.mine.includes(p.slot),
        alive: p.alive,
        weapon: p.weapon,
        ammo: p.ammo,
        flame: p.flame,
        order: p.order,
      })),
    };
  }
}

/** Clicks that only matter to the person pressing the keys. */
const isPrivate = (e: GameEvent): e is ['sfx', 'weaponSwitch' | 'weaponEmpty', number] =>
  e[0] === 'sfx' && (e[1] === 'weaponSwitch' || e[1] === 'weaponEmpty');
