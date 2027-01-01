// Bomb plant mode: terrorists against counter-terrorists on a big map with two bombsites. One of the
// terrorists has the C4 and has to plant it, and the others have to stop that, or to defuse it.
// Weapons cost money, which there is for every round.
//
// Everything that is different from the usual game is in here, and the engine asks for it.

import { BULLET_SPEED, FLASHBANG_SPEED, ITEM_FLAME, PICKUP_DISTANCE, ROCKET_SPEED, STRIKE_LAUNCH_TICKS, TPS, WEAPON, WEAPONS } from './constants';
import { isOpen, stepLength, strikePosition, sufferFate, type Actions, type Arena, type Floor, type Offer } from './player';
import { BIG_MAPS, Zone, zoneAt } from './sites';
import { canHurt } from './teams';
import {
  DX,
  DY,
  FLOOR,
  ShotKind,
  StrikeKind,
  WALL,
  columnOf,
  inGrid,
  readOrders,
  rowOf,
  tileAt,
  type Board,
  type Bomb,
  type Burst,
  type Charge,
  type Ending,
  type Fire,
  type GameEvent,
  type Grid,
  type GunCause,
  type Item,
  type Plant,
  type Player,
  type Point,
  type Shot,
  type Smoke,
  type Soldier,
  type Strike,
  type World,
} from './types';
import type { SfxName } from '../audio/names';

// --- The two sides ---------------------------------------------------------------

export const TERRORISTS = 0;
export const COUNTER = 1;

/** One shade for each player, so that you can tell them apart. */
export const SIDES = [
  { name: 'Terrorists', colors: ['#f59e0b', '#fcd34d', '#c2560c', '#fb923c'] },
  { name: 'Counter-terrorists', colors: ['#3b8ff3', '#93cdff', '#1d56c4', '#5fd4ee'] },
];

// --- Times -----------------------------------------------------------------------

export const PLANT_TICKS = 3 * TPS;
export const DEFUSE_TICKS = 10 * TPS;
/** With a defuse kit. */
export const KIT_TICKS = 5 * TPS;
/** Whoever plants it types in a code, one key after the other. */
const KEY_TICKS = 20;
const TOOL_TICKS = 30;
/** From planting until it goes off. */
export const C4_TICKS = 40 * TPS;
/** How long a round lasts at most, if nothing is planted. */
export const ROUND_TICKS = 115 * TPS;
/** Everybody waits and buys before it begins, and can go on buying for a moment after that. */
export const FREEZE_TICKS = 10 * TPS;
export const MARKET_TICKS = 20 * TPS;
/** From the end of a round to the next one. */
export const REST_TICKS = 6 * TPS;
export const SMOKE_TICKS = 15 * TPS;
export const FIRE_TICKS = 7 * TPS;
/** So often a fire hurts whoever stands in it, and how much. */
const BURN_TICKS = 15;
export const BURN = 10;

/** What it takes with it when it goes off, in tiles. */
const C4_RADIUS = 8;
export const FRAG_RADIUS = 2; // 5 x 5 tiles
/** Of a rocket. It is smaller than in the other games. */
export const BLAST_RADIUS = 2; // 5 x 5 tiles
export const FIRE_RADIUS = 2; // 5 x 5 tiles
export const SMOKE_RADIUS = 3; // 7 x 7 tiles
/** How far a grenade can be thrown, in tiles. */
export const THROW_RANGE = 10;
/** How close you have to be to defuse it, in tiles. */
const REACH = 1.3;

// --- Weapons ---------------------------------------------------------------------
//
// They are numbered like those of the usual game, and the new ones go on after its last item.

export const RIFLE = ITEM_FLAME + 1;
export const FRAG = RIFLE + 1;
export const SMOKE = RIFLE + 2;
export const KIT = RIFLE + 3;
export const REVOLVER = RIFLE + 4;
export const SMG = RIFLE + 5;
export const SHOTGUN = RIFLE + 6;
export const SNIPER = RIFLE + 7;
export const MACHINE_GUN = RIFLE + 8;
export const FIREBOMB = RIFLE + 9;
export const DUALS = RIFLE + 10;
export const BURST_PISTOL = RIFLE + 11;
export const AUTO_PISTOL = RIFLE + 12;
export const QUIET_SMG = RIFLE + 13;
export const AUTO_SHOTGUN = RIFLE + 14;
export const LIGHT_RIFLE = RIFLE + 15;
export const QUIET_RIFLE = RIFLE + 16;
export const SCOUT = RIFLE + 17;
export const AUTO_SNIPER = RIFLE + 18;
export const BLOCK = RIFLE + 19;
const KINDS = BLOCK + 1;
/** A box with bullets, which some of the bricks have in them. Nobody has one of these: they turn into bullets for a gun at once,
 *  see refill. */
export const AMMO = KINDS;

const NAMES: Record<number, string> = {
  [WEAPON.gun]: 'Pistol',
  [DUALS]: 'Dual pistols',
  [BURST_PISTOL]: 'Burst pistol',
  [AUTO_PISTOL]: 'Auto pistol',
  [REVOLVER]: 'Revolver',
  [SMG]: 'Submachine gun',
  [SHOTGUN]: 'Shotgun',
  [QUIET_SMG]: 'Silenced SMG',
  [AUTO_SHOTGUN]: 'Auto shotgun',
  [WEAPON.rocket]: 'Rocket launcher',
  [MACHINE_GUN]: 'Machine gun',
  [SCOUT]: 'Scout rifle',
  [LIGHT_RIFLE]: 'Light rifle',
  [RIFLE]: 'Rifle',
  [QUIET_RIFLE]: 'Silenced rifle',
  [SNIPER]: 'Sniper rifle',
  [AUTO_SNIPER]: 'Auto sniper',
  [FRAG]: 'Frag grenade',
  [SMOKE]: 'Smoke grenade',
  [FIREBOMB]: 'Fire grenade',
  [KIT]: 'Defuse kit',
  [BLOCK]: 'Block',
  [AMMO]: 'Ammo',
};
export const armName = (kind: number) => NAMES[kind] ?? WEAPONS[kind].name;

export interface Gun {
  /** It comes with so many bullets, and there are no more for it. */
  bullets: number;
  /** What one of them does to somebody. They have 100. */
  damage: number;
  /** Ticks from one shot to the next. */
  pause: number;
  /** It goes on firing for as long as the button is held. */
  isAutomatic: boolean;
  /** So many of them for each press of the button, one right after the other. The bullets it comes with are a multiple of that. */
  burst: number;
  /** How far a bullet goes astray at most, in radians. Nobody holds a gun perfectly still. */
  spread: number;
  /** So many of them come out at once, side by side. */
  pellets: number;
  /** How far they get, in tiles. */
  range: number;
  /** They do not take any time to get there. */
  isInstant: boolean;
  /** Whoever has it in their hands sees further to where they aim. */
  hasScope: boolean;
  /** There is no flash, only those close by hear it, and it does not give anybody away for long. */
  isQuiet: boolean;
  /** How fast somebody walks with it in their hands. 1 is as always. */
  pace: number;
  sound: SfxName;
  /** For the list of who got whom. */
  cause: GunCause | 'rocket';
}

const gun = (cause: Gun['cause'], sound: SfxName, bullets: number, damage: number, pause: number, more: Partial<Gun> = {}): Gun => ({
  cause, sound, bullets, damage, pause, isAutomatic: false, burst: 1, spread: 0, pellets: 1, range: Infinity, isInstant: false, hasScope: false, isQuiet: false, pace: 1, ...more,
});

