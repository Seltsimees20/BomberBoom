// The little films in the tutorial. Nothing in them is drawn by hand: it is the real game on a small board, with
// players who press the buttons that a script tells them to. So they always show how it really works.

import { Bot } from '../game/bots';
import { BRICK_HP, DEFAULT_ORDER, LOADOUT_SIZE, TPS, WEAPON, WEAPONS, pickupOf, type WeaponId } from '../game/constants';
import { createWorld } from '../game/engine';
import type { Area } from '../game/maps';
import type { Rules } from '../game/modes';
import { AMMO, BLOCK, COUNTER, GEAR_SLOT, MAIN_SLOT, RIFLE, TERRORISTS, bareOutfit, type Outfit } from '../game/plant';
import {
  BTN_FIRE, BTN_FREE, BTN_SECOND, BTN_TAKE, DX, DY, FLOOR, WALL, brick, btnLook, btnTile, btnWeapon, columnOf, packOrders, rowOf, tileAt, type Dir, type GameEvent, type Orders, type Player, type Point, type World,
} from '../game/types';
import { HostSession, type Mind } from './host';
import type { EventSink } from './session';
import type { View } from './sight';

/** What there is to press at that moment, for the name of the key in front of the text. */
export type Cue = 'walk' | 'aim' | 'fire' | 'second' | 'take' | 'use';
export interface Caption {
  text: string;
  cue: Cue | null;
}

/** What somebody in a film can see and do. */
interface Stage {
  w: World;
  me: Player;
  /** Pressed in every tick, besides what the script says: where they look, or where their crosshair is. */
  hold: number;
  say(text: string, cue?: Cue): void;
}

/** One number for every tick: the buttons they press. */
type Script = (stage: Stage) => Generator<number, void, void>;

interface Actor {
  name: string;
  team?: number;
  /** What they carry, and how much of it. The first one is in their hand. */
  has?: Partial<Record<WeaponId, number>>;
  flame?: number;
  script?: Script;
  /** Instead of a script: a bot of this level plays. */
  bot?: number;
  /** Bomb plant mode: what they bring along. */
  outfit?: Outfit;
}

export interface Scene {
  /** '#' is a wall, '+' a block, and the numbers are the players, counting from 1. */
  rows: string[];
  cast: Actor[];
  teams?: number;
  isWipeout?: boolean;
  /** What it says from the beginning. */
  caption?: string;
  /** What comes out of the blocks. Nothing, if it does not say so. */
  drops?: (WeaponId | 'flame')[];
  /** What lies on the floor. */
  items?: { x: number; y: number; kind: WeaponId }[];
  /** King of the hill: where that is, how many seconds a team has to be there, and after how many somebody is back. */
  hill?: { area: Area; goal: number; back: number };
  /** Bomb plant mode, on this part of a big map. */
  plant?: { map: number; left: number; top: number };
}

// --- What the scripts are made of ------------------------------------------------

function* wait(seconds: number) {
  for (let n = Math.round(seconds * TPS); n > 0; n--) yield 0;
}

/** So many tiles. Gives up when there is something in the way. `first` is pressed too, at the beginning. */
function* walk({ me }: Stage, dir: Dir, tiles: number, first = 0) {
  const [x, y] = [me.tx + DX[dir] * tiles, me.ty + DY[dir] * tiles];
  for (let n = 0; me.alive && (me.tx !== x || me.ty !== y) && n < 4 * TPS; n++) yield n === 0 ? dir | first : dir;
  while (me.alive && me.moving) yield 0;
}

const slotOf = ({ me }: Stage, weapon: WeaponId) => btnWeapon(me.loadout.indexOf(WEAPON[weapon]));

/** Takes a weapon in their hand. */
function* take(stage: Stage, weapon: WeaponId) {
  yield slotOf(stage, weapon);
  yield* wait(0.3);
}

function* fire(seconds = 0.4) {
  yield BTN_FIRE;
  yield* wait(seconds);
}

/** The crosshair of a weapon that can go anywhere: on this tile. */
const point = (stage: Stage, x: number, y: number) => {
  stage.hold = btnTile(tileAt(stage.w, x, y));
};

/** Moves it from one tile to another. */
function* aim(stage: Stage, from: Point, to: Point, seconds: number) {
  const ticks = Math.round(seconds * TPS);
  for (let n = 0; n <= ticks; n++) {
    point(stage, from.x + ((to.x - from.x) * n) / ticks, from.y + ((to.y - from.y) * n) / ticks);
    yield 0;
  }
  yield* wait(0.3);
}

const order = (me: Point, look: Point, more: Partial<Orders> = {}) =>
  packOrders({
    move: null, fire: false, second: false, use: false, pace: false, change: 0,
    aim: Math.atan2(look.y - me.y, look.x - me.x),
    reach: Math.hypot(look.x - me.x, look.y - me.y),
    ...more,
  });

