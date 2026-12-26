// A connection between two browsers that finds its own way.
//
// It starts out directly. If the networks in between refuse that, or a direct connection breaks
// down later on, the same conversation goes on over the relay. Messages are numbered and kept
// until the other side confirms them, so that none gets lost or arrives twice when the road
// changes. The side that called decides which road both of them use.

import { DirectRoad, type Signal } from './direct';
import { RelayRoad, hasRelay } from './relay';
import type { Road, RoadEvents } from './road';

export type { Signal };

export interface LinkEvents<T> {
  /** Something the other side needs to connect. Goes by mail. */
  onSignal(signal: Signal): void;
  onOpen(): void;
  onMessage(message: T): void;
  onFast(data: ArrayBuffer): void;
  onClose(why: CloseReason): void;
}

/** unreachable: never got through. lost: went silent. closed: the other side hung up. */
export type CloseReason = 'unreachable' | 'lost' | 'closed';

const CONNECT_TIME = 20_000;
/** How long a direct connection may take before the relay joins in. */
const HEAD_START = 3500;
/** Pings go out this often directly, and every other time over the relay. */
const LOOK_EVERY = 1000;
/** So this much silence on the direct road means that something is wrong with it. */
const QUIET = 3000;
const SILENCE = 14_000;
/** Time between two attempts to repair a direct connection. */
const REPAIR_EVERY = 6000;
/** Over the relay every message counts towards a daily limit, so key presses go out bundled. */
const RELAY_THINNING = 3;

/** Where a link gets its roads from. The tests bring their own. */
export interface Roads {
  /** Null where the browser cannot do it. */
  direct(caller: boolean, events: RoadEvents, onSignal: (s: Signal) => void): (Road & Pick<DirectRoad, 'signal' | 'restart' | 'broken'>) | null;
  hasRelay(): Promise<boolean>;
  relay(room: string, side: 'host' | 'guest', events: RoadEvents): Road;
}

const REAL_ROADS: Roads = {
  direct(...details) {
    try {
      return new DirectRoad(...details);
    } catch (error) {
      console.warn('No direct connections in this browser', error);
      return null;
    }
  },
  hasRelay,
  relay: (...details) => new RelayRoad(...details),
};

export class Link<In, Out> {
  /** Round trip time in milliseconds, once measured. */
  ping: number | null = null;
  private direct: ReturnType<Roads['direct']>;
  private relay: Road | null = null;
  /** The road in use, and how many times the caller has picked one. */
  private road: Road | null = null;
  private pick = 0;
  private opened = false;
  private closed = false;
  /** When the other side was last heard at all, and on the road in use. */
  private heard = performance.now();
  private heardOnRoad = performance.now();
  private startedAt = performance.now();
  /** Numbers of the last message sent and received, and those the other side has not confirmed. */
  private sent = 0;
  private received = 0;
  private unconfirmed: { n: number; text: string }[] = [];
  private missedAt = -Infinity;
  private looks = 0;
  private pulse: ReturnType<typeof setInterval>;
  private headStart: ReturnType<typeof setTimeout>;
  private repairedAt = -Infinity;
  /** Since when the relay is standing in for a direct connection. */
  private detourSince: number | null = null;
  private askedForRelay = false;
  /** The other side does not hear us any more, although we may still hear them. */
  private isUnheard = false;
  private fastCount = 0;

  /** `room` names the meeting point at the relay. Both sides must know it, and nobody else. */
  constructor(
    private caller: boolean,
    private room: string,
    private events: LinkEvents<In>,
    private roads: Roads = REAL_ROADS,
  ) {
    this.direct = roads.direct(caller, this.listen(() => this.direct), (signal) => events.onSignal(signal));
    this.pulse = setInterval(() => this.look(), LOOK_EVERY);
    this.headStart = setTimeout(() => !this.opened && this.takeRelay(true), HEAD_START);
    // Not from inside the constructor: the owner does not have this link yet.
    if (!this.direct) queueMicrotask(() => this.takeRelay(true));
  }

  /** Whether everything goes through the relay at the moment. */
  get viaRelay() {
    return this.road !== null && this.road === this.relay;
  }

  signal(signal: Signal) {
    if (this.closed) return;
    if (signal.relay) {
      this.isUnheard = true;
      this.takeRelay(false);
    }
    if (signal.sdp || signal.ice) this.direct?.signal(signal);
  }

  private listen(road: () => Road | null): RoadEvents {
    return {
      onReady: () => this.ready(road()!),
      onText: (text) => {
        if (this.closed) return;
        this.hear(road()!);
        this.read(road()!, text);
      },
      onFast: (data) => {
        if (this.closed) return;
        this.hear(road()!);
        try {
          this.events.onFast(data);
        } catch (error) {
          console.warn('Ignored a broken packet', error);
        }
      },
      onGone: () => {
        const gone = road();
        if (gone === this.direct) this.direct = null;
        if (gone === this.road) this.end('closed');
      },
    };
  }

  private hear(road: Road) {
    this.heard = performance.now();
    if (road === this.road) this.heardOnRoad = this.heard;
  }

  // --- Which road ---------------------------------------------------------------

  private takeRelay(tell: boolean) {
    if (this.closed) return;
    if (tell && !this.askedForRelay) {
      this.askedForRelay = true;
      this.events.onSignal({ relay: true });
    }
    if (this.relay) return;
    void this.roads.hasRelay().then((yes) => {
      if (!yes || this.closed || this.relay) return;
      this.relay = this.roads.relay(this.room, this.caller ? 'guest' : 'host', this.listen(() => this.relay));
    });
  }

  private leaveRelay() {
    this.relay?.close();
    this.relay = null;
    this.askedForRelay = this.isUnheard = false;
    this.detourSince = null;
  }

