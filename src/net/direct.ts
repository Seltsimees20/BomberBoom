// The direct road: browser to browser (WebRTC), with three channels:
//  - messages: always arrive, in order. Lobby, explosions, bricks.
//  - fast: may get lost, never waits. Key presses and positions, 30 - 60 times a second.
//  - voice: what gets lost is sent again, but only for as long as anybody still waits for it.

import type { Road, RoadEvents } from './road';

/** What the other side needs to connect. Goes by mail. */
export interface Signal {
  sdp?: RTCSessionDescriptionInit;
  ice?: RTCIceCandidateInit[];
  /** "Come to the relay." */
  relay?: true;
}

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

/** How long to collect what the other side needs, so that it fits in one or two letters. */
const COLLECT = 300;

/** For so many milliseconds a piece of somebody's voice is worth another try. */
const VOICE_LIFE = 120;

/** Throws where WebRTC does not exist. Some blockers remove it from the browser. */
export class DirectRoad implements Road {
  private pc = new RTCPeerConnection({ iceServers: iceServers() });
  private messages: RTCDataChannel;
  private fast: RTCDataChannel;
  private voice: RTCDataChannel;
  private closed = false;
  /** What the other side needs, waiting to be sent in one go. */
  private outbox: Signal = {};
  private outboxTimer: ReturnType<typeof setTimeout> | undefined;
  private early: RTCIceCandidateInit[] = [];
  private queue: Promise<void> = Promise.resolve();

  constructor(
    caller: boolean,
    events: RoadEvents,
    private onSignal: (signal: Signal) => void,
  ) {
    // Both sides create the same channels with fixed numbers, so nothing has to be announced.
    this.messages = this.pc.createDataChannel('messages', { negotiated: true, id: 0, ordered: true });
    this.fast = this.pc.createDataChannel('fast', { negotiated: true, id: 1, ordered: false, maxRetransmits: 0 });
    this.voice = this.pc.createDataChannel('voice', { negotiated: true, id: 2, ordered: false, maxPacketLifeTime: VOICE_LIFE });
    this.fast.binaryType = this.voice.binaryType = 'arraybuffer';

    this.pc.onicecandidate = ({ candidate }) => {
      if (candidate) this.post({ ice: [candidate.toJSON()] });
    };
    this.pc.onicegatheringstatechange = () => {
      if (this.pc.iceGatheringState === 'complete') this.flush();
    };
    const opened = () => this.ready && !this.closed && events.onReady();
    this.messages.onopen = opened;
    this.fast.onopen = opened;
    this.messages.onclose = () => !this.closed && events.onGone();
    this.messages.onmessage = ({ data }) => events.onText(String(data));
    this.fast.onmessage = this.voice.onmessage = ({ data }) => events.onFast(data as ArrayBuffer);
    if (caller) this.call(false);
  }

  get ready() {
    return this.messages.readyState === 'open' && this.fast.readyState === 'open';
  }

  /** The route is interrupted, for example because someone went from wifi to mobile. */
  get broken() {
    return ['disconnected', 'failed'].includes(this.pc.connectionState);
  }

  /** Looks for a new route. For the side that called. */
  restart() {
    this.call(true);
  }

  private call(iceRestart: boolean) {
    this.run(async () => {
      await this.pc.setLocalDescription(await this.pc.createOffer({ iceRestart }));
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
    if (!this.closed && (signal.sdp || signal.ice)) this.onSignal(signal);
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

  send(text: string) {
    if (this.messages.readyState === 'open') this.messages.send(text);
  }

  sendFast(data: ArrayBuffer) {
    // When the line is clogged, skip this one: a newer one is coming anyway.
    if (this.fast.readyState === 'open' && this.fast.bufferedAmount < 64 * 1024) this.fast.send(data);
  }

  sendVoice(data: ArrayBuffer) {
    if (this.voice.readyState === 'open' && this.voice.bufferedAmount < 8 * 1024) this.voice.send(data);
  }

  close() {
    this.closed = true;
    clearTimeout(this.outboxTimer);
    this.pc.close();
  }
}