/** Bomb plant mode: stays there and looks somewhere. */
function* stay({ me }: Stage, seconds: number, look: Point, more?: Partial<Orders>) {
  for (let n = Math.round(seconds * TPS); me.alive && n > 0; n--) yield order(me, look, more);
}

/** Just stands there. */
const nothing: Script = function* () {};

/** Bomb plant mode: walks to a point in a straight line, and looks somewhere meanwhile. */
function* stroll({ me }: Stage, to: Point, look: Point) {
  for (let n = 0; me.alive && Math.hypot(to.x - me.x, to.y - me.y) > 0.12 && n < 6 * TPS; n++) {
    yield order(me, look, { move: Math.atan2(to.y - me.y, to.x - me.x) });
  }
}

// --- The films ---------------------------------------------------------------------

/** Two long corridors, and pillars in between. */
const PILLARS = ['#############', '#           #', '# # # # # # #', '#           #', '#############'];
/** Puts something into one of the rows. */
const draw = (rows: string[], ...marks: [x: number, y: number, mark: string][]) =>
  marks.reduce((all, [x, y, mark]) => all.with(y, all[y].slice(0, x) + mark + all[y].slice(x + mark.length)), rows);
const WIDE = ['#################', ...Array.from({ length: 9 }, () => '#               #'), '#################'];

const bomb: Scene = {
  rows: draw(PILLARS, [1, 1, '1   ++'], [5, 3, '++'], [9, 3, '+']),
  cast: [
    {
      name: 'You',
      has: { bomb: 1 },
      flame: 2,
      *script(s) {
        s.say('Walk up to a block', 'walk');
        yield* wait(0.6);
        yield* walk(s, 4, 3);
        yield* wait(0.5);
        s.say('Put down a bomb', 'fire');
        yield* fire(0.7);
        s.say('Get out of the way. The fire goes in all four directions');
        yield* walk(s, 3, 3);
        yield* walk(s, 2, 2);
        yield* wait(1.9);
        s.say('Blocks break, and most of them drop something');
        yield* wait(1.1);
        s.say('Walk over it to pick it up', 'walk');
        yield* walk(s, 1, 2);
        yield* walk(s, 4, 4);
        yield* wait(1);
        s.say('Now your bombs reach one tile further');
        yield* fire(0.3);
        yield* walk(s, 3, 4);
        yield* walk(s, 2, 2);
        yield* wait(2.6);
      },
    },
  ],
  drops: ['flame'],
};

const chain: Scene = {
  rows: draw(PILLARS, [1, 3, '1']),
  cast: [
    {
      name: 'You',
      has: { bomb: 3 },
      flame: 3,
      *script(s) {
        s.say('Three bombs, one after the other', 'fire');
        yield* wait(0.5);
        yield* walk(s, 4, 9);
        for (const _ of [1, 2, 3]) {
          yield* fire(0.15);
          yield* walk(s, 3, 3);
        }
        s.say('The first one sets off all the others that it reaches');
        yield* walk(s, 1, 2);
        yield* wait(3);
      },
    },
  ],
};

const hit: Scene = {
  rows: draw(PILLARS, [1, 3, '1'], [11, 1, '2']),
  cast: [
    {
      name: 'You',
      has: { gun: 10, bomb: 1 },
      *script(s) {
        s.say('Look at somebody', 'aim');
        yield* wait(0.5);
        s.hold = btnLook(4);
        yield* wait(1.4);
        s.say('Fire', 'fire');
        yield* fire(1);
        s.say('One hit is enough. Whoever is out drops everything they had');
        yield* walk(s, 4, 9);
        yield* wait(2.6);
      },
    },
    {
      name: 'Enemy',
      has: { bomb: 1, rocket: 2, carpet: 1, teleport: 1 },
      *script(s) {
        yield* wait(0.9);
        yield* walk(s, 2, 2);
        yield* walk(s, 3, 1);
      },
    },
  ],
};

const swap: Scene = {
  rows: draw(PILLARS, [1, 3, '1']),
  cast: [
    {
      name: 'You',
      has: { bomb: 1, gun: 10, satchel: 2, teleport: 1, carpet: 1, blocklayer: 1 },
      *script(s) {
        s.hold = btnLook(4);
        s.say('Of what you carry you pick up everything', 'walk');
        yield* wait(0.5);
        yield* walk(s, 4, 4);
        yield* wait(1.1);
        s.say('For anything else you need a free slot');
        yield* take(s, 'blocklayer');
        yield* walk(s, 4, 4);
        yield* wait(1.4);
        s.say('Or swap it for the weapon in your hand', 'take');
        yield* wait(0.7);
        yield BTN_TAKE;
        yield* wait(1.2);
        yield* walk(s, 4, 2);
        yield* wait(1.2);
      },
    },
  ],
  items: [{ x: 5, y: 3, kind: 'gun' }, { x: 9, y: 3, kind: 'rocket' }],
};

