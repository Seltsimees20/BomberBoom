// Messages on the reliable channel between the host and a guest, sent as JSON.

import type { Rules } from '../game/modes';
import type { Bomb, Charge, GameEvent, Item, Player, Shot, Strike, Vortex } from '../game/types';

/** Bumped whenever old and new versions of the game could not play together. */
export const PROTOCOL = 12;

export interface Seat {
  /** Stays the same for as long as this player is in the room. */
  id: number;
  name: string;
  /** 0 is the host, guests count up from 1. */
  computer: number;
  /** Counts from 0. Below 0 there is none (yet). */
  team: number;
  /** Rounds won without teams. */
  wins: number;
}

export interface Room {
  host: string;
  /** Lets invited people in without asking the host again. */
  code: string;
  /** The one that is played, or that comes next. */
  map: number;
  /** Every round takes another map, by chance: one of those in the pool. */
  random: boolean;
  pool: number[];
  /** The game mode, and what the host has made of it. */
  mode: number;
  rules: Rules;
  /** How many teams, 0 for none. */
  teams: number;
  friendlyFire: boolean;
  /** Rounds won by each team. */
  teamWins: number[];
  /** Whether everybody can only carry so many different weapons, and how many. */
  limited: boolean;
  slots: number;
  playing: boolean;
  seats: Seat[];
  /** Ids of the seats that play this round, in the order of the players in the game. */
  lineup: number[];
  /** Listed in the room browser, for anybody to join. Otherwise only for people who are invited. */
  open: boolean;
  /** Many computers, but everybody looks at the same big screen: it shows everybody's crosshair. */
  party: boolean;
  /** Round trip time to each guest, in milliseconds, and who is connected through the relay. */
  pings: Record<number, number>;
  relayed: number[];
}

export interface WorldCopy {
  tick: number;
  map: number;
  teams: number;
  friendlyFire: boolean;
  party: boolean;
  rules: Rules;
  tiles: number[];
  players: Player[];
  bombs: Bomb[];
  charges: Pick<Charge, 'id' | 'x' | 'y' | 'owner'>[];
  shots: Shot[];
  strikes: Strike[];
  vortexes: Vortex[];
  items: Item[];
  winner: number | null;
}

export type FromHost =
  | { t: 'welcome'; you: number; room: Room }
  | { t: 'room'; room: Room }
  | { t: 'start'; round: number; mine: number[]; world: WorldCopy }
  | { t: 'ev'; round: number; list: [tick: number, events: GameEvent[]][] }
  | { t: 'pause'; on: boolean }
  | { t: 'lobby' }
  | { t: 'bye'; why: 'closed' | 'removed' };

export type FromGuest =
  | { t: 'players'; count: number }
  /** For each player at this computer all weapons, the ones they want most first. */
  | { t: 'orders'; orders: number[][] }
  /** One of their own players would like to change teams. */
  | { t: 'team'; seat: number; team: number }
  | { t: 'bye' };
