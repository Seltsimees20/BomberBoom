// Your username: is it free, is it yours, and letters to and from other usernames.
//
// All of it goes through several free public services side by side. Each of them can be down,
// or lose a letter, without anybody noticing: a letter is sent through all of them, again and
// again, until the other side confirms it.

import { MqttOffice, OWN_BOARD } from './mqtt';
import { PeerJsOffice, type Office, type OfficeEvents, type OfficeState } from './office';
import { hasRelay } from './relay';

export type NameState =
  | 'empty'
  | 'invalid'
  | 'checking'
  /** Free, and now held for you. */
  | 'mine'
  | 'taken'
  /** No matchmaker can be reached. */
  | 'offline';

export const NAME_MIN = 3;
export const NAME_MAX = 12;

export const cleanName = (name: string) => name.normalize('NFC').trim();

export const isValidName = (name: string) =>
  [...name].length >= NAME_MIN && [...name].length <= NAME_MAX && /^[\p{L}\p{N}](?:[\p{L}\p{N}_.-]*[\p{L}\p{N}])?$/u.test(name);

/** Names ignore upper and lower case. Written as hex, so that names like Jüri work everywhere. */
export function addressOf(name: string) {
  const bytes = new TextEncoder().encode(cleanName(name).toLowerCase());
  return `bomberboom-${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

const list = (value: string | undefined, fallback: string[]) =>
  value ? value.split(',').map((s) => s.trim()).filter(Boolean) : fallback;

/** Keeps a list of names, so it decides who has which. */
const MATCHMAKERS = list(import.meta.env.VITE_MATCHMAKERS, ['wss://0.peerjs.com']);
/** These only pass on messages. */
const BROKERS = list(import.meta.env.VITE_BACKUPS, [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
  'wss://test.mosquitto.org:8081/mqtt',
]);

const SERVICE_NAMES: Record<string, string> = {
  '0.peerjs.com': 'PeerJS',
  'broker.emqx.io': 'EMQX',
  'broker.hivemq.com': 'HiveMQ',
  'test.mosquitto.org': 'Mosquitto',
};
const serviceName = (url: string) => (url === OWN_BOARD ? 'This site' : (SERVICE_NAMES[new URL(url).hostname] ?? new URL(url).host));

/** Waits between attempts, in milliseconds. The public services are free, so do not hammer them. */
const RETRY_DOWN = [500, 1500, 3000, 6000, 10_000, 20_000, 60_000];
const RETRY_TAKEN = [4000, 4000, 8000, 15_000, 30_000, 60_000];
/** Waits before sending a letter once more. The last one repeats until the sender gives up. */
const RESEND = [700, 1300, 2000, 2000, 3000, 5000];
const ECHO_TIME = 5000;
/** A connection that lasted this long counts as good, and the waits start from the shortest again. */
const STABLE = 30_000;
/** A service that hangs up this soon after a letter did not like the letter. */
const HANG_UP = 2000;

const nonce = () => Math.random().toString(36).slice(2, 12);

/** How one service is doing, for the connection check. */
export interface Route {
  name: string;
  state: 'asking' | 'up' | 'down';
  /** How long a letter to ourselves took, in milliseconds. */
  echo: number | 'waiting' | 'lost' | null;
}

type Letter =
  | { id: string; from: string; body: unknown }
  /** Confirms a letter. */
  | { ack: string }
  /** To ourselves, to see whether letters get through. */
  | { echo: string };

type MakeOffice = (events: OfficeEvents) => Office;

/** One service, kept connected. */
class Line {
  on = false;
  /** The latest answer about the name. Stays put while asking again. */
  answer: Exclude<OfficeState, 'connecting'> | null = null;
  echo: Route['echo'] = null;
  private office: Office;
  private tries = 0;
  private upSince = 0;
  private lastLetter = -Infinity;
  private hangUps = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private claim: [address: string, token: string] | null = null;
  private probe: { nonce: string; sent: number; timer: ReturnType<typeof setTimeout> } | null = null;

  constructor(
    readonly name: string,
    make: MakeOffice,
    private changed: () => void,
    onLetter: (line: Line, from: string, letter: Letter) => void,
    onShout: (body: string) => void,
  ) {
    this.office = make({
      onShout,
      onMail: (from, body) => {
        let letter: Letter;
        try {
          letter = JSON.parse(body);
        } catch {
          return;
        }
        if (typeof letter !== 'object' || letter === null) return;
        if ('echo' in letter) this.echoed(letter.echo);
        else onLetter(this, from, letter);
      },
      onState: (state) => {
        if (!this.claim || state === 'connecting') return;
        const now = performance.now();
        const before = this.answer;
        this.answer = state;
        if (state === 'mine') {
          this.upSince = now;
          this.test();
        } else this.echo = null;
        if (state === 'down') {
          if (now - this.lastLetter < HANG_UP) this.hangUps++;
          if (before === 'mine' && now - this.upSince > STABLE) this.tries = 0;
          this.again(RETRY_DOWN[Math.min(this.tries++, RETRY_DOWN.length - 1)]);
        }
        changed();
      },
    });
  }

  private again(delay: number) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.claim && this.office.open(...this.claim), delay);
  }

  start(address: string, token: string) {
    this.stop();
    this.on = true;
    this.claim = [address, token];
    this.office.open(address, token);
  }

  stop() {
    clearTimeout(this.timer);
    clearTimeout(this.probe?.timer);
    this.probe = null;
    this.on = false;
    this.answer = null;
    this.echo = null;
    this.tries = 0;
    if (this.claim) this.office.close();
    this.claim = null;
  }

  /** Whether everybody can hear us through this service when we shout. */
  get hasSquare() {
    return this.office.gather !== undefined && this.answer === 'mine' && !this.namesOnly;
  }

  gather(square: string) {
    this.office.gather?.(square);
  }

  shout(body: string) {
    if (this.hasSquare) this.office.shout?.(body);
  }

  /** Some services may keep a name for us, but hang up on letters. Then the others carry those. */
  private get namesOnly() {
    return this.hangUps >= 2;
  }

  send(to: string, letter: Letter) {
    if (this.answer !== 'mine' || this.namesOnly) return;
    this.lastLetter = performance.now();
    this.office.send(to, JSON.stringify(letter));
  }

  /** Sends a letter to ourselves. With `repair`, connects anew when it does not come back. */
  test(repair = false) {
    if (!this.claim) return;
    if (this.answer === 'down') return this.again(0);
    if (this.answer !== 'mine') return;
    if (this.namesOnly) {
      this.echo = 'lost';
      return;
    }
    const worked = typeof this.echo === 'number';
    clearTimeout(this.probe?.timer);
    const probe = {
      nonce: nonce(),
      sent: performance.now(),
      timer: setTimeout(
        () => {
          if (this.probe !== probe) return;
          this.probe = null;
          this.echo = 'lost';
          if (repair && worked) this.again(0);
          this.changed();
        },
        repair ? ECHO_TIME / 2 : ECHO_TIME,
      ),
    };
    this.probe = probe;
    if (!worked) this.echo = 'waiting';
    this.send(this.claim[0], { echo: probe.nonce });
  }

  private echoed(id: string) {
    if (!this.probe || this.probe.nonce !== id) return;
    clearTimeout(this.probe.timer);
    this.echo = Math.round(performance.now() - this.probe.sent);
    this.probe = null;
    this.hangUps = 0;
    this.changed();
  }
}

export class Mailbox {
  name = '';
  /** Whoever wants to play is there, so their word about a name is enough. */
  private trusted: Line[];
  private lines: Line[];
  /** Stays on while we keep asking, so that the answer does not flicker. */
  private taken = false;
  private tries = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** Letters that nobody has confirmed yet. */
  private unconfirmed = new Map<string, (arrived: boolean) => void>();
  private delivered = new Set<string>();
  private token = tabToken();
  /** Where everybody shouts that we want to hear, or nothing. */
  private square = '';

  constructor(
    private onChange: () => void,
    private onMail: (from: string, body: unknown) => void,
    private onShout: (body: unknown) => void = () => {},
  ) {
    this.watchForCopies();
    this.trusted = MATCHMAKERS.map((url) => this.line(url, (events) => new PeerJsOffice(url, events)));
    const board = (url: string) => this.line(url, (events) => new MqttOffice(url, events));
    this.lines = [...this.trusted, ...BROKERS.map(board)];
    // This site's own board joins in as soon as we know that there is one.
    void hasRelay().then((yes) => {
      if (!yes) return;
      const own = board(OWN_BOARD);
      this.trusted.push(own);
      this.lines.push(own);
      own.gather(this.square);
      if (isValidName(this.name) && !this.taken) own.start(addressOf(this.name), this.token);
    });

    // A phone that was asleep, or a laptop that changed networks, may hold dead connections.
    const wake = () => this.test(true);
    document.addEventListener('visibilitychange', () => !document.hidden && wake());
    addEventListener('online', wake);
    let last = Date.now();
    setInterval(() => {
      const now = Date.now();
      if (now - last > 20_000) wake(); // the clock jumped: this computer was asleep
      last = now;
    }, 5000);
  }

  private line(url: string, make: MakeOffice) {
    const heard = (body: string) => {
      try {
        this.onShout(JSON.parse(body));
      } catch {
        // not one of ours
      }
    };
    return new Line(serviceName(url), make, () => this.changed(), (from, address, letter) => this.receive(from, address, letter), heard);
  }

  /** Goes to a square, where everybody hears what anyone shouts. An empty name leaves it. */
  gather(square: string) {
    this.square = square;
    for (const line of this.lines) line.gather(square);
  }

  shout(body: object) {
    const text = JSON.stringify(body);
    for (const line of this.lines) line.shout(text);
  }

  /** How many of the services carry what we shout. */
  get squares() {
    return this.lines.filter((l) => l.hasSquare).length;
  }

  get state(): NameState {
    if (!this.name) return 'empty';
    if (!isValidName(this.name)) return 'invalid';
    if (this.taken) return 'taken';
    // Without the ones we trust, hear everybody else out first.
    if (this.trusted.some((l) => l.answer === 'mine')) return 'mine';
    if (this.lines.some((l) => l.answer === null)) return 'checking';
    return this.lines.some((l) => l.answer === 'mine') ? 'mine' : 'offline';
  }

  get routes(): Route[] {
    return this.lines
      .filter((l) => l.on)
      .map(({ name, answer, echo }) => ({ name, echo, state: answer === 'mine' ? 'up' : answer === 'down' ? 'down' : 'asking' }));
  }

  /** Tries every service with a letter to ourselves. */
  test(repair = false) {
    for (const line of this.lines) line.test(repair);
    this.onChange();
  }

  /** Checks a name and, if it is free, holds on to it. */
  claim(name: string) {
    name = cleanName(name);
    if (name === this.name) return this.onChange();
    this.stop();
    this.name = name;
    if (isValidName(name)) this.ask();
    this.onChange();
  }

  release() {
    this.stop();
    this.name = '';
    this.onChange();
  }

  private ask() {
    for (const line of this.lines) line.start(addressOf(this.name), this.token);
  }

  private stop() {
    clearTimeout(this.timer);
    this.taken = false;
    this.tries = 0;
    for (const line of this.lines) line.stop();
    for (const settle of [...this.unconfirmed.values()]) settle(false);
  }

  private changed() {
    if (this.lines.some((l) => l.answer === 'taken')) {
      // Someone has it. Let go of it everywhere, then keep asking: a name can look taken for a
      // moment after a crash, or its owner may leave.
      this.taken = true;
      for (const line of this.lines) line.stop();
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.ask(), RETRY_TAKEN[Math.min(this.tries++, RETRY_TAKEN.length - 1)]);
    } else if (this.taken && this.lines.every((l) => l.on && l.answer !== null)) {
      this.taken = false;
      this.tries = 0;
    }
    this.onChange();
  }

  /** A duplicated browser tab starts with a copy of this tab's token, and must get its own. */
  private watchForCopies() {
    if (typeof BroadcastChannel === 'undefined') return;
    const tabs = new BroadcastChannel('bomberboom.tab');
    tabs.onmessage = ({ data }) => {
      if (data?.token !== this.token) return;
      if (data.k === 'hello') tabs.postMessage({ k: 'mine', token: this.token });
      else if (data.k === 'mine') {
        this.token = tabToken(true);
        const { name } = this;
        this.name = '';
        this.claim(name);
      }
    };
    tabs.postMessage({ k: 'hello', token: this.token });
  }

  /**
   * Sends a letter through every service, and again until the other side confirms it.
   * Resolves to false when that has not happened after `patience` milliseconds, or on `stop`.
   */
  send(to: string, body: object, patience = 9000, stop?: AbortSignal): Promise<boolean> {
    const id = nonce();
    const address = addressOf(to);
    const started = performance.now();
    return new Promise((resolve) => {
      let timer: ReturnType<typeof setTimeout>;
      const settle = (arrived: boolean) => {
        clearTimeout(timer);
        this.unconfirmed.delete(id);
        resolve(arrived);
      };
      const attempt = (n: number) => {
        if (performance.now() - started >= patience) return settle(false);
        for (const line of this.lines) line.send(address, { id, from: this.name, body });
        timer = setTimeout(() => attempt(n + 1), RESEND[Math.min(n, RESEND.length - 1)]);
      };
      this.unconfirmed.set(id, settle);
      stop?.addEventListener('abort', () => settle(false));
      attempt(0);
    });
  }

  private receive(line: Line, address: string, letter: Letter) {
    if ('ack' in letter) return this.unconfirmed.get(letter.ack)?.(true);
    if (!('id' in letter)) return;
    const { id, from, body } = letter;
    if (typeof id !== 'string' || typeof from !== 'string' || !isValidName(from) || addressOf(from) !== address) return;
    // Confirm every copy, the same way it came: the last confirmation may have got lost.
    line.send(address, { ack: id });
    if (this.delivered.has(id)) return;
    this.delivered.add(id);
    if (this.delivered.size > 500) this.delivered.delete(this.delivered.values().next().value!);
    this.onMail(from, body);
  }
}

/** Identifies this tab, so that reloading the page gives you your own name back right away. */
function tabToken(renew = false) {
  const token = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(36)).join('');
  try {
    const known = sessionStorage.getItem('bomberboom.tab');
    if (known && !renew) return known;
    sessionStorage.setItem('bomberboom.tab', token);
  } catch {
    // no storage: a token for this visit will do
  }
  return token;
}