const move: Scene = {
  rows: ['#############', '#      +    #', '#      +    #', '#1     +    #', '#      +    #', '#      +    #', '#############'],
  cast: [
    {
      name: 'You',
      has: { gun: 10, bomb: 1 },
      *script(s) {
        s.say('Move', 'walk');
        yield* wait(0.5);
        yield* walk(s, 4, 3);
        yield* walk(s, 1, 2);
        yield* walk(s, 2, 4);
        yield* walk(s, 1, 2);
        yield* wait(0.5);
        s.say('Look around', 'aim');
        for (const dir of [1, 3, 2, 4] as Dir[]) {
          s.hold = btnLook(dir);
          yield* wait(0.45);
        }
        s.say('You can walk one way and shoot another', 'fire');
        for (const [dir, tiles] of [[1, 2], [2, 4], [1, 4], [2, 2]] as [Dir, number][]) {
          for (let n = 0; n < tiles; n++) yield* walk(s, dir, 1, BTN_FIRE);
        }
        yield* wait(1.5);
      },
    },
  ],
};

const gun: Scene = {
  rows: draw(WIDE, [1, 4, '1'], [11, 4, '2'], [14, 6, '+'], [9, 6, '++']),
  cast: [
    {
      name: 'You',
      has: { gun: 10, bomb: 1 },
      *script(s) {
        s.hold = btnLook(4);
        s.say('Bullets fly straight ahead. Five of them break a block', 'fire');
        yield* wait(1.4);
        yield* walk(s, 2, 2);
        for (const _ of [1, 2, 3, 4, 5]) yield* fire(0.25);
        yield* walk(s, 1, 2);
        s.say('Shoot at a bomb, and it goes off at once', 'fire');
        yield* wait(0.3);
        yield* fire(2.6);
      },
    },
    {
      name: 'Enemy',
      has: { bomb: 2 },
      flame: 2,
      *script(s) {
        yield* wait(3.05);
        yield* fire(0.1);
        yield* walk(s, 1, 1);
      },
    },
  ],
};

const rocket: Scene = {
  rows: draw(WIDE, [1, 5, '1'], [10, 2, '+++++'], [11, 3, '2'], [13, 3, '++'], [13, 4, '++'], [13, 5, '++'], [10, 6, '+++++'], [10, 7, '+++++'], [10, 8, '+++++']),
  cast: [
    {
      name: 'You',
      has: { rocket: 2, gun: 10 },
      *script(s) {
        s.hold = btnLook(4);
        s.say('It blows a 7 x 7 hole where it hits something', 'fire');
        yield* wait(1.4);
        yield* fire(2.6);
      },
    },
    { name: 'Enemy', has: { bomb: 1 } },
  ],
};

const blockbuster: Scene = {
  rows: draw(WIDE, [1, 5, '1'], ...[2, 3, 4, 5, 6, 7, 8].map((y): [number, number, string] => [4, y, y % 2 ? '++++++++++' : '++#+++#++#'])),
  cast: [
    {
      name: 'You',
      has: { blockbuster: 5 },
      *script(s) {
        s.hold = btnLook(4);
        s.say('It flies through everything, and breaks every block on its way', 'fire');
        yield* wait(1.3);
        yield* fire(1.9);
        yield* walk(s, 2, 2);
        yield* fire(2.4);
      },
    },
  ],
};

const blocklayer: Scene = {
  rows: draw(WIDE, [2, 5, '1'], [2, 1, '2']),
  cast: [
    {
      name: 'You',
      has: { blocklayer: 2 },
      *script(s) {
        s.hold = btnLook(4);
        s.say('It leaves a row of blocks behind it', 'fire');
        yield* wait(1.3);
        yield* fire(0.2);
        yield* walk(s, 2, 2);
        yield* wait(3.2);
      },
    },
    {
      name: 'Enemy',
      has: { gun: 10 },
      *script(s) {
        yield* wait(0.9);
        s.hold = btnLook(2);
        yield* walk(s, 4, 3);
        yield* walk(s, 2, 1);
        yield* wait(0.8);
        for (const _ of [1, 2, 3]) yield* fire(0.35);
      },
    },
  ],
};

