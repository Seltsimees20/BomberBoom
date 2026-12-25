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
export const TURN_DELAY = ms(100); // several players at one keyboard turn first, then step
export const RESPAWN_TICKS = ms(1500); // practice mode only
/** Buy time: what you change in the buy menu this long after the start still counts for this round. */
export const BUY_TICKS = ms(10_000);

// --- Bombs ---------------------------------------------------------------
export const BOMB_FUSE = ms(3000);
export const BLAST_TICKS = ms(500);

/** What sets off other bombs. A bomb caught in a blast goes off CHAIN_DELAY later. */
export const CHAIN_REACTION = { bomb: true, c4: true, kamikaze: true, rocket: false, airstrike: false };
export const CHAIN_DELAY = ms(80);

/** C4 waits until somebody sets it off: its owner, a shot, or any other explosion. */
export const C4_RADIUS = 2; // 5 x 5 tiles

// --- Projectiles ---------------------------------------------------------
export const BULLET_SPEED = 10;
export const ROCKET_SPEED = 8;
export const ROCKET_RADIUS = 3; // 7 x 7 tiles
export const LAYER_SPEED = 6; // carpet bomb and block layer missiles
export const LAYER_INTERVAL = ms(150);
export const HIT_DISTANCE = 0.5;
/** A rocket or carpet bomb touches players this close to it, also when they are between two tiles. */
export const TOUCH_DISTANCE = 0.6;

// --- Strikes -------------------------------------------------------------
export const AIM_REPEAT = ms(80);
export const PLANE_SPEED = 10;
export const AIRSTRIKE_RADIUS = 4; // 9 x 9 tiles
export const KAMIKAZE_RADIUS = 2; // 5 x 5 tiles, and on and on in all four directions
/** For players alone at a computer the crosshair starts this far away, where it cannot hit them. */
export const AIM_AHEAD = AIRSTRIKE_RADIUS + 1;
export const STRIKE_MISSILE_SPEED = 8; // implosion and fortification
export const STRIKE_LAUNCH_TICKS = ms(100); // from then on they can be shot down
export const FLASHBANG_SPEED = 12;
/** How long a flashbang blinds, in seconds: right next to it, and from FLASH_FAR tiles on. */
export const FLASH_TIME = { near: 4, far: 2 };
export const FLASH_FAR = 20;
export const FORT_RADIUS = 4;
export const FORT_WALL = 3;

export const VORTEX_TICKS = ms(5000);
export const VORTEX_RADIUS = 4;
export const VORTEX_PULL = 7; // slower than walking, so that people can get out
export const IMPLOSION_ARM_TICKS = ms(800); // the missile itself starts pulling after this

// --- Bricks and items ----------------------------------------------------
export const BRICK_HP = 5;
export const FORT_HP = 10;
export const EXPLOSION_DAMAGE = 10;

/** What one power-up gives you, whatever it is for. */
export const PICKUP = 1;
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
  { id: 'c4', name: 'C4', start: 2 },
  { id: 'flashbang', name: 'Flashbang', start: 2 },
] as const;

export type WeaponId = (typeof WEAPONS)[number]['id'];

/** Weapons are referred to by their index in WEAPONS everywhere in the game. */
export const WEAPON = Object.fromEntries(WEAPONS.map((w, i) => [w.id, i])) as Record<WeaponId, number>;
/** Weapons with a crosshair that can be put anywhere on the board. */
const AIMED: number[] = [WEAPON.airstrike, WEAPON.fortify, WEAPON.teleport, WEAPON.implosion, WEAPON.flashbang];
export const isAimed = (weapon: number) => AIMED.includes(weapon);
/** On a screen that everybody shares, it would blind the one who throws it as well. */
export const isOnlineOnly = (item: number) => item === WEAPON.flashbang;

/** How many different weapons a player can carry, unless the host changes it. */
export const LOADOUT_SIZE = 6;
/** More slots than this is the same as no limit. */
export const MAX_SLOTS = WEAPONS.length - 1;
/** All weapons, the best first. A loadout is as many of them as there are slots. This is the order
 *  for everybody who has not made their own. */
export const DEFAULT_ORDER: number[] = [
  WEAPON.bomb,
  WEAPON.gun,
  WEAPON.rocket,
  WEAPON.c4,
  WEAPON.airstrike,
  WEAPON.teleport,
  WEAPON.carpet,
  WEAPON.fortify,
  WEAPON.implosion,
  WEAPON.blockbuster,
  WEAPON.blocklayer,
  WEAPON.kamikaze,
  WEAPON.flashbang,
];

/** Items are numbered like the weapons (item 1 = gun ammo ...), plus one for bigger blasts. */
export const ITEM_FLAME = WEAPONS.length;
export const ITEM_WEIGHTS: [item: number, weight: number][] = [
  [WEAPON.bomb, 15],
  [ITEM_FLAME, 15],
  [WEAPON.gun, 15],
  [WEAPON.rocket, 10],
  [WEAPON.implosion, 8],
  [WEAPON.airstrike, 8],
  [WEAPON.teleport, 8],
  [WEAPON.carpet, 8],
  [WEAPON.blocklayer, 8],
  [WEAPON.fortify, 6],
  [WEAPON.blockbuster, 5],
  [WEAPON.kamikaze, 5],
  [WEAPON.c4, 8],
  [WEAPON.flashbang, 6],
];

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
