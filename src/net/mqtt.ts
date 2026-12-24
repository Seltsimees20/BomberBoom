// A post office on top of a free public MQTT broker, or this site's own notice board. Both simply
// repeat every message to whoever listens to its topic. There is no list of names, so a name is
// claimed by asking on its topic: "is anyone here?" Since anybody can listen in, topics are
// hashed and messages are encrypted with a key made from the receiver's address.

import type { Office, OfficeEvents } from './office';
import { hasRelay, relayUrl } from './relay';

/** Repeats every message on a topic to whoever listens to that topic. */
interface Exchange {
  /** Settles when it lets us in, or cannot be reached. */
  readonly ready: Promise<void>;
  readonly open: boolean;
  listen(topic: string): Promise<boolean>;
  leave(topic: string): void;
  publish(topic: string, payload: Uint8Array): void;
  close(): void;
}

type OnMessage = (topic: string, payload: Uint8Array<ArrayBuffer>) => void;

/** Instead of a broker's address: the notice board in relay/worker.js. */
export const OWN_BOARD = 'own board';

const CONNECT_TIME = 8000;
const ANSWER_TIME = 1200;
const ASK_AGAIN = 500;
const KEEP_ALIVE = 30;
/** How long an unused connection stays open, for the next name somebody types. */
const LINGER = 20_000;

const text = new TextEncoder();
const string = (s: string) => {
  const bytes = text.encode(s);
  return [bytes.length >> 8, bytes.length & 255, ...bytes];
};

function packet(type: number, body: number[]) {
  const head = [type];
  let length = body.length;
  do {
    head.push((length & 127) | (length > 127 ? 128 : 0));
    length >>= 7;
  } while (length > 0);
  return Uint8Array.from([...head, ...body]);
}

const CONNACK = 2;
const PUBLISH = 3;
const SUBACK = 9;

/** Just enough of MQTT 3.1.1: connect, listen to a topic, stop listening, publish. */
class Broker implements Exchange {
  readonly ready: Promise<void>;
  open = true;
  private socket: WebSocket;
  private buffer: number[] = [];
  private ping: ReturnType<typeof setInterval> | undefined;
  private lastId = 0;
  private asked = new Map<number, (ok: boolean) => void>();

  constructor(url: string, onMessage: OnMessage, onClosed: () => void) {
    this.socket = new WebSocket(url, 'mqtt');
    this.socket.binaryType = 'arraybuffer';
    this.ready = new Promise((welcome, refuse) => {
      const giveUp = setTimeout(() => this.close(), CONNECT_TIME);
      this.socket.onopen = () => {
        const id = `bb${Math.random().toString(36).slice(2, 14)}`;
        this.write(0x10, [...string('MQTT'), 4, 2, 0, KEEP_ALIVE * 2, ...string(id)]);
      };
      this.socket.onclose = () => {
        this.open = false;
        clearTimeout(giveUp);
        clearInterval(this.ping);
        for (const answer of this.asked.values()) answer(false);
        this.asked.clear();
        refuse(new Error('closed'));
        onClosed();
      };
      this.socket.onmessage = (event) => {
        this.buffer.push(...new Uint8Array(event.data as ArrayBuffer));
        for (let next = this.take(); next; next = this.take()) {
          const [head, body] = next;
          const type = head >> 4;
          if (type === CONNACK) {
            if (body[1] !== 0) return this.close();
            clearTimeout(giveUp);
            this.ping = setInterval(() => this.write(0xc0, []), KEEP_ALIVE * 1000);
            welcome();
          } else if (type === SUBACK) {
            const id = (body[0] << 8) | body[1];
            this.asked.get(id)?.(body[2] < 128);
            this.asked.delete(id);
          } else if (type === PUBLISH) {
            const start = 2 + ((body[0] << 8) | body[1]);
            const id = (head >> 1) & 3 ? 2 : 0; // only there for higher service levels
            onMessage(new TextDecoder().decode(Uint8Array.from(body.slice(2, start))), Uint8Array.from(body.slice(start + id)));
          }
        }
      };
    });
    this.ready.catch(() => {}); // whoever waits for it hears about it
  }