const carpet: Scene = {
  rows: draw(WIDE, [2, 5, '1'], ...[3, 4, 6, 7].map((y): [number, number, string] => [4, y, '+++++++++++'])),
  cast: [
    {
      name: 'You',
      has: { carpet: 1 },
      flame: 2,
      *script(s) {
        s.hold = btnLook(4);
        s.say('It leaves a row of bombs behind it', 'fire');
        yield* wait(1.3);
        yield* fire(0.3);
        s.say('They all go off together. Get away');
        yield* walk(s, 1, 3);
        yield* wait(3.8);
      },
    },
  ],
};

const airstrike: Scene = {
  rows: draw(WIDE, [2, 8, '1'], [7, 1, '#'], [7, 2, '#'], [7, 3, '#'], [7, 4, '#'], [7, 5, '#########'], [11, 3, '2']),
  cast: [
    {
      name: 'You',
      has: { airstrike: 1 },
      *script(s) {
        s.say('Aim it anywhere', 'aim');
        point(s, 4, 8);
        yield* wait(0.5);
        yield* aim(s, { x: 4, y: 8 }, { x: 11, y: 4 }, 1.2);
        s.say('It clears 5 x 5 tiles, even walls', 'fire');
        yield* wait(0.4);
        yield* fire(0.1);
        s.hold = 0;
        yield* wait(2.6);
      },
    },
    { name: 'Enemy', has: { bomb: 1 } },
  ],
};

const fortify: Scene = {
  rows: draw(WIDE, [8, 5, '1'], [1, 1, '2']),
  cast: [
    {
      name: 'You',
      has: { fortify: 1 },
      *script(s) {
        s.say('Aim it anywhere, also at yourself', 'aim');
        point(s, 13, 5);
        yield* wait(0.5);
        yield* aim(s, { x: 13, y: 5 }, { x: 8, y: 5 }, 1.2);
        s.say('It builds a thick ring of strong blocks', 'fire');
        yield* fire(0.1);
        s.hold = 0;
        yield* wait(3.4);
      },
    },
    {
      name: 'Enemy',
      has: { gun: 10 },
      *script(s) {
        yield* wait(3.2);
        yield* walk(s, 2, 4);
        s.hold = btnLook(4);
        for (const _ of [1, 2, 3]) yield* fire(0.3);
      },
    },
  ],
};

const teleport: Scene = {
  rows: draw(WIDE, [1, 7, '########'], [1, 8, '1'], [8, 8, '#'], [1, 9, '########']),
  cast: [
    {
      name: 'You',
      has: { bomb: 1, teleport: 1 },
      flame: 6,
      *script(s) {
        s.say('There is no way out of here');
        yield* wait(0.6);
        yield* walk(s, 4, 6);
        yield* fire(0.2);
        yield* walk(s, 3, 6);
        s.say('Aim at a free tile', 'aim');
        point(s, 4, 6);
        yield* take(s, 'teleport');
        yield* aim(s, { x: 4, y: 6 }, { x: 12, y: 3 }, 0.8);
        s.say('You are there at once', 'fire');
        yield* fire(0.1);
        s.hold = 0;
        yield* wait(2.4);
      },
    },
  ],
};

const implosion: Scene = {
  rows: draw(WIDE, [1, 5, '1'], [9, 3, '2'], [13, 6, '3']),
  cast: [
    {
      name: 'You',
      has: { implosion: 1, rocket: 1 },
      *script(s) {
        s.say('It pulls players and bombs in for 5 seconds', 'aim');
        point(s, 5, 5);
        yield* wait(0.4);
        yield* aim(s, { x: 5, y: 5 }, { x: 11, y: 5 }, 0.9);
        yield* fire(0.1);
        s.hold = 0;
        yield* wait(2.2);
        s.say('So you know where they are', 'fire');
        yield* take(s, 'rocket');
        s.hold = btnLook(4);
        yield* wait(0.5);
        yield* fire(2.4);
      },
    },
    { name: 'Enemy', has: { bomb: 1 } },
    { name: 'Enemy', has: { bomb: 1 } },
  ],
};

const kamikaze: Scene = {
  rows: draw(WIDE, [2, 5, '1'], [2, 1, '2'], [13, 5, '3'], [5, 3, '+++'], [8, 7, '+++']),
  cast: [
    {
      name: 'You',
      has: { kamikaze: 1 },
      *script(s) {
        s.say('It blows you up, and all four directions with you', 'fire');
        yield* wait(1.8);
        yield* fire(0.6);
        s.say('Did it get everybody else? Then you win');
        yield* wait(2.4);
      },
    },
    { name: 'Enemy', has: { bomb: 1 } },
    { name: 'Enemy', has: { bomb: 1 } },
  ],
};

