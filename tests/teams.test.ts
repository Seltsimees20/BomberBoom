import { describe, expect, it } from 'vitest';
import { INFINITE, MAX_PLAYERS, WEAPON } from '../src/game/constants';
import { stepWorld } from '../src/game/engine';
import { MAPS } from '../src/game/maps';
import { TEAMS, TEAM_COUNTS, canHurt, fillTeams, lineUp, teamSize } from '../src/game/teams';
import { BTN_FIRE, FLOOR, type World } from '../src/game/types';
import { LEFT, RIGHT, at, of, place, run, world } from './helpers';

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
