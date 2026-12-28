// A guest's view of a game that runs on the host's computer.
//
// Two clocks run side by side:
//  - The screen clock is a few hundredths of a second behind the host. Other players, bombs
//    and explosions are drawn at that time, so there is always a next position to move to.
//  - Your own players run ahead, straight from your keys, using the same code as the host.
//    When the host's answer comes back, everything it has not seen yet is replayed on top.
// Shots are drawn on the second clock, so what you dodge on screen is what you dodge for real.

import { BOMB_FUSE, DT, SAFE_TICKS, TPS, FATES, WHEEL_TICKS } from '../game/constants';
import { buyTime, shotSpeed, strikeSpeed } from '../game/engine';
import type { LiveRules } from '../game/modes';
import { GUNS, HALF, SPEED, WARES, canReturn, castRay, gridOf, gunOffer, isCaught, isInstant, jobOf, rangeOf, refusal, stepSoldier } from '../game/plant';
import { bombOn, collect, offerFor, offered, stepPlayer, strikePosition, takeItem, type Actions, type Arena } from '../game/player';
import { backAfter, canHurt, isAwaited, teamsLeft } from '../game/teams';
import {
  DX,
  DY,
  FLOOR,
  ShotKind,
  USUAL,
  tileAt,
  type Charge,
  type Dir,
  type Fate,
  type Ending,
  type Fire,
  type FreshBlock,
  type GameEvent,
  type Grid,
  type Hill,
  type Item,
  type Plant,
  type Player,
  type Point,
  type Smoke,
  type Strike,
  type Vortex,
} from '../game/types';
import { decodeSnapshot, encodeKeys, type KeyTick, type SeenPlayer, type Snapshot } from '../net/packets';
import type { FromHost, WorldCopy } from './messages';
import {
  BlastList,
  Mover,
  between,
  farthest,
  frozen,
  secondsUntil,
  showFate,
  showHill,
  showPlant,
  type EventSink,
  type Frame,
  type FramePlayer,
  type Hud,
  type KeySource,
  type Session,
  type Spot,
} from './session';

interface SeenBomb {
  id: number;
  x: number;
  y: number;
  owner: number;
  /** Tick it will go off. */
  end: number;
  hot: boolean;
}

/** A bomb you just dropped that the host has not confirmed yet. */
interface GhostBomb {
  x: number;
  y: number;
  owner: number;
  seq: number;
  end: number;
  /** Local tick at which to give up waiting for the real one. */
  until: number;
}

interface SeenShot {
  id: number;
  kind: ShotKind;
  x: number;
  y: number;
  dir: Dir;
  owner: number;
  t0: number;
  /** Bomb plant mode: what it was fired with, the direction, and how far it gets at most. */
  weapon?: number;
  angle?: number;
  range?: number;
}

interface OwnState {
  player: Player;
  mover: Mover;
  /** Local tick at which this screen showed the player being hit, before the host said so. */
  doomed: number | null;
}

const CLOCK_WINDOW = 3 * TPS;
/** The bang of every gun whose bullet does not take any time to get there. */
const INSTANT_SOUNDS = Object.values(GUNS).flatMap((gun) => (gun.isInstant ? [gun.sound] : []));

export interface GuestOptions {
  round: number;
  mine: number[];
  world: WorldCopy;
  keys: KeySource;
  sendFast: (data: ArrayBuffer) => void;
  onEvent: EventSink;
}

export class GuestSession implements Session {
  readonly round: number;
  readonly map: number;
  readonly party: boolean;
  readonly isPlant: boolean;

  private grid: Grid;
  private tiles: Uint8Array;
  private bombs: SeenBomb[];
  private charges: Omit<Charge, 'fuse'>[];
  private shots = new Map<number, SeenShot>();
  private strikes: Strike[];
  private vortexes: Vortex[];
  private items: Item[];
  /** When tiles became free, so that replaying an older key press meets the older map. */
  private opened = new Map<number, number>();
  private blasts = new BlastList();
  private players: Player[];
  private alive: boolean[];
  /** The tick at which everybody is back, and until when nothing can hurt them. */
  private back: number[];
  private safe: number[];
  /** King of the hill, as it was at this tick. */
  private hill: (Hill & { tick: number }) | null;
  /** What the wheel has brought everybody, and the tick at which it was done. For our own players see OwnPlayer. */
  private fates = new Map<number, { kind: number; end: number }>();
  private winner: number | null;
  private how: Ending | null = null;
  private rules: LiveRules;
  private smokes: Smoke[];
  private fires: Fire[];
  private blocks: FreshBlock[];

