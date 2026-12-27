// What the screens need from a running game, whether this computer hosts it or not.

import { BLAST_TICKS, DT, TPS, VORTEX_PULL, WHEEL_REST } from '../game/constants';
import type { LiveRules } from '../game/modes';
import { ROUND_TICKS, siteName, type Job, type Refusal } from '../game/plant';
import { stepLength, type Arena, type Offer } from '../game/player';
import { BEFORE_START, type BlastKind, type Board, type Burst, type Dir, type Ending, type Fate, type GameEvent, type Hill, type Item, type Plant, type Point, type ShotKind, type Soldier, type StrikeKind } from '../game/types';

/** The crosshair of one of the players. */
export interface Spot extends Point {
  slot: number;
}

/** Everything needed to draw one picture. */
export interface Frame extends Board {
  tick: number;
  items: Item[];
  bombs: { x: number; y: number; fuse: number; hot: boolean; owner: number }[];
  charges: { x: number; y: number; owner: number }[];
  /** In bomb plant mode with the angle, how far they have come so far, and what they were fired with. */
  shots: { id: number; kind: ShotKind; x: number; y: number; dir: Dir; angle?: number; flown?: number; weapon?: number }[];
  strikes: { kind: StrikeKind; x: number; y: number; sx: number; sy: number; ex: number; ey: number; owner: number }[];
  vortexes: { x: number; y: number; left: number }[];
  blasts: { kind: BlastKind; tiles: number[]; burst?: Burst; age: number }[];
  players: FramePlayer[];
  /** How many teams there are, 0 when everybody plays for themselves. */
  teams: number;
  friendlyFire: boolean;
  /** Whether everybody looks at this picture, see Room.party. Then it shows everybody's crosshair. */
  party: boolean;
  /** Where the next shot of our own players goes, if they look around on their own. */
  sights: Spot[];
  /** Where people point at: our own mouse, and in a party the crosshairs of everybody else. */
  pointers: Spot[];
  /** The tiles that our kamikazes would reach. */
  reach: number[];
  /** Which map it is. */
  map: number;
  /** King of the hill: where that is, and which teams are there. */
  hill: Pick<Hill, 'area' | 'there'> | null;
  /** Only in bomb plant mode. */
  plant: Plant | null;
}

export interface FramePlayer {
  slot: number;
  team: number;
  name: string;
  color: string;
  mine: boolean;
  alive: boolean;
  x: number;
  y: number;
  dir: Dir;
  moving: boolean;
  aiming: boolean;
  ax: number;
  ay: number;
  weapon: number;
  /** Nothing can hurt them right now, because they have only just come back. */
  isSafe: boolean;
  soldier: SeenSoldier | null;
  /** They have used an auto clicker. */
  fate: Fate | null;
}

/** What everybody can know about a soldier. */
export type SeenSoldier = Pick<Soldier, 'health' | 'money' | 'kit' | 'work' | 'aim' | 'reach' | 'shown'>;

/** What the scoreboard and weapon bars show. */
export interface Hud {
  /** Seconds until the start, 0 once playing. */
  countdown: number;
  paused: boolean;
  /** The host has gone quiet. */
  waiting: boolean;
  /** Whole seconds in which the loadout can still be changed for this round. Infinity at one computer. */
  buyTime: number;
  /** The team that has won, -1 for a draw. */
  winner: number | null;
  /** How many teams there are, 0 when everybody plays for themselves. */
  teams: number;
  /** Whoever dies comes back, for as long as somebody from their team is still there. */
  isWipeout: boolean;
  players: HudPlayer[];
  hill: HudHill | null;
  plant: HudPlant | null;
}

/** King of the hill, all in seconds. */
export interface HudHill {
  /** How long a team has to be there. */
  goal: number;
  /** How long each of them has been there so far. */
  held: number[];
  /** Which teams are there right now. */
  there: number[];
}

/** Bomb plant mode: the clock, and the C4. */
export interface HudPlant {
  /** Whole seconds: until the round is over, or until it goes off. */
  left: number;
  carrier: number | null;
  /** Where it has been planted. */
  site: 'A' | 'B' | null;
  isPractice: boolean;
  /** How the round has ended. */
  how: Ending | null;
}

export interface HudPlayer {
  slot: number;
  team: number;
  name: string;
  color: string;
  mine: boolean;
  alive: boolean;
  /** Whole seconds until they are back. Null while they are here, and if they do not come back. */
  back: number | null;
  weapon: number;
  ammo: number[];
  flame: number;
  freeLook: boolean;
  /** The rest is only right for our own players. */
  broken: number;
  loadout: (number | null)[];
  /** What the buy menu has changed in this round. */
  chosen: number[];
  /** What the take key would do right now. */
  offer: Offer | null;
  /** Whether they have a satchel somewhere on the floor. */
  hasCharges: boolean;
  soldier: Pick<SeenSoldier, 'health' | 'money' | 'kit'> | null;
  /** What the interact button does here if it is held. */
  job: Job | null;
  /** What the wheel has brought them. Null for the seconds left: it has not stopped yet. */
  fate: { kind: number; hasStopped: boolean; left: number | null } | null;
  /** For everything there is to buy: why they cannot, or null if they can. And whether they can give it back. */
  wares: (Refusal | null)[];
  refunds: boolean[];
}