export const GUNS: Record<number, Gun> = {
  [WEAPON.gun]: gun('gun', 'shootGun', 30, 25, 10),
  [DUALS]: gun('duals', 'shootDuals', 40, 20, 6, { spread: 0.05 }),
  [BURST_PISTOL]: gun('burst', 'shootBurst', 36, 25, 18, { burst: 3, spread: 0.035 }),
  [AUTO_PISTOL]: gun('autopistol', 'shootAutoPistol', 40, 20, 5, { isAutomatic: true, spread: 0.09, range: 14 }),
  [REVOLVER]: gun('revolver', 'shootRevolver', 12, 50, 24),
  [SMG]: gun('smg', 'shootSmg', 120, 20, 4, { isAutomatic: true, spread: 0.07 }),
  [SHOTGUN]: gun('shotgun', 'shootShotgun', 24, 15, 45, { pellets: 7, spread: 0.17, range: 10 }),
  [QUIET_SMG]: gun('quietsmg', 'shootQuietSmg', 90, 25, 5, { isAutomatic: true, spread: 0.045, isQuiet: true }),
  [AUTO_SHOTGUN]: gun('autoshotgun', 'shootAutoShotgun', 30, 11, 17, { isAutomatic: true, pellets: 6, spread: 0.2, range: 8 }),
  [WEAPON.rocket]: gun('rocket', 'shootRocket', 2, 100, 45),
  [MACHINE_GUN]: gun('machinegun', 'shootMachineGun', 200, 30, 5, { isAutomatic: true, spread: 0.06, pace: 0.75 }),
  [SCOUT]: gun('scout', 'shootScout', 15, 70, 48, { isInstant: true, hasScope: true }),
  [LIGHT_RIFLE]: gun('lightrifle', 'shootLightRifle', 100, 26, 6, { isAutomatic: true, spread: 0.045 }),
  [RIFLE]: gun('rifle', 'shootRifle', 90, 34, 6, { isAutomatic: true, spread: 0.03 }),
  [QUIET_RIFLE]: gun('quietrifle', 'shootQuietRifle', 60, 34, 7, { isAutomatic: true, spread: 0.015, isQuiet: true }),
  [SNIPER]: gun('sniper', 'shootSniper', 10, 100, 80, { isInstant: true, hasScope: true, pace: 0.8 }),
  [AUTO_SNIPER]: gun('autosniper', 'shootAutoSniper', 20, 60, 20, { isAutomatic: true, isInstant: true, hasScope: true, spread: 0.01, pace: 0.7 }),
};
export const isGun = (kind: number) => GUNS[kind] !== undefined;
/** The first pistol does not count. Everybody has one, and nobody has to pick one up. */
const isLoot = (kind: number | null): kind is number => kind !== null && kind !== WEAPON.gun && isGun(kind);
/** How fast somebody is with this in their hands, compared with everything else. */
export const paceWith = (weapon: number) => GUNS[weapon]?.pace ?? 1;

/** The five slots: a big gun, a pistol, the bomb, one of the grenades, and satchels or blocks. */
export const MAIN_SLOT = 0;
export const PISTOL_SLOT = 1;
export const BOMB_SLOT = 2;
export const GRENADE_SLOT = 3;
export const GEAR_SLOT = 4;
export const SLOTS = 5;
export const GRENADES = [FRAG, SMOKE, WEAPON.flashbang, FIREBOMB];
export const GEAR = [WEAPON.satchel, BLOCK];
/** Several kinds of things share these slots, and one of them is in there at a time. */
const SHARED: Record<number, number[]> = { [GRENADE_SLOT]: GRENADES, [GEAR_SLOT]: GEAR };
export const PISTOLS = [WEAPON.gun, DUALS, BURST_PISTOL, AUTO_PISTOL, REVOLVER];
const isGrenade = (kind: number) => GRENADES.includes(kind);
export function slotOf(kind: number) {
  if (PISTOLS.includes(kind)) return PISTOL_SLOT;
  if (isGun(kind)) return MAIN_SLOT;
  return isGrenade(kind) ? GRENADE_SLOT : GEAR.includes(kind) ? GEAR_SLOT : BOMB_SLOT;
}

/** How much of it you can have. A gun comes with that much. */
export const MOST: Record<number, number> = {
  ...Object.fromEntries(Object.entries(GUNS).map(([kind, { bullets }]) => [kind, bullets])),
  [WEAPON.bomb]: 1,
  [WEAPON.satchel]: 2,
  [FRAG]: 1,
  [SMOKE]: 1,
  [WEAPON.flashbang]: 2,
  [FIREBOMB]: 1,
  [KIT]: 1,
  [BLOCK]: 8,
};
/** Nobody buys only a part of it: a gun with all of its bullets, or a pack of blocks. */
export const isPack = (kind: number) => isGun(kind) || kind === BLOCK;
const BLAST_SIZE = 4;

/** So often there is a box of ammo in a brick of the map. */
export const AMMO_CHANCE = 0.5;
/** There is a third of what a gun comes with in it. */
export const refillOf = (gun: number) => GUNS[gun].burst * Math.ceil(GUNS[gun].bullets / 3 / GUNS[gun].burst);

/** Ticks from one bullet to the next while a gun lets out several for one press of the button. */
const BURST_PAUSE = 3;
/** So many bullets are only a part of a burst, and the rest of it is still to come. */
const partOf = (kind: number, bullets: number) => bullets % (GUNS[kind]?.burst ?? 1);
/** Ticks from one to the next, for everything that is not a gun. */
const PAUSE: Record<number, number> = { [WEAPON.bomb]: 8, [WEAPON.satchel]: 12, [BLOCK]: 6 };
const PAUSE_ELSE = 24;
/** Whoever takes something else into their hands does not have to wait any longer than this. */
const DRAW_TICKS = 15;
/** A press of the fire button that comes a little too early still counts, for so many ticks. */
const PATIENCE = 12;

/** Whoever stands still and holds the walk button fades away in this time. */
export const FADE_TICKS = 24;
/** After a shot, a hit, and while they plant or defuse, it takes longer than that. Only a silenced gun does not matter that much. */
const SEEN_TICKS = 75;

const STRIKES: Record<number, StrikeKind> = {
  [FRAG]: StrikeKind.Frag,
  [SMOKE]: StrikeKind.Smoke,
  [WEAPON.flashbang]: StrikeKind.Flash,
  [FIREBOMB]: StrikeKind.Fire,
};
export const isThrown = (kind: StrikeKind) => kind >= StrikeKind.Flash;

// --- What somebody has -----------------------------------------------------------

/** What a player brings into a round. */
export interface Outfit {
  money: number;
  /** The big one, if they have any. */
  gun: number | null;
  pistol: number;
  /** Of the satchels, the blocks and each grenade, by its number. */
  extra: Record<number, number>;
  kit: boolean;
}

export const bareOutfit = (money: number): Outfit => ({ money, gun: null, pistol: WEAPON.gun, extra: {}, kit: false });

/** What a survivor takes into the next round, also what was somebody else's before. The guns are full again then. */
export const outfitOf = (p: Player): Outfit => ({
  money: p.soldier!.money,
  gun: p.loadout[MAIN_SLOT] ?? null,
  pistol: p.soldier!.pistol,
  extra: Object.fromEntries([...GEAR, ...GRENADES].map((kind) => [kind, p.ammo[kind]])),
  kit: p.soldier!.kit,
});