  private own: OwnState[];
  private ghosts: GhostBomb[] = [];
  /** Things that your players have just picked up, and with which key press. The host has not said so yet. */
  private grabbed = new Map<number, { slot: number; seq: number; until: number }>();
  /** Shots you just fired that the host has not confirmed yet. Their numbers go down from 0. */
  private freshShots: SeenShot[] = [];
  private lastFresh = 0;
  private unconfirmed: KeyTick[] = [];
  private seq = 0;
  /** In a party: the crosshairs of your players, for everybody else. */
  private cursors: (Point | null)[] = [];

  private snaps: Snapshot[] = [];
  /** Event messages received, and the newest tick up to which none is missing. */
  private received = 0;
  private complete = -Infinity;
  private pending: [tick: number, event: GameEvent][] = [];

  private last: number | null = null;
  private behind = 0;
  /** Local ticks since the start of this session. */
  private local = 0;
  private arrivals: { at: number; offset: number }[] = [];
  /** The screen clock, in world ticks: now, and one tick ago. */
  private screen: number;
  private screenBefore: number;
  /** World tick at which the host will use a key press, minus its number. */
  private lead: number | null = null;
  /** Ticks from one snapshot to the next, on average. */
  private gap = 2;
  private paused = false;
  private lastHeard = 0;

  constructor(private options: GuestOptions) {
    const w = options.world;
    this.round = options.round;
    this.map = w.map;
    this.party = w.party;
    this.isPlant = w.plant !== null;
    this.grid = this.isPlant ? gridOf(w.map) : USUAL;
    this.smokes = w.plant?.smokes ?? [];
    this.fires = w.plant?.fires ?? [];
    this.blocks = w.plant?.blocks ?? [];
    this.tiles = Uint8Array.from(w.tiles);
    this.players = w.players;
    this.alive = w.players.map((p) => p.alive);
    this.back = w.players.map((p) => p.respawnAt);
    this.safe = w.players.map((p) => p.safeUntil);
    this.hill = w.hill && { ...w.hill, tick: w.tick };
    for (const { slot, fate } of w.players) {
      if (fate) this.fates.set(slot, { kind: fate.kind, end: w.tick + fate.spin + fate.left - FATES[fate.kind].ticks });
    }
    this.winner = w.winner;
    this.rules = w.rules;
    this.bombs = w.bombs.map((b) => ({ id: b.id, x: b.x, y: b.y, owner: b.owner, end: w.tick + b.fuse, hot: b.hot }));
    this.charges = w.charges;
    for (const s of w.shots) this.shots.set(s.id, { ...s, t0: w.tick });
    this.strikes = w.strikes;
    this.vortexes = w.vortexes;
    this.items = w.items;
    this.screen = this.screenBefore = w.tick - 4;
    this.own = options.mine.map((slot) => {
      const player = structuredClone(w.players[slot]);
      return { player, mover: new Mover(player.x, player.y), doomed: null };
    });
  }

  private isMine(slot: number) {
    return this.options.mine.includes(slot);
  }

  // --- Messages from the host ------------------------------------------------

  onMessage(message: FromHost) {
    if (message.t === 'pause') {
      this.paused = message.on;
      this.arrivals = []; // the host's clock stood still, so measure again
      this.lastHeard = this.local;
    } else if (message.t === 'ev' && message.round === this.round) {
      for (const [tick, events] of message.list) for (const e of events) this.receive(tick, e);
      this.received++;
      this.updateComplete();
    }
  }

  setRules(rules: LiveRules) {
    this.rules = rules;
  }

  private updateComplete() {
    const whole = this.snaps.findLast((s) => s.sent <= this.received);
    if (whole) this.complete = Math.max(this.complete, whole.tick);
  }

