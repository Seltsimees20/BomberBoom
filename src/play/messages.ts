// Messages on the reliable channel between the host and a guest, sent as JSON.

import type { Rules } from '../game/modes';
import type { Match } from '../game/plant';
import type { Bomb, Charge, GameEvent, Hill, Item, Plant, Player, Shot, Strike, Vortex } from '../game/types';

/** Bumped whenever old and new versions of the game could not play together. */
export const PROTOCOL = 21;

/** last: the last player or team that is still alive wins. wipeout: the same with teams, but whoever dies comes back
 *  after a while, as long as somebody from their team is still there. hill: King of the hill, the player or team wins
 *  that has been there for long enough. plant: bomb plant mode, see plant.ts. */
export type GameKind = 'last' | 'wipeout' | 'hill' | 'plant';

/** The computer of a bot. It is nobody's own, and the host's does the thinking. */
export const NOBODY = -1;

export interface Seat {
  /** Stays the same for as long as this player is in the room. */
  id: number;
  name: string;
  /** 0 is the host, guests count up from 1. For a bot it is NOBODY. */
  computer: number;
  /** How well the computer plays, see LEVELS in bots.ts. Null: a person does. */
  bot: number | null;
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
  game: GameKind;
  /** Everything that belongs to bomb plant mode, if that is played. */
  plant: PlantRoom | null;
  /** And the same for King of the hill. */
  hill: HillRoom | null;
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
  /** Who hears whom when somebody talks. */
  voice: VoiceRule;
  /** Round trip time to each guest, in milliseconds, and who is connected through the relay. */
  pings: Record<number, number>;
  relayed: number[];
}

/** team: during a game only those on your own side. In the lobby and without teams that is everybody. */
export type VoiceRule = 'all' | 'team' | 'off';

export interface PlantRoom {
  /** Which of the big maps. */
  map: number;
  /** Whoever wins so many rounds first wins the match. */
  target: number;
  speed: number;
  pace: number;
  /** Null until it begins. */
  match: Match | null;
}

export interface HillRoom {
  /** How many seconds a team has to be there, and after how many somebody who has died is back. */
  goal: number;
  back: number;
  /** Nobody sees how far the others are. */
  isSecret: boolean;
}

export interface WorldCopy {
  tick: number;
  map: number;
  teams: number;
  friendlyFire: boolean;
  isWipeout: boolean;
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
  hill: Hill | null;
  plant: Plant | null;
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
  /** Bomb plant mode: one of their players, counting from 0, buys something, or gives it back. */
  | { t: 'buy' | 'refund'; player: number; item: number }
  /** One of them lets a program click for them. */
  | { t: 'caught'; player: number }
  | { t: 'bye' };