export function dress(p: Player, { money, gun, pistol, extra, kit }: Outfit) {
  p.ammo = Array.from({ length: KINDS }, (_, kind) => extra[kind] ?? 0);
  // The first pistol stays in the pocket when they have a better one.
  for (const kind of [WEAPON.bomb, WEAPON.gun, pistol, gun ?? pistol]) p.ammo[kind] = MOST[kind];
  p.flame = BLAST_SIZE;
  p.loadout = [gun, pistol, WEAPON.bomb, null, null];
  p.weapon = bestGun(p);
  tidy(p);
  p.soldier = {
    health: 100, money, kit, wait: 0, cool: 0, wish: 0, firing: false, using: false, work: 0, isDone: false, aim: 0, reach: 0, shown: FADE_TICKS, bought: [], pistol,
  };
}

/** A big gun without bullets stays in its slot, because it is theirs and full again in the next round. But until then nobody can
 *  take it into their hands. */
const isUsedUp = ({ loadout, ammo }: Player, slot: number) => slot === MAIN_SLOT && loadout[slot] !== null && !(ammo[loadout[slot]] > 0);

const bestGun = (p: Player) => (isUsedUp(p, MAIN_SLOT) ? null : p.loadout[MAIN_SLOT]) ?? p.loadout[PISTOL_SLOT] ?? WEAPON.gun;

/** Everything else that is used up goes, and something else takes its place if there is anything. */
function tidy(p: Player) {
  const { ammo } = p;
  const [gun, ...others] = p.loadout;
  const [pistol, , grenade, gear] = others.map((kind) => (kind !== null && ammo[kind] > 0 ? kind : null));
  const next = (slot: number) => SHARED[slot].find((kind) => ammo[kind] > 0) ?? null;
  p.loadout = [gun, pistol ?? WEAPON.gun, WEAPON.bomb, grenade ?? next(GRENADE_SLOT), gear ?? next(GEAR_SLOT)];
  if (p.loadout.includes(p.weapon) && !(p.weapon === gun && isUsedUp(p, MAIN_SLOT))) return;
  p.weapon = bestGun(p);
  p.aiming = false;
}

// --- One tick of a player ----------------------------------------------------------
//
// Like stepPlayer, this runs on the host and also on the computer of every guest. Nobody walks from tile to
// tile here: they go in any direction, and slide along whatever is in their way.

/** How wide they are when they bump into something: this much to every side, in tiles. */
const RADIUS = 0.36;
/** Never further than this at once, so that nobody ever gets into a wall. */
const HOP = 0.2;
const AROUND = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

function slide(arena: Arena, p: Point, angle: number, distance: number, view: number) {
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  for (let left = distance; left > 1e-9; left -= HOP) {
    const hop = Math.min(HOP, left);
    p.x += cos * hop;
    p.y += sin * hop;
    const [gx, gy] = [Math.round(p.x), Math.round(p.y)];
    for (const [dx, dy] of AROUND) {
      if (isOpen(arena, gx + dx, gy + dy, view)) continue;
      // The point of that tile which is closest to them.
      const ox = p.x - Math.max(gx + dx - 0.5, Math.min(gx + dx + 0.5, p.x));
      const oy = p.y - Math.max(gy + dy - 0.5, Math.min(gy + dy + 0.5, p.y));
      const gap = Math.sqrt(ox * ox + oy * oy);
      if (gap >= RADIUS || gap === 0) continue;
      p.x += (ox / gap) * (RADIUS - gap);
      p.y += (oy / gap) * (RADIUS - gap);
    }
  }
}

export type Job = 'plant' | 'defuse';

/** What the interact button does here if it is held. */
export function jobOf({ map, plant }: Pick<Arena, 'map' | 'plant'>, p: Pick<Player, 'slot' | 'team' | 'x' | 'y'>): Job | null {
  if (!plant || plant.isOver) return null;
  if (plant.end === null) {
    const zone = zoneAt(BIG_MAPS[map], p.x, p.y);
    return plant.carrier === p.slot && (zone === Zone.A || zone === Zone.B) ? 'plant' : null;
  }
  const isClose = Math.hypot(p.x - plant.x, p.y - plant.y) < REACH;
  return isClose && (p.team === COUNTER || plant.isPractice) ? 'defuse' : null;
}

/** How long it takes. */
export const ticksFor = (job: Job, kit: boolean) => (job === 'plant' ? PLANT_TICKS : kit ? KIT_TICKS : DEFUSE_TICKS);

export function stepSoldier(arena: Arena, p: Player, btn: number, view: number, act: Actions) {
  const s = p.soldier;
  if (!s) return;
  const curse = sufferFate(p, act);
  const orders = readOrders(btn);
  if (s.wait > 0) s.wait--;
  if (s.cool > 0) s.cool--;
  if (s.wish > 0) s.wish--;
  p.moving = false;
  const letGo = () => {
    if (s.work > 0) act.sfx('letGo');
    s.work = 0;
  };
  if (!orders) {
    s.firing = s.using = s.isDone = false;
    s.shown = Math.max(s.shown - 1, FADE_TICKS);
    return letGo();
  }

  const { move, fire, second, pace, change, aim, reach } = orders;
  const use = orders.use && !curse.isStuck;
  s.aim = aim;
  s.reach = Math.min(THROW_RANGE, reach);
  if (fire && !s.firing) s.wish = PATIENCE;
  s.firing = fire;
  const isNew = use && !s.using;
  s.using = use;
  if (!use) s.isDone = false;
  const job = use && !s.isDone ? jobOf(arena, p) : null;
  if (!job) letGo();
  else if (++s.work >= ticksFor(job, s.kit)) {
    s.work = 0;
    s.isDone = true;
    act.work(job);
  } else {
    // Everybody hears that, wherever they are: a voice, and then what the hands do.
    const [voice, hands, pause] = job === 'plant' ? (['planting', 'keypad', KEY_TICKS] as const) : (['defusing', 'tools', TOOL_TICKS] as const);
    if (s.work === 1) act.sfx(voice);
    else if (s.work % pause === 1) act.sfx(hands);
  }
  if (isNew && !job) act.take();

  const isBusy = s.work > 0 || curse.isStuck;
  if (isBusy || curse.isJammed) cutShort(p);
  if (change && !isBusy) switchArm(p, change, act);
  if (second && !isBusy && !curse.isJammed) act.detonate(); // whatever weapon is in hand
  if (move !== null && !isBusy) {
    slide(arena, p, curse.isMixed ? move + Math.PI : move, stepLength(arena.rules, pace) * paceWith(p.weapon) * curse.pace, view);
    p.moving = true;
  }
  p.tx = p.x;
  p.ty = p.y;
  p.dir = Math.abs(Math.cos(aim)) > Math.SQRT1_2 ? (Math.cos(aim) > 0 ? 4 : 3) : Math.sin(aim) > 0 ? 2 : 1;
  p.aiming = isGrenade(p.weapon);
  if (p.aiming) ({ x: p.ax, y: p.ay } = landing(arena, p, p.x + Math.cos(aim) * s.reach, p.y + Math.sin(aim) * s.reach));
  s.shown = isBusy ? SEEN_TICKS : Math.max(s.shown - 1, move === null && pace ? 0 : FADE_TICKS);
  // Last, so that they can turn and fire at once.
  const isReady = s.wait === 0 && (s.cool === 0 || slotOf(p.weapon) !== MAIN_SLOT);
  const goesOn = partOf(p.weapon, p.ammo[p.weapon]) > 0 || (fire && GUNS[p.weapon]?.isAutomatic);
  if (!isBusy && !curse.isJammed && isReady && (s.wish > 0 || goesOn)) shoot(arena, p, s, act);
}