const satchel: Scene = {
  rows: draw(WIDE, [6, 5, '1'], [14, 5, '2'], [5, 3, '++++'], [5, 7, '++++']),
  cast: [
    {
      name: 'You',
      has: { satchel: 1 },
      *script(s) {
        s.say('Put it down. The others can hardly see it', 'fire');
        yield* wait(0.6);
        yield* fire(0.4);
        yield* walk(s, 3, 4);
        yield* wait(1.6);
        s.say('Set it off when somebody is close to it', 'second');
        yield* wait(0.7);
        yield BTN_SECOND;
        yield* wait(2.2);
      },
    },
    {
      name: 'Enemy',
      has: { bomb: 1 },
      *script(s) {
        yield* wait(1.9);
        yield* walk(s, 3, 7);
      },
    },
  ],
};

const flashbang: Scene = {
  rows: draw(WIDE, [2, 8, '1'], [1, 5, '########'], [8, 6, '#'], [4, 2, '2'], [13, 3, '3']),
  cast: [
    {
      name: 'You',
      has: { flashbang: 1 },
      *script(s) {
        s.say('Throw it where they are', 'aim');
        point(s, 4, 8);
        yield* wait(0.4);
        yield* aim(s, { x: 4, y: 8 }, { x: 8, y: 3 }, 0.9);
        yield* fire(0.1);
        s.hold = 0;
        s.say('It goes off half a second after it lands');
        yield* wait(1.1);
        s.say('Everybody who can see it is blind for a few seconds');
        yield* wait(3);
      },
    },
    { name: 'Enemy', has: { bomb: 1 } },
    { name: 'Enemy', has: { bomb: 1 } },
  ],
};

/** Bots who play against each other. */
const last: Scene = {
  caption: 'Everybody against everybody. The last one alive wins the round',
  rows: [
    '#################',
    '#1 ++  ++++  ++2#',
    '# #+#+# + #+#+# #',
    '#++  +++ +++  ++#',
    '#+#+# #+ +# #+#+#',
    '# +++   +   +++ #',
    '#+#+# #+ +# #+#+#',
    '#++  +++ +++  ++#',
    '# #+#+# + #+#+# #',
    '#3++  ++++  ++ 4#',
    '#################',
  ],
  cast: [1, 2, 1, 2].map((bot, i) => ({ name: ['Blue', 'Red', 'Green', 'Orange'][i], bot, has: { bomb: 2, gun: 10, rocket: 1, satchel: 1 }, flame: 2 })),
  drops: ['bomb', 'gun', 'rocket', 'satchel', 'flame'],
};

const wipeout: Scene = {
  rows: draw(WIDE, [2, 3, '1'], [2, 7, '2'], [14, 1, '3'], [14, 7, '4'], [6, 4, '#'], [6, 5, '#'], [6, 6, '#'], [10, 4, '#'], [10, 5, '#'], [10, 6, '#']),
  teams: 2,
  isWipeout: true,
  caption: 'Two teams of two',
  cast: [
    {
      name: 'You',
      team: 0,
      has: { gun: 10, bomb: 1 },
      *script(s) {
        const [, friend, first, second] = s.w.players;
        s.hold = btnLook(4);
        while (s.me.alive) yield 0;
        s.say('You are out. But somebody from your team is still there');
        yield* wait(2.4);
        s.say('So you come back. In a team of two that takes 5 seconds');
        while (!s.me.alive) yield 0;
        s.say('At first nothing can hurt you for 2 seconds');
        yield* take(s, 'gun');
        yield* wait(2.1);
        s.say('Get everybody in the other team, before the first one is back', 'fire');
        while (first.alive) yield* fire(0.3);
        while (friend.alive && second.alive) yield 0;
        s.say('All of them are out at once, so nobody comes back. You win');
        yield* wait(3);
      },
    },
    {
      name: 'Friend',
      team: 0,
      has: { gun: 10, bomb: 1 },
      *script(s) {
        const [, , first, second] = s.w.players;
        s.hold = btnLook(4);
        yield* wait(0.6);
        yield* walk(s, 4, 2);
        while (first.alive) yield 0;
        yield* wait(0.9);
        yield* walk(s, 2, 1);
        while (second.alive) yield* fire(0.3);
      },
    },
    {
      name: 'Red 1',
      team: 1,
      has: { gun: 10, bomb: 1 },
      *script(s) {
        s.hold = btnLook(3);
        yield* wait(1.4);
        yield* walk(s, 2, 2);
        yield* wait(0.3);
        yield* fire(0.6);
        yield* walk(s, 1, 2);
        yield* wait(6);
        yield* walk(s, 2, 2);
      },
    },
    {
      name: 'Red 2',
      team: 1,
      has: { gun: 10, bomb: 1 },
      *script(s) {
        yield* wait(2);
        yield* walk(s, 3, 1);
        yield* wait(2);
        yield* walk(s, 2, 1);
      },
    },
  ],
};

