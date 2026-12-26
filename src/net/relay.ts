// The road over the relay: a room on this site's own Cloudflare account, for two browsers whose
// networks refuse to connect directly. See relay/worker.js. It is a WebSocket to the address the
// page came from, so it gets through wherever the page itself does.

import type { Road, RoadEvents } from './road';

const RETRY = [300, 1000, 2000, 3000];
/** Skip a fast packet when this much is still waiting to go out: a newer one is coming anyway. */
const CLOGGED = 4 * 1024;

/** An address at the relay's door, see functions/relay.js. */
export function relayUrl(query: Record<string, string> = {}, socket = false) {
  const url = new URL('relay', location.origin + location.pathname);
  url.search = new URLSearchParams(query).toString();
  if (socket) url.protocol = url.protocol.replace('http', 'ws');
  return url;
}

let answer: Promise<boolean> | null = null;

/** Whether this site has a relay. Asks only once, unless there was no answer. */
export function hasRelay(): Promise<boolean> {
  answer ??= fetch(relayUrl(), { cache: 'no-store' })
    // Without a relay, some hosts answer with a "not found" page, and some with the game itself.
    .then(async (r) => r.ok && /json/.test(r.headers.get('content-type') ?? '') && (await r.json()).relay === true)
    .catch(() => {
      answer = null;
      return false;
    });
  return answer;
}

/** Sends something to ourselves through the relay. Resolves to the ping in ms, or what is wrong. */
export async function checkRelay(): Promise<number | 'none' | 'down'> {
  if (!(await hasRelay())) return 'none';
  const room = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
  return new Promise((resolve) => {
    let sentAt = 0;
    const pings: number[] = [];
    const finish = (result: number | 'down') => {
      clearTimeout(timer);
      there.close();
      here.close();
      resolve(result);
    };
    const timer = setTimeout(() => finish('down'), 7000);
    const send = () => {
      sentAt = performance.now();
      here.send('hello');
    };
    const quiet = { onFast() {}, onGone() {} };
    const there: RelayRoad = new RelayRoad(room, 'guest', { ...quiet, onReady() {}, onText: (text) => there.send(text) });
    const here: RelayRoad = new RelayRoad(room, 'host', {
      ...quiet,
      onReady: send,
      onText() {
        pings.push((performance.now() - sentAt) / 2); // it went there and back twice
        if (pings.length < 4) send();
        else finish(Math.round(Math.min(...pings)));
      },
    });
  });
}

export class RelayRoad implements Road {
  ready = false;
  private socket: WebSocket | null = null;
  private closed = false;
  private tries = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private room: string,
    private side: 'host' | 'guest',
    private events: RoadEvents,
  ) {
    this.connect();
  }

  private connect() {
    const socket = new WebSocket(relayUrl({ room: this.room, side: this.side }, true));
    this.socket = socket;
    socket.binaryType = 'arraybuffer';
    socket.onmessage = ({ data }) => {
      if (this.closed) return;
      if (typeof data !== 'string') this.events.onFast(data as ArrayBuffer);
      else if (data !== 'together') this.events.onText(data);
      else {
        this.tries = 0;
        this.ready = true;
        this.events.onReady();
      }
    };
    socket.onclose = () => {
      this.ready = false;
      if (!this.closed) this.timer = setTimeout(() => this.connect(), RETRY[Math.min(this.tries++, RETRY.length - 1)]);
    };
  }

  send(text: string) {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(text);
  }

  sendFast(data: ArrayBuffer) {
    if (this.socket?.readyState === WebSocket.OPEN && this.socket.bufferedAmount < CLOGGED) this.socket.send(data);
  }

  sendVoice(data: ArrayBuffer) {
    this.sendFast(data);
  }

  close() {
    this.closed = true;
    this.ready = false;
    clearTimeout(this.timer);
    this.socket?.close();
  }
}