/** Whoever does something else in the middle of a burst does not get to fire the rest of it. */
function cutShort(p: Player) {
  p.ammo[p.weapon] -= partOf(p.weapon, p.ammo[p.weapon]);
}

/** The tile where a grenade comes down. What hits a block rolls back to where it came from. */
export function landing(board: Board, p: Point, x: number, y: number): Point {
  const steps = Math.ceil(Math.max(Math.abs(x - p.x), Math.abs(y - p.y)) * 2);
  for (let n = 0; n <= steps; n++) {
    const k = steps ? n / steps : 1;
    const at = { x: Math.round(x + (p.x - x) * k), y: Math.round(y + (p.y - y) * k) };
    if (inGrid(board, at.x, at.y) && board.tiles[tileAt(board, at.x, at.y)] === FLOOR) return at;
  }
  return { x: Math.round(p.x), y: Math.round(p.y) };
}

/** What somebody has for this slot, also what is not in it at the moment. */
const shelfOf = ({ loadout, ammo }: Player, slot: number) => SHARED[slot]?.filter((kind) => ammo[kind] > 0) ?? [loadout[slot]].filter((kind) => kind !== null);

/** `change` is 1 for the next thing that they have, 2 for the previous, and from 3 up a slot. */
function switchArm(p: Player, change: number, act: Actions) {
  const isStep = change < 3;
  const slot = change - 3;
  if (!isStep && isUsedUp(p, slot)) return act.sfx('weaponEmpty');
  const all = isStep ? p.loadout.flatMap((_, other) => (isUsedUp(p, other) ? [] : shelfOf(p, other))) : shelfOf(p, slot);
  // The key of the slot that they already have in their hand: the next kind of grenade, or blocks instead of satchels.
  const isNew = !isStep && slotOf(p.weapon) !== slot;
  const kind = isNew ? p.loadout[slot] : all[(all.indexOf(p.weapon) + (change === 2 ? all.length - 1 : 1)) % all.length];
  if (kind === null || kind === undefined || kind === p.weapon) return;
  p.loadout = p.loadout.with(slotOf(kind), kind);
  cutShort(p);
  p.weapon = kind;
  p.soldier!.wait = Math.min(p.soldier!.wait, DRAW_TICKS);
  act.sfx('weaponSwitch');
}

/** Exactly where somebody stands. Hundredths of a tile are enough, and short to send. */
export const spotOf = ({ x, y }: Point): Point => ({ x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 });

/** So far from your own satchel there is space for another one, in tiles. A second press at the same place is only a mistake. */
const APART = 0.3;

/** Which way a bullet goes astray, from -1 to 1. It is the same on every computer, because it goes by how many are left.
 *  If several come out at once, they are spread evenly. */
function astray(left: number, nth: number, pellets: number) {
  const chance = 2 * (((left + 5 * nth) * 0.618034) % 1) - 1;
  return pellets === 1 ? chance : 0.88 * ((2 * nth) / (pellets - 1) - 1) + 0.12 * chance;
}

function shoot(arena: Arena, p: Player, s: Soldier, act: Actions) {
  const { weapon } = p;
  const { x, y } = spotOf(p);
  s.wish = 0;
  if (!(p.ammo[weapon] > 0)) return act.sfx('weaponEmpty');
  if (weapon === WEAPON.bomb) {
    if (arena.bombs.filter((b) => b.owner === p.slot).length >= p.ammo[weapon]) return;
    act.sfx('placeBomb');
    act.bomb(x, y);
  } else if (weapon === WEAPON.satchel) {
    if (arena.charges.some((c) => c.owner === p.slot && Math.hypot(c.x - x, c.y - y) < APART)) return;
    act.sfx('placeSatchel');
    act.charge(x, y);
  } else if (weapon === BLOCK) {
    const i = tileAt(arena, x, y);
    if (arena.tiles[i] !== FLOOR || arena.plant?.blocks.some((other) => other.i === i)) return;
    act.sfx('putBlock');
    act.block(i);
  } else if (isGrenade(weapon)) {
    act.sfx('throw');
    act.strike(STRIKES[weapon], p.x, p.y, p.ax, p.ay);
  } else {
    const { sound, pellets, spread } = GUNS[weapon];
    act.sfx(sound);
    const kind = weapon === WEAPON.rocket ? ShotKind.Rocket : ShotKind.Bullet;
    for (let n = 0; n < pellets; n++) act.shot(kind, p.x, p.y, p.dir, s.aim + astray(p.ammo[weapon], n, pellets) * spread);
  }
  const gun = GUNS[weapon];
  s.wait = gun ? (partOf(weapon, p.ammo[weapon] - 1) > 0 ? BURST_PAUSE : gun.pause) : (PAUSE[weapon] ?? PAUSE_ELSE);
  if (slotOf(weapon) === MAIN_SLOT) s.cool = s.wait;
  s.shown = gun?.isQuiet ? Math.max(s.shown, FADE_TICKS) : SEEN_TICKS;
  if (weapon === WEAPON.bomb) return;
  p.ammo[weapon]--;
  forgetReceipts(p, weapon);
  if (isGrenade(weapon)) p.weapon = bestGun(p); // after a throw they have a gun in hand again
  tidy(p);
}

// --- Bullets and rockets ---------------------------------------------------------------

/** In tiles per second. */
export const SPEED: Partial<Record<ShotKind, number>> = { [ShotKind.Bullet]: BULLET_SPEED, [ShotKind.Rocket]: ROCKET_SPEED };
/** How close they have to get to a player, and to everything else that can be hit. */
export const HIT_PLAYER = 0.45;
const HIT = { [ShotKind.Bullet]: HIT_PLAYER, [ShotKind.Rocket]: 0.6 } as Partial<Record<ShotKind, number>>;
const HIT_THING = 0.42;
/** How far something gets that was fired with this, in tiles. */
export const rangeOf = (weapon = -1) => GUNS[weapon]?.range ?? Infinity;
export const isInstant = (weapon = -1) => GUNS[weapon]?.isInstant === true;
export const isQuiet = (weapon = -1) => GUNS[weapon]?.isQuiet === true;
/** Further away nobody hears a silenced gun, in tiles. */
export const QUIET_RANGE = 12;
/** A bullet can set off a rocket on its way, but only from here on, in tiles. Or else whoever is shot at while they fire it would
 *  only hurt themselves. */
const ARMED = 3.5;
const isArmed = ({ kind, flown = 0 }: Shot) => kind !== ShotKind.Rocket || flown >= ARMED;
/** How far back the others are put for somebody whose screen is late, in ticks. */
export const MOST_LAG = 15;

