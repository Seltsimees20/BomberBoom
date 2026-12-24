// The game search, with up to 100 pretend players all over the world.

import { describe, expect, it } from 'vitest';
import { Searcher, guessPing, roomSize, spaceFor, startDelay, type Ad, type Place, type Shout } from '../src/app/search';

const CITIES: Record<string, [center: string, country: string, zone: number, echo: [frankfurt: number, oregon: number, singapore: number]]> = {
  Tallinn: ['TLL', 'EE', 120, [35, 170, 210]],
  Tartu: ['TLL', 'EE', 120, [38, 173, 212]],
  Helsinki: ['HEL', 'FI', 120, [33, 168, 205]],
  Berlin: ['TXL', 'DE', 60, [12, 155, 165]],
  Madrid: ['MAD', 'ES', 60, [30, 160, 190]],
  'New York': ['EWR', 'US', -300, [90, 70, 240]],
  Seattle: ['SEA', 'US', -480, [150, 8, 170]],
  Tokyo: ['NRT', 'JP', 540, [230, 100, 70]],
};
const placeOf = (city: string): Place => {
  const [center, country, zone, [frankfurt, oregon, singapore]] = CITIES[city];
  return { center, country, zone, echo: { frankfurt, oregon, singapore } };
};

interface Person {
  name: string;
  city: string;
  want: number;
  searcher: Searcher;
  /** Their own room, or somebody else's. */
  room: PretendRoom | null;
  travelling: boolean;
}

interface PretendRoom {
  host: Person;
  code: string;
  people: Person[];
  /** On their way here. */
  coming: Person[];
  changedAt: number;
}

/** People, shouts that take a while to arrive, and rooms that behave like those in app.ts. */
class Town {
  now = 0;
  games: Person[][] = [];
  tries = 0;
  people: Person[] = [];
  private due: { at: number; run: () => void }[] = [];
  private r: number;

  constructor(seed: number) {
    this.r = seed * 7919 + 1;
  }

  random = () => (this.r = (this.r * 48271) % 2147483647) / 2147483647;

  private later(ms: number, run: () => void) {
    this.due.push({ at: this.now + ms, run });
  }

  private open(p: Person) {
    p.room = { host: p, code: `c${this.random()}`, people: [p], coming: [], changedAt: this.now };
  }

  private wantOf = (room: PretendRoom) => room.people.find((p) => p.want)?.want ?? room.coming.find((p) => p.want)?.want ?? 0;

  add(city: string, want: number) {
    const name = `P${this.people.length + 1}xx`;
    const p = { name, city, want, room: null, travelling: false } as unknown as Person;
    p.searcher = new Searcher(
      {
        now: () => this.now,
        room: () => {
          const { room } = p;
          if (!room || room.host !== p || p.travelling) return null;
          return { host: p.name, code: room.code, want: this.wantOf(room), count: room.people.length, arriving: room.coming.length > 0, place: placeOf(city) };
        },
        shout: (s: Shout) => {
          const copy = JSON.stringify(s);
          for (const other of this.people) if (this.random() > 0.05) this.later(40 + this.random() * 200, () => this.isSearching(other) && other.searcher.hear(JSON.parse(copy)));
        },
        move: (ad, count) => {
          const room = p.room!;
          const going = room.people.splice(-count); // the host is the first, so goes last
          room.changedAt = this.now;
          for (const one of going) this.travel(one, ad);
        },
      },
      this.random,
    );
    this.open(p);
    this.people.push(p);
    return p;
  }

  private isSearching = (p: Person) => !this.games.some((g) => g.includes(p));