  private receive(tick: number, e: GameEvent) {
    if (e[0] === 'die') this.back[e[1]] = e[3] === 'left' ? Infinity : tick + (this.hill?.back ?? backAfter(this.players, e[1]));
    if (e[0] === 'spawn') this.safe[e[1]] = tick + SAFE_TICKS;
    // Shots, and your own fate, do not wait for the screen clock.
    if (e[0] === 'shot') {
      const [, id, kind, x, y, dir, owner, angle, weapon] = e;
      const nth = this.freshShots.findIndex((s) => s.kind === kind && s.owner === owner);
      const [fresh] = nth >= 0 ? this.freshShots.splice(nth, 1) : [];
      // In the picture it is still the same one.
      this.shots.set(id, { id: fresh?.id ?? id, kind, x, y, dir, owner, t0: tick, ...this.aimed(x, y, angle, weapon) });
    } else if (e[0] === 'shot-') {
      this.shots.delete(e[1]);
    } else if (e[0] === 'ray') {
      // Your own ones were there when you fired. For the others, the bang has to come together with that.
      if (!this.isMine(e[1])) this.options.onEvent(e);
    } else if (e[0] === 'sfx' && INSTANT_SOUNDS.includes(e[1])) {
      if (!this.isMine(e[2])) this.options.onEvent(e);
    } else if (e[0] === 'die' && this.isMine(e[1])) {
      this.die(e);
    } else if (e[0] === 'spawn' && this.isMine(e[1])) {
      this.apply(tick, e);
    } else {
      this.pending.push([tick, e]);
    }
  }

  private aimed(x: number, y: number, angle?: number, weapon?: number) {
    return angle === undefined ? {} : { angle, weapon, range: castRay({ ...this.grid, tiles: this.tiles }, x, y, angle, Math.min(999, rangeOf(weapon))).distance };
  }

  onSnapshot(data: ArrayBuffer, now: number) {
    const s = decodeSnapshot(data);
    const before = this.snaps.at(-1)?.tick;
    if (s.round !== this.round || s.tick <= (before ?? -Infinity)) return;
    if (before !== undefined) this.gap += (Math.min(4, s.tick - before) - this.gap) * 0.1;
    this.lastHeard = this.local;
    this.snaps.push(s);
    if (this.snaps.length > 60) this.snaps.shift();
    this.updateComplete();

    const at = this.local + this.behind + (this.last === null ? 0 : ((now - this.last) * TPS) / 1000);
    this.arrivals.push({ at, offset: s.tick - at });
    this.arrivals = this.arrivals.filter((a) => a.at > at - CLOCK_WINDOW);

    if (s.ack > 0) {
      const lead = s.tick - s.ack;
      this.lead = this.lead === null || Math.abs(lead - this.lead) > 20 ? lead : this.lead + (lead - this.lead) * 0.1;
    }
    this.unconfirmed = this.unconfirmed.filter((k) => k.seq > s.ack);
    this.reconcile(s);
  }

  /** Takes over the host's version of your players, then replays the keys it has not seen. */
  private reconcile(s: Snapshot) {
    for (const g of [...this.ghosts, ...this.grabbed.values()]) if (g.seq <= s.ack && g.until === Infinity) g.until = this.local + TPS / 2;
    this.ghosts = this.ghosts.filter((g) => g.seq <= s.ack);

    s.own.forEach((state, i) => {
      const me = this.own[i];
      if (me?.player.slot === state.slot) Object.assign(me.player, state);
    });
    const arena = this.arena();
    for (const keys of this.unconfirmed) this.own.forEach((me, i) => this.predict(arena, me, i, keys, false));
    for (const me of this.own) me.mover.correct(me.player.x, me.player.y);
  }

  // --- Your own players ------------------------------------------------------

  private arena(): Arena {
    return {
      ...this.grid,
      tiles: this.tiles,
      bombs: [...this.bombs, ...this.waiting],
      charges: this.charges,
      strikes: this.strikes,
      vortexes: this.vortexes,
      opened: this.opened,
      rules: this.rules,
      map: this.map,
      plant: this.plantIn(this.snaps.at(-1)),
    };
  }

  /** Your bombs that the host has not told us about yet. In bomb plant mode nobody has more than one. */
  private get waiting() {
    return this.ghosts.filter((g) => !(this.isPlant ? this.bombs.some((b) => b.owner === g.owner) : bombOn(this.bombs, g.x, g.y)));
  }

  /** The C4, as it is in one of the snapshots. */
  private plantIn(snap: Snapshot | undefined): Plant | null {
    const { plant } = this.options.world;
    return plant && { ...plant, ...snap?.plant, smokes: this.smokes, fires: this.fires, blocks: this.blocks };
  }

