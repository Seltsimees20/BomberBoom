// Open rooms, and how everybody gets to hear of them without a server.
//
// Whoever has an open room shouts about it every few seconds, on a square where everybody listens
// who is looking at the room browser. A newcomer asks around, so that the list is complete at once.

import { MAX_PLAYERS } from '../game/constants';
import { MAPS } from '../game/maps';
import { MODES } from '../game/modes';
import { BIG_MAPS } from '../game/sites';
import { TEAM_COUNTS } from '../game/teams';
import { isValidName } from '../net/mailbox';
import type { GameKind } from '../play/messages';

/** Roughly where somebody is, to guess how long a message between two people takes. */
export interface Place {
  /** The Cloudflare data center and the country the page came from. */
  center: string;
  country: string;
  /** Minutes ahead of UTC. */
  zone: number;
  /** Milliseconds to each of the message services and back. */
  echo: Record<string, number>;
}

export interface OpenRoom {
  /** All it takes to join. */
  host: string;
  code: string;
  map: number;
  /** Every round takes another map. */
  random: boolean;
  mode: number;
  game: GameKind;
  /** In bomb plant mode, which is all that counts then: the number of the big map. */
  plant: number | null;
  /** 0 when there are none. */
  teams: number;
  /** 0 when it is just a big screen so far, see Room.party. */
  players: number;
  /** A round is going on. Whoever joins now plays from the next one. */
  playing: boolean;
  place: Place;
}

export type Shout = { k: 'ask' } | ({ k: 'room' } & OpenRoom) | { k: 'gone'; host: string };

/** An open room is shouted about this often, and at once when something about it changes. */
const SHOUT_EVERY = 8000;
/** But never more often than this. */
const PAUSE = 400;
/** Two shouts in a row may get lost. After the third, a room is taken to be gone. */
const FORGET = 3 * SHOUT_EVERY + 2000;
const MAX_LISTED = 200;

/** Guesses the ping between two people, in ms. */
export function guessPing(a: Place, b: Place) {
  if (a.center && a.center === b.center) return 10;
  // If the way to the same service takes me 20 ms and you 90, we are at least 70 ms apart.
  const both = Object.keys(a.echo).filter((service) => service in b.echo);
  const apart = Math.max(0, ...both.map((service) => Math.abs(a.echo[service] - b.echo[service])));
  const hours = Math.abs(a.zone - b.zone) / 60;
  const aroundTheWorld = Math.min(hours, 24 - hours) * 18;
  return Math.round(Math.max(apart, aroundTheWorld) + (a.country && a.country === b.country ? 15 : 30));
}

/** The host's side: tells everybody about our own open room. */
export class Crier {
  private host = '';
  private said = '';
  private saidAt = -Infinity;
  private due = Infinity;

  constructor(
    private shout: (shout: Shout) => void,
    private random: () => number = Math.random,
  ) {}

  hear(shout: unknown, now: number) {
    if ((shout as Partial<Shout> | null)?.k !== 'ask') return;
    this.due = Math.min(this.due, now + this.random() * 500); // not all hosts in the same moment
  }

  /** To be called a few times per second, with our room, or null when it is not open. */
  look(room: OpenRoom | null, now: number) {
    if (this.host && this.host !== room?.host) {
      this.shout({ k: 'gone', host: this.host });
      this.host = this.said = '';
    }
    if (!room) return;
    const { place, ...news } = room;
    const text = JSON.stringify(news);
    if ((text === this.said && now < this.due) || now - this.saidAt < PAUSE) return;
    this.host = room.host;
    this.said = text;
    this.saidAt = now;
    this.due = now + SHOUT_EVERY;
    this.shout({ k: 'room', ...news, place });
  }
}

export interface ListedRoom extends OpenRoom {
  ping: number;
}

const isCount = (n: unknown, below: number) => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n < below;

/** Anybody can shout anything, so only what makes sense gets on the list. */
function isOpenRoom(s: Partial<OpenRoom>): s is OpenRoom {
  const { host, code, map, random, mode, game, plant, teams, players, playing, place } = s;
  if (typeof host !== 'string' || !isValidName(host) || typeof code !== 'string' || !/^[a-z0-9]{1,20}$/.test(code)) return false;
  if (game === 'plant' ? !isCount(plant, BIG_MAPS.length) : plant !== null || (game !== 'last' && game !== 'wipeout' && game !== 'hill')) return false;
  if (!isCount(map, MAPS.length) || !isCount(mode, MODES.length) || !isCount(players, MAX_PLAYERS + 1)) return false;
  if (!TEAM_COUNTS.some((count) => count === teams) || typeof playing !== 'boolean' || typeof random !== 'boolean' || typeof place !== 'object' || place === null) return false;
  const { center, country, zone, echo } = place as Partial<Place>;
  return typeof center === 'string' && typeof country === 'string' && typeof zone === 'number' && typeof echo === 'object' && echo !== null;
}

/** What the room browser shows. */
export class RoomList {
  private rooms = new Map<string, { room: OpenRoom; at: number }>();

  hear(shout: unknown, now: number) {
    if (typeof shout !== 'object' || shout === null) return;
    const s = shout as Partial<OpenRoom> & { k?: unknown };
    if (s.k === 'gone') this.forget(String(s.host));
    if (s.k !== 'room' || !isOpenRoom(s)) return;
    const { host, code, map, random, mode, game, plant, teams, players, playing, place } = s;
    const name = host.toLowerCase();
    if (!this.rooms.has(name) && this.rooms.size >= MAX_LISTED) return;
    this.rooms.set(name, { room: { host, code, map, random, mode, game, plant, teams, players, playing, place }, at: now });
  }

  forget(host: string) {
    this.rooms.delete(host.toLowerCase());
  }

  /** Rooms with space for you first, and the nearest of those on top. */
  list(me: Place, now: number): ListedRoom[] {
    for (const [name, { at }] of this.rooms) if (now - at > FORGET) this.rooms.delete(name);
    const isFull = (room: OpenRoom) => Number(room.players >= MAX_PLAYERS);
    return [...this.rooms.values()]
      .map(({ room }) => ({ ...room, ping: guessPing(me, room.place) }))
      .sort((a, b) => isFull(a) - isFull(b) || a.ping - b.ping || (a.host < b.host ? -1 : 1));
  }
}
