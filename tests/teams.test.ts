// Who plays with whom: teams, Team wipeout, and the bots.

import { describe, expect, it } from 'vitest';
import { BOT_ORDER, Bot, LEVELS } from '../src/game/bots';
import { INFINITE, MAX_PLAYERS, SAFE_TICKS, TPS, WEAPON } from '../src/game/constants';
import { changeLoadout, createWorld, removePlayer, stepWorld } from '../src/game/engine';
import { MAPS, buildTiles, isInside, spawnsFor } from '../src/game/maps';
import { HILL_MAPS, MODES, mapsFor } from '../src/game/modes';
import { TEAMS, TEAM_COUNTS, canHurt, fillTeams, isAwaited, lineUp, teamSize } from '../src/game/teams';
import { BTN_FIRE, FLOOR, ShotKind, StrikeKind, brick, isBrick, type World } from '../src/game/types';
import { LEFT, RIGHT, at, mapIndex, of, place, run, world } from './helpers';

const CHOICES = TEAM_COUNTS.filter((teams) => teams > 0);
const FIRE = (t: number) => (t === 0 ? BTN_FIRE : 0);
const alive = (w: World) => w.players.map((p) => p.alive);

/** Every way to put this many players into teams that are not too full. */
function* line(teams: number, players: number, teamOf: number[] = []): Generator<number[]> {
  if (teamOf.length === players) return yield teamOf;
  for (let team = 0; team < teams; team++) {
    if (teamOf.filter((t) => t === team).length < teamSize(teams)) yield* line(teams, players, [...teamOf, team]);
  }
}

describe('who is in which team', () => {
  it('is 2 teams of up to 4 players, or 4 teams of 2, with room for all 8', () => {
    expect(CHOICES.map((teams) => [teams, teamSize(teams)])).toEqual([[2, 4], [4, 2]]);
    for (const teams of CHOICES) {
      expect(teams * teamSize(teams)).toBe(MAX_PLAYERS);
      for (const { colors } of TEAMS.slice(0, teams)) expect(colors.length).toBeGreaterThanOrEqual(teamSize(teams));
    }
  });

  it('deals everybody out evenly, and puts newcomers in the smallest team', () => {
    const seats = (...teams: number[]) => teams.map((team, id) => ({ id, team }));
    const teamsOf = (list: { team: number }[]) => list.map((seat) => seat.team);
    expect(teamsOf(fillTeams(seats(-1, -1, -1, -1, -1), 2))).toEqual([0, 1, 0, 1, 0]);
    expect(teamsOf(fillTeams(seats(-1, -1, -1, -1, -1, -1, -1), 4))).toEqual([0, 1, 2, 3, 0, 1, 2]);
    expect(teamsOf(fillTeams(seats(0, 0, 1, -1, -1), 2))).toEqual([0, 0, 1, 1, 0]);
    expect(teamsOf(fillTeams(seats(1, 1, 1, 1, -1), 2))).toEqual([1, 1, 1, 1, 0]);
    expect(teamsOf(fillTeams(seats(-1, -1), 0))).toEqual([-1, -1]);
    // However it goes, nobody ends up in a team that is full.
    for (const teams of CHOICES) {
      const full = fillTeams(seats(...Array(MAX_PLAYERS).fill(-1)), teams);
      for (let team = 0; team < teams; team++) expect(teamsOf(full).filter((t) => t === team).length).toBeLessThanOrEqual(teamSize(teams));
    }
  });

  it('gives everybody a start and a colour of their own, however the teams are made up', () => {
    for (const teams of CHOICES) {
      for (let players = 1; players <= MAX_PLAYERS; players++) {
        for (const teamOf of line(teams, players)) {
          const starts = lineUp(0, teams, teamOf);
          if (new Set(starts.map(({ x, y }) => at(x, y))).size !== players) throw new Error(`${teams}: ${teamOf} share a start`);
          if (new Set(starts.map(({ color }) => color)).size !== players) throw new Error(`${teams}: ${teamOf} share a colour`);
          if (!starts.every(({ color }, slot) => TEAMS[teamOf[slot]].colors.includes(color))) throw new Error('wrong colour');
        }
      }
    }
  });

  it('starts teammates closer to each other than to their enemies', () => {
    for (const teams of CHOICES) {
      const teamOf = Array.from({ length: MAX_PLAYERS }, (_, i) => i % teams);
      for (const map of MAPS.keys()) {
        const starts = lineUp(map, teams, teamOf);
        const distances = (same: boolean) =>
          starts.flatMap((a, i) => starts.flatMap((b, j) => (i < j && (teamOf[i] === teamOf[j]) === same ? [Math.abs(a.x - b.x) + Math.abs(a.y - b.y)] : [])));
        const average = (list: number[]) => list.reduce((sum, d) => sum + d, 0) / list.length;
        expect(average(distances(true)), `${teams} teams on ${MAPS[map].name}`).toBeLessThan(average(distances(false)) - 1);
      }
    }
  });

  it('clears the right starts: nobody is walled in on any map', () => {
    for (const teams of CHOICES) {
      for (const map of MAPS.keys()) {
        for (const players of [2, 5, 8]) {
          const w = world(players, { map: MAPS[map].name, teams });
          for (const { x, y } of w.players) {
            const free = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([dx, dy]) => w.tiles[at(x + dx, y + dy)] === FLOOR);
            expect(w.tiles[at(x, y)]).toBe(FLOOR);
            expect(free.some(([dx]) => dx) && free.some(([, dy]) => dy), `${MAPS[map].name} ${x},${y}`).toBe(true);
          }
        }
      }
    }
  });
});

