// Messages on the reliable channel between the host and a guest, sent as JSON.

import type { Bomb, GameEvent, Item, Player, Shot, Strike, Vortex } from '../game/types';

/** Bumped whenever old and new versions of the game could not play together. */
export const PROTOCOL = 2;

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
  infinite: boolean;
  playing: boolean;
  seats: Seat[];
  /** Round trip time to each guest, in milliseconds. */
  pings: Record<number, number>;
}

export interface WorldCopy {
  tick: number;
  map: number;
  infinite: boolean;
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
  | { t: 'bye'; why: 'closed' | 'removed' };

export type FromGuest =
  | { t: 'players'; count: number }
  | { t: 'order'; order: number[] }
  | { t: 'bye' };
