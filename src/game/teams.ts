// Teams: what they are called and look like, how many players fit in, and who starts where.
//
// Everything counts for whole teams. Without teams everybody is simply a team of their own.

import { MAX_PLAYERS, PLAYER_COLORS } from './constants';
import { spawnsFor } from './maps';

/** One shade for each player in a team, so that you can tell them apart. */
export const TEAMS = [
  { name: 'Blue', colors: ['#3b8ff3', '#93cdff', '#1d56c4', '#5fd4ee'] },
  { name: 'Red', colors: ['#e53e3e', '#ff9d94', '#98182b', '#ff6a3d'] },
  { name: 'Green', colors: ['#35a853', '#a3e635', '#14663c'] },
  { name: 'Yellow', colors: ['#f6d33c', '#fff3a6'] },
];

/** The choices. 0: no teams. */
export const TEAM_COUNTS = [0, 2, 3, 4];

/** Everybody fits in, whatever the number of teams: 2 teams of 4, 3 of 3, or 4 of 2. */
export const teamSize = (teams: number) => Math.ceil(MAX_PLAYERS / teams);

/** Which of a map's eight starts belong to which team. Teammates start on the same side. */
const STARTS: Record<number, number[][]> = {
  2: [[0, 2, 6, 4], [3, 1, 7, 5]],
  3: [[0, 2, 6], [3, 1, 7], [4, 5]],
  4: [[0, 4], [3, 5], [2, 6], [1, 7]],
};

/** Where everybody starts, and in which colour. `teamOf` has the team of each player. */
export function lineUp(map: number, teams: number, teamOf: number[]) {
  const spawns = spawnsFor(map);
  if (!teams) return teamOf.map((_, slot) => ({ ...spawns[slot], color: PLAYER_COLORS[slot] }));
  /** Whether they are the first, second ... of their team. */
  const nth = teamOf.map((team, slot) => teamOf.slice(0, slot).filter((other) => other === team).length);
  const starts = teamOf.map((team, slot) => STARTS[teams][team][nth[slot]]);
  // The third team of three has just two starts of its own, and takes one that is left over.
  const spare = [...spawns.keys()].filter((start) => !starts.includes(start));
  return teamOf.map((team, slot) => ({ ...spawns[starts[slot] ?? spare.shift()!], color: TEAMS[team].colors[nth[slot]] }));
}

/** Puts everybody who has no team yet into the smallest one. */
export function fillTeams<T extends { team: number }>(players: T[], teams: number): T[] {
  if (!teams) return players;
  const sizes = Array.from({ length: teams }, (_, team) => players.filter((p) => p.team === team).length);
  return players.map((p) => {
    if (sizes[p.team] !== undefined) return p;
    const team = sizes.indexOf(Math.min(...sizes));
    sizes[team]++;
    return { ...p, team };
  });
}

interface Sides {
  players: { team: number }[];
  friendlyFire: boolean;
}

/** Whether something of one player can hurt another one. What is your own can always hurt you. */
export const canHurt = ({ players, friendlyFire }: Sides, by: number, slot: number) =>
  friendlyFire || by === slot || players[by]?.team !== players[slot].team;

export const teamsLeft = (players: { team: number; alive: boolean }[]) =>
  new Set(players.filter((p) => p.alive).map((p) => p.team)).size;