describe('a round with teams', () => {
  it('goes on until only one team is left, which then wins', () => {
    const w = world(7, { teams: 4 });
    expect(w.players.map((p) => p.team)).toEqual([0, 1, 2, 3, 0, 1, 2]);
    const die = (slot: number) => (w.players[slot].alive = false);
    for (const slot of [0, 1, 3, 5, 2]) {
      die(slot);
      run(w, 2);
      expect(w.winner).toBeNull();
    }
    die(6);
    const events = run(w, 2);
    expect(of(events, 'end')).toEqual([['end', 0]]);
    expect(w.winner).toBe(0);

    // Two people of the same team can win together.
    const two = world(4, { teams: 2 });
    two.players[0].alive = two.players[2].alive = false;
    run(two, 2);
    expect([two.winner, two.players[1].alive, two.players[3].alive]).toEqual([1, true, true]);
  });

  it('is a draw when the last players of all teams die together', () => {
    const w = world(4, { teams: 2 });
    w.players.forEach((p, i) => place(w, p.slot, 11 + (i % 3), 8 + Math.floor(i / 3)));
    w.strikes.push({ id: 900, kind: 0, sx: 0, sy: 0, ex: 12, ey: 8, owner: 9, t0: 0, t1: 2 });
    run(w, 6);
    expect([alive(w), w.winner]).toEqual([[false, false, false, false], -1]);
  });

  it('is over for good once one team is left: what goes off later does not count', () => {
    const w = world(4, { teams: 2, friendlyFire: true });
    w.players[1].alive = w.players[3].alive = false;
    w.lastDeath = 1000; // some screen is still behind
    place(w, 0, 10, 8);
    place(w, 2, 11, 8);
    w.bombs.push({ id: 900, x: 10, y: 9, range: 3, owner: 0, fuse: 3, hot: false, adrift: false });
    run(w, 10);
    expect([w.bombs.length, w.winner, alive(w)]).toEqual([0, null, [true, false, true, false]]);
  });

  it('waits until all of the last players have seen the final blast', () => {
    const w = world(4, { teams: 2 });
    const [a, b, c, d] = [place(w, 0, 10, 8), place(w, 1, 12, 8), place(w, 2, 3, 3), place(w, 3, 11, 8)];
    w.bombs.push({ id: 900, x: 11, y: 8, range: 3, owner: 9, fuse: 2, hot: false, adrift: false });
    c.alive = false;
    // The host is slot 1 and 3, slot 0 sees everything 10 ticks later.
    for (let t = 0; t < 30; t++) {
      stepWorld(w, w.players.map((p) => [{ btn: 0, view: w.tick + 1 - (p === a ? 10 : 0) }]));
      if (t === 6) expect([a.alive, b.alive, d.alive, w.winner]).toEqual([true, false, false, null]);
    }
    expect([a.alive, w.winner]).toEqual([false, -1]);
  });

  it('brings you back when you practice alone, at the start of your team', () => {
    const w = world(1, { teams: 4 });
    w.players[0].team = 3;
    const home = lineUp(w.map, 4, [3])[0];
    place(w, 0, 10, 8);
    w.bombs.push({ id: 900, x: 10, y: 8, range: 1, owner: 0, fuse: 2, hot: false, adrift: false });
    run(w, 5);
    expect(w.players[0].alive).toBe(false);
    run(w, 100);
    expect(w.players[0]).toMatchObject({ alive: true, x: home.x, y: home.y });
  });
});