export interface Session {
  readonly round: number;
  readonly map: number;
  /** Everybody looks at one big screen, see Room.party. */
  readonly party: boolean;
  /** Bomb plant mode, on one of the big maps. */
  readonly isPlant: boolean;
  /** Runs the game up to the given time (milliseconds, performance.now). */
  advance(now: number): void;
  /** Without what depends on our own mouse, keys and controllers. */
  frame(now: number): Frame;
  hud(): Hud;
  /** In a party: where the crosshairs of our own players are, for everybody else to see. */
  share(cursors: Spot[]): void;
  /** The host has changed them in the middle of the round. */
  setRules(rules: LiveRules): void;
}

/** Reads and uses up the key presses of one of the players on this keyboard. */
export type KeySource = (localIndex: number) => number;

/** Told about everything that happens, in time with the picture. */
export type EventSink = (event: GameEvent) => void;

export const COUNTDOWN_TICKS = 90;

/** Before a round begins nobody moves. In bomb plant mode they can look around and choose a weapon by then. */
export const frozen = (btn: number, isPlant: boolean) => (isPlant ? btn & BEFORE_START : 0);

export const showFate = (fate: Fate | null): HudPlayer['fate'] =>
  fate && { kind: fate.kind, hasStopped: fate.spin <= WHEEL_REST, left: fate.spin > 0 ? null : Math.ceil(fate.left / TPS) };

/** The seconds until somebody is back, if they are waiting for it. */
export const secondsUntil = (respawnAt: number, tick: number) => Math.max(0, Math.ceil((respawnAt - tick) / TPS));

export const showHill = (hill: Hill | null): HudHill | null => hill && { goal: hill.goal / TPS, held: hill.held.map((ticks) => ticks / TPS), there: hill.there };

/** What is shown of the C4 and the clock at this moment. */
export function showPlant(plant: Plant | null, map: number, tick: number, how: Ending | null): HudPlant | null {
  if (!plant) return null;
  const { carrier, end, isPractice, x, y } = plant;
  const left = Math.max(0, Math.ceil(((end ?? ROUND_TICKS) - Math.max(0, tick)) / TPS));
  return { left, carrier, site: end === null ? null : siteName(map, x, y), isPractice, how };
}

/** Keeps the picture steady when a position jumps, and slides it over to the new place. */
class Glide {
  private x = 0;
  private y = 0;

  jump(dx: number, dy: number) {
    this.x -= dx;
    this.y -= dy;
    if (Math.abs(this.x) + Math.abs(this.y) > 2) this.x = this.y = 0; // too far to slide: just cut
  }

  decay() {
    this.x *= 0.78;
    this.y *= 0.78;
  }

  get offset() {
    return { x: this.x, y: this.y };
  }
}

/** How far anybody can get in one tick, walking and being dragged together. More than that is a jump. */
export const farthest = (rules: Arena['rules']) => Math.max(stepLength(rules, false), stepLength(rules, true)) + 1.42 * VORTEX_PULL * DT + 0.01;

/** Position of one player on screen, moving smoothly between ticks. */
export class Mover {
  private glide = new Glide();
  private px = 0;
  private py = 0;
  private x = 0;
  private y = 0;

  /** `soft` evens out the uneven steps of a player whose keys arrive over the network. */
  constructor(
    x: number,
    y: number,
    private soft = false,
  ) {
    this.x = this.px = x;
    this.y = this.py = y;
  }

  /** The simulation moved one tick, and nobody walks further than `reach` in that time. */
  step(x: number, y: number, reach: number) {
    this.glide.decay();
    if (this.soft && Math.abs(x - this.x) + Math.abs(y - this.y) < Math.max(2, 7 * reach)) {
      x = this.x + (x - this.x) * 0.4;
      y = this.y + (y - this.y) * 0.4;
    }
    const dx = x - this.x;
    const dy = y - this.y;
    this.px = this.x;
    this.py = this.y;
    this.x = x;
    this.y = y;
    if (Math.abs(dx) + Math.abs(dy) > reach) this.shift(dx, dy);
  }

  /** The position was corrected: everything shifts, the picture stays put and glides over. */
  correct(x: number, y: number) {
    const dx = x - this.x;
    const dy = y - this.y;
    this.x = x;
    this.y = y;
    if (dx || dy) this.shift(dx, dy);
  }

  private shift(dx: number, dy: number) {
    this.px += dx;
    this.py += dy;
    this.glide.jump(dx, dy);
  }

  at(alpha: number) {
    const o = this.glide.offset;
    return { x: this.px + (this.x - this.px) * alpha + o.x, y: this.py + (this.y - this.py) * alpha + o.y };
  }
}

/** Follows a crosshair that comes over the network, which means in uneven steps. */
export class Follower {
  private before: Point;

  constructor(private now: Point) {
    this.before = now;
  }

  /** One tick, most of the way to where it is by now. */
  step(to: Point) {
    this.before = this.now;
    this.now = between(this.now, to, 0.7);
  }

  at(alpha: number) {
    return between(this.before, this.now, alpha);
  }
}

export const between = (a: Point, b: Point, k: number): Point => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k });

/** Remembers blasts for as long as they are visible. */
export class BlastList {
  private list: { kind: BlastKind; tiles: number[]; burst?: Burst; t0: number }[] = [];

  add([, kind, tiles, , burst]: GameEvent & ['blast', ...unknown[]], tick: number) {
    this.list.push({ kind, tiles, burst, t0: tick });
  }

  visible(tick: number) {
    this.list = this.list.filter((b) => tick - b.t0 < BLAST_TICKS);
    return this.list
      .filter((b) => b.t0 <= tick)
      .map(({ kind, tiles, burst, t0 }) => ({ kind, tiles, burst, age: (tick - t0) / BLAST_TICKS }));
  }
}
