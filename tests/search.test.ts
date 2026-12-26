// Open rooms: who tells whom, and what the room browser lists.

import { describe, expect, it } from 'vitest';
import { Crier, RoomList, guessPing, type OpenRoom, type Place, type Shout } from '../src/app/search';
import { MAX_PLAYERS } from '../src/game/constants';
import { MAPS } from '../src/game/maps';
import { MODES } from '../src/game/modes';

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
const roomOf = (host: string, city = 'Tallinn', change: Partial<OpenRoom> = {}): OpenRoom => ({
  host, code: 'abc123', map: 2, random: false, mode: 0, game: 'last', plant: null, teams: 0, players: 1, playing: false, place: placeOf(city), ...change,
});
const random = (seed: number) => () => (seed = (seed * 48271) % 2147483647) / 2147483647;

describe('the host of an open room', () => {
  const start = () => {
    const said: Shout[] = [];
    return { said, crier: new Crier((shout) => said.push(shout), random(3)) };
  };

  it('tells about it at once, and then every few seconds', () => {
    const { said, crier } = start();
    for (let now = 1000; now < 33_000; now += 400) crier.look(roomOf('Martin'), now);
    expect(said).toHaveLength(4);
    expect(said[0]).toEqual({ k: 'room', ...roomOf('Martin') });
  });

  it('tells about changes soon, but never in a rush', () => {
    const { said, crier } = start();
    // Somebody slides the drop chance about, or players come and go: the room changes all the time.
    for (let now = 0; now < 4000; now += 20) crier.look(roomOf('Martin', 'Tallinn', { players: 1 + ((now / 20) % 7) }), now);
    expect(said.length).toBeGreaterThan(8);
    expect(said.length).toBeLessThan(12);
    crier.look(roomOf('Martin', 'Tallinn', { players: 8 }), 5000);
    expect(said.at(-1)).toMatchObject({ players: 8 });
  });

  it('says goodbye when it is closed, and under the old name after changing it', () => {
    const { said, crier } = start();
    crier.look(null, 0);
    expect(said).toEqual([]);
    crier.look(roomOf('Martin'), 1000);
    crier.look(null, 1100);
    crier.look(null, 2000);
    expect(said.slice(1)).toEqual([{ k: 'gone', host: 'Martin' }]);
    crier.look(roomOf('Martin'), 3000);
    crier.look(roomOf('Kevin'), 9000);
    expect(said.slice(3)).toEqual([{ k: 'gone', host: 'Martin' }, { k: 'room', ...roomOf('Kevin') }]);
  });

  it('answers once when several people ask at the same time', () => {
    const { said, crier } = start();
    crier.look(roomOf('Martin'), 0);
    for (let n = 0; n < 10; n++) crier.hear({ k: 'ask' }, 2000 + n);
    for (const nonsense of [null, 5, 'ask', {}, { k: 'room' }]) crier.hear(nonsense, 2000);
    for (let now = 2000; now < 3000; now += 100) crier.look(roomOf('Martin'), now);
    expect(said).toHaveLength(2);
  });
});