describe('friendly fire', () => {
  /** You, a teammate 3 tiles to the right, and behind them an enemy. The other enemy is far away. */
  const scene = (friendlyFire: boolean, weapon: number) => {
    const w = world(4, { teams: 2, friendlyFire, mode: 'Infinite' });
    Object.assign(place(w, 0, 5, 8, RIGHT), { weapon, flame: 9 });
    place(w, 2, 8, 8, LEFT);
    place(w, 1, 12, 8, LEFT);
    place(w, 3, 28, 1);
    return w;
  };

  it('off: bullets, rockets and carpet bombs go past your teammate and reach the enemy', () => {
    for (const weapon of [WEAPON.gun, WEAPON.rocket]) {
      const w = scene(false, weapon);
      const events = run(w, 60, (t) => [FIRE(t)]);
      expect(of(events, 'die').map((e) => e.slice(1, 4))).toEqual([[1, 0, weapon === WEAPON.gun ? 'gun' : 'rocket']]);
    }
    const w = scene(false, WEAPON.carpet);
    const events = run(w, 200, (t) => [FIRE(t)]);
    const bombs = of(events, 'bomb').map(([, , x]) => x);
    expect(bombs.some((x) => x > 8)).toBe(true); // it went on behind the teammate
    expect(Math.max(...bombs)).toBeLessThan(12); // and stopped at the enemy
  });

  it('on: they stop at your teammate, who dies', () => {
    for (const weapon of [WEAPON.gun, WEAPON.rocket]) {
      const w = scene(true, weapon);
      const events = run(w, 60, (t) => [FIRE(t)]);
      const [first] = of(events, 'die');
      expect(first.slice(1, 4)).toEqual([2, 0, weapon === WEAPON.gun ? 'gun' : 'rocket']);
    }
  });

  it('explosions spare your own team only when it is off, and never yourself', () => {
    for (const friendlyFire of [false, true]) {
      const w = scene(friendlyFire, WEAPON.bomb);
      w.bombs.push({ id: 900, x: 9, y: 8, range: 9, owner: 0, fuse: 2, hot: false, adrift: false });
      const events = run(w, 5);
      expect(of(events, 'die').map((e) => e[1])).toEqual(friendlyFire ? [0, 1, 2] : [0, 1]);

      const plane = scene(friendlyFire, WEAPON.bomb);
      place(plane, 0, 9, 7);
      place(plane, 1, 10, 8);
      plane.strikes.push({ id: 900, kind: 0, sx: 0, sy: 0, ex: 9, ey: 8, owner: 1, t0: 0, t1: 2 });
      run(plane, 5);
      // The enemy called it, so it always hits you two. Whoever called it is hit as well.
      expect(alive(plane)).toEqual([false, false, false, true]);
    }
  });

  it('a kamikaze that gets all enemies wins, with or without the teammate', () => {
    for (const friendlyFire of [false, true]) {
      const w = scene(friendlyFire, WEAPON.kamikaze);
      place(w, 3, 5, 1);
      run(w, 5, (t) => [FIRE(t)]);
      expect(alive(w)).toEqual([false, false, !friendlyFire, false]);
      expect(w.winner).toBe(0);
    }
    // One enemy left, and the teammate dead: the enemy wins.
    const w = scene(true, WEAPON.kamikaze);
    run(w, 5, (t) => [FIRE(t)]);
    expect([alive(w), w.winner]).toEqual([[false, false, false, true], 1]);
    // One enemy left, but the teammate too: it goes on.
    const spared = scene(false, WEAPON.kamikaze);
    run(spared, 5, (t) => [FIRE(t)]);
    expect([alive(spared), spared.winner]).toEqual([[false, false, true, true], null]);
  });

  it('the rule itself', () => {
    const players = [{ team: 0 }, { team: 1 }, { team: 0 }];
    const rows = (friendlyFire: boolean) => players.map((_, by) => players.map((_, slot) => canHurt({ players, friendlyFire }, by, slot)));
    expect(rows(false)).toEqual([[true, true, false], [true, true, true], [false, true, true]]);
    expect(rows(true).flat().every(Boolean)).toBe(true);
    expect(canHurt({ players, friendlyFire: false }, -1, 0)).toBe(true); // nobody in particular
  });

  it('changes nothing without teams', () => {
    const w = world(3, { mode: 'Infinite' });
    expect([w.teams, w.players.map((p) => p.team)]).toEqual([0, [0, 1, 2]]);
    Object.assign(place(w, 0, 5, 8, RIGHT), { weapon: WEAPON.gun });
    place(w, 1, 8, 8);
    place(w, 2, 12, 8);
    const events = run(w, 60, (t) => [FIRE(t)]);
    expect(of(events, 'die').map((e) => e[1])).toEqual([1]);
    expect(w.players[0].ammo[WEAPON.gun]).toBe(INFINITE);
    expect(w.players[2].alive).toBe(true);
  });
});