  /** Takes one whole packet from the buffer. They can arrive split up or glued together. */
  private take(): [head: number, body: number[]] | null {
    let length = 0;
    let at = 1;
    for (let shift = 0; ; shift += 7) {
      if (at >= this.buffer.length) return null;
      const b = this.buffer[at++];
      length |= (b & 127) << shift;
      if (b < 128) break;
    }
    if (this.buffer.length < at + length) return null;
    const head = this.buffer[0];
    const body = this.buffer.slice(at, at + length);
    this.buffer.splice(0, at + length);
    return [head, body];
  }

  private write(type: number, body: number[]) {
    if (this.socket.readyState === WebSocket.OPEN) this.socket.send(packet(type, body));
  }

  private newId() {
    this.lastId = (this.lastId % 65_535) + 1;
    return this.lastId;
  }

  listen(topic: string) {
    const id = this.newId();
    this.write(0x82, [id >> 8, id & 255, ...string(topic), 0]);
    return new Promise<boolean>((resolve) => this.asked.set(id, resolve));
  }

  leave(topic: string) {
    const id = this.newId();
    this.write(0xa2, [id >> 8, id & 255, ...string(topic)]);
  }

  publish(topic: string, payload: Uint8Array) {
    this.write(0x30, [...string(topic), ...payload]);
  }

  close() {
    this.write(0xe0, []);
    this.socket.close();
  }
}

/** The same on this site's own notice board, see relay/worker.js. */
class OwnBoard implements Exchange {
  readonly ready: Promise<void>;
  open = true;
  private socket: WebSocket | null = null;
  private ping: ReturnType<typeof setInterval> | undefined;
  private asked = new Map<string, (ok: boolean) => void>();

  constructor(onMessage: OnMessage, onClosed: () => void) {
    this.ready = hasRelay().then((yes) => {
      if (!yes || !this.open) throw new Error('no board here');
      return new Promise((welcome, refuse) => {
        const giveUp = setTimeout(() => this.close(), CONNECT_TIME);
        const socket = new WebSocket(relayUrl({}, true));
        this.socket = socket;
        socket.binaryType = 'arraybuffer';
        socket.onopen = () => {
          clearTimeout(giveUp);
          this.ping = setInterval(() => socket.send('ping'), KEEP_ALIVE * 1000);
          welcome();
        };
        socket.onmessage = ({ data }) => {
          if (typeof data === 'string') {
            if (data[0] !== '+') return;
            this.asked.get(data.slice(1))?.(true);
            this.asked.delete(data.slice(1));
            return;
          }
          const bytes = new Uint8Array(data as ArrayBuffer);
          const start = 1 + bytes[0];
          onMessage(new TextDecoder().decode(bytes.slice(1, start)), bytes.slice(start));
        };
        socket.onclose = () => {
          this.open = false;
          clearTimeout(giveUp);
          clearInterval(this.ping);
          for (const answer of this.asked.values()) answer(false);
          this.asked.clear();
          refuse(new Error('closed'));
          onClosed();
        };
      });
    });
    this.ready.catch(() => (this.open = false));
  }

  private write(data: string | Uint8Array<ArrayBuffer>) {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(data);
  }

  listen(topic: string) {
    this.write(`+${topic}`);
    return new Promise<boolean>((resolve) => this.asked.set(topic, resolve));
  }

  leave(topic: string) {
    this.write(`-${topic}`);
  }

  publish(topic: string, payload: Uint8Array) {
    const name = text.encode(topic);
    this.write(Uint8Array.from([name.length, ...name, ...payload]));
  }

  close() {
    this.open = false;
    this.socket?.close();
  }
}

interface Box {
  topic: string;
  key: CryptoKey;
}

const boxes = new Map<string, Promise<Box>>();

function boxFor(address: string) {
  let box = boxes.get(address);
  if (!box) {
    if (boxes.size > 200) boxes.clear();
    boxes.set(address, (box = makeBox(address)));
  }
  return box;
}