  /** What there is to pick up for one of your players. Replaying a key press picks up the same things
   *  again, and nobody touches what somebody else has already got, even if it is still in the picture. */
  private itemsFor(slot: number, seq: number, first: boolean) {
    const gone = new Set(this.pending.flatMap(([, e]) => (e[0] === 'item-' ? [e[1]] : [])));
    return this.items.filter(({ id }) => {
      const grab = this.grabbed.get(id);
      return grab ? grab.slot === slot && grab.seq === seq : first && !gone.has(id);
    });
  }

  /** What is on the floor in the picture. */
  private get floor() {
    return this.grabbed.size === 0 ? this.items : this.items.filter(({ id }) => !this.grabbed.has(id));
  }

  /** Runs one tick of keys for one of your players. Sounds only play the first time round. */
  private predict(arena: Arena, me: OwnState, index: number, keys: KeyTick, first: boolean) {
    const p = me.player;
    if (!p.alive) return;
    let items = me.doomed === null ? this.itemsFor(p.slot, keys.seq, first) : [];
    const grab = (item: Item) => {
      items = items.filter((other) => other !== item);
      if (!first) return;
      this.grabbed.set(item.id, { slot: p.slot, seq: keys.seq, until: Infinity });
      this.options.onEvent(['item-', item.id, p.slot, item.i, item.kind, item.n]);
    };
    const act: Actions = {
      sfx: (name) => first && this.options.onEvent(['sfx', name, p.slot]),
      bomb: (x, y) => {
        const end = this.now(keys.seq) + BOMB_FUSE;
        const ghost = { x, y, owner: p.slot, seq: keys.seq, end, until: Infinity };
        this.ghosts.push(ghost);
        arena.bombs.push(ghost);
      },
      shot: (kind, x, y, dir, angle) => {
        if (!first) return;
        const aimed = this.aimed(x, y, angle, p.weapon);
        if (aimed.range !== undefined && isInstant(p.weapon)) {
          // Up to the next wall. Whoever stands in between is up to the renderer.
          return this.options.onEvent(['ray', p.slot, x, y, x + Math.cos(angle!) * aimed.range, y + Math.sin(angle!) * aimed.range, p.weapon]);
        }
        this.freshShots.push({ id: --this.lastFresh, kind, x, y, dir, owner: p.slot, t0: this.now(keys.seq), ...aimed });
      },
      warp: (x0, y0, x1, y1) => first && this.options.onEvent(['warp', p.slot, x0, y0, x1, y1]),
      take: () => {
        if (arena.plant) return;
        const item = offered({ ...this.grid, items }, p);
        if (!item) return;
        takeItem(p, item);
        grab(item);
      },
      // The rest happens when the host says so.
      strike: () => {},
      kamikaze: () => {},
      charge: () => {},
      detonate: () => {},
      work: () => {},
      punish: () => {},
      block: () => {},
    };
    const btn = keys.btns[index] ?? 0;
    const step = arena.plant ? stepSoldier : stepPlayer;
    step(arena, p, keys.view >= 0 ? btn : frozen(btn, this.isPlant), keys.view, act);
    if (arena.plant) return; // what they pick up there comes from the host
    for (const item of collect({ ...this.grid, items }, p)) grab(item);
  }

  /** The world tick at which the host uses key press number `seq`. */
  private now(seq = this.seq) {
    return this.lead === null ? this.screen : Math.max(this.screen, seq + this.lead);
  }

  private die(e: GameEvent & ['die', ...unknown[]]) {
    const me = this.own.find((o) => o.player.slot === e[1]);
    if (!this.alive[e[1]]) return;
    this.alive[e[1]] = false;
    if (me) {
      me.player.alive = false;
      if (me.doomed !== null) return; // already shown
    }
    this.options.onEvent(e);
  }

  // --- Time ------------------------------------------------------------------

  advance(now: number) {
    const passed = this.last === null ? 0 : now - this.last;
    this.last = now;
    if (this.paused) return;
    this.behind = Math.min(this.behind + (passed * TPS) / 1000, 30);
    while (this.behind >= 1) {
      this.behind--;
      this.local++;
      this.tick();
    }
  }