describe('Team wipeout', () => {
  /** Everybody far away from each other, each in a row of their own. */
  const round = (players: number, teams: number) => {
    const w = world(players, { teams, isWipeout: true });
    w.players.forEach((p) => place(w, p.slot, 2 + 3 * p.slot, 2 + 2 * p.slot));
    return w;
  };
  /** Lets somebody die within one tick, by a shot from the right. */
  const shoot = (w: World, slot: number) => {
    const { x, y, team } = w.players[slot];
    const owner = w.players.find((p) => p.team !== team)!.slot;
    w.shots.push({ id: w.nextId++, kind: ShotKind.Bullet, x: x + 0.4, y, dir: LEFT, owner, hp: 1, clear: true, wait: 0, hit: [] });
    const died = of(run(w, 1), 'die').map((e) => e[1]);
    expect(died).toEqual([slot]);
  };

  it.each([[2, 4, 5], [4, 8, 5], [2, 5, 7.5], [2, 8, 10]])('%i teams with %i players: you are back after %f seconds', (teams, players, seconds) => {
    const w = round(players, teams);
    shoot(w, 0);
    expect(alive(w)[0]).toBe(false);
    expect(isAwaited(w, 0)).toBe(true);
    const events = run(w, seconds * TPS - 1);
    expect(of(events, 'spawn')).toEqual([]);
    expect(of(run(w, 1), 'spawn').map((e) => e[1])).toEqual([0]);
    expect(alive(w)).toEqual(Array(players).fill(true));
    expect(w.winner).toBeNull();
  });

  it('is only like that in Team wipeout', () => {
    const w = world(4, { teams: 2 });
    w.players.forEach((p) => place(w, p.slot, 2 + 3 * p.slot, 2 + 2 * p.slot));
    shoot(w, 0);
    run(w, 15 * TPS);
    expect(alive(w)).toEqual([false, true, true, true]);
    expect(isAwaited(w, 0)).toBe(false);
  });

  it('a team is out when all of them are dead at once, and the last team wins', () => {
    const w = round(4, 2);
    shoot(w, 0);
    run(w, 4 * TPS);
    shoot(w, 2);
    expect(w.winner).toBe(1);
    // It is over, so nobody comes back, however long it takes.
    run(w, 20 * TPS);
    expect(alive(w)).toEqual([false, true, false, true]);
    expect(isAwaited(w, 0)).toBe(false);
  });

  it('with four teams the others go on without the one that is out', () => {
    const w = round(8, 4);
    shoot(w, 1);
    shoot(w, 5);
    expect(w.winner).toBeNull();
    expect([isAwaited(w, 1), isAwaited(w, 0)]).toEqual([false, true]);
    run(w, 12 * TPS);
    expect(alive(w)).toEqual([true, false, true, true, true, false, true, true]);
    shoot(w, 0);
    shoot(w, 2);
    run(w, 5 * TPS + SAFE_TICKS);
    expect(alive(w)).toEqual([true, false, true, true, true, false, true, true]);
    for (const slot of [0, 2]) place(w, slot, 2 + 3 * slot, 2 + 2 * slot); // away from their teammates
    for (const slot of [0, 4, 2, 6]) shoot(w, slot);
    expect(w.winner).toBe(3);
  });

  it('they are only as far apart as a team of two allows: one after the other can go on forever', () => {
    const w = round(4, 2);
    for (let n = 0; n < 6; n++) {
      const slot = n % 2 ? 2 : 0;
      place(w, 0, 3, 3);
      place(w, 2, 3, 9);
      w.players[slot].safeUntil = 0;
      shoot(w, slot);
      run(w, 6 * TPS);
      expect(alive(w)).toEqual([true, true, true, true]);
    }
    expect(w.winner).toBeNull();
  });

  it('they come back with what everybody has at the start, and what they had stays where they died', () => {
    const w = round(4, 2);
    const p = w.players[0];
    Object.assign(p, { flame: 9, broken: 12 });
    p.ammo[WEAPON.gun] = 7;
    p.ammo[WEAPON.rocket] = 30;
    shoot(w, 0);
    expect(w.items.map(({ kind, n }) => [kind, n])).toEqual(expect.arrayContaining([[WEAPON.gun, 7], [WEAPON.rocket, 30]]));
    run(w, 5 * TPS);
    const { start } = MODES[0].rules;
    expect([p.alive, p.flame, p.ammo[WEAPON.gun], p.ammo[WEAPON.rocket], p.weapon]).toEqual([true, 1, start[WEAPON.gun], start[WEAPON.rocket], WEAPON.bomb]);
  });

  it('on top of a teammate, and if there are several, of the one who is furthest from the others', () => {
    for (const map of MAPS.map(({ name }) => name)) {
      for (const teams of CHOICES) {
        const w = world(8, { map, teams, isWipeout: true });
        place(w, 0, 14, 9);
        w.tiles[at(14, 9)] = FLOOR;
        const friends = w.players.filter((p) => p.team === 0 && p.slot !== 0);
        const enemy = w.players.find((p) => p.team !== 0)!;
        // Every other time the first of them has all the enemies around, and so the last one is the best choice.
        for (const p of w.players) if (p.team !== 0) place(w, p.slot, friends[0].x, friends[0].y);
        shoot(w, 0);
        const events = run(w, teamSize(teams) * 2.5 * TPS);
        const [[, slot, x, y]] = of(events, 'spawn');
        const far = (p: { x: number; y: number }) => Math.hypot(p.x - enemy.x, p.y - enemy.y);
        const best = Math.max(...friends.map(far));
        expect([slot, w.tiles[at(x, y)]], map).toEqual([0, FLOOR]);
        expect(friends.filter((p) => p.x === x && p.y === y).map(far), map).toEqual([best]);
      }
    }
  });

  it('wherever that teammate is: between two tiles, on a bomb, or inside a block', () => {
    const back = (prepare: (w: World) => void) => {
      const w = round(4, 2);
      shoot(w, 0);
      run(w, 5 * TPS - 1);
      prepare(w);
      const tiles = [...w.tiles];
      const bombs = w.bombs.length;
      const [[, slot, x, y]] = of(run(w, 1), 'spawn');
      expect([slot, w.bombs.length, w.tiles]).toEqual([0, bombs, Uint8Array.from(tiles)]); // nothing is cleared away for them
      return [x, y];
    };
    const friend = 2;
    expect(back((w) => Object.assign(w.players[friend], { x: 12.4, y: 9, tx: 13, ty: 9, moving: true }))).toEqual([12, 9]);
    expect(back((w) => {
      place(w, friend, 12, 9);
      w.bombs.push({ id: w.nextId++, x: 12, y: 9, range: 1, owner: friend, fuse: 9999, hot: false, adrift: false });
    })).toEqual([12, 9]);
    const [x, y] = back((w) => {
      place(w, friend, 12, 9);
      w.tiles[at(12, 9)] = brick(5);
    });
    expect(Math.abs(x - 12) + Math.abs(y - 9)).toBe(1);
  });

  it('nothing hurts them for 2 seconds, but their own kamikaze', () => {
    const start = () => {
      const w = round(4, 2);
      shoot(w, 0);
      run(w, 5 * TPS);
      place(w, 0, 20, 9);
      return w;
    };
    const bullet = (w: World, tick: number) => {
      run(w, tick);
      w.shots.push({ id: w.nextId++, kind: ShotKind.Bullet, x: 20.4, y: 9, dir: LEFT, owner: 1, hp: 1, clear: true, wait: 0, hit: [] });
      return of(run(w, 2), 'die').length;
    };
    expect(bullet(start(), 1)).toBe(0);
    expect(bullet(start(), SAFE_TICKS - 6)).toBe(0);
    expect(bullet(start(), SAFE_TICKS + 2)).toBe(1);

    const w = start();
    w.bombs.push({ id: w.nextId++, x: 21, y: 9, range: 3, owner: 1, fuse: 20, hot: false, adrift: false });
    expect(of(run(w, 60), 'die')).toEqual([]);

    const k = start();
    Object.assign(k.players[0], { weapon: WEAPON.kamikaze });
    expect(of(run(k, 60, (t) => [FIRE(t)]), 'die').map((e) => [e[1], e[3]])).toEqual([[0, 'kamikaze']]);
  });

  it('whoever leaves does not come back, and does not keep the team in the game', () => {
    const w = round(4, 2);
    removePlayer(w, 0);
    run(w, 12 * TPS);
    expect([alive(w), w.winner]).toEqual([[false, true, true, true], null]);
    shoot(w, 2);
    expect(w.winner).toBe(1);

    // Also somebody who leaves while they wait.
    const v = round(4, 2);
    shoot(v, 0);
    removePlayer(v, 0);
    run(v, 12 * TPS);
    expect(alive(v)).toEqual([false, true, true, true]);
  });

  it('another loadout from the buy menu counts when they are back', () => {
    const seats = Array.from({ length: 4 }, (_, i) => ({ name: `P${i}`, team: i % 2, order: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] }));
    const w = createWorld(mapIndex('Empty Box'), MODES[0].rules, seats, 1, { teams: 2, isWipeout: true, online: true, slots: 3 });
    w.players.forEach((p) => place(w, p.slot, 2 + 3 * p.slot, 2 + 2 * p.slot));
    run(w, 15 * TPS); // the buy time is over
    shoot(w, 0);
    changeLoadout(w, 0, [0, 11, 8, 1, 2, 3, 4, 5, 6, 7, 9, 10, 12]);
    changeLoadout(w, 2, [0, 11, 8, 1, 2, 3, 4, 5, 6, 7, 9, 10, 12]);
    run(w, 5 * TPS);
    expect(w.players[0].loadout).toEqual([0, 11, 8]);
    expect(w.players[2].loadout).toEqual([0, 1, 2]);
  });
});

