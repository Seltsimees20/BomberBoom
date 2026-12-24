// Your username: is it free, is it yours, and mail to and from other usernames.

import { MqttOffice } from './mqtt';
import { PeerJsOffice, type Office, type OfficeState } from './office';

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

const MATCHMAKERS = list(import.meta.env.VITE_MATCHMAKERS, ['wss://0.peerjs.com']);
const BACKUPS = list(import.meta.env.VITE_BACKUPS, [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
]);

/** Waits between attempts, in milliseconds. The public services are free, so do not hammer them. */
const RETRY_DOWN = [500, 1500, 3000, 6000, 10_000, 20_000];
const RETRY_TAKEN = [4000, 4000, 8000, 15_000, 30_000, 60_000];

/** One post office, kept connected. */
class Line {
  on = false;
  /** The latest answer about the name. Stays put while asking again. */
  answer: Exclude<OfficeState, 'connecting'> | null = null;
  /** Has worked at least once for this name. */
  reached = false;
  private office: Office;
  private tries = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private claim: [address: string, token: string] | null = null;

  constructor(
    make: (events: { onState(s: OfficeState): void; onMail(from: string, body: string): void }) => Office,
    changed: () => void,
    onMail: (from: string, body: string) => void,
  ) {
    this.office = make({
      onMail,
      onState: (state) => {
        if (!this.claim || state === 'connecting') return;
        if (state !== this.answer) this.tries = 0;
        this.answer = state;
        if (state !== 'down') this.reached = true;
        // A name can look taken for a moment after a crash, or its owner may leave: keep asking.
        const waits = state === 'down' ? RETRY_DOWN : state === 'taken' ? RETRY_TAKEN : null;
        if (waits) this.again(waits[Math.min(this.tries++, waits.length - 1)]);
        changed();
      },
    });
  }

  private again(delay: number) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.claim && this.office.open(...this.claim), delay);
  }

  start(address: string, token: string) {
    if (this.claim?.[0] === address) return;
    this.stop();
    this.on = true;
    this.claim = [address, token];
    this.office.open(address, token);
  }

  stop() {
    clearTimeout(this.timer);
    this.on = false;
    this.answer = null;
    this.reached = false;
    this.tries = 0;
    this.claim = null;
    this.office.close();
  }

  send(to: string, body: string) {
    if (this.answer === 'mine') this.office.send(to, body);
  }
}

export class Mailbox {
  name = '';
  private main: Line[];
  private backup: Line | null;
  private backupTimer: ReturnType<typeof setTimeout> | undefined;
  private delivered = new Set<string>();
  private token = tabToken();

  constructor(
    private onChange: () => void,
    private onMail: (from: string, body: unknown) => void,
  ) {
    this.watchForCopies();
    const changed = () => this.changed();
    const mail = (from: string, body: string) => this.receive(from, body);
    this.main = MATCHMAKERS.map((url) => new Line((events) => new PeerJsOffice(url, events), changed, mail));
    this.backup = BACKUPS.length > 0 ? new Line((events) => new MqttOffice(BACKUPS, events), changed, mail) : null;
  }

  get state(): NameState {
    if (!this.name) return 'empty';
    if (!isValidName(this.name)) return 'invalid';
    const answers = [...this.main, ...(this.backup ? [this.backup] : [])].filter((l) => l.on).map((l) => l.answer);
    if (answers.includes('taken')) return 'taken';
    if (answers.includes(null)) return 'checking';
    return answers.includes('mine') ? 'mine' : 'offline';
  }

  /** Checks a name and, if it is free, holds on to it. */
  claim(name: string) {
    name = cleanName(name);
    if (name === this.name) return this.onChange();
    this.stop();
    this.name = name;
    if (isValidName(name)) for (const line of this.main) line.start(addressOf(name), this.token);
    this.onChange();
  }

  release() {
    this.stop();
    this.name = '';
    this.onChange();
  }

  private stop() {
    clearTimeout(this.backupTimer);
    this.backupTimer = undefined;
    for (const line of this.main) line.stop();
    this.backup?.stop();
  }

  private changed() {
    const down = this.main.every((l) => l.answer === 'down');
    if (!down) {
      clearTimeout(this.backupTimer);
      this.backupTimer = undefined;
    } else if (this.backup && !this.backup.on && this.backupTimer === undefined) {
      // Open the backup when no matchmaker answers. After a short drop, first give it a chance.
      const grace = this.main.some((l) => l.reached) ? 4000 : 0;
      this.backupTimer = setTimeout(() => {
        this.backupTimer = undefined;
        this.backup?.start(addressOf(this.name), this.token);
        this.onChange();
      }, grace);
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

  send(to: string, body: object) {
    const id = Math.random().toString(36).slice(2, 10);
    const letter = JSON.stringify({ id, from: this.name, body });
    for (const line of this.main) line.send(addressOf(to), letter);
    this.backup?.send(addressOf(to), letter);
  }

  private receive(address: string, letter: string) {
    try {
      const { id, from, body } = JSON.parse(letter) as { id: string; from: string; body: unknown };
      if (typeof from !== 'string' || !isValidName(from) || addressOf(from) !== address) return;
      if (this.delivered.has(id)) return; // came in through two post offices
      this.delivered.add(id);
      if (this.delivered.size > 500) this.delivered.delete(this.delivered.values().next().value!);
      this.onMail(from, body);
    } catch {
      // not one of ours
    }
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