const hill: Scene = {
  rows: draw(WIDE, [1, 5, '1'], [15, 5, '2'], [1, 8, '3'], [3, 2, '++'], [12, 2, '++'], [3, 8, '++'], [12, 8, '++'], [8, 2, '#'], [8, 8, '#']),
  teams: 2,
  hill: { area: { left: 6, top: 4, right: 10, bottom: 6 }, goal: 8, back: 3 },
  caption: 'The first team with 8 seconds on the hill wins',
  cast: [
    {
      name: 'You',
      team: 0,
      has: { gun: 10, bomb: 1 },
      *script(s) {
        const [, rival, friend] = s.w.players;
        s.hold = btnLook(4);
        yield* wait(1.4);
        s.say('Get on the hill', 'walk');
        yield* walk(s, 4, 6);
        s.say('Your timer runs for as long as you are there');
        while (rival.x > 10.4) yield 0;
        s.say('Somebody from the other team is there too. Now no timer runs');
        while (s.me.alive) yield 0;
        s.say('You are out. Now their timer runs, but yours keeps what it has');
        while (!s.me.alive) yield 0;
        s.say('You are back where you have started');
        yield* wait(0.4);
        while (rival.alive) yield 0;
        s.say('Any of you will do. Now it is your timer again');
        yield* walk(s, 4, 6);
        while (friend.alive && s.w.winner === null) yield 0;
        s.say('That is it. You win');
        yield* wait(2);
      },
    },
    {
      name: 'Red',
      team: 1,
      has: { gun: 10, bomb: 1 },
      *script(s) {
        const [you] = s.w.players;
        s.hold = btnLook(3);
        yield* wait(4.6);
        yield* walk(s, 3, 5);
        yield* wait(1.4);
        yield* take(s, 'gun');
        while (you.alive) yield* fire(0.4);
        yield* wait(9);
      },
    },
    {
      name: 'Friend',
      team: 0,
      has: { gun: 10, bomb: 1 },
      *script(s) {
        const [you, rival] = s.w.players;
        yield* wait(4);
        while (you.alive) yield 0;
        yield* wait(1.8);
        yield* walk(s, 1, 2);
        yield* walk(s, 4, 4);
        s.hold = btnLook(1);
        yield* take(s, 'gun');
        s.hold = btnLook(4);
        yield* wait(0.2);
        yield* walk(s, 1, 1);
        while (rival.alive) yield* fire(0.4);
        yield* walk(s, 4, 2);
      },
    },
  ],
};

/** Bombsite B of the first big map. */
const SITE = { map: 0, left: 24, top: 4 };
const spot = (x: number, y: number): Point => ({ x: SITE.left + x, y: SITE.top + y });
const EMPTY_SITE = Array.from({ length: 9 }, () => ' '.repeat(17));
/** The film does not wait for 40 seconds. */
const hurry = ({ w }: Stage, seconds: number) => {
  if (w.plant?.end) w.plant.end = w.tick + seconds * TPS;
};

const planting: Scene = {
  rows: draw(EMPTY_SITE, [1, 8, '1']),
  plant: SITE,
  cast: [
    {
      name: 'You',
      team: TERRORISTS,
      outfit: { ...bareOutfit(800), gun: RIFLE },
      *script(s) {
        const [home, site, away] = [spot(16, 3), spot(6, 5), spot(-8, 8)];
        s.say('You have the C4. Take it to bombsite A or B', 'walk');
        yield* stay(s, 0.6, home);
        yield* stroll(s, site, home);
        s.say('Hold the key for 3 seconds to plant it', 'use');
        yield* stay(s, 3.2, home, { use: true });
        hurry(s, 5);
        s.say('It goes off 40 seconds later. Guard it, but not from too close');
        yield* stroll(s, spot(2, 8), home);
        yield* stroll(s, away, home);
        while (s.w.winner === null) yield order(s.me, home);
        s.say('The terrorists win the round');
        yield* stay(s, 2.6, site);
      },
    },
    {
      name: 'Enemy',
      team: COUNTER,
      outfit: bareOutfit(800),
      *script(s) {
        yield* stay(s, 1, spot(0, 3));
      },
    },
  ],
};