describe('King of the hill', () => {
  const GOAL = 3 * TPS;
  const BACK = 2 * TPS;
  const game = (players = 4, map = 'Crossing', options = {}) => world(players, { map, teams: 2, hill: { goal: GOAL, back: BACK }, ...options });
  const middle = (map: number) => {
    const { left, top, right, bottom } = MAPS[map].hill!;
    return { x: Math.floor((left + right) / 2), y: Math.floor((top + bottom) / 2) };
  };
  const onHill = (w: World, slot: number, dx = 0) => {
    const { x, y } = middle(w.map);
    return place(w, slot, x + dx, y);
  };

  describe.each(HILL_MAPS.map((map) => [MAPS[map].name, map] as const))('%s', (_, map) => {
    const starts = spawnsFor(map);
    const tiles = buildTiles(map, starts, () => 0.5);
    const index = ({ x, y }: { x: number; y: number }) => at(x, y);
    const { left, top, right, bottom } = MAPS[map].hill!;
    /** How many steps it is to every tile on the road, without breaking anything. */
    const walk = (from: number) => {
      const steps = new Map([[from, 0]]);
      for (const [i, n] of steps) for (const j of [i - 1, i + 1, i - 30, i + 30]) if (tiles[j] === FLOOR && !steps.has(j)) steps.set(j, n + 1);
      return steps;
    };

    it('has roads everywhere, and nobody has to break anything', () => {
      const roads = [...tiles.keys()].filter((i) => tiles[i] === FLOOR);
      expect(walk(index(starts[0])).size).toBe(roads.length);
      expect(roads.length).toBeGreaterThan(200);
      expect([...tiles].filter(isBrick).length).toBeGreaterThan(50); // there is something to find too
      // Two people fit next to each other on every road, so that one bomb does not close it.
      const isWide = (i: number) => [0, -1, -30, -31].some((from) => [0, 1, 30, 31].every((n) => tiles[i + from + n] === FLOOR));
      expect(roads.filter((i) => !isWide(i)).map((i) => [i % 30, Math.floor(i / 30)])).toEqual([]);
    });

    it('has a hill that is free, not too small, and as far away for both teams', () => {
      const hill = [...tiles.keys()].filter((i) => isInside(MAPS[map].hill!, { x: i % 30, y: Math.floor(i / 30) }));
      expect(hill.length).toBe((right - left + 1) * (bottom - top + 1));
      expect(hill.every((i) => tiles[i] === FLOOR)).toBe(true);
      expect(hill.length).toBeGreaterThanOrEqual(24);
      expect([left + right, top + bottom]).toEqual([29, 17]);
      const far = (team: number) =>
        lineUp(map, 2, [team, team, team, team]).map((start) => {
          const steps = walk(index(start));
          return Math.min(...hill.map((i) => steps.get(i) ?? Infinity));
        });
      expect(far(0)).toEqual(far(1));
      expect(Math.min(...far(0))).toBeGreaterThan(6);
      expect(Math.max(...far(0))).toBeLessThan(16);
      expect(new Set(starts.map(index)).size).toBe(8);
      expect(starts.every((start) => tiles[index(start)] === FLOOR && !isInside(MAPS[map].hill!, start))).toBe(true);
    });

    it('can be left in more than one way', () => {
      const edge = [...walk(index(middle(map)))].filter(([i]) => !isInside(MAPS[map].hill!, { x: i % 30, y: Math.floor(i / 30) })).filter(([i]) => [i - 1, i + 1, i - 30, i + 30].some((j) => isInside(MAPS[map].hill!, { x: j % 30, y: Math.floor(j / 30) })));
      expect(edge.length).toBeGreaterThanOrEqual(8);
      expect(new Set(edge.map(([i]) => (i % 30 < left ? 'left' : i % 30 > right ? 'right' : i / 30 < top ? 'top' : 'bottom'))).size).toBeGreaterThanOrEqual(2);
    });
  });

  it('has maps of its own, and the other games keep theirs', () => {
    expect(HILL_MAPS.length).toBe(6);
    for (const [mode, { rules }] of MODES.entries()) {
      expect(mapsFor(mode, rules, true)).toEqual(HILL_MAPS);
      expect(mapsFor(mode, rules).some((map) => HILL_MAPS.includes(map))).toBe(false);
    }
    expect(mapsFor(0, MODES[0].rules).length).toBe(14);
  });

  it('counts only for a team that is there alone, and keeps what it has', () => {
    const w = game();
    const held = () => w.hill!.held;
    expect(w.players.map((p) => p.team)).toEqual([0, 1, 0, 1]);
    expect(of(run(w, 10), 'hill')).toEqual([]);
    onHill(w, 0);
    expect(of(run(w, 60), 'hill')).toEqual([['hill', [0], [1, 0]]]);
    expect(held()).toEqual([60, 0]);
    onHill(w, 2, 1); // two of them are not faster
    expect(of(run(w, 30), 'hill')).toEqual([]);
    expect(held()).toEqual([90, 0]);
    onHill(w, 1, -1); // now somebody from the other team too
    expect(of(run(w, 30), 'hill')).toEqual([['hill', [0, 1], [90, 0]]]);
    place(w, 0, 1, 8);
    place(w, 2, 1, 9);
    expect(of(run(w, 45), 'hill')).toEqual([['hill', [1], [90, 1]]]);
    expect(held()).toEqual([90, 45]);
    place(w, 1, 28, 8);
    expect(of(run(w, 100), 'hill')).toEqual([['hill', [], [90, 45]]]);
    expect(held()).toEqual([90, 45]);
    expect(w.winner).toBe(null);
  });

  it('is won by whoever has been there for long enough, all in all', () => {
    const w = game();
    onHill(w, 1);
    run(w, GOAL - 20);
    place(w, 1, 28, 8);
    onHill(w, 0);
    run(w, 100);
    place(w, 0, 1, 8);
    expect(w.winner).toBe(null);
    onHill(w, 3);
    const events = run(w, 30);
    expect([w.winner, w.hill!.held]).toEqual([1, [100, GOAL]]);
    expect(of(events, 'end')).toEqual([['end', 1]]);
    run(w, 100);
    expect(w.hill!.held).toEqual([100, GOAL]); // that is where it stops
  });

  it('brings everybody back to where they have started, also when a whole team is dead', () => {
    const w = game();
    const from = w.players.map(({ x, y }) => [x, y]);
    w.friendlyFire = true;
    const die = (slot: number) => {
      const p = place(w, slot, 14, 3);
      w.shots.push({ id: w.nextId++, kind: ShotKind.Bullet, x: p.x - 1, y: p.y, dir: RIGHT, owner: 1 - slot, hp: 1, clear: true, wait: 0, hit: [] });
      return run(w, 6);
    };
    expect(of(die(1), 'die').length).toBe(1);
    expect(of(die(3), 'die').length).toBe(1);
    expect([alive(w), w.winner]).toEqual([[true, false, true, false], null]); // nobody of the second team is left, and it goes on
    run(w, BACK - 14);
    expect(alive(w)).toEqual([true, false, true, false]);
    const back = of(run(w, 20), 'spawn');
    expect(back.map(([, slot, x, y]) => [slot, x, y])).toEqual([[1, ...from[1]], [3, ...from[3]]]);
    expect(alive(w)).toEqual([true, true, true, true]);
    // Like in Team wipeout they start over, and nothing can hurt them for a moment.
    expect(w.players[1].ammo[WEAPON.gun]).toBe(MODES[0].rules.start[WEAPON.gun]);
    expect(w.players[1].safeUntil - w.tick).toBeGreaterThan(SAFE_TICKS - 20);
    // What they had lies where they have died.
    expect(w.items.length).toBeGreaterThan(0);
  });

  it('does not count for somebody who is dead, and nobody comes back after the end', () => {
    const w = game();
    onHill(w, 0);
    run(w, 10);
    w.players[0].alive = false;
    w.players[0].respawnAt = w.tick + 500;
    run(w, 50);
    expect(w.hill!.held).toEqual([10, 0]);
    expect(w.hill!.there).toEqual([]);
    onHill(w, 1);
    run(w, GOAL + 600);
    expect([w.winner, w.players[0].alive]).toEqual([1, false]);
  });

  it('is over when a whole team has left', () => {
    const w = game();
    removePlayer(w, 1);
    run(w, 5);
    expect(w.winner).toBe(null);
    removePlayer(w, 3);
    run(w, 5);
    expect(w.winner).toBe(0);
  });

  it('can be tried out alone', () => {
    const w = game(1);
    run(w, 100);
    expect(w.winner).toBe(null);
    onHill(w, 0);
    run(w, GOAL + 5);
    expect(w.winner).toBe(0);
  });

  it.each(HILL_MAPS.map((map) => MAPS[map].name))('bots go there, fight for it, and one team wins: %s', (map) => {
    const seconds: number[] = [];
    let kills = 0;
    let both = 0;
    const wins = [0, 0];
    for (let seed = 1; seed <= 2; seed++) {
      const goal = 40 * TPS;
      const seats = Array.from({ length: 6 }, (_, i) => ({ name: `B${i}`, team: i % 2, order: BOT_ORDER, freeLook: true }));
      const w = createWorld(MAPS.findIndex(({ name }) => name === map), MODES[0].rules, seats, seed, { teams: 2, hill: { goal, back: 5 * TPS } });
      const bots = w.players.map((_, slot) => new Bot(slot, slot % 3, seed));
      while (w.winner === null && w.tick < 8 * 60 * TPS) {
        const events = stepWorld(w, bots.map((bot) => [{ btn: bot.think(w), view: w.tick + 1 }]));
        kills += of(events, 'die').length;
        both += Number(w.hill!.there.length > 1);
      }
      seconds.push(Math.round(w.tick / TPS));
      if (w.winner !== null) wins[w.winner]++;
    }
    console.log(`${map}: ${seconds.join(', ')} seconds until 40 are full, ${kills} kills, both there for ${Math.round(both / TPS)} s, wins ${wins}`);
    expect(wins[0] + wins[1]).toBe(2);
    expect(Math.max(...seconds)).toBeLessThan(5 * 60);
    expect(kills).toBeGreaterThan(4);
  });
});