async function makeBox(address: string): Promise<Box> {
  const hash = async (s: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', text.encode(s)));
  const topic = [...(await hash(`topic:${address}`))].slice(0, 16).map((b) => b.toString(16).padStart(2, '0'));
  const key = await crypto.subtle.importKey('raw', await hash(`key:${address}`), 'AES-GCM', false, ['encrypt', 'decrypt']);
  return { topic: `bomberboom/3/${topic.join('')}`, key };
}

type Note = { k: 'who' | 'here'; session: string } | { k: 'mail'; from: string; body: string } | { k: 'shout'; body: string };

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

export class MqttOffice implements Office {
  private broker: Exchange | null = null;
  private box: Box | null = null;
  /** The topic everybody listens to who is looking for a game. */
  private square = '';
  private squareBox: Box | null = null;
  private address = '';
  private session = '';
  private state: 'closed' | 'asking' | 'mine' = 'closed';
  /** Counts up with every open and close, so that a slow answer to an old question is ignored. */
  private run = 0;
  private linger: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private url: string,
    private events: OfficeEvents,
  ) {}

  async open(address: string, token: string) {
    this.close();
    clearTimeout(this.linger);
    const run = ++this.run;
    const current = () => run === this.run;
    this.events.onState('connecting');
    this.address = address;
    this.session = token;
    this.state = 'asking';
    try {
      const box = await boxFor(address);
      if (!current()) return;
      const broker = this.connect();
      await broker.ready;
      if (!current()) return;
      this.box = box;
      if (!(await Promise.race([broker.listen(box.topic), wait(CONNECT_TIME)]))) throw new Error('no answer');
      // Nobody answering means the name is free. Ask twice, since messages can get lost.
      for (const pause of [ASK_AGAIN, ANSWER_TIME - ASK_AGAIN]) {
        if (!current()) return;
        void this.post(address, { k: 'who', session: token });
        await wait(pause);
      }
      if (!current()) return;
      this.state = 'mine';
      if (this.squareBox) void broker.listen(this.squareBox.topic); // again, if the connection is new
      this.events.onState('mine');
    } catch {
      if (current()) this.down();
    }
  }

  private connect() {
    if (this.broker?.open) return this.broker;
    const onMessage: OnMessage = (topic, payload) => void this.receive(topic, payload);
    const onClosed = () => {
      if (this.broker !== broker) return;
      this.broker = null;
      if (this.state !== 'closed') this.down();
    };
    const broker: Exchange = this.url === OWN_BOARD ? new OwnBoard(onMessage, onClosed) : new Broker(this.url, onMessage, onClosed);
    return (this.broker = broker);
  }

  private down() {
    this.close();
    this.broker?.close();
    this.broker = null;
    this.events.onState('down');
  }

  private async post(to: string, note: Note) {
    const { topic, key } = await boxFor(to);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, text.encode(JSON.stringify(note)));
    this.broker?.publish(topic, new Uint8Array([...iv, ...new Uint8Array(sealed)]));
  }

  private async receive(topic: string, payload: Uint8Array<ArrayBuffer>) {
    const { run } = this;
    const box = [this.box, this.squareBox].find((b) => b?.topic === topic);
    if (!box) return;
    let note: Note;
    try {
      const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: payload.slice(0, 12) }, box.key, payload.slice(12));
      note = JSON.parse(new TextDecoder().decode(plain));
    } catch {
      return;
    }
    if (run !== this.run) return;
    if (box === this.squareBox) {
      if (note.k === 'shout') this.events.onShout?.(note.body);
    } else if (note.k === 'shout') return;
    else if (note.k === 'mail') this.events.onMail(note.from, note.body);
    else if (note.session === this.session) return;
    else if (note.k === 'here') {
      if (this.state !== 'asking') return;
      this.close();
      this.events.onState('taken');
    } else if (this.state === 'mine' || this.session < note.session) {
      // Two people asking at the same moment: the lower session wins, so exactly one gets it.
      void this.post(this.address, { k: 'here', session: this.session });
    }
  }

  send(to: string, body: string) {
    void this.post(to, { k: 'mail', from: this.address, body });
  }

  async gather(square: string) {
    if (square === this.square) return;
    if (this.squareBox) this.broker?.leave(this.squareBox.topic);
    this.square = square;
    this.squareBox = null;
    if (!square) return;
    const box = await boxFor(square);
    if (square !== this.square) return;
    this.squareBox = box;
    if (this.state === 'mine') void this.broker?.listen(box.topic);
  }

  shout(body: string) {
    if (this.square) void this.post(this.square, { k: 'shout', body });
  }

  close() {
    this.run++;
    this.state = 'closed';
    if (this.box) this.broker?.leave(this.box.topic);
    this.box = null;
    clearTimeout(this.linger);
    this.linger = setTimeout(() => {
      const { broker } = this;
      this.broker = null;
      broker?.close();
    }, LINGER);
  }
}