/** How far something gets from here until there is a wall or a brick in its way, and which tile that is. */
export function castRay(board: Board, x: number, y: number, angle: number, far: number): { distance: number; tile: number | null } {
  const [dx, dy] = [Math.cos(angle), Math.sin(angle)];
  let [gx, gy] = [Math.round(x), Math.round(y)];
  const [sx, sy] = [Math.sign(dx), Math.sign(dy)];
  // How far it is along the way to the next line between two tiles, upright and across.
  let nextX = sx ? (gx + sx / 2 - x) / dx : Infinity;
  let nextY = sy ? (gy + sy / 2 - y) / dy : Infinity;
  for (;;) {
    const distance = Math.min(nextX, nextY);
    if (distance >= far) return { distance: far, tile: null };
    if (nextX < nextY) {
      gx += sx;
      nextX += 1 / Math.abs(dx);
    } else {
      gy += sy;
      nextY += 1 / Math.abs(dy);
    }
    if (!inGrid(board, gx, gy)) return { distance, tile: null };
    if (board.tiles[tileAt(board, gx, gy)] !== FLOOR) return { distance, tile: tileAt(board, gx, gy) };
  }
}

/** How far along its way something first comes this close to a point, or null if it does not. */
export function reaches(from: Point, angle: number, to: Point, close: number) {
  const [dx, dy] = [to.x - from.x, to.y - from.y];
  const along = dx * Math.cos(angle) + dy * Math.sin(angle);
  const aside = dx * dx + dy * dy - along * along;
  if (aside > close * close) return null;
  const half = Math.sqrt(close * close - aside);
  return along + half < 0 ? null : Math.max(0, along - half);
}

/** What happens when something is hit. */
export interface Hits {
  player(p: Player, s: Shot): void;
  brick(i: number, s: Shot): void;
  bomb(b: Bomb): void;
  charge(c: Charge): void;
  grenade(m: Strike, at: Point): void;
  rocket(x: number, y: number, owner: number): void;
  /** One that is there at once has come from here and got to where it is now. */
  ray(s: Shot, from: Point): void;
}

/** One tick for everything that has been fired. Whoever plays far away from the host sees the others a moment
 *  late. For their shots everybody is where they were on that screen, so that they hit what they aim at. */
export function flyShots(w: World, on: Hits) {
  for (const s of w.shots) {
    if (s.hp <= 0) continue;
    const angle = s.angle ?? 0;
    const from = { x: s.x, y: s.y };
    const isRay = isInstant(s.weapon);
    const left = rangeOf(s.weapon) - (s.flown ?? 0);
    const wall = castRay(w, s.x, s.y, angle, isRay ? left : Math.min(left, SPEED[s.kind]! / TPS));
    let best = wall.distance;
    let hit = wall.tile === null ? null : () => w.tiles[wall.tile!] !== WALL && s.kind === ShotKind.Bullet && on.brick(wall.tile!, s);
    const consider = (at: Point, close: number, then: () => void) => {
      const distance = reaches(s, angle, at, close);
      if (distance === null || distance > best) return;
      best = distance;
      hit = then;
    };
    for (const b of w.bombs) consider(b, HIT_THING, () => on.bomb(b));
    for (const c of w.charges) consider(c, HIT_THING, () => on.charge(c));
    for (const m of w.strikes) {
      if (m.t1 <= w.tick || w.tick < m.t0 + STRIKE_LAUNCH_TICKS || m.owner === s.owner) continue;
      const at = strikePosition(m, w.tick, FLASHBANG_SPEED);
      consider(at, HIT_THING, () => on.grenade(m, at));
    }
    for (const other of w.shots) {
      if (other.kind !== ShotKind.Rocket || other === s || other.hp <= 0 || !isArmed(other) || !isArmed(s)) continue;
      consider(other, HIT_THING, () => {
        other.hp = 0;
        on.rocket(other.x, other.y, other.owner);
      });
    }
    // A bullet that does not have to get there hits where they were when it was fired, one tick ago.
    const then = w.trail.get(w.tick - (s.lag ?? 0) - Number(isRay));
    for (const p of w.players) {
      if (p.alive && p.slot !== s.owner && canHurt(w, s.owner, p.slot)) consider(then?.[p.slot] ?? p, HIT[s.kind]!, () => on.player(p, s));
    }
    const isHit = hit !== null;
    const way = isHit ? Math.max(0, best - 0.05) : best; // still in front of what it has hit
    s.x += Math.cos(angle) * way;
    s.y += Math.sin(angle) * way;
    s.flown = (s.flown ?? 0) + way;
    if (isRay) on.ray(s, from);
    if (!isHit) {
      if (way >= left) s.hp = 0; // it does not get any further
      continue;
    }
    s.hp = 0;
    (hit as () => void)();
    if (s.kind === ShotKind.Rocket) on.rocket(s.x, s.y, s.owner);
  }
}

/** Remembers where everybody is after this tick. */
export function keepTrail({ trail, tick, players }: World) {
  trail.set(tick, players.map(({ x, y }) => ({ x, y })));
  trail.delete(tick - MOST_LAG - 2);
}

// --- Explosions ------------------------------------------------------------------------
//
// Bombs and satchels lie exactly where somebody has put them, and that is where their explosions begin. They are as
// wide and as long as in the usual game, but do not have to be in line with the tiles.

type Box = [left: number, top: number, right: number, bottom: number];

/** What an explosion covers if nothing is in its way. */
export function partsOf({ x, y, reach, isCross }: Burst): Box[] {
  const far = reach + 0.5;
  const box = (dx: number, dy: number): Box => [x - dx, y - dy, x + dx, y + dy];
  return isCross ? [box(far, 0.5), box(0.5, far)] : [box(far, far)];
}

/** How much of something as big as a tile is in there, from 0 to 1 and on the side where it is less. */
const covered = ([left, top, right, bottom]: Box, { x, y }: Point) =>
  Math.min(Math.min(right, x + 0.5) - Math.max(left, x - 0.5), Math.min(bottom, y + 0.5) - Math.max(top, y - 0.5));

/** So much of a brick has to be in there, or else it stays. The same goes for everything on the floor. */
const LEAST = 0.25;
/** Whoever stands in there with the middle of their body is hit. */
export const HALF = 0.5;

/** The tiles with fire on them, the one in the middle first. Walls and bricks stop the arms of a cross. If one of them
 *  is on two rows of tiles, it can go on along the other one. */
export function burstTiles(board: Board, burst: Burst) {
  const middle = tileAt(board, burst.x, burst.y);
  const found = new Set([middle]);
  /** Returns whether it goes on from there. */
  const burn = (box: Box, x: number, y: number) => {
    const part = covered(box, { x, y });
    if (part < 1e-6 || !inGrid(board, x, y)) return false;
    const i = tileAt(board, x, y);
    const isFree = board.tiles[i] === FLOOR || i === middle; // a block on top of it does not stop anything
    if (isFree || (board.tiles[i] !== WALL && part >= LEAST)) found.add(i);
    return isFree;
  };
  const [flat, upright] = partsOf(burst);
  if (!burst.isCross) {
    const [left, top, right, bottom] = flat.map(Math.round);
    for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) burn(flat, x, y);
    return [...found];
  }
  for (let d = 1; d <= 4; d++) {
    const isFlat = DX[d] !== 0;
    for (const side of [-0.499, 0.499]) {
      let x = Math.round(burst.x + (isFlat ? 0 : side));
      let y = Math.round(burst.y + (isFlat ? side : 0));
      while (burn(isFlat ? flat : upright, x, y)) {
        x += DX[d];
        y += DY[d];
      }
    }
  }
  return [...found];
}

