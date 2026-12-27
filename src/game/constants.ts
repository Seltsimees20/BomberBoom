// Every number that shapes the game lives here.
// The simulation runs at a fixed 60 ticks per second, so all times are stored in ticks.

export const GRID_W = 30;
export const GRID_H = 18;
export const CELLS = GRID_W * GRID_H;

export const TPS = 60;
export const DT = 1 / TPS;
const ms = (value: number) => Math.round((value * TPS) / 1000);

export const MAX_PLAYERS = 8;
export const MAX_LOCAL = 4; // players sharing one keyboard

// --- Players -------------------------------------------------------------
export const WALK_SPEED = 8; // tiles per second
/** The host can make everybody faster or slower, and the walk button too. As times the usual speed. */
export const SPEEDS = { min: 0.1, max: 3 };
export const TURN_DELAY = ms(100); // several players at one keyboard turn first, then step
export const RESPAWN_TICKS = ms(1500); // practice mode only
/** Team wipeout: the more there are in a team, the longer it takes until somebody is back. */
export const BACK_TICKS = ms(2500); // for each of them
/** And for so long nothing can hurt them. */
export const SAFE_TICKS = ms(2000);
/** Buy time: what you change in the buy menu this long after the start still counts for this round. */
export const BUY_TICKS = ms(10_000);

// --- Bombs ---------------------------------------------------------------
export const BOMB_FUSE = ms(3000);
export const BLAST_TICKS = ms(500);

/** What sets off other bombs. A bomb caught in a blast goes off CHAIN_DELAY later. */
export const CHAIN_REACTION = { bomb: true, satchel: true, kamikaze: true, rocket: false, airstrike: false };
export const CHAIN_DELAY = ms(80);

/** A satchel waits until somebody sets it off: its owner, a shot, or any other explosion. */
export const SATCHEL_RADIUS = 2; // 5 x 5 tiles

// --- Projectiles ---------------------------------------------------------
/** Faster than a rocket, so that you can shoot down your own from behind. */
export const BULLET_SPEED = 20;
/** The gun fires twice a second. In bomb plant mode every gun has a rate of its own. */
export const GUN_PAUSE = ms(500);
/** A press that comes this much too early still counts. */
export const GUN_EARLY = ms(150);
export const ROCKET_SPEED = 14;
export const BLOCKBUSTER_SPEED = 8;
export const ROCKET_RADIUS = 3; // 7 x 7 tiles
export const LAYER_SPEED = 6; // carpet bomb and block layer missiles
export const LAYER_INTERVAL = ms(150);
export const HIT_DISTANCE = 0.5;
/** A rocket or carpet bomb touches players this close to it, also when they are between two tiles. */
export const TOUCH_DISTANCE = 0.6;

// --- The wheel -----------------------------------------------------------
// It decides what happens to somebody who lets a program click for them, see punish in engine.ts.
/** For so long it spins, and for the last part of that it stands still. Until then they cannot do anything. */
export const WHEEL_TICKS = ms(3000);
export const WHEEL_REST = ms(700);
/** The bombs of the cage go off much sooner than others. */
export const CAGE_FUSE = ms(1300);

/** What there is on the wheel, clockwise. What comes `every` so many ticks comes again and again. */
export const FATES: { id: string; name: string; about: string; ticks: number; every?: number }[] = [
  { id: 'frozen', name: 'Frozen', about: 'You cannot move.', ticks: ms(2500) },
  { id: 'cage', name: 'Bomb cage', about: 'Bombs all around you. Bye!', ticks: ms(1500) },
  { id: 'mixed', name: 'Mixed-up keys', about: 'Left is right, and up is down.', ticks: ms(8000) },
  { id: 'strike', name: 'Airstrike', about: 'Planes are after you. Keep running!', ticks: ms(5000), every: ms(1000) },
  { id: 'snail', name: 'Snail', about: 'You are very slow.', ticks: ms(8000) },
  { id: 'hiccups', name: 'Hiccups', about: 'You drop bombs, and cannot stop it.', ticks: ms(6000), every: ms(1000) },
  { id: 'jammed', name: 'Jammed', about: 'Your weapons do not work.', ticks: ms(8000) },
  { id: 'pockets', name: 'Empty pockets', about: 'Everything you had has flown away.', ticks: ms(2500) },
];
export const FATE = { frozen: 0, cage: 1, mixed: 2, strike: 3, snail: 4, hiccups: 5, jammed: 6, pockets: 7 };
/** In bomb plant mode there are no planes. */
const GRENADES = { name: 'Grenades', about: 'Somebody throws them at you. Keep running!' };
export const fateOn = (kind: number, isPlant: boolean) => (isPlant && kind === FATE.strike ? { ...FATES[kind], ...GRENADES } : FATES[kind]);
/** How fast a snail is, as times the usual speed. */
export const SNAIL_PACE = 0.25;

