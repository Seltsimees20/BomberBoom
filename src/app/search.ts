// Searching for a game: people who want to play with the same number of others find each other,
// the nearest first, without anybody in charge.
//
// Everybody who searches has a room of their own, and shouts about it to all the others every
// two seconds. Whoever hears of a better room with space for them moves there, together with
// those who have joined them already. All agree on which of two rooms is the better one: the
// fuller, or else the one whose id comes first. So nobody ever moves in circles. And because
// everyone looks at the nearest room first, the two that are closest together always meet.

import { MAX_PLAYERS } from '../game/constants';
import { isValidName } from '../net/mailbox';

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

/** A room that has space for more players. */
export interface Ad {
  id: string;
  /** All it takes to join. */
  host: string;
  code: string;
  /** How many players the game is for. 0: any number is fine. */
  want: number;
  /** How many are there. */
  count: number;
  place: Place;
}

export type Shout = Ad | { gone: string };

const SHOUT_EVERY = 2000;
/** An ad that has not been repeated for this long is out of date. */
const FORGET = 7000;
/** Stay away from somebody we could not connect to. */
const AVOID = 2 * 60_000;
/** Look for people nearby first. Later on, anybody will do. [ms of searching, ms of ping] */
const PATIENCE: [number, number][] = [[4000, 80], [9000, 160], [Infinity, Infinity]];
/** For this long, only people who are the nearest for each other get together. */
const NEAREST_ONLY = 6000;

/** How many people fit in a game for `want` players. */
export const roomSize = (want: number) => want || MAX_PLAYERS;

/** When a game with this many people starts, in ms after the last one came or left. */
export function startDelay(want: number, count: number): number | null {
  if (count >= roomSize(want)) return 4000;
  // Any number is fine, but give others a chance to join.
  return want === 0 && count >= 2 ? 8000 : null;
}

/** Guesses the ping between two people, in ms. */
export function guessPing(a: Place, b: Place) {
  if (a.center && a.center === b.center) return 10;
  // If the way to the same service takes me 20 ms and you 90, we are at least 70 ms apart.
  const both = Object.keys(a.echo).filter((service) => service in b.echo);
  const apart = Math.max(0, ...both.map((service) => Math.abs(a.echo[service] - b.echo[service])));
  const hours = Math.abs(a.zone - b.zone) / 60;
  const aroundTheWorld = Math.min(hours, 24 - hours) * 18;
  return Math.max(apart, aroundTheWorld) + (a.country && a.country === b.country ? 15 : 30);
}

const isPlace = (p: Partial<Place> | undefined): p is Place =>
  typeof p?.center === 'string' && typeof p.country === 'string' && typeof p.zone === 'number' && typeof p.echo === 'object' && p.echo !== null;

function isAd(s: Partial<Ad>): s is Ad {
  const { id, host, code, want, count } = s;
  if (typeof id !== 'string' || typeof host !== 'string' || !isValidName(host) || typeof code !== 'string') return false;
  if (!Number.isInteger(want) || want! < 0 || want === 1 || want! > MAX_PLAYERS) return false;
  return Number.isInteger(count) && count! >= 1 && count! <= MAX_PLAYERS && isPlace(s.place);
}

const isBetter = (a: Pick<Ad, 'count' | 'id'>, b: Pick<Ad, 'count' | 'id'>) =>
  a.count !== b.count ? a.count > b.count : a.id < b.id;

type Size = Pick<Ad, 'want' | 'count'>;

/** How many people from room `b` there is space for in room `a`. */
export const spaceFor = (a: Size, b: Size) =>
  a.want && b.want && a.want !== b.want ? 0 : Math.max(0, roomSize(a.want || b.want) - a.count);

/** Whether everybody in both rooms should play together. */
export function canMerge(a: Size, b: Size) {
  const count = a.count + b.count;
  if (a.want === b.want) return count <= roomSize(a.want);
  // Those who do not mind how many they are should not end up waiting for a full game, but they
  // are welcome to complete one.
  return (a.want === 0 || b.want === 0) && count === roomSize(a.want || b.want);
}

export interface SearchHooks {
  now(): number;
  /** Our own room, or null while we are in somebody else's or on the way there. */
  room(): (Omit<Ad, 'id'> & { /** Somebody is connecting right now. */ arriving: boolean }) | null;
  shout(shout: Shout): void;
  /** Send this many people from our room to that one. All of them means that we go too. */
  move(to: Ad, people: number): void;
}

