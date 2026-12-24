// The backup post office, used only while the PeerJS matchmaker cannot be reached.
//
// It runs over free public MQTT brokers, which simply repeat every message to whoever listens
// to a topic. There is no list of names, so a name is claimed by asking on its topic: "is
// anyone here?" Since anybody can listen in, topics are hashed and messages are encrypted
// with a key made from the receiver's address.

import type { Office, OfficeEvents } from './office';

const ANSWER_TIME = 1200;
const KEEP_ALIVE = 30;

const text = new TextEncoder();
const string = (s: string) => {
  const bytes = text.encode(s);
  return [bytes.length >> 8, bytes.length & 255, ...bytes];
};

function packet(type: number, body: number[] | Uint8Array) {
  const head = [type];
  let length = body.length;
  do {
    head.push((length & 127) | (length > 127 ? 128 : 0));
    length >>= 7;
  } while (length > 0);
  return Uint8Array.from([...head, ...body]);
}

/** Just enough of MQTT 3.1.1: connect, subscribe to one topic, publish. */
class MqttLine {
  private socket: WebSocket;
  private buffer: number[] = [];
  private ping: ReturnType<typeof setInterval> | undefined;
  ready = false;

  constructor(
    url: string,
    topic: string,
    on: { ready(): void; message(payload: Uint8Array<ArrayBuffer>): void; closed(): void },
  ) {
    this.socket = new WebSocket(url, 'mqtt');
    this.socket.binaryType = 'arraybuffer';
    const id = `bb${Math.random().toString(36).slice(2, 14)}`;
    this.socket.onopen = () =>
      this.socket.send(packet(0x10, [...string('MQTT'), 4, 2, 0, KEEP_ALIVE * 2, ...string(id)]));
    this.socket.onclose = () => {
      clearInterval(this.ping);
      this.ready = false;
      on.closed();
    };
    this.socket.onmessage = (event) => {
      this.buffer.push(...new Uint8Array(event.data as ArrayBuffer));
      for (let next = this.take(); next; next = this.take()) {
        const [type, body] = next;
        if (type >> 4 === 2) {
          if (body[1] !== 0) this.close();
          else this.socket.send(packet(0x82, [0, 1, ...string(topic), 0]));
        } else if (type >> 4 === 9) {
          this.ready = true;
          this.ping = setInterval(() => this.write(packet(0xc0, [])), KEEP_ALIVE * 1000);
          on.ready();
        } else if (type >> 4 === 3) {
          const topicLength = (body[0] << 8) | body[1];
          const id = (type >> 1) & 3 ? 2 : 0; // a message id is only there for higher service levels
          on.message(Uint8Array.from(body.slice(2 + topicLength + id)));
        }
      }
    };
  }

  /** Takes one whole packet from the buffer. They can arrive split up or glued together. */
  private take(): [type: number, body: number[]] | null {
    let length = 0;
    let at = 1;
    for (let shift = 0; ; shift += 7) {
      if (at >= this.buffer.length) return null;
      const b = this.buffer[at++];
      length |= (b & 127) << shift;
      if (b < 128) break;
    }
    if (this.buffer.length < at + length) return null;
    const type = this.buffer[0];
    const body = this.buffer.slice(at, at + length);
    this.buffer.splice(0, at + length);
    return [type, body];
  }

  private write(data: Uint8Array<ArrayBuffer>) {
    if (this.socket.readyState === WebSocket.OPEN) this.socket.send(data);
  }

  publish(topic: string, payload: Uint8Array) {
    if (this.ready) this.write(packet(0x30, [...string(topic), ...payload]));
  }

  close() {
    this.write(packet(0xe0, []));
    this.socket.close();
  }
}

interface Box {
  topic: string;
  key: CryptoKey;
}

async function boxFor(address: string): Promise<Box> {
  const hash = async (s: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', text.encode(s)));
  const topic = [...(await hash(`topic:${address}`))].slice(0, 16).map((b) => b.toString(16).padStart(2, '0'));
  const key = await crypto.subtle.importKey('raw', await hash(`key:${address}`), 'AES-GCM', false, ['encrypt', 'decrypt']);
  return { topic: `bomberboom/2/${topic.join('')}`, key };
}

type Note =
  | { k: 'who'; session: string }
  | { k: 'here'; session: string }
  | { k: 'mail'; from: string; body: string; id: string };

export class MqttOffice implements Office {
  private lines: MqttLine[] = [];
  private boxes = new Map<string, Promise<Box>>();
  private address = '';
  private session = '';
  private state: 'closed' | 'asking' | 'mine' = 'closed';
  private seen = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private run = 0;

  constructor(
    private servers: string[],
    private events: OfficeEvents,
  ) {}

  private box(address: string) {
    let box = this.boxes.get(address);
    if (!box) this.boxes.set(address, (box = boxFor(address)));
    return box;
  }

  async open(address: string, token: string) {
    this.close();
    const run = ++this.run;
    this.address = address;
    this.session = token;
    this.events.onState('connecting');
    let mine: Box;
    try {
      mine = await this.box(address);
    } catch {
      if (run === this.run) this.events.onState('down');
      return;
    }
    if (run !== this.run) return;
    this.state = 'asking';

    let open = this.servers.length;
    const lost = () => {
      if (run !== this.run || --open > 0) return;
      this.close();
      this.events.onState('down');
    };
    for (const url of this.servers) {
      try {
        const line = new MqttLine(url, mine.topic, {
          ready: () => {
            if (run !== this.run) return;
            void this.post(address, { k: 'who', session: this.session });
            // One broker is enough. Nobody answering means the name is free.
            this.timer ??= setTimeout(() => {
              this.state = 'mine';
              this.events.onState('mine');
            }, ANSWER_TIME);
          },
          message: (payload) => run === this.run && void this.receive(mine, payload),
          closed: lost,
        });
        this.lines.push(line);
      } catch {
        lost();
      }
    }
    setTimeout(() => {
      if (run !== this.run || this.timer || this.state !== 'asking') return;
      this.close();
      this.events.onState('down');
    }, 8000);
  }

  private async post(to: string, note: Note) {
    const { topic, key } = await this.box(to);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, text.encode(JSON.stringify(note)));
    const payload = new Uint8Array([...iv, ...new Uint8Array(sealed)]);
    for (const line of this.lines) line.publish(topic, payload);
  }

  private async receive(mine: Box, payload: Uint8Array<ArrayBuffer>) {
    let note: Note;
    try {
      const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: payload.slice(0, 12) }, mine.key, payload.slice(12));
      note = JSON.parse(new TextDecoder().decode(plain));
    } catch {
      return;
    }
    if (note.k === 'mail') {
      if (this.seen.has(note.id)) return; // the same message through another broker
      this.seen.add(note.id);
      if (this.seen.size > 500) this.seen.delete(this.seen.values().next().value!);
      this.events.onMail(note.from, note.body);
      return;
    }
    if (note.session === this.session) return;
    if (note.k === 'here') {
      if (this.state !== 'asking') return;
      this.close();
      this.events.onState('taken');
    } else if (this.state === 'mine' || this.session < note.session) {
      // Two people asking at the same moment: the lower session wins, so exactly one gets it.
      void this.post(this.address, { k: 'here', session: this.session });
    }
  }

  send(to: string, body: string) {
    void this.post(to, { k: 'mail', from: this.address, body, id: Math.random().toString(36).slice(2) });
  }

  close() {
    this.run++;
    this.state = 'closed';
    clearTimeout(this.timer);
    this.timer = undefined;
    for (const line of this.lines) line.close();
    this.lines = [];
  }
}