  private moveScreenClock() {
    this.screenBefore = this.screen;
    const newest = this.snaps.at(-1);
    if (!newest || this.arrivals.length === 0) return;
    // If everything has come late for half a second, the host itself stalled: measure afresh.
    const recent = this.arrivals.filter((a) => a.at > this.local - TPS / 2);
    const max = (list: { offset: number }[]) => Math.max(...list.map((a) => a.offset));
    if (recent.length > 8 && max(this.arrivals) - max(recent) > 4) this.arrivals = recent;

    // The fastest packets show where the host's clock really is; the slowest ones show how
    // much slack is needed so that the next position has nearly always arrived in time.
    const offsets = this.arrivals.map((a) => a.offset).sort((a, b) => a - b);
    const best = offsets[offsets.length - 1];
    const late = best - offsets[Math.floor(offsets.length * 0.05)];
    const target = this.local + best - (this.gap + 1 + Math.min(late, 12));
    const error = target - this.screen;
    if (Math.abs(error) > TPS) this.screen = this.screenBefore = target;
    else this.screen += 1 + Math.max(-0.2, Math.min(0.3, error * 0.05));
    this.screen = Math.max(this.screenBefore, Math.min(this.screen, newest.tick + this.gap));
  }

  private tick() {
    this.moveScreenClock();

    const due = this.pending.filter(([tick]) => tick <= this.screen);
    if (due.length > 0) {
      this.pending = this.pending.filter(([tick]) => tick > this.screen);
      for (const [tick, e] of due) this.apply(tick, e);
    }
    this.moveBombs();
    this.forget();

    this.ghosts = this.waiting.filter((g) => g.until > this.local);
    for (const [id, g] of this.grabbed) if (g.until <= this.local) this.grabbed.delete(id); // the host disagreed
    this.freshShots = this.freshShots.filter((s) => this.now() - s.t0 < TPS);

    if (this.own.length === 0) return;
    const btns = this.own.map((me, i) => {
      const btn = this.options.keys(i);
      if (me.doomed !== null && this.local - me.doomed > TPS) me.doomed = null; // the host disagreed
      return me.doomed === null ? btn : 0;
    });
    // If news of an explosion or a broken brick is late, do not claim to have seen it.
    const view = Math.floor(Math.min(this.screen, this.complete));
    const keys: KeyTick = { seq: ++this.seq, view, btns };
    this.unconfirmed.push(keys);
    if (this.unconfirmed.length > 300) this.unconfirmed.shift();
    const arena = this.arena();
    const reach = farthest(this.rules);
    this.own.forEach((me, i) => {
      this.predict(arena, me, i, keys, true);
      me.mover.step(me.player.x, me.player.y, reach);
    });
    this.options.sendFast(encodeKeys(this.round, this.unconfirmed, this.cursors));
  }

  share(cursors: Spot[]) {
    this.cursors = this.options.mine.map((slot) => cursors.find((cursor) => cursor.slot === slot) ?? null);
  }