describe('the room browser', () => {
  const hear = (list: RoomList, room: OpenRoom, now = 0) => list.hear({ k: 'room', ...room }, now);

  it('lists the nearest room first, and full ones last', () => {
    const list = new RoomList();
    for (const [host, city] of [['Aki', 'Tokyo'], ['Lucia', 'Madrid'], ['Tartu1', 'Tartu'], ['Emma', 'New York'], ['Finn', 'Helsinki']]) hear(list, roomOf(host, city));
    hear(list, roomOf('Full', 'Tallinn', { players: MAX_PLAYERS }));
    const rooms = list.list(placeOf('Tallinn'), 0);
    expect(rooms.map((r) => r.host)).toEqual(['Tartu1', 'Finn', 'Lucia', 'Emma', 'Aki', 'Full']);
    expect(rooms[0].ping).toBe(10);
    expect(rooms.every((r) => Number.isInteger(r.ping))).toBe(true);
  });

  it('keeps one room per host, always the latest news', () => {
    const list = new RoomList();
    hear(list, roomOf('Martin'));
    hear(list, roomOf('Martin', 'Tallinn', { players: 3, playing: true, map: 5 }));
    expect(list.list(placeOf('Berlin'), 0)).toHaveLength(1);
    expect(list.list(placeOf('Berlin'), 0)[0]).toMatchObject({ players: 3, playing: true, map: 5 });
  });

  it('forgets rooms that say goodbye, went silent, or did not let us in', () => {
    const list = new RoomList();
    for (const host of ['Martin', 'Kevin', 'Laura']) hear(list, roomOf(host), 0);
    list.hear({ k: 'gone', host: 'martin' }, 100);
    list.forget('KEVIN');
    expect(list.list(placeOf('Berlin'), 200).map((r) => r.host)).toEqual(['Laura']);
    expect(list.list(placeOf('Berlin'), 25_000)).toHaveLength(1);
    expect(list.list(placeOf('Berlin'), 27_000)).toHaveLength(0);
  });

  it('does not list nonsense that somebody shouts', () => {
    const list = new RoomList();
    const good = roomOf('Martin');
    const wrong: unknown[] = [
      null, 7, 'room', {}, { k: 'room' }, { ...good }, { k: 'room', ...good, host: '<b>x</b>' }, { k: 'room', ...good, host: 5 },
      { k: 'room', ...good, code: 'A B' }, { k: 'room', ...good, code: undefined }, { k: 'room', ...good, map: MAPS.length }, { k: 'room', ...good, map: 1.5 },
      { k: 'room', ...good, map: -1 }, { k: 'room', ...good, random: undefined }, { k: 'room', ...good, mode: MODES.length }, { k: 'room', ...good, mode: '0' }, { k: 'room', ...good, plant: 2 }, { k: 'room', ...good, plant: undefined }, { k: 'room', ...good, teams: 1 }, { k: 'room', ...good, teams: undefined },
      { k: 'room', ...good, players: MAX_PLAYERS + 1 }, { k: 'room', ...good, playing: 'yes' }, { k: 'room', ...good, place: null }, { k: 'room', ...good, place: { center: 'TLL' } },
      { k: 'gone' }, { k: 'gone', host: {} },
    ];
    for (const shout of wrong) list.hear(shout, 0);
    expect(list.list(placeOf('Berlin'), 0)).toEqual([]);
    list.hear({ k: 'room', ...good, extra: 'x'.repeat(1000) }, 0);
    expect(list.list(placeOf('Berlin'), 0)).toEqual([{ ...good, ping: guessPing(placeOf('Berlin'), good.place) }]);
    for (let n = 0; n < 5000; n++) hear(list, roomOf(`Flood${n}`));
    expect(list.list(placeOf('Berlin'), 0).length).toBeLessThanOrEqual(200);
  });

  it('is nearly complete at once and complete soon, with 60 rooms and a service that loses one message in eight', () => {
    const rnd = random(77);
    let now = 0;
    let due: { at: number; run: () => void }[] = [];
    let shouts = 0;
    const listeners: ((shout: unknown) => void)[] = [];
    const shout = (s: Shout) => {
      shouts++;
      const copy = JSON.parse(JSON.stringify(s));
      for (const listener of listeners) if (rnd() > 0.125) due.push({ at: now + 30 + rnd() * 200, run: () => listener(copy) });
    };
    const cities = Object.keys(CITIES);
    const hosts = Array.from({ length: 60 }, (_, n) => {
      const crier = new Crier(shout, rnd);
      listeners.push((s) => crier.hear(s, now));
      return { crier, room: roomOf(`Host${n}`, cities[n % cities.length]) as OpenRoom | null, from: rnd() * 400 };
    });
    const step = () => {
      now += 100;
      const ready = due.filter((d) => d.at <= now);
      due = due.filter((d) => d.at > now);
      for (const { run } of ready) run();
      for (const h of hosts) if (now >= h.from && Math.floor((now - h.from) / 400) !== Math.floor((now - 100 - h.from) / 400)) h.crier.look(h.room, now);
    };
    while (now < 60_000) step();
    expect(shouts).toBeLessThan(60 * 9); // quiet while nobody is looking

    const list = new RoomList();
    listeners.push((s) => list.hear(s, now));
    const start = now;
    for (const at of [300, 1100, 2700, 5100]) {
      while (now < start + at) step();
      shout({ k: 'ask' });
    }
    while (now < start + 6000) step();
    expect(list.list(placeOf('Tallinn'), now).length).toBeGreaterThanOrEqual(57);
    const seen = new Set<string>();
    while (now < start + 20_000) {
      step();
      for (const room of list.list(placeOf('Tallinn'), now)) seen.add(room.host);
    }
    expect(seen.size).toBe(60);
    // One closes its room, one starts to play.
    hosts[3].room = null;
    hosts[4].room = { ...hosts[4].room!, playing: true };
    while (now < start + 50_000) step();
    const rooms = list.list(placeOf('Tallinn'), now);
    expect(rooms.map((r) => r.host)).not.toContain('Host3');
    expect(rooms.find((r) => r.host === 'Host4')?.playing ?? true).toBe(true);
    expect(rooms.length).toBeGreaterThanOrEqual(57); // very rarely one is missing for a few seconds
  });
});
