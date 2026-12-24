// A "post office" is a public service that can hold a username for us while we are online and
// pass small messages to other usernames. It introduces two browsers to each other; after that
// they talk directly and the game itself never goes through it.

export type OfficeState = 'connecting' | 'mine' | 'taken' | 'down';

export interface OfficeEvents {
  onState(state: OfficeState): void;
  onMail(from: string, body: string): void;
}

export interface Office {
  /** Asks for an address. The answer comes through onState. */
  open(address: string, token: string): void;
  send(to: string, body: string): void;
  close(): void;
}

/**
 * The free public PeerJS matchmaker (or your own copy of it). An address belongs to whoever
 * connects first, and is free again the moment they disconnect.
 */
export class PeerJsOffice implements Office {
  private socket: WebSocket | null = null;
  private heartbeat: ReturnType<typeof setInterval> | undefined;

  constructor(
    private server: string,
    private events: OfficeEvents,
  ) {}

  open(address: string, token: string) {
    this.close();
    this.events.onState('connecting');
    const query = new URLSearchParams({ key: 'peerjs', id: address, token, version: '1.5.5' });
    let socket: WebSocket;
    try {
      socket = new WebSocket(`${this.server.replace(/\/$/, '')}/peerjs?${query}`);
    } catch {
      this.events.onState('down');
      return;
    }
    this.socket = socket;
    const giveUp = setTimeout(() => socket.close(), 6000);
    let mine = false;
    const accepted = () => {
      if (mine || this.socket !== socket) return;
      mine = true;
      clearTimeout(giveUp);
      this.heartbeat = setInterval(() => this.post({ type: 'HEARTBEAT' }), 5000);
      this.events.onState('mine');
    };
    // When you come back after a dropped connection, the matchmaker still knows you and takes
    // you in without a word. A refusal always comes at once, so silence means yes.
    socket.onopen = () => setTimeout(accepted, 1500);

    socket.onmessage = (event) => {
      if (this.socket !== socket) return;
      let message: { type?: string; src?: string; payload?: { mail?: unknown } };
      try {
        message = JSON.parse(event.data as string);
      } catch {
        return;
      }
      if (message.type === 'OPEN') accepted();
      else if (message.type === 'ID-TAKEN') {
        clearTimeout(giveUp);
        this.close();
        this.events.onState('taken');
      } else if (message.src && typeof message.payload?.mail === 'string') {
        this.events.onMail(message.src, message.payload.mail);
      }
    };
    socket.onclose = () => {
      clearTimeout(giveUp);
      if (this.socket !== socket) return;
      this.close();
      this.events.onState('down');
    };
  }

  private post(message: object) {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }

  send(to: string, body: string) {
    // The matchmaker only passes on its own three message types. The content is up to us.
    this.post({ type: 'OFFER', dst: to, payload: { mail: body } });
  }

  close() {
    clearInterval(this.heartbeat);
    const socket = this.socket;
    this.socket = null;
    socket?.close();
  }
}