  private ready(road: Road) {
    if (this.closed || !this.caller) return;
    // Directly is better. The relay only counts while there is nothing else.
    const needed = !this.road || road === this.road || road === this.direct || this.isRoadQuiet || this.isUnheard;
    if (!needed) return;
    this.road = road;
    this.heardOnRoad = performance.now(); // from now on it has to prove itself
    road.send(`>${++this.pick} ${this.received}`);
    this.resend();
  }

  /** Both sides are on this road now. */
  private settle(road: Road) {
    if (road === this.direct) this.leaveRelay();
    else this.detourSince ??= performance.now();
    if (this.opened) return;
    this.opened = true;
    clearTimeout(this.headStart);
    this.sendPing();
    this.events.onOpen();
  }

  private get isRoadQuiet() {
    return performance.now() - this.heardOnRoad > QUIET;
  }

  private look() {
    const now = performance.now();
    if (!this.opened) {
      if (now - this.startedAt > CONNECT_TIME) this.end('unreachable');
      return;
    }
    const { direct, relay } = this;
    if (this.looks++ % 2 === 0 || !this.viaRelay) this.sendPing();
    // Is the direct road any good again? An answer to this says so, see below.
    if (this.viaRelay && this.caller && direct?.ready) direct.send(`?${now} ${this.received}`);
    if (now - this.heard > SILENCE) return this.end('lost');

    if (this.road === direct) {
      if (this.isRoadQuiet || (this.isUnheard && relay?.ready)) {
        if (relay?.ready) this.ready(relay);
        else this.takeRelay(true);
      } else if (relay && this.looks % 10 === 0) this.leaveRelay(); // all is well again
    } else if (direct && this.detourSince !== null && now - this.detourSince > CONNECT_TIME) {
      // It has had its chance. From now on it is the relay.
      this.direct = null;
      direct.close();
      return;
    }
    // If the route broke (wifi to mobile, say), look for a new one.
    if (this.caller && direct?.broken && now - this.repairedAt > REPAIR_EVERY) {
      this.repairedAt = now;
      direct.restart();
    }
  }

  // --- What goes over it --------------------------------------------------------
  //
  //   #n text    message number n
  //   ?time n    ping, and "I have got everything up to message n"
  //   !time n    the answer to it
  //   >pick n    from the caller: we use this road from now on
  //   <pick n    the answer to it
  //   =n         something is missing after message n, send it again
  //   x          goodbye

  private read(road: Road, text: string) {
    const rest = text.slice(1);
    const space = rest.indexOf(' ');
    switch (text[0]) {
      case '#': {
        const n = Number(rest.slice(0, space));
        if (n <= this.received) return; // a repeat
        if (n > this.received + 1) {
          // Should never happen, but waiting for it forever would be the end of the game.
          if (this.heard - this.missedAt > 500) road.send(`=${this.received}`);
          this.missedAt = this.heard;
          return;
        }
        this.received = n;
        try {
          this.events.onMessage(JSON.parse(rest.slice(space + 1)) as In);
        } catch (error) {
          console.warn('Ignored a broken message', error);
        }
        break;
      }
      case '?':
        this.confirmed(Number(rest.slice(space + 1)));
        road.send(`!${rest.slice(0, space)} ${this.received}`);
        break;
      case '!':
        this.confirmed(Number(rest.slice(space + 1)));
        if (road === this.road) this.ping = Math.round(performance.now() - Number(rest.slice(0, space)));
        else if (road === this.direct) this.ready(road);
        break;
      case '>': {
        const pick = Number(rest.slice(0, space));
        if (pick <= this.pick) return; // the caller has changed its mind since
        this.pick = pick;
        this.road = road;
        this.heardOnRoad = this.heard;
        this.confirmed(Number(rest.slice(space + 1)));
        road.send(`<${pick} ${this.received}`);
        this.resend();
        this.settle(road);
        break;
      }
      case '<':
        this.confirmed(Number(rest.slice(space + 1)));
        if (Number(rest.slice(0, space)) === this.pick) this.settle(road);
        break;
      case '=':
        this.confirmed(Number(rest));
        this.resend();
        break;
      case 'x':
        this.end('closed');
        break;
    }
  }

  private confirmed(n: number) {
    this.unconfirmed = this.unconfirmed.filter((m) => m.n > n);
  }

  private resend() {
    for (const m of this.unconfirmed) this.road?.send(m.text);
  }

  private sendPing() {
    this.road?.send(`?${performance.now()} ${this.received}`);
  }

  send(message: Out) {
    if (this.closed) return;
    const m = { n: ++this.sent, text: `#${this.sent} ${JSON.stringify(message)}` };
    this.unconfirmed.push(m);
    if (this.road?.ready) this.road.send(m.text);
  }

  sendFast(data: ArrayBuffer) {
    if (!this.road?.ready) return;
    if (this.viaRelay && this.caller && this.fastCount++ % RELAY_THINNING !== 0) return;
    this.road.sendFast(data);
  }

  sendVoice(data: ArrayBuffer) {
    if (this.road?.ready) this.road.sendVoice(data);
  }

  private end(why: CloseReason) {
    if (this.closed) return;
    const { opened } = this;
    this.shut();
    this.events.onClose(opened ? why : 'unreachable');
  }

  close() {
    if (this.closed) return;
    this.road?.send('x');
    this.shut();
  }

  private shut() {
    this.closed = true;
    clearInterval(this.pulse);
    clearTimeout(this.headStart);
    // Let a goodbye still go out.
    setTimeout(() => {
      this.direct?.close();
      this.relay?.close();
    }, 100);
  }
}
