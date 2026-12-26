// The connection between two browsers, over roads that come and go.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Signal } from '../src/net/direct';
import { Link, type CloseReason, type Roads } from '../src/net/link';
import type { Road, RoadEvents } from '../src/net/road';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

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