// --- Strikes -------------------------------------------------------------
export const PLANE_SPEED = 30; // from one side of the board to the other in a second
export const AIRSTRIKE_RADIUS = 2; // 5 x 5 tiles
export const KAMIKAZE_RADIUS = 2; // 5 x 5 tiles, and on and on in all four directions
export const STRIKE_MISSILE_SPEED = 8; // implosion and fortification
export const STRIKE_LAUNCH_TICKS = ms(100); // from then on they can be shot down
export const FLASHBANG_SPEED = 12;
/** Every grenade goes off this long after it has landed. */
export const GRENADE_FUSE = ms(500);
/** How long a flashbang blinds, in seconds: right next to it, and from FLASH_FAR tiles on. */
export const FLASH_TIME = { near: 4, far: 2 };
export const FLASH_FAR = 20;
export const FORT_RADIUS = 4;
export const FORT_WALL = 3;
/** With free look a crosshair starts this far away, where nothing can hit them or wall them in. */
export const AIM_AHEAD = FORT_RADIUS + 1;

export const VORTEX_TICKS = ms(5000);
export const VORTEX_RADIUS = 4;
export const VORTEX_PULL = 7; // slower than walking, so that people can get out
export const IMPLOSION_ARM_TICKS = ms(800); // the missile itself starts pulling after this

// --- Bricks and items ----------------------------------------------------
export const BRICK_HP = 5;
export const FORT_HP = 10;
export const EXPLOSION_DAMAGE = 10;

/** What one power-up gives you: bullets for the gun, and just one of everything else. */
export const pickupOf = (item: number) => (item === WEAPON.gun ? 25 : 1);
/** How close you have to be to pick something up, in tiles. From 0.8 on you would not even touch it. */
export const PICKUP_DISTANCE = 0.75;
/** An amount that never gets less. */
export const INFINITE = 999;

export const WEAPONS = [
  { id: 'bomb', name: 'Bomb', start: 1 },
  { id: 'gun', name: 'Gun', start: 25 },
  { id: 'rocket', name: 'Rocket', start: 2 },
  { id: 'blockbuster', name: 'Blockbuster', start: 5 },
  { id: 'blocklayer', name: 'Block layer', start: 1 },
  { id: 'carpet', name: 'Carpet bomb', start: 1 },
  { id: 'airstrike', name: 'Airstrike', start: 1 },
  { id: 'fortify', name: 'Fortification', start: 1 },
  { id: 'teleport', name: 'Teleport', start: 1 },
  { id: 'implosion', name: 'Implosion', start: 2 },
  { id: 'kamikaze', name: 'Kamikaze', start: 1 },
  { id: 'satchel', name: 'Satchel', start: 2 },
  { id: 'flashbang', name: 'Flashbang', start: 2 },
] as const;

export type WeaponId = (typeof WEAPONS)[number]['id'];

/** Weapons are referred to by their index in WEAPONS everywhere in the game. */
export const WEAPON = Object.fromEntries(WEAPONS.map((w, i) => [w.id, i])) as Record<WeaponId, number>;
/** Weapons with a crosshair that can be put anywhere on the board. */
const AIMED: number[] = [WEAPON.airstrike, WEAPON.fortify, WEAPON.teleport, WEAPON.implosion, WEAPON.flashbang];
export const isAimed = (weapon: number) => AIMED.includes(weapon);
/** How many blocks a player has to break in a round before they can use this, or find it in a block.
 *  Everybody has a count of their own. */
export const blocksBefore = (item: number) => (item === WEAPON.airstrike ? 5 : 0);
/** On a screen that everybody shares, it would blind the one who throws it as well. */
export const needsOwnScreen = (item: number) => item === WEAPON.flashbang;

/** How many different weapons a player can carry, unless the host changes it. */
export const LOADOUT_SIZE = 6;
/** More slots than this is the same as no limit. */
export const MAX_SLOTS = WEAPONS.length - 1;
/** All weapons, the best first. A loadout is as many of them as there are slots. This is the order for
 *  everybody who has not made their own. The bomb always comes first: slot 1 is only for the bomb. */
export const DEFAULT_ORDER: number[] = [
  WEAPON.bomb,
  WEAPON.gun,
  WEAPON.rocket,
  WEAPON.satchel,
  WEAPON.teleport,
  WEAPON.carpet,
  WEAPON.fortify,
  WEAPON.implosion,
  WEAPON.blockbuster,
  WEAPON.blocklayer,
  WEAPON.kamikaze,
  WEAPON.flashbang,
  WEAPON.airstrike,
];

/** Items are numbered like the weapons (item 1 = gun ammo ...), plus one for bigger blasts. */
export const ITEM_FLAME = WEAPONS.length;
/** How often each of them comes out of a block, compared with the others. The host can change that. */
const WEIGHTS: Record<WeaponId, number> = {
  bomb: 15,
  gun: 15,
  rocket: 10,
  blockbuster: 5,
  blocklayer: 8,
  carpet: 8,
  airstrike: 8,
  fortify: 6,
  teleport: 8,
  implosion: 8,
  kamikaze: 5,
  satchel: 8,
  flashbang: 6,
};
export const ITEM_WEIGHTS: number[] = [...WEAPONS.map(({ id }) => WEIGHTS[id]), 15];

export const PLAYER_COLORS = [
  '#4299e1', // blue
  '#e53e3e', // red
  '#38a169', // green
  '#ed8936', // orange
  '#b57bff', // violet
  '#f6e05e', // yellow
  '#ff7ac6', // pink
  '#4fd1c5', // teal
];