export class Searcher {
  private id = Math.random().toString(36).slice(2, 14);
  private others = new Map<string, { ad: Ad; at: number }>();
  private avoided = new Map<string, number>();
  private startedAt: number;
  /** What we shouted last, and when. */
  private said = '';
  private saidAt = -Infinity;
  private waitUntil: number;

  constructor(
    private hooks: SearchHooks,
    private random: () => number = Math.random,
  ) {
    this.startedAt = hooks.now();
    // Hear what is going on before moving.
    this.waitUntil = this.startedAt + 1200;
  }

  hear(shout: unknown) {
    if (typeof shout !== 'object' || shout === null) return;
    if ('gone' in shout) return void this.others.delete(String(shout.gone));
    const ad = shout as Partial<Ad>;
    if (!isAd(ad) || ad.id === this.id) return;
    const isNew = !this.others.has(ad.id);
    this.others.set(ad.id, { ad, at: this.hooks.now() });
    // Let newcomers know about us soon, but not everybody at the same moment.
    if (isNew) this.saidAt = Math.min(this.saidAt, this.hooks.now() - SHOUT_EVERY + 100 + this.random() * 400);
  }

  /** How many people are searching, with us. */
  get people() {
    const mine = this.hooks.room()?.count ?? 1;
    return [...this.others.values()].reduce((sum, { ad }) => sum + ad.count, mine);
  }

  /** To be called a few times per second. */
  look() {
    const now = this.hooks.now();
    for (const [id, { at }] of this.others) if (now - at > FORGET) this.others.delete(id);
    for (const [name, until] of this.avoided) if (now > until) this.avoided.delete(name);
    const room = this.hooks.room();
    if (!room) return this.leave();

    const { arriving, ...details } = room;
    const mine: Ad = { ...details, id: this.id };
    if (mine.count >= roomSize(mine.want)) return this.leave(); // full: nobody has to know
    const text = JSON.stringify([mine.want, mine.count, mine.code]);
    if (text !== this.said || now - this.saidAt >= SHOUT_EVERY) {
      this.said = text;
      this.saidAt = now;
      this.hooks.shout(mine);
    }
    if (arriving || now < this.waitUntil) return;

    const searching = now - this.startedAt;
    const limit = PATIENCE.find(([time]) => searching < time)![1];
    const rooms = [...this.others.values()]
      .map(({ ad }) => ({ ad, ping: guessPing(mine.place, ad.place), better: isBetter(ad, mine) }))
      .filter(({ ad, ping }) => ping <= limit && !this.avoided.has(ad.host))
      .sort((a, b) => a.ping - b.ping || Number(b.better) - Number(a.better) || b.ad.count - a.ad.count);

    const mergeable = rooms.filter(({ ad }) => canMerge(ad, mine));
    let nearest = mergeable.find((r) => r.better);
    if (searching < NEAREST_ONLY && nearest) {
      const { ad, ping } = nearest;
      // Somebody nearer may still come to us, or to them.
      const hasNearer = [...this.others.values()].some((o) => o.ad !== ad && canMerge(ad, o.ad) && guessPing(ad.place, o.ad.place) < ping);
      if (nearest !== mergeable[0] || hasNearer) nearest = undefined;
    }
    if (nearest) {
      this.leave();
      return this.hooks.move(nearest.ad, mine.count);
    }
    // Two groups that both lack a player or two: fill up the better one, so that they can play.
    if (!mine.want || mine.count < 2 || mergeable.length > 0) return;
    const short = rooms.find(({ ad, better }) => better && ad.want === mine.want && spaceFor(ad, mine) > 0);
    if (!short) return;
    this.waitUntil = now + 2500; // until everybody has heard of the new numbers
    this.hooks.move(short.ad, spaceFor(short.ad, mine));
  }

  /** Did not get into that room. */
  failed(host: string, unreachable: boolean) {
    for (const [id, { ad }] of this.others) if (ad.host === host) this.others.delete(id);
    if (unreachable) this.avoided.set(host, this.hooks.now() + AVOID);
    // A short random pause, so that two people who missed each other do not do it again.
    this.waitUntil = this.hooks.now() + 200 + this.random() * 800;
  }

  /** Our room is not open any more. */
  leave() {
    if (this.said) this.hooks.shout({ gone: this.id });
    this.said = '';
  }
}