  private travel(p: Person, ad: Ad) {
    this.tries++;
    p.room = null;
    p.travelling = true;
    // First the letter, then the connection.
    this.later(80 + this.random() * 300, () => {
      const target = this.people.find((o) => o.name === ad.host)!;
      const room = target.room;
      const there = room ? room.people.length + room.coming.length : 0;
      const want = room ? this.wantOf(room) : 0;
      const welcome = room && room.host === target && room.code === ad.code && this.isSearching(target) && spaceFor({ want, count: there }, { want: p.want, count: 1 }) > 0;
      if (!welcome) {
        this.later(80 + this.random() * 200, () => this.back(p, ad.host));
        return;
      }
      room.coming.push(p);
      this.later(300 + this.random() * 1200, () => {
        room.coming = room.coming.filter((o) => o !== p);
        if (target.room !== room) return this.back(p, ad.host); // it moved on in the meantime
        room.people.push(p);
        room.changedAt = this.now;
        p.room = room;
        p.travelling = false;
      });
    });
  }

  private back(p: Person, host: string) {
    p.travelling = false;
    this.open(p);
    p.searcher.failed(host, false);
  }

  run(seconds: number) {
    const end = this.now + seconds * 1000;
    while (this.now < end) {
      this.now += 20;
      const due = this.due.filter((d) => d.at <= this.now).sort((a, b) => a.at - b.at);
      this.due = this.due.filter((d) => d.at > this.now);
      for (const d of due) d.run();
      this.people.forEach((p, i) => {
        if (!this.isSearching(p) || (this.now / 20 + i) % 20 !== 0) return;
        p.searcher.look();
        const { room } = p;
        if (!room || room.host !== p) return;
        const delay = startDelay(this.wantOf(room), room.people.length);
        if (delay !== null && room.coming.length === 0 && this.now - room.changedAt >= delay) {
          p.searcher.leave();
          this.games.push([...room.people]);
        }
      });
    }
  }

  check() {
    const everybody = this.games.flat();
    expect(new Set(everybody).size).toBe(everybody.length);
    for (const game of this.games) {
      for (const p of game) if (p.want) expect(game.length, `${p.name} wanted ${p.want}`).toBe(p.want);
      expect(game.length).toBeGreaterThan(1);
      expect(game.length).toBeLessThanOrEqual(8);
    }
  }

  get waiting() {
    return this.people.filter((p) => this.isSearching(p));
  }
}