/** Whether an explosion gets to what is there. */
export function isCaught(grid: Grid, { tiles, burst }: { tiles: Set<number>; burst?: Burst }, at: Point, least = LEAST) {
  if (!burst) return tiles.has(tileAt(grid, at.x, at.y));
  return partsOf(burst).some((box) => {
    // There has to be fire at the closest point of it. Otherwise something is in between.
    const [left, top, right, bottom] = box;
    const x = Math.max(left + 0.001, Math.min(right - 0.001, at.x));
    const y = Math.max(top + 0.001, Math.min(bottom - 0.001, at.y));
    return covered(box, at) >= least && tiles.has(tileAt(grid, x, y));
  });
}

// --- Things on the floor -------------------------------------------------------------

const touched = (floor: Floor, p: Player) =>
  floor.items.filter(({ i }) => Math.max(Math.abs(columnOf(floor, i) - p.x), Math.abs(rowOf(floor, i) - p.y)) < PICKUP_DISTANCE);

/** Picks up everything a player touches and has space for. Returns what that was. A gun waits for the interact
 *  button, because somebody has to put down their own for it. */
export function gather(floor: Floor, p: Player) {
  const s = p.soldier!;
  const found = touched(floor, p).filter((item) => {
    const { kind } = item;
    if (isLoot(kind)) return false;
    if (kind === AMMO) return refill(p, item);
    if (kind === KIT) {
      if (s.kit || p.team !== COUNTER) return false;
      s.kit = true;
      return true;
    }
    if (p.ammo[kind] >= MOST[kind]) return false;
    item.n = Math.min(item.n, MOST[kind] - p.ammo[kind]);
    p.ammo[kind] += item.n;
    return true;
  });
  if (found.length > 0) tidy(p);
  return found;
}

/** A box of ammo is for their big gun, or for the pistol if they have none. Whoever has twice as many bullets as a gun comes with
 *  does not need any more. From here on it is so many bullets for that gun, so that everybody can read what it was. */
function refill(p: Player, box: Item) {
  const gun = [p.loadout[MAIN_SLOT], p.loadout[PISTOL_SLOT]].find((kind) => kind !== null && p.ammo[kind] < 2 * MOST[kind]);
  if (gun === null || gun === undefined) return false;
  Object.assign(box, { kind: gun, n: refillOf(gun) });
  p.ammo[gun] += box.n;
  return true;
}

/** The gun that the interact button would pick up. */
export const gunOnFloor = (floor: Floor, p: Player) => touched(floor, p).findLast(({ kind }) => isLoot(kind));

export function gunOffer(floor: Floor, p: Player): Offer | null {
  const item = gunOnFloor(floor, p);
  if (!item) return null;
  const old = p.loadout[slotOf(item.kind)];
  return { i: item.i, kind: item.kind, instead: isLoot(old) ? old : null };
}

/** Takes a gun into the hands. From now on it is theirs, until they die. Returns the one that they had before, to put down, unless
 *  it was only the first pistol. */
export function takeGun(p: Player, { kind, n }: Pick<Item, 'kind' | 'n'>): Pick<Item, 'kind' | 'n'> | null {
  const slot = slotOf(kind);
  const old = slot === PISTOL_SLOT ? p.soldier!.pistol : p.loadout[slot];
  const left = isLoot(old) ? p.ammo[old] - partOf(old, p.ammo[old]) : 0;
  if (isLoot(old)) {
    p.ammo[old] = 0;
    forgetReceipts(p, old);
  }
  if (slot === PISTOL_SLOT) p.soldier!.pistol = kind;
  p.ammo[kind] = n;
  p.loadout = p.loadout.with(slot, kind);
  p.weapon = kind;
  p.aiming = false;
  tidy(p); // it may be empty
  return isLoot(old) ? { kind: old, n: left } : null;
}

/** What falls to the floor when somebody dies, each thing on a tile of its own. A gun does that also without bullets: whoever takes it
 *  has it for the next rounds. */
export function belongings(p: Player): [kind: number, n: number][] {
  const guns = [p.loadout[MAIN_SLOT], p.soldier!.pistol].filter(isLoot).map((kind): [number, number] => [kind, p.ammo[kind] - partOf(kind, p.ammo[kind])]);
  const single = [WEAPON.satchel, ...GRENADES].flatMap((kind) => Array.from({ length: p.ammo[kind] }, (): [number, number] => [kind, 1]));
  const more = [[BLOCK, p.ammo[BLOCK]], [KIT, Number(p.soldier!.kit)]] satisfies [number, number][];
  return [...guns, ...single, ...more.filter(([, n]) => n > 0)];
}

/** They lose all of that. What everybody always has stays, and so does the C4. */
export function emptyPockets(p: Player) {
  Object.assign(p.soldier!, { pistol: WEAPON.gun, kit: false, bought: [] });
  p.ammo = p.ammo.map((n, kind) => (kind === WEAPON.bomb || kind === WEAPON.gun ? n : 0));
  p.loadout = [null, WEAPON.gun, WEAPON.bomb, null, null];
  tidy(p);
}

// --- Money ---------------------------------------------------------------------------

export const START_MONEY = 800;
export const MAX_MONEY = 16_000;
export const PAY = { kill: 300, plant: 300, defuse: 300 };

export function pay(p: Player, amount: number) {
  const s = p.soldier!;
  s.money = Math.max(0, Math.min(MAX_MONEY, s.money + amount));
}

export interface Ware {
  item: number;
  price: number;
  about: string;
  /** Only for this side. */
  side?: number;
}

/** The columns of the buy menu, and what is in them from top to bottom. */
export const COLUMNS: { name: string; wares: Ware[] }[] = [
  {
    name: 'Equipment',
    wares: [
      { item: KIT, price: 400, about: 'You defuse in 5 seconds instead of 10.', side: COUNTER },
      { item: BLOCK, price: 400, about: '8 blocks. Fire puts one down where you stand, and it is solid as soon as you step out of it. 5 bullets or any explosion break it.' },
      { item: WEAPON.satchel, price: 600, about: 'Barely visible on the floor. Secondary fire sets it off, and so does any shot. 5 x 5 tiles.' },
    ],
  },
  {
    name: 'Pistols',
    wares: [
      { item: DUALS, price: 300, about: 'One in each hand: they fire as fast as you can click. 5 hits, and 40 bullets.' },
      { item: BURST_PISTOL, price: 500, about: '3 bullets with every click. 4 hits, and 36 bullets.' },
      { item: AUTO_PISTOL, price: 600, about: 'Keeps firing for as long as you hold the button, up to 14 tiles far. 5 hits, and 40 bullets.' },
      { item: REVOLVER, price: 700, about: 'Only 2 hits, but it is slow. 12 bullets.' },
    ],
  },
  {
    name: 'Mid-tier',
    wares: [
      { item: SMG, price: 1200, about: 'Fires very fast, but not very straight. 5 hits, and 120 bullets.' },
      { item: SHOTGUN, price: 1300, about: '7 bullets at once, side by side, up to 10 tiles far. Right in front of somebody one shot is enough. 24 shots.' },
      { item: QUIET_SMG, price: 1600, about: 'Only those close by hear it. There is no flash, and it does not give you away for long when you hide. 4 hits, and 90 bullets.' },
      { item: AUTO_SHOTGUN, price: 2000, about: '6 bullets at once, up to 8 tiles far, and it keeps firing for as long as you hold the button. 2 shots from close by. 30 shots.' },
      { item: WEAPON.rocket, price: 3500, about: '2 rockets. Each of them blows a 5 x 5 hole where it hits something.' },
      { item: MACHINE_GUN, price: 4200, about: '200 bullets, and it never stops for as long as you hold the button. 4 hits. It is heavy: you walk slower with it.' },
    ],
  },
  {
    name: 'Rifles',
    wares: [
      { item: SCOUT, price: 1800, about: 'A light sniper rifle: 2 hits, and the bullet is there at once. You see further to where you aim, and do not walk slower. 15 bullets.' },
      { item: LIGHT_RIFLE, price: 1900, about: 'Keeps firing for as long as you hold the button. 4 hits, and 100 bullets.' },
      { item: RIFLE, price: 2700, about: 'Keeps firing for as long as you hold the button. 3 hits, and 90 bullets.' },
      { item: QUIET_RIFLE, price: 2900, about: 'Only those close by hear it. There is no flash, and it fires very straight. 3 hits, and 60 bullets.' },
      { item: SNIPER, price: 4750, about: 'One hit is enough, and the bullet is there at once, however far that is. You see further to where you aim. 10 bullets. You walk a bit slower with it.' },
      { item: AUTO_SNIPER, price: 5000, about: 'Keeps firing for as long as you hold the button, and every bullet is there at once. 2 hits, and 20 bullets. You see further, but you walk slower with it.' },
    ],
  },
  {
    name: 'Grenades',
    wares: [
      { item: WEAPON.flashbang, price: 200, about: 'Goes off half a second after it lands, and blinds everybody who can see it. Your own side too.' },
      { item: SMOKE, price: 300, about: 'Half a second after it lands, nobody sees what is in 7 x 7 tiles any more, for 15 seconds.' },
      { item: FRAG, price: 300, about: 'Goes off half a second after it lands. 5 x 5 tiles.' },
      { item: FIREBOMB, price: 500, about: 'Half a second after it lands 5 x 5 tiles burn, for 7 seconds. Whoever stands in there loses 40 every second. Smoke puts it out.' },
    ],
  },
];
export const WARES = COLUMNS.flatMap(({ wares }) => wares);