  /** Something reached the screen clock: change the picture and pass it on for sound. */
  private apply(tick: number, e: GameEvent) {
    switch (e[0]) {
      case 'tile':
        this.tiles[e[1]] = e[2];
        if (e[2] === FLOOR) this.opened.set(e[1], tick);
        this.blocks = this.blocks.filter(({ i }) => i !== e[1]);
        break;
      case 'block':
        this.blocks = this.blocks.filter(({ i }) => i !== e[1]);
        if (e[2] >= 0) this.blocks.push({ i: e[1], by: e[2] });
        break;
      case 'bomb':
        this.bombs.push({ id: e[1], x: e[2], y: e[3], owner: e[4], end: tick + e[5], hot: false });
        break;
      case 'hot': {
        const b = this.bombs.find((x) => x.id === e[1]);
        if (b) Object.assign(b, { hot: true, end: tick + e[2] });
        break;
      }
      case 'rest': {
        const b = this.bombs.find((x) => x.id === e[1]);
        if (b) Object.assign(b, { x: e[2], y: e[3] });
        break;
      }
      case 'bomb-': {
        const b = this.bombs.find((x) => x.id === e[1]);
        if (b && !this.isPlant) this.opened.set(tileAt(this.grid, b.x, b.y), tick);
        this.bombs = this.bombs.filter((x) => x !== b);
        break;
      }
      case 'satchel':
        this.charges.push({ id: e[1], x: e[2], y: e[3], owner: e[4] });
        break;
      case 'satchel-':
        this.charges = this.charges.filter((c) => c.id !== e[1]);
        break;
      case 'strike':
        this.strikes.push(e[1]);
        break;
      case 'strike-':
        // Not forgotten, only over: older key presses may have to be replayed with it.
        for (const s of this.strikes) if (s.id === e[1]) s.t1 = Math.min(s.t1, tick);
        break;
      case 'vortex':
        this.vortexes.push(e[1]);
        break;
      case 'item':
        this.items.push({ id: e[1], i: e[2], kind: e[3], n: e[4] });
        break;
      case 'item-': {
        this.items = this.items.filter((it) => it.id !== e[1]);
        const grab = this.grabbed.get(e[1]);
        this.grabbed.delete(e[1]);
        if (grab?.slot === e[2]) return; // already shown when you picked it up
        break;
      }
      case 'blast':
        this.blasts.add(e, tick);
        break;
      case 'die':
        this.die(e);
        return;
      case 'hill':
        if (this.hill) this.hill = { ...this.hill, there: e[1], held: e[2], tick };
        break;
      case 'end':
        this.winner = e[1];
        this.how = e[2] ?? null;
        // From now on it stands still.
        if (this.hill) this.hill = { ...this.hill, held: this.heldAt(tick), tick: Infinity };
        break;
      case 'smoke':
        this.smokes.push(e[1]);
        break;
      case 'fire':
        this.fires.push(e[1]);
        break;
      case 'fate':
        this.fates.set(e[1], { kind: e[2], end: tick + WHEEL_TICKS });
        break;
      case 'spawn': {
        this.alive[e[1]] = true;
        this.fates.delete(e[1]);
        const me = this.own.find((o) => o.player.slot === e[1]);
        if (me) me.doomed = null;
        break;
      }
      // Your own sounds and jumps already played the moment you pressed the key.
      case 'sfx':
        if (this.isMine(e[2])) return;
        break;
      case 'warp':
        if (this.isMine(e[1])) return;
        break;
    }
    this.options.onEvent(e);

    if (e[0] === 'blast') {
      // The host judges you by this same moment, so there is no need to wait for its answer.
      // With one team left the round is decided, here as well as there.
      const players = this.players.map((p) => ({ team: p.team, alive: this.alive[p.slot] }));
      const decided = this.winner !== null || (!this.isPlant && !this.hill && players.length > 1 && teamsLeft(players) < 2);
      const { friendlyFire } = this.options.world;
      const fire = { tiles: new Set(e[2]), burst: e[4] };
      for (const me of decided ? [] : this.own) {
        const p = me.player;
        if (!p.alive || me.doomed !== null || tick < this.safe[p.slot] || !isCaught(this.grid, fire, p, HALF)) continue;
        if (!canHurt({ players, friendlyFire }, e[3], p.slot)) continue;
        me.doomed = this.local;
        this.options.onEvent(['die', p.slot, e[3], e[1], p.x, p.y]);
      }
    }
  }

  private fateAt(slot: number, tick: number): Fate | null {
    const fate = this.fates.get(slot);
    if (!fate || !this.alive[slot]) return null;
    const spin = Math.max(0, fate.end - tick);
    const left = FATES[fate.kind].ticks - Math.max(0, tick - fate.end);
    return left > 0 ? { kind: fate.kind, spin, left } : null;
  }

  /** King of the hill: for how many ticks each team has been there by then. */
  private heldAt(tick: number) {
    const { there = [], held = [], tick: since = tick, goal = 0 } = this.hill ?? {};
    return held.map((ticks, team) => (there.length === 1 && there[0] === team ? Math.min(goal, ticks + Math.max(0, tick - since)) : ticks));
  }

  /** Things that are over are kept for two more seconds, for replaying older key presses. */
  private forget() {
    const old = this.screen - 2 * TPS;
    this.strikes = this.strikes.filter((s) => s.t1 > old);
    this.vortexes = this.vortexes.filter((v) => v.t1 > old);
    this.smokes = this.smokes.filter((s) => s.t1 > old);
    this.fires = this.fires.filter((f) => f.t1 > old);
    for (const [i, tick] of this.opened) if (tick < old) this.opened.delete(i);
  }

  /** The two snapshots around a moment on the screen clock, and how far between them it is. */
  private around(tick: number): [before: Snapshot, after: Snapshot, k: number] | null {
    const last = this.snaps.length - 1;
    if (last < 0) return null;
    for (let n = last; n > 0; n--) {
      const a = this.snaps[n - 1];
      const b = this.snaps[n];
      if (a.tick <= tick) return [a, b, Math.min(1.5, (tick - a.tick) / (b.tick - a.tick))];
    }
    return [this.snaps[0], this.snaps[0], 0];
  }

