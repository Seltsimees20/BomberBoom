// A direct connection between two browsers (WebRTC), with two channels:
//  - messages: always arrive, in order. Lobby, explosions, bricks.
//  - fast: may get lost, never waits. Key presses and positions, 30 - 60 times a second.

export interface Signal {
  sdp?: RTCSessionDescriptionInit;
  ice?: RTCIceCandidateInit[];
}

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

function iceServers(): RTCIceServer[] {
  const env = import.meta.env;
  const servers: RTCIceServer[] = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];
  if (env.VITE_TURN_URLS) {
    servers.push({
      urls: String(env.VITE_TURN_URLS).split(',').map((s) => s.trim()),
      username: env.VITE_TURN_USERNAME,
      credential: env.VITE_TURN_CREDENTIAL,
    });
  }
  return servers;
}

const CONNECT_TIME = 20_000;
/** How long to collect what the other side needs, so that it fits in one or two letters. */
const COLLECT = 300;
const PING_EVERY = 2000;
const SILENCE = 12_000;

export class Link<In, Out> {
  /** Round trip time in milliseconds, once measured. */
  ping: number | null = null;
  private pc: RTCPeerConnection;
  private messages: RTCDataChannel;
  private fast: RTCDataChannel;
  private opened = false;
  private closed = false;
  private heard = performance.now();
  /** What the other side needs, waiting to be sent in one go. */
  private outbox: Signal = {};
  private outboxTimer: ReturnType<typeof setTimeout> | undefined;
  private early: RTCIceCandidateInit[] = [];
  private pulse: ReturnType<typeof setInterval>;
  private troubleSince: number | null = null;
  private queue: Promise<void> = Promise.resolve();
  private startedAt = performance.now();

  constructor(
    private caller: boolean,
    private events: LinkEvents<In>,
  ) {
    this.pc = new RTCPeerConnection({ iceServers: iceServers() });
    // Both sides create the same two channels with fixed numbers, so nothing has to be announced.
    this.messages = this.pc.createDataChannel('messages', { negotiated: true, id: 0, ordered: true });
    this.fast = this.pc.createDataChannel('fast', { negotiated: true, id: 1, ordered: false, maxRetransmits: 0 });
    this.fast.binaryType = 'arraybuffer';

    this.pc.onicecandidate = ({ candidate }) => {
      if (candidate) this.post({ ice: [candidate.toJSON()] });
    };
    this.pc.onicegatheringstatechange = () => {
      if (this.pc.iceGatheringState === 'complete') this.flush();
    };

    const ready = () => {
      if (this.opened || this.closed) return;
      if (this.messages.readyState !== 'open' || this.fast.readyState !== 'open') return;
      this.opened = true;
      this.heard = performance.now();
      this.check();
      events.onOpen();
    };
    this.messages.onopen = ready;
    this.fast.onopen = ready;
    this.messages.onclose = () => this.end('closed');
    this.messages.onmessage = ({ data }) => this.receive(String(data));
    this.fast.onmessage = ({ data }) => {
      this.heard = performance.now();
      try {
        events.onFast(data as ArrayBuffer);
      } catch (error) {
        console.warn('Ignored a broken packet', error);
      }
    };
    this.pulse = setInterval(() => this.check(), PING_EVERY);
    if (caller) this.call(false);
  }

  private call(restart: boolean) {
    this.run(async () => {
      await this.pc.setLocalDescription(await this.pc.createOffer({ iceRestart: restart }));
      this.post({ sdp: this.pc.localDescription!.toJSON() });
    });
  }

  private post(part: Signal) {
    if (part.sdp) this.outbox.sdp = part.sdp;
    if (part.ice) this.outbox.ice = [...(this.outbox.ice ?? []), ...part.ice];
    this.outboxTimer ??= setTimeout(() => this.flush(), COLLECT);
  }

  private flush() {
    clearTimeout(this.outboxTimer);
    this.outboxTimer = undefined;
    const signal = this.outbox;
    this.outbox = {};
    if (!this.closed && (signal.sdp || signal.ice)) this.events.onSignal(signal);
  }

  /** One step at a time: WebRTC does not like being asked two things at once. */
  private run(step: () => Promise<void>) {
    this.queue = this.queue.then(step).catch((error) => {
      if (!this.closed) console.warn('Connection step failed', error);
    });
  }

  signal(signal: Signal) {
    this.run(async () => {
      if (this.closed) return;
      if (signal.sdp) {
        await this.pc.setRemoteDescription(signal.sdp);
        if (signal.sdp.type === 'offer') {
          await this.pc.setLocalDescription(await this.pc.createAnswer());
          this.post({ sdp: this.pc.localDescription!.toJSON() });
        }
        for (const c of this.early.splice(0)) await this.pc.addIceCandidate(c);
      }
      for (const c of signal.ice ?? []) {
        if (this.pc.remoteDescription) await this.pc.addIceCandidate(c);
        else this.early.push(c);
      }
    });
  }

  private receive(data: string) {
    this.heard = performance.now();
    if (data.startsWith('~')) {
      if (data[1] === '?') this.write(`~!${data.slice(2)}`);
      else this.ping = Math.round(performance.now() - Number(data.slice(2)));
      return;
    }
    try {
      this.events.onMessage(JSON.parse(data) as In);
    } catch (error) {
      console.warn('Ignored a broken message', error);
    }
  }

  private check() {
    const now = performance.now();
    if (!this.opened) {
      if (now - this.startedAt > CONNECT_TIME) this.end('unreachable');
      return;
    }
    this.write(`~?${now}`);
    if (now - this.heard > SILENCE) return this.end('lost');
    // If the route broke (wifi to mobile, say), look for a new one before giving up.
    const broken = ['disconnected', 'failed'].includes(this.pc.connectionState);
    if (!broken) this.troubleSince = null;
    else if (this.troubleSince === null) this.troubleSince = now;
    else if (this.caller && now - this.troubleSince >= PING_EVERY) {
      this.troubleSince = now + PING_EVERY * 2;
      this.call(true);
    }
  }

  private write(data: string) {
    if (this.messages.readyState === 'open') this.messages.send(data);
  }

  send(message: Out) {
    this.write(JSON.stringify(message));
  }

  sendFast(data: ArrayBuffer) {
    // When the line is clogged, skip this one: a newer one is coming anyway.
    if (this.fast.readyState === 'open' && this.fast.bufferedAmount < 64 * 1024) this.fast.send(data);
  }

  private end(why: CloseReason) {
    if (this.closed) return;
    this.close();
    this.events.onClose(this.opened ? why : 'unreachable');
  }

  close() {
    this.closed = true;
    clearInterval(this.pulse);
    clearTimeout(this.outboxTimer);
    // Let a goodbye message still go out.
    setTimeout(() => this.pc.close(), 100);
  }
}