export type Refusal = 'side' | 'screen' | 'full' | 'time' | 'place' | 'money';

/** Whether somebody can buy anything at all right now, and if not why. */
export function isClosed(world: { tick: number; map: number }, p: Pick<Player, 'team' | 'x' | 'y' | 'alive'>): 'time' | 'place' | null {
  if (world.tick >= MARKET_TICKS || !p.alive) return 'time';
  return zoneAt(BIG_MAPS[world.map], p.x, p.y) === (p.team === TERRORISTS ? Zone.Terrorists : Zone.Counter) ? null : 'place';
}

type Buyer = Pick<Player, 'team' | 'x' | 'y' | 'alive' | 'ammo' | 'loadout' | 'soldier'>;

/** Why somebody cannot buy this, or null if they can. */
export function refusal(world: { tick: number; map: number; ownScreens: boolean }, p: Buyer, { item, price, side }: Ware): Refusal | null {
  const { soldier, ammo, loadout } = p;
  if (!soldier) return 'time';
  if (side !== undefined && side !== p.team) return 'side';
  if (item === WEAPON.flashbang && !world.ownScreens) return 'screen';
  const has = item === KIT ? soldier.kit : (!isGun(item) || loadout[slotOf(item)] === item) && ammo[item] >= MOST[item];
  if (has) return 'full';
  return isClosed(world, p) ?? (soldier.money < price ? 'money' : null);
}

/** Whether somebody can give this back, and get what they have paid for it: only if they have bought it in this very
 *  round and not used it yet. */
export const canReturn = (world: { tick: number; map: number }, p: Buyer, { item }: Ware) =>
  p.soldier !== null && p.soldier.bought.includes(item) && isClosed(world, p) === null;

/** Something that they have bought is not there any more, or not as new. */
function forgetReceipts({ ammo, soldier }: Player, kind: number) {
  if (!soldier) return;
  let left = isPack(kind) ? 0 : ammo[kind];
  soldier.bought = soldier.bought.filter((item) => item !== kind || left-- > 0);
}

/** Returns what happens, or nothing if it is not possible. `putDown` is for a gun that they do not need any more. */
export function buy(w: World, slot: number, item: number, putDown: (p: Player, kind: number, n: number) => void): GameEvent[] {
  const p = w.players[slot];
  const ware = WARES.find((other) => other.item === item);
  if (!p?.soldier || !ware || w.winner !== null || refusal(w, p, ware)) return [];
  pay(p, -ware.price);
  let isNew = true;
  if (item === KIT) p.soldier.kit = true;
  else if (isGun(item)) {
    const old = takeGun(p, { kind: item, n: MOST[item] });
    isNew = old?.kind !== item; // or else only the bullets are, and there is no money back for those
    if (old && isNew) putDown(p, old.kind, old.n);
  } else {
    isNew = !isPack(item) || p.ammo[item] === 0; // the same goes for the blocks
    p.ammo[item] = isPack(item) ? MOST[item] : p.ammo[item] + 1;
    tidy(p);
  }
  if (isNew) p.soldier.bought.push(item);
  return [['bought', slot, item]];
}

/** Gives something back that they have only just bought. */
export function giveBack(w: World, slot: number, item: number): GameEvent[] {
  const p = w.players[slot];
  const ware = WARES.find((other) => other.item === item);
  if (!p?.soldier || !ware || w.winner !== null || !canReturn(w, p, ware)) return [];
  const { soldier } = p;
  soldier.bought = soldier.bought.toSpliced(soldier.bought.indexOf(item), 1);
  if (item === KIT) soldier.kit = false;
  else {
    p.ammo[item] -= isPack(item) ? p.ammo[item] : 1;
    if (slotOf(item) === MAIN_SLOT) p.loadout = p.loadout.with(MAIN_SLOT, null);
    if (slotOf(item) === PISTOL_SLOT) soldier.pistol = WEAPON.gun;
    tidy(p);
  }
  pay(p, ware.price);
  return [['refund', slot, item]];
}

// --- The round -----------------------------------------------------------------------

/** One of the terrorists has the C4, by chance. The `bots` only get it when there is nobody else. */
export function newPlant(players: Player[], random: () => number, bots: number[] = []): Plant {
  const all = players.filter((p) => p.team === TERRORISTS);
  const people = all.filter((p) => !bots.includes(p.slot));
  const candidates = people.length > 0 ? people : all;
  const carrier = candidates[Math.floor(random() * candidates.length)]?.slot ?? 0;
  return { carrier, x: 0, y: 0, end: null, isOver: false, isPractice: players.length === 1, smokes: [], fires: [], blocks: [] };
}

/** The blocks that nobody stands in any more, by their tiles. */
export function settled(w: World) {
  // How far somebody is from the closest point of that tile.
  const aside = (at: number, middle: number) => Math.max(0, Math.abs(at - middle) - 0.5);
  const isIn = (p: Player, i: number) => p.alive && Math.hypot(aside(p.x, columnOf(w, i)), aside(p.y, rowOf(w, i))) < RADIUS;
  return w.plant!.blocks.filter(({ i }) => !w.players.some((p) => isIn(p, i))).map(({ i }) => i);
}

/** A terrorist who can pick up the C4 from the floor. */
export const finder = ({ plant, players }: World) =>
  players.find((p) => p.alive && p.team === TERRORISTS && Math.max(Math.abs(p.x - plant!.x), Math.abs(p.y - plant!.y)) < PICKUP_DISTANCE);

export const siteName = (map: number, x: number, y: number) => (zoneAt(BIG_MAPS[map], x, y) === Zone.A ? 'A' : 'B');