const defusing: Scene = {
  rows: draw(EMPTY_SITE, [16, 3, '1'], [5, 5, '2']),
  plant: SITE,
  cast: [
    {
      name: 'You',
      team: COUNTER,
      outfit: { ...bareOutfit(800), gun: RIFLE, kit: true },
      *script(s) {
        const [site, enemy] = [spot(5, 5), s.w.players[1]];
        s.say('It has been planted. You have 40 seconds', 'walk');
        yield* stay(s, 3.4, site);
        yield* stroll(s, spot(12, 3), enemy);
        s.say('You can aim in every direction here', 'fire');
        yield* stay(s, 0.6, enemy);
        while (enemy.alive) yield order(s.me, enemy, { fire: true });
        yield* stroll(s, spot(6, 5), site);
        s.say('Hold the key to defuse it: 10 seconds, or 5 with a kit', 'use');
        while (s.w.winner === null) yield order(s.me, site, { use: true });
        s.say('Defused. The counter-terrorists win the round');
        yield* stay(s, 2.4, site);
      },
    },
    {
      name: 'Enemy',
      team: TERRORISTS,
      outfit: bareOutfit(800),
      *script(s) {
        const look = spot(2, 3);
        yield* stay(s, 3.2, look, { use: true });
        yield* stroll(s, spot(2, 3), look);
        yield* stay(s, 30, look);
      },
    },
  ],
};

const blocks: Scene = {
  rows: draw(EMPTY_SITE, [5, 3, '1'], [15, 3, '2']),
  plant: SITE,
  cast: [
    {
      name: 'You',
      team: COUNTER,
      outfit: { ...bareOutfit(800), gun: RIFLE, extra: { [BLOCK]: 8 } },
      *script(s) {
        const { w, me } = s;
        const enemy = w.players[1];
        s.say('Blocks stop bullets. They are in slot 5, like satchels');
        yield* stay(s, 0.9, enemy);
        yield order(me, enemy, { change: GEAR_SLOT + 3 });
        yield* stay(s, 0.9, enemy);
        s.say('Fire puts one down right where you stand', 'fire');
        yield order(me, enemy, { fire: true });
        yield* stay(s, 1, enemy);
        s.say('It is solid as soon as you step out of it', 'walk');
        yield* stroll(s, spot(3.5, 3), enemy);
        yield* stay(s, 2.6, enemy);
        s.say('In some of the other blocks there is ammo', 'fire');
        yield order(me, enemy, { change: MAIN_SLOT + 3 });
        yield* stroll(s, spot(5.4, 5), spot(9, 5));
        // One after the other, until there is something in it.
        for (const x of [8, 9, 10]) {
          const at = tileAt(w, spot(x, 5).x, spot(x, 5).y);
          while (w.tiles[at] !== FLOOR) yield order(me, spot(x, 5), { fire: true });
          yield* stay(s, 0.2, spot(x, 5));
          if (w.items.some(({ kind }) => kind === AMMO)) break;
        }
        s.say('Walk over it. It is for your big gun, or for your pistol', 'walk');
        yield* stay(s, 0.8, spot(9, 5));
        const [box] = w.items;
        if (box) yield* stroll(s, { x: columnOf(w, box.i), y: rowOf(w, box.i) }, spot(16, 5));
        yield* stay(s, 1.6, spot(16, 5));
      },
    },
    {
      name: 'Enemy',
      team: TERRORISTS,
      outfit: bareOutfit(800),
      *script(s) {
        const you = s.w.players[0];
        yield* stay(s, 4.4, you);
        for (let n = 0; n < 4; n++) {
          yield order(s.me, you, { fire: true });
          yield* stay(s, 0.35, you);
        }
        yield* stroll(s, spot(24, 3), spot(30, 3));
      },
    },
  ],
};

export const SCENES = {
  bomb, chain, hit, swap, move, last, wipeout, hill, planting, defusing, blocks,
  gun, rocket, blockbuster, blocklayer, carpet, airstrike, fortify, teleport, implosion, kamikaze, satchel, flashbang,
};
export type SceneName = keyof typeof SCENES;

// --- How they run --------------------------------------------------------------------

/** Everybody walks a bit slower than usual, so that it is easier to follow. */
const SPEED = 0.6;
/** Bots leave everybody alone at the beginning of a round, see Level.patience. Not here. */
const LATE = 20 * TPS;
/** And their films end after so many seconds at the latest. */
const LONGEST = 45;
/** From the end of a film until it starts again, in seconds. */
const REST = 1;

const carried = (has: Partial<Record<WeaponId, number>>) => (Object.keys(has) as WeaponId[]).map((id) => WEAPON[id]);

/** One showing of a film. */
export class Film {
  readonly session: HostSession;
  caption: Caption;
  /** Which part of the board there is to see, and how high that is. */
  readonly view: View;
  readonly height: number;
  /** Null: wherever they start in the game. Nobody sees them there. */
  private starts: (Point | null)[];
  private hasBots: boolean;
  /** How many scripts are still running. */
  private running = 0;
  private over = Infinity;