  private moveBombs() {
    const found = this.around(this.screen);
    if (!found) return;
    const [a, b, k] = found;
    if (b.bombs.size === 0) return;
    for (const bomb of this.bombs) {
      const to = b.bombs.get(bomb.id);
      if (!to) continue;
      const from = a.bombs.get(bomb.id) ?? to;
      bomb.x = from.x + (to.x - from.x) * Math.min(1, k);
      bomb.y = from.y + (to.y - from.y) * Math.min(1, k);
    }
  }

  // --- Picture ----------------------------------------------------------------

  frame(now: number): Frame {
    const since = this.last === null || this.paused ? 0 : ((now - this.last) * TPS) / 1000;
    const alpha = Math.min(1, this.behind + Math.max(0, since));
    const tick = this.screenBefore + (this.screen - this.screenBefore) * alpha;
    const shotTick = this.own.length > 0 ? this.now() - 1 + alpha : tick;

    return {
      tick,
      ...this.grid,
      tiles: this.tiles,
      items: this.floor,
      bombs: [
        ...this.bombs.map((b) => ({ x: b.x, y: b.y, fuse: b.end - tick, hot: b.hot, owner: b.owner })),
        ...this.waiting.map((g) => ({ x: g.x, y: g.y, fuse: g.end - tick, hot: false, owner: g.owner })),
      ],
      charges: this.charges,
      shots: [...this.shots.values(), ...this.freshShots].flatMap((s) => this.drawShot(s, shotTick)),
      strikes: this.strikes
        .filter((s) => tick >= s.t0 && tick < s.t1)
        .map((s) => ({ ...s, ...strikePosition(s, tick, strikeSpeed(s.kind)) })),
      vortexes: this.vortexes
        .filter((v) => tick >= v.t0 && tick <= v.t1)
        .map((v) => ({ x: v.x, y: v.y, left: v.t1 - tick })),
      blasts: this.blasts.visible(tick),
      players: this.players.map((p) => this.drawPlayer(p, tick, alpha)),
      teams: this.options.world.teams,
      friendlyFire: this.options.world.friendlyFire,
      party: this.party,
      sights: [],
      pointers: this.pointersAt(tick),
      reach: [],
      map: this.map,
      hill: this.hill,
      plant: this.plantIn(this.around(tick)?.[0]),
    };
  }

  /** The crosshairs of everybody else, in a party. */
  private pointersAt(tick: number): Spot[] {
    const [a, b, k] = this.around(tick) ?? [];
    if (!a || !b || k === undefined) return [];
    return b.players.flatMap(({ slot, cursor }) =>
      cursor && !this.isMine(slot) ? [{ slot, ...between(a.players[slot]?.cursor ?? cursor, cursor, Math.min(1, k)) }] : [],
    );
  }

  /** Works out where a shot is by now. Bullets and rockets are hidden once they hit something. */
  private drawShot(s: SeenShot, tick: number) {
    if (s.angle !== undefined) {
      const flown = Math.max(0, tick - s.t0) * SPEED[s.kind]! * DT;
      if (flown > s.range!) return [];
      const { id, kind, dir, angle, weapon } = s;
      return [{ id, kind, x: s.x + Math.cos(angle) * flown, y: s.y + Math.sin(angle) * flown, dir, angle, flown, weapon }];
    }
    const distance = Math.max(0, tick - s.t0) * shotSpeed(s.kind) * DT;
    const x = s.x + DX[s.dir] * distance;
    const y = s.y + DY[s.dir] * distance;
    const { width, height } = this.grid;
    if (x < -0.5 || y < -0.5 || x > width - 0.5 || y > height - 0.5) return [];
    if (s.kind === ShotKind.Bullet || s.kind === ShotKind.Rocket) {
      for (let d = 0.2; d <= distance + 0.1; d += 0.5) {
        const gx = Math.round(s.x + DX[s.dir] * d);
        const gy = Math.round(s.y + DY[s.dir] * d);
        if (this.tiles[tileAt(this.grid, gx, gy)] !== FLOOR || bombOn(this.bombs, gx, gy) || bombOn(this.charges, gx, gy)) return [];
      }
    }
    return [{ id: s.id, kind: s.kind, x, y, dir: s.dir }];
  }

