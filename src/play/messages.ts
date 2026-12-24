// Messages on the reliable channel between the host and a guest, sent as JSON.

import type { Rules } from '../game/modes';
import type { Bomb, GameEvent, Item, Player, Shot, Strike, Vortex } from '../game/types';

/** Bumped whenever old and new versions of the game could not play together. */
export const PROTOCOL = 4;

export interface Seat {
  /** Stays the same for as long as this player is in the room. */
  id: number;
  name: string;
  /** 0 is the host, guests count up from 1. */
  computer: number;
  wins: number;
}

export interface Room {
  host: string;
  /** Lets invited people in without asking the host again. */
  code: string;
  map: number;
  /** The game mode, and what the host has made of it. */
  mode: number;
  rules: Rules;
  playing: boolean;
  seats: Seat[];
  /** Ids of the seats that play this round, in the order of the players in the game. */
  lineup: number[];
  /** While searching for more players: how many the game is for (0: any number), and how many
   *  milliseconds from now it starts, once there are enough. */
  seek: { want: number; startsIn: number | null } | null;
  /** Round trip time to each guest, in milliseconds, and who is connected through the relay. */
  pings: Record<number, number>;
  relayed: number[];
}

export interface WorldCopy {
  tick: number;
  map: number;
  tiles: number[];
  players: Player[];
  bombs: Bomb[];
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
  /** Everybody goes on to another room, where more people are searching. */
  | { t: 'move'; host: string; code: string }
  | { t: 'bye'; why: 'closed' | 'removed' };

export type FromGuest =
  | { t: 'players'; count: number }
  | { t: 'order'; order: number[] }
  | { t: 'reset' }
  | { t: 'bye' };