describe('searching for a game', () => {
  it('two people who both search are in a game together within seconds', () => {
    for (let seed = 1; seed <= 20; seed++) {
      for (const [a, b] of [[0, 0], [2, 2], [0, 2], [2, 0]]) {
        const town = new Town(seed);
        town.add('Tallinn', a);
        town.run(seed % 7);
        town.add('Tallinn', b);
        const t = town.now;
        while (town.games.length === 0 && town.now - t < 30_000) town.run(0.1);
        town.check();
        expect(town.games, `seed ${seed}, ${a} and ${b}`).toHaveLength(1);
        expect(town.now - t).toBeLessThan(a || b ? 9000 : 13_000);
      }
    }
  });

  it('waits until as many are there as you asked for', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const town = new Town(seed);
      for (let n = 0; n < 3; n++) town.add('Tallinn', 4);
      town.run(40);
      expect(town.games).toHaveLength(0);
      town.add('Helsinki', 0); // the fourth does not mind how many
      town.run(20);
      town.check();
      expect(town.games.map((g) => g.length)).toEqual([4]);
    }
  });

  it('those who do not mind how many they are do not have to wait for the others', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const town = new Town(seed);
      town.add('Tallinn', 5);
      town.add('Tallinn', 0);
      town.add('Tartu', 0);
      town.run(25);
      expect(town.games.map((g) => g.map((p) => p.want)), `seed ${seed}`).toEqual([[0, 0]]);
    }
  });

  it('never puts people together who want something different', () => {
    const town = new Town(4);
    town.add('Tallinn', 2);
    town.add('Tallinn', 3);
    town.add('Tallinn', 5);
    town.run(60);
    expect(town.games).toHaveLength(0);
  });

  it('two groups that formed apart from each other join up', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const town = new Town(seed);
      for (let n = 0; n < 4; n++) town.add('Tallinn', 4); // all at the same moment
      town.run(35);
      town.check();
      expect(town.games.map((g) => g.length), `seed ${seed}`).toEqual([4]);
    }
  });

  it('with 100 people, everybody plays soon, and mostly with people nearby', () => {
    const names = Object.keys(CITIES);
    let near = 0;
    let random = 0;
    let pairs = 0;
    let left = 0;
    for (let seed = 1; seed <= 4; seed++) {
      const town = new Town(seed);
      for (let n = 0; n < 100; n++) {
        const wants = [0, 0, 2, 2, 3, 4, 4, 6, 8];
        town.add(names[Math.floor(town.random() * names.length)], wants[Math.floor(town.random() * wants.length)]);
        town.run(0.1); // they come in over ten seconds
      }
      town.run(60);
      town.check();
      // Whoever is still waiting could not make up a full game.
      left += town.waiting.length;
      for (const size of [2, 3, 4, 5, 6, 7, 8]) {
        expect(town.waiting.filter((p) => !p.want || p.want === size).length, `seed ${seed}, for ${size}`).toBeLessThan(size);
      }
      for (const game of town.games) {
        for (const a of game) for (const b of game) if (a !== b) {
          near += guessPing(placeOf(a.city), placeOf(b.city));
          pairs++;
          random += guessPing(placeOf(a.city), placeOf(names[Math.floor(town.random() * names.length)]));
        }
      }
    }
    console.log(`100 people, 4 times: ${left / 4} left over, ping ${Math.round(near / pairs)} ms, at random ${Math.round(random / pairs)} ms`);
    expect(near / pairs).toBeLessThan((random / pairs) * 0.6);
  });

  it('picks the one with the least ping when several would do', () => {
    let nearest = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const town = new Town(seed);
      for (const city of ['Tokyo', 'Seattle', 'Tallinn', 'Madrid', 'New York', 'Tartu']) town.add(city, 2);
      town.run(30);
      town.check();
      const estonian = town.games.find((g) => g.some((p) => p.city === 'Tallinn'));
      if (estonian?.some((p) => p.city === 'Tartu')) nearest++;
    }
    expect(nearest).toBeGreaterThan(34);
  });

  it('knows roughly how far apart two places are', () => {
    const ping = (a: string, b: string) => guessPing(placeOf(a), placeOf(b));
    expect(ping('Tallinn', 'Tartu')).toBeLessThan(ping('Tallinn', 'Helsinki') + 1);
    expect(ping('Tallinn', 'Helsinki')).toBeLessThan(ping('Tallinn', 'Berlin'));
    expect(ping('Tallinn', 'Berlin')).toBeLessThan(ping('Tallinn', 'New York'));
    expect(ping('Tokyo', 'Seattle')).toBeLessThan(ping('Tokyo', 'Berlin'));
    const nowhere = { center: '', country: '', zone: 120, echo: {} };
    expect(guessPing(nowhere, nowhere)).toBeLessThan(80); // knowing nothing is no reason to wait
  });

  it('ignores nonsense from strangers', () => {
    const town = new Town(1);
    const p = town.add('Tallinn', 0);
    const good: Ad = { id: 'a', host: 'Kevin', code: 'x', want: 0, count: 1, place: placeOf('Tartu') };
    for (const bad of [null, 5, 'hi', {}, { ...good, want: 1 }, { ...good, want: 99 }, { ...good, count: 0 }, { ...good, host: '<b>' }, { ...good, place: null }]) p.searcher.hear(bad);
    expect(p.searcher.people).toBe(1);
    p.searcher.hear(good);
    expect(p.searcher.people).toBe(2);
    p.searcher.hear({ gone: 'a' });
    expect(p.searcher.people).toBe(1);
    expect([roomSize(0), roomSize(3), startDelay(3, 2), startDelay(0, 1)]).toEqual([8, 3, null, null]);
  });
});
