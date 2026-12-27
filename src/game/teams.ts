// Teams: what they are called and look like, how many players fit in, and who starts where.
//
// Everything counts for whole teams. Without teams everybody is simply a team of their own.

import { BACK_TICKS, MAX_PLAYERS, PLAYER_COLORS } from './constants';
import { isInside, spawnsFor, type Area } from './maps';

/** One shade for each player in a team, so that you can tell them apart. */
export const TEAMS = [
  { name: 'Blue', colors: ['#3b8ff3', '#93cdff', '#1d56c4', '#5fd4ee'] },
  { name: 'Red', colors: ['#e53e3e', '#ff9d94', '#98182b', '#ff6a3d'] },
  { name: 'Green', colors: ['#35a853', '#a3e635'] },
  { name: 'Yellow', colors: ['#f6d33c', '#fff3a6'] },
];

/** The choices. 0: no teams. */
export const TEAM_COUNTS = [0, 2, 4];

/** Everybody fits in: 2 teams of 4, or 4 of 2. */
export const teamSize = (teams: number) => MAX_PLAYERS / teams;

/** Which of a map's eight starts belong to which team. Teammates start on the same side, or in the same corner. */
const STARTS: Record<number, number[][]> = {
  2: [[0, 2, 6, 4], [3, 1, 7, 5]],
  4: [[0, 4], [3, 5], [2, 6], [1, 7]],
};

/** Where everybody starts, and in which colour. `teamOf` has the team of each player. */
export function lineUp(map: number, teams: number, teamOf: number[]) {
  const spawns = spawnsFor(map, teams);
  if (!teams) return teamOf.map((_, slot) => ({ ...spawns[slot], color: PLAYER_COLORS[slot] }));
  return teamOf.map((team, slot) => {
    /** Whether they are the first, second ... of their team. */
    const nth = teamOf.slice(0, slot).filter((other) => other === team).length;
    return { ...spawns[STARTS[teams][team][nth]], color: TEAMS[team].colors[nth] };
  });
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

/** Who is behind a punishment. It is nobody's, and can only hurt the one player that it is for. The other way round it says who
 *  that is. */
export const punisherOf = (slot: number) => -2 - slot;

/** Whether something of one player can hurt another one. What is your own can always hurt you. */
export const canHurt = ({ players, friendlyFire }: Sides, by: number, slot: number) =>
  by < -1 ? by === punisherOf(slot) : friendlyFire || by === slot || players[by]?.team !== players[slot].team;

/** Team wipeout: how long it takes until this player is back, in ticks. 5 seconds in a team of two, 10 in one of four. */
export const backAfter = (players: { team: number }[], slot: number) => BACK_TICKS * players.filter((p) => p.team === players[slot].team).length;

interface Wipeout {
  isWipeout: boolean;
  /** King of the hill: there everybody comes back. */
  hill?: unknown;
  winner: number | null;
  players: { team: number; alive: boolean }[];
}

/** Whether this team still gets its players back. In Team wipeout that takes somebody who is still there. */
export const isAwaited = ({ isWipeout, hill, winner, players }: Wipeout, team: number) =>
  winner === null && (hill ? true : isWipeout && players.some((p) => p.alive && p.team === team));

/** King of the hill: which teams have somebody there. */
export const teamsOnHill = (area: Area, players: { team: number; alive: boolean; x: number; y: number }[]) =>
  [...new Set(players.filter((p) => p.alive && isInside(area, p)).map((p) => p.team))].sort();

export const teamsLeft = (players: { team: number; alive: boolean }[]) =>
  new Set(players.filter((p) => p.alive).map((p) => p.team)).size;