  constructor(
    scene: Scene,
    private onEvent: EventSink = () => {},
    seed = 7,
  ) {
    const { rows, cast, teams = 0, isWipeout = false, drops = [], items = [], hill, plant } = scene;
    this.caption = { text: scene.caption ?? '', cue: null };
    this.height = rows.length;
    this.view = { x: plant?.left ?? 0, y: plant?.top ?? 0, width: rows[0].length };
    this.starts = cast.map((_, slot) => {
      const mark = String(slot + 1);
      const y = rows.findIndex((row) => row.includes(mark));
      return y < 0 ? null : { x: this.view.x + rows[y].indexOf(mark), y: this.view.y + y };
    });

    this.hasBots = cast.some(({ bot }) => bot !== undefined);

    const { has = {}, flame = 1 } = cast[0];
    const share = (item: string) => (drops.some((drop) => drop === item) ? 1 : 0);
    const rules: Rules = {
      start: [...WEAPONS.map(({ id }) => has[id] ?? 0), flame],
      drops: drops.length > 0 ? 100 : 0,
      weights: [...WEAPONS.map(({ id }) => share(id)), share('flame')],
      speed: SPEED,
      pace: 1,
    };
    const seats = cast.map((actor) => ({ name: actor.name, team: actor.team, freeLook: true, order: [...new Set([...carried(actor.has ?? {}), ...DEFAULT_ORDER])] }));
    const outfits = plant && cast.map(({ outfit }) => outfit ?? bareOutfit(0));
    const w = createWorld(plant?.map ?? 0, rules, seats, seed, { teams: plant ? 2 : teams, isWipeout, online: true, outfits });
    if (!plant) {
      w.width = this.view.width;
      w.height = this.height;
      w.tiles = Uint8Array.from(rows.join(''), (mark) => (mark === '#' ? WALL : mark === '+' ? brick(BRICK_HP) : FLOOR));
      if (hill) w.hill = { area: hill.area, goal: hill.goal * TPS, back: hill.back * TPS, there: [], held: [0, 0] };
      w.items = items.map(({ x, y, kind }) => ({ id: w.nextId++, i: tileAt(w, x, y), kind: WEAPON[kind], n: pickupOf(WEAPON[kind]) }));
      if (this.hasBots) w.tick = LATE;
    }
    for (const p of w.players) {
      this.placeAtStart(p);
      if (!plant) this.equip(p, cast[p.slot]);
    }

    const bots = cast.map(({ script = nothing, bot }, slot): Mind => (bot === undefined ? this.direct(w, slot, script) : new Bot(slot, bot, seed)));
    this.session = new HostSession({
      round: 0, map: w.map, rules, seats, seed, world: w, bots,
      mine: cast[0].bot === undefined ? [0] : [],
      keys: () => 0,
      onEvent: (e) => this.watch(e),
      onEnd: () => {},
    });
  }

  private placeAtStart(p: Player) {
    const at = this.starts[p.slot];
    if (at) Object.assign(p, { ...at, tx: at.x, ty: at.y, moving: false });
  }

  private equip(p: Player, { has = {}, flame = 1 }: Actor) {
    p.chosen = carried(has);
    p.loadout = Array.from({ length: LOADOUT_SIZE }, (_, i) => p.chosen[i] ?? null);
    p.ammo = WEAPONS.map(({ id }) => has[id] ?? 0);
    p.weapon = p.chosen[0] ?? WEAPON.bomb;
    p.flame = flame;
    p.broken = 5; // or the airstrike would be locked
  }

  private direct(w: World, slot: number, script: Script): Mind {
    const say = (text: string, cue?: Cue) => {
      this.caption = { text, cue: cue ?? null };
    };
    const stage: Stage = { w, me: w.players[slot], hold: 0, say };
    const run = script(stage);
    // Always one step ahead, so that there is something to read from the very beginning.
    let next = run.next();
    if (!next.done) this.running++;
    return {
      slot,
      think: () => {
        const btn = next.done ? 0 : next.value;
        const held = stage.hold;
        if (!next.done) {
          next = run.next();
          if (next.done) this.running--;
        }
        return w.plant ? btn : btn | held | BTN_FREE;
      },
    };
  }

  private watch(e: GameEvent) {
    // The starts of a team are somewhere on a big board. Here everybody has their own.
    if (e[0] === 'spawn') {
      const p = this.session.world.players[e[1]];
      this.placeAtStart(p);
      e = ['spawn', p.slot, p.x, p.y];
    }
    this.onEvent(e);
  }

  /** Runs up to this moment, in milliseconds. */
  advance(now: number) {
    this.session.advance(now);
    const { tick, winner } = this.session.world;
    const isDone = this.running === 0 && (!this.hasBots || winner !== null || tick > LATE + LONGEST * TPS);
    if (isDone) this.over = Math.min(this.over, tick + REST * TPS);
  }

  /** Whether that was all, and it can start again. */
  get isOver() {
    return this.session.world.tick >= this.over;
  }
}