describe('bots', () => {
  const arena = (levels: (number | null)[], { map = 0, mode = 0, seed = 1, teams = 0, friendlyFire = false } = {}) => {
    const seats = levels.map((level, i) => ({ name: `${level}`, order: BOT_ORDER, freeLook: true, team: teams ? i % teams : undefined }));
    const w = createWorld(map, MODES[mode].rules, seats, seed, { teams, friendlyFire });
    const bots = levels.map((level, slot) => (level === null ? null : new Bot(slot, level, seed)));
    return { w, step: () => stepWorld(w, bots.map((bot) => [{ btn: bot?.think(w) ?? 0, view: w.tick + 1 }])) };
  };
  const fight = (levels: (number | null)[], options: Parameters<typeof arena>[1], seconds = 200) => {
    const { w, step } = arena(levels, options);
    const events = [];
    while (w.winner === null && w.tick < seconds * TPS) events.push(...step());
    return { w, events };
  };

  it('the higher the level, the better they are', () => {
    const wins = (a: number, b: number) => {
      let won = 0;
      for (let n = 0; n < 8; n++) won += Number(fight(n % 2 ? [a, b] : [b, a], { map: [0, 1, 2, 10][n >> 1], seed: 40 + n }).w.winner === (n % 2 ? 0 : 1));
      return won;
    };
    const [hard, normal] = [wins(2, 1), wins(1, 0)];
    expect(hard).toBeGreaterThanOrEqual(5);
    expect(normal).toBeGreaterThanOrEqual(5);
    expect(LEVELS.map(({ name }) => name)).toEqual(['Easy', 'Normal', 'Hard']);
  }, 60_000);

  it.each([0, 1, 2])('level %i finds somebody who does nothing, through all the blocks', (level) => {
    for (const map of [2, 9]) expect(fight([null, level], { map, seed: 3 }, 250).w.winner, MAPS[map].name).toBe(1);
  }, 60_000);

  it.each([0, 1, 2])('level %i hardly ever blows itself up', (level) => {
    let deaths = 0;
    let bombs = 0;
    for (const map of [0, 3, 6, 11]) {
      const { events } = fight([level], { map, mode: 2, seed: 9 }, 60);
      deaths += of(events, 'die').length;
      bombs += of(events, 'bomb').length;
    }
    expect(bombs).toBeGreaterThan(level === 0 ? 20 : 40);
    expect(deaths / bombs).toBeLessThan(0.06);
  }, 60_000);

  it('never turn around on the spot again and again', () => {
    for (const map of mapsFor(1, MODES[1].rules)) {
      const { w, step } = arena([1, 1, 2], { map, mode: 1, seed: 102 + map });
      const before = w.players.map(({ x, y }) => ({ x, y, dx: 0, dy: 0 }));
      let turns = 0;
      for (let t = 0; t < 40 * TPS && w.winner === null; t++) {
        step();
        w.players.forEach((p, i) => {
          const [dx, dy] = [p.x - before[i].x, p.y - before[i].y];
          if (dx * before[i].dx < 0 || dy * before[i].dy < 0) turns++;
          before[i] = { x: p.x, y: p.y, dx, dy };
        });
      }
      expect(turns / w.tick, MAPS[map].name).toBeLessThan(0.1); // all three of them together
    }
  }, 60_000);

  it('leave everybody alone at first, and need a moment before they shoot', () => {
    for (const [level, { patience, reaction }] of LEVELS.entries()) {
      const { w, step } = arena([level, null], { map: mapIndex('Empty Box') });
      place(w, 0, 5, 9);
      place(w, 1, 9, 9);
      let shot = Infinity;
      while (w.tick < 30 * TPS && shot === Infinity) if (step().some((e) => e[0] === 'shot' || e[0] === 'strike')) shot = w.tick;
      expect(shot).toBeGreaterThanOrEqual(patience);
      const { w: late, step: next } = arena([level, null], { map: mapIndex('Empty Box') });
      late.tick = 60 * TPS;
      place(late, 0, 5, 9);
      place(late, 1, 9, 9);
      let since = 0;
      while (since < 10 * TPS && !next().some((e) => e[0] === 'shot')) since++;
      expect(since).toBeGreaterThanOrEqual(reaction);
      expect(since).toBeLessThan(10 * TPS);
    }
  });

  it('the easy one only has bombs and bullets', () => {
    const { events } = fight([0, 0, 0, 0], { map: 0, seed: 5 }, 90);
    expect(of(events, 'shot').every((e) => e[2] === ShotKind.Bullet)).toBe(true);
    expect([of(events, 'strike').length, of(events, 'satchel').length, of(events, 'warp').length]).toEqual([0, 0, 0]);
    const more = [1, 2, 3].flatMap((seed) => fight([1, 1, 1, 1], { map: 0, seed }, 90).events);
    expect(more.some((e) => (e[0] === 'shot' && e[2] === ShotKind.Rocket) || (e[0] === 'strike' && e[1].kind === StrikeKind.Plane) || e[0] === 'satchel')).toBe(true);
  });

  it('do not shoot at their own team, and not through them if that would hurt', () => {
    const shots = (friendlyFire: boolean, team: number) => {
      const { w, step } = arena([1, null, null], { map: mapIndex('Empty Box'), teams: 2, friendlyFire });
      w.tick = 60 * TPS;
      Object.assign(w.players[1], { team });
      // In a corridor, so that it cannot walk around them.
      for (let x = 1; x < 29; x++) for (const y of [8, 10]) w.tiles[at(x, y)] = 1;
      place(w, 0, 3, 9);
      place(w, 1, 8, 9);
      place(w, 2, 9, 9);
      Object.assign(w.players[2], { team: 1 });
      let count = 0;
      for (let t = 0; t < 3 * TPS; t++) count += step().filter((e) => e[0] === 'shot').length;
      return count;
    };
    expect(shots(true, 0)).toBe(0);
    expect(shots(false, 0)).toBeGreaterThan(0);
    expect(shots(true, 1)).toBeGreaterThan(0);
  });

  it('play the same round again with the same numbers', () => {
    const play = () => {
      const { w } = fight([0, 1, 2], { map: 1, seed: 12 }, 40);
      return JSON.stringify([w.tick, w.winner, w.players]);
    };
    expect(play()).toBe(play());
  });
});