/** Everything around the C4. Only solid walls stay. */
export function c4Tiles(board: Board, { x, y }: Point) {
  return [...board.tiles.keys()].filter((i) => board.tiles[i] !== WALL && Math.hypot(columnOf(board, i) - x, rowOf(board, i) - y) <= C4_RADIUS);
}

/** Everything that something gets to from here, step by step, around corners. */
function spreadTiles(board: Board, x: number, y: number, radius: number, isOpen: (tile: number) => boolean) {
  const found = new Set([tileAt(board, x, y)]);
  for (const i of found) {
    for (let d = 1; d <= 4; d++) {
      const [nx, ny] = [columnOf(board, i) + DX[d], rowOf(board, i) + DY[d]];
      const isFar = Math.max(Math.abs(nx - x), Math.abs(ny - y)) > radius;
      if (!isFar && inGrid(board, nx, ny) && isOpen(board.tiles[tileAt(board, nx, ny)])) found.add(tileAt(board, nx, ny));
    }
  }
  return [...found];
}

/** Smoke does not go through solid walls, and fire not through bricks either. */
export const smokeTiles = (board: Board, x: number, y: number) => spreadTiles(board, x, y, SMOKE_RADIUS, (tile) => tile !== WALL);
export const fireTiles = (board: Board, x: number, y: number) => spreadTiles(board, x, y, FIRE_RADIUS, (tile) => tile === FLOOR);

/** The fire on this tile, if there is any. Smoke puts it out. */
export function fireAt({ fires, smokes }: Pick<Plant, 'fires' | 'smokes'>, i: number, tick: number): Fire | undefined {
  const isThere = ({ tiles, t0, t1 }: Smoke) => tick >= t0 && tick < t1 && tiles.includes(i);
  const fire = fires.find(isThere);
  return fire && !smokes.some(isThere) ? fire : undefined;
}

/** Whether it hurts whoever stands in it at this very moment. */
export const isBurning = ({ t0 }: Fire, tick: number) => tick > t0 && (tick - t0) % BURN_TICKS === 0;

/** Something has hurt them: now everybody sees them for a while. */
export const reveal = (s: Soldier) => {
  s.shown = SEEN_TICKS;
};

/** Who has won, and why, if that is clear by now. Whether it has gone off or was defused is not asked here.
 *  `draw` is who wins when nobody is left at all. */
export function judge({ plant, players, tick }: World, draw: () => number): [side: number, how: Ending] | null {
  if (plant!.isPractice) return null;
  const has = (side: number) => players.some((p) => p.alive && p.team === side);
  const isPlanted = plant!.end !== null;
  if (!has(COUNTER)) return has(TERRORISTS) || isPlanted ? [TERRORISTS, 'dead'] : [draw() === TERRORISTS ? TERRORISTS : COUNTER, 'dead'];
  if (isPlanted) return null; // somebody still has to defuse it
  if (!has(TERRORISTS)) return [COUNTER, 'dead'];
  return tick >= ROUND_TICKS ? [COUNTER, 'time'] : null;
}

/** Where everybody starts, and in which colour. */
export function lineUpSides(map: number, sideOf: number[]) {
  const { starts } = BIG_MAPS[map];
  return sideOf.map((side, slot) => {
    const nth = sideOf.slice(0, slot).filter((other) => other === side).length;
    return { ...starts[side][nth], color: SIDES[side].colors[nth] };
  });
}

export const gridOf = (map: number): Grid => ({ width: BIG_MAPS[map].width, height: BIG_MAPS[map].height });

// --- The match -----------------------------------------------------------------------
//
// From the first round to the last: the score, everybody's money, what they take into the next round, and when
// the two sides change places. Only the host counts all of this.

/** So many rounds to win. The sides change places in the middle, and with so many rounds each it is a draw. */
export const TARGETS = [3, 5, 8, 13];
export const USUAL_TARGET = 13;

export interface Tally {
  kills: number;
  deaths: number;
}

export interface Match {
  /** Counting from 1. */
  round: number;
  target: number;
  /** Rounds won by those who are terrorists now, and by those who are counter-terrorists now. */
  score: [number, number];
  /** What each of them gets for a lost round goes up with this. */
  losses: [number, number];
  /** The next round is the first one after the sides have changed places. */
  isHalfTime: boolean;
  /** Which side has won the match, -1 for a draw. Null while it goes on. */
  winner: number | null;
  /** By the id of the seat. */
  records: { [seat: number]: Tally };
}

/** How many rounds each side is played, at most. */
export const halfOf = (target: number) => target - 1;

export const newMatch = (target: number): Match => ({
  round: 1,
  target,
  score: [0, 0],
  losses: [1, 1],
  isHalfTime: false,
  winner: null,
  records: {},
});

const WIN = { dead: 3250, time: 3250, exploded: 3500, defused: 3500 };
const LOSS = 1400;
const MORE_LOSS = 500;
const MOST_LOSSES = 4;
/** For the terrorists, when they have at least planted it. */
const PLANTED = 800;

/** What everybody gets for a round, by side. */
export function wages({ losses }: Match, winner: number, how: Ending, isPlanted: boolean): [number, number] {
  const loss = (side: number) => LOSS + MORE_LOSS * Math.min(MOST_LOSSES, losses[side]) + (side === TERRORISTS && isPlanted ? PLANTED : 0);
  const pay = (side: number) => (side === winner ? WIN[how] : loss(side));
  return [pay(TERRORISTS), pay(COUNTER)];
}

export const addRecord = (match: Match, seat: number, change: Partial<Tally>): Match => {
  const { kills, deaths } = match.records[seat] ?? { kills: 0, deaths: 0 };
  return { ...match, records: { ...match.records, [seat]: { kills: kills + (change.kills ?? 0), deaths: deaths + (change.deaths ?? 0) } } };
};

/** The score after a round. The sides have not changed places yet, see changeSides. */
export function countRound(match: Match, winner: number): Match {
  const { target, round, losses } = match;
  const score = match.score.map((wins, side) => (side === winner ? wins + 1 : wins)) as [number, number];
  const isLast = round >= 2 * halfOf(target);
  return {
    ...match,
    score,
    losses: losses.map((n, side) => (side === winner ? Math.max(0, n - 1) : Math.min(MOST_LOSSES, n + 1))) as [number, number],
    isHalfTime: round === halfOf(target),
    winner: score[winner] >= target ? winner : isLast ? (score[0] === score[1] ? -1 : score[0] > score[1] ? 0 : 1) : null,
  };
}

/** On to the next round. After the first half everybody starts over on the other side. */
export function nextRound(match: Match): Match {
  const next = { ...match, round: match.round + 1, isHalfTime: false };
  return match.isHalfTime ? { ...next, score: [match.score[1], match.score[0]], losses: [1, 1] } : next;
}

/** What the players of this round bring into the next one, by slot: their money, and if they have survived also
 *  their weapons. */
export function outfitsAfter(world: World, match: Match, winner: number, how: Ending): Outfit[] {
  const paid = wages(match, winner, how, world.plant?.end !== null);
  return world.players.map((p) => {
    const money = Math.min(MAX_MONEY, p.soldier!.money + paid[p.team]);
    return p.alive ? { ...outfitOf(p), money } : bareOutfit(money);
  });
}

export const freshOutfit = () => bareOutfit(START_MONEY);
/** Somebody who only tries everything out. */
export const richOutfit = () => bareOutfit(MAX_MONEY);