  private drawPlayer(p: Player, tick: number, alpha: number): FramePlayer {
    const base = { slot: p.slot, team: p.team, name: p.name, color: p.color, isSafe: tick < this.safe[p.slot] };
    const me = this.own.find((o) => o.player.slot === p.slot);
    if (me) {
      const q = me.player;
      return {
        ...base,
        mine: true,
        alive: this.alive[p.slot] && me.doomed === null,
        ...me.mover.at(alpha),
        dir: q.dir,
        moving: q.moving,
        aiming: q.aiming,
        ax: q.ax,
        ay: q.ay,
        weapon: q.weapon,
        soldier: q.soldier,
        fate: q.fate,
      };
    }
    const fate = this.fateAt(p.slot, tick);
    const found = this.around(tick);
    const seen = (s: Snapshot): SeenPlayer | undefined => s.players[p.slot];
    const a = found && seen(found[0]);
    const b = found && seen(found[1]);
    if (!found || !a || !b) return { ...p, ...base, mine: false, alive: this.alive[p.slot], fate };
    const far = 1 + 1.2 * farthest(this.rules) * (found[1].tick - found[0].tick);
    const jumped = Math.abs(a.x - b.x) + Math.abs(a.y - b.y) > far;
    const k = jumped ? Math.floor(Math.min(1, found[2])) : found[2];
    const now = found[2] < 0.5 ? a : b;
    // The short way round.
    const turn = a.soldier && b.soldier ? Math.atan2(Math.sin(b.soldier.aim - a.soldier.aim), Math.cos(b.soldier.aim - a.soldier.aim)) : 0;
    return {
      ...base,
      mine: false,
      alive: this.alive[p.slot],
      x: a.x + (b.x - a.x) * k,
      y: a.y + (b.y - a.y) * k,
      dir: now.dir,
      moving: now.moving,
      aiming: now.aiming,
      ax: now.ax,
      ay: now.ay,
      weapon: now.weapon,
      fate,
      soldier: now.soldier && a.soldier && { ...now.soldier, aim: a.soldier.aim + turn * Math.min(1, k) },
    };
  }

  hud(): Hud {
    const newest = this.snaps.at(-1);
    const plant = this.plantIn(newest);
    const market = { tick: this.screen, map: this.map, ownScreens: !this.party };
    const { isWipeout } = this.options.world;
    const hill = this.hill && { ...this.hill, held: this.heldAt(this.screen) };
    const sides = { isWipeout, hill, winner: this.winner, players: this.players.map((p) => ({ team: p.team, alive: this.alive[p.slot] })) };
    return {
      countdown: Math.max(0, -this.screen / TPS),
      paused: this.paused,
      waiting: !this.paused && this.local - this.lastHeard > TPS * 1.5,
      buyTime: Math.ceil(buyTime(true, this.screen)),
      winner: this.winner,
      teams: this.options.world.teams,
      isWipeout,
      hill: showHill(hill),
      plant: showPlant(plant, this.map, this.screen, this.how),
      players: this.players.map((p) => {
        const me = this.own.find((o) => o.player.slot === p.slot);
        const q = me?.player ?? p;
        const soldier = me ? q.soldier : (newest?.players[p.slot]?.soldier ?? p.soldier);
        return {
          slot: p.slot,
          team: p.team,
          name: p.name,
          color: p.color,
          mine: me !== undefined,
          alive: this.alive[p.slot] && (me ? me.doomed === null : true),
          back: !this.alive[p.slot] && isAwaited(sides, p.team) && Number.isFinite(this.back[p.slot]) ? secondsUntil(this.back[p.slot], this.screen) : null,
          weapon: me ? q.weapon : (newest?.players[p.slot]?.weapon ?? p.weapon),
          ammo: q.ammo,
          flame: q.flame,
          freeLook: p.freeLook,
          broken: q.broken,
          loadout: q.loadout,
          chosen: q.chosen,
          offer: me && q.alive ? (this.isPlant ? gunOffer : offerFor)({ ...this.grid, items: this.floor }, q) : null,
          hasCharges: this.charges.some((c) => c.owner === p.slot),
          soldier: soldier && { health: soldier.health, money: soldier.money, kit: soldier.kit },
          job: me && q.alive ? jobOf({ map: this.map, plant }, q) : null,
          fate: showFate(me ? (q.alive ? q.fate : null) : this.fateAt(p.slot, this.screen)),
          wares: me && this.isPlant ? WARES.map((ware) => refusal(market, { ...q, alive: this.alive[p.slot] }, ware)) : [],
          refunds: me && this.isPlant ? WARES.map((ware) => canReturn(market, { ...q, alive: this.alive[p.slot] }, ware)) : [],
        };
      }),
    };
  }
}
