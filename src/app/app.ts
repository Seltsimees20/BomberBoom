// The conductor: which screen is showing, who is in the room, invites, and starting games.
//
// A room always belongs to one computer, the host, which also runs the game. A local game is
// simply a room that nobody else has joined.

import { audio } from '../audio/audio';
import { DEFAULT_ORDER, MAX_LOCAL, MAX_PLAYERS } from '../game/constants';
import { MAPS } from '../game/maps';
import { MODES, type Rules } from '../game/modes';
import type { DeathCause, Dir, GameEvent } from '../game/types';
import { Keyboard, type PlayerKeys } from '../input/keyboard';
import { isTouch } from '../input/touch';
import { Link, type CloseReason, type Signal } from '../net/link';
import { Mailbox, cleanName, isValidName, type NameState, type Route } from '../net/mailbox';
import { whereAmI, type Whereabouts } from '../net/place';
import { every } from '../net/ticker';
import { GuestSession } from '../play/guest';
import { HostSession } from '../play/host';
import { PROTOCOL, type FromGuest, type FromHost, type Room, type Seat } from '../play/messages';
import type { Session } from '../play/session';
import { Searcher, spaceFor, startDelay, type Ad, type Place } from './search';
import { allSlots, isOrder, keyAt, rulesOf, settings } from './settings';
import { Store } from './store';
import { loadNewerVersion } from './update';

export type Screen = 'home' | 'lobby' | 'modes' | 'search' | 'game' | 'settings';
/** absent: no answer yet, still trying. silent: gave up. */
export type SentState = 'sending' | 'waiting' | 'absent' | 'silent' | 'declined';

export interface Invite {
  id: string;
  from: string;
  host: string;
  code: string;
}

export interface AppState {
  screen: Screen;
  /** The username as typed, and whether it is free. */
  name: string;
  nameState: NameState;
  /** How the services that carry invites are doing. */
  routes: Route[];
  room: Room | null;
  /** This computer's number in the room. 0 is the host. */
  me: number;
  /** Whose room we are getting into, while connecting. */
  joining: string | null;
  /** Someone's link was opened before a username was picked. */
  waitingFor: string | null;
  invites: Invite[];
  sent: { name: string; state: SentState }[];
  toasts: { id: number; text: string; bad: boolean }[];
  session: Session | null;
  /** A guest's own menu. It does not stop the game. */
  menu: boolean;
  /** Searching for a game with `want` players, 0 for any number. */
  search: { want: number; since: number; /** How many are searching. */ people: number; /** No service carries the search. */ stuck: boolean } | null;
  /** When the game that was found starts (performance.now). */
  startsAt: number | null;
}

export interface Kill {
  id: number;
  victim: number;
  by: number;
  cause: DeathCause;
}

type Mail =
  | { k: 'invite'; id: string; host: string; code: string }
  | { k: 'invite-yes' | 'invite-no'; id: string }
  | { k: 'join'; id: string; code: string; v: number; s: Signal; want?: number }
  | { k: 'rtc'; id: string; s: Signal }
  | { k: 'no'; id: string; why: keyof typeof REFUSALS };

const REFUSALS = {
  closed: (host: string) => `${host} is not in a lobby any more.`,
  full: (host: string) => `${host}'s game is full.`,
  version: () => 'You have different versions of the game. Both reload the page and try again.',
};

const code = () => Math.random().toString(36).slice(2, 8);
/** Long enough that nobody can guess it. */
const secret = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
/** Where everybody meets who is searching for a game. Different versions cannot play together. */
const SQUARE = `bomberboom-search-${PROTOCOL}`;
const withoutWins = (seats: Seat[]) => seats.map((seat) => ({ ...seat, wins: 0 }));
/** Someone who has the page open answers within this time. */
const ANSWER_TIME = 6000;
/** An invite keeps trying for this long, in case their page opens or wakes up. */
const INVITE_TIME = 90_000;
/** A phone's screen stays on this long after the last touch, while waiting for friends. */
const AWAKE_TIME = 5 * 60_000;

interface GuestComputer {
  number: number;
  name: string;
  /** Identifies this connection attempt in the mail. */
  id: string;
  link: Link<FromGuest, FromHost>;
  order: number[];
  seated: boolean;
  /** How many players they were searching for. */
  want: number;
}

class App {
  readonly state: Store<AppState>;
  readonly kills = new Store<Kill[]>([]);
  /** The board listens here to add sparks and debris. */
  onEffect: ((e: GameEvent) => void) | null = null;
  /** The settings screen takes the next key press through this. Null means cancelled. */
  captureKey: ((key: string | null) => void) | null = null;

  private keyboard = new Keyboard();
  private mailbox: Mailbox;
  private guests = new Map<number, GuestComputer>();
  private uplink: { host: string; id: string; link: Link<FromHost, FromGuest> } | null = null;
  /** Connection details that got here before the letter they belong to. */
  private early = new Map<string, Signal[]>();
  private invited: { host: string; code: string } | null = null;
  private stopClock: (() => void) | null = null;
  private round = 0;
  private counter = 1;

  constructor() {
    this.state = new Store<AppState>({
      screen: 'home',
      name: settings.get().name,
      nameState: 'empty',
      routes: [],
      room: null,
      me: 0,
      joining: null,
      waitingFor: null,
      invites: [],
      sent: [],
      toasts: [],
      session: null,
      menu: false,
      search: null,
      startsAt: null,
    });
    this.mailbox = new Mailbox(
      () => this.nameChanged(),
      (from, body) => this.receive(from, body as Mail),
      (body) => this.searcher?.hear(body),
    );
  }

  /** Starts listening to the browser. Called once. */
  start() {
    addEventListener('keydown', (e) => this.keyDown(e));
    addEventListener('keyup', (e) => this.keyUp(e));
    addEventListener('pointerdown', () => audio.unlock());
    addEventListener('blur', () => this.keyboard.clear());
    addEventListener('hashchange', () => this.readLink());
    addEventListener('pagehide', () => this.leaveRoom());
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) return this.freshen();
      this.keyboard.clear();
      if (!this.isOnline) this.pause(true);
    });
    if (import.meta.env.PROD) setInterval(() => this.freshen(), 10 * 60_000);
    // For friends who have the game open in another tab.
    this.state.subscribe(() => {
      const [invite] = this.s.invites;
      document.title = invite ? `${invite.from} invites you!` : this.s.startsAt !== null ? 'Game found!' : 'BomberBoom';
    });
    settings.subscribe(() => this.sendOrder());
    setInterval(() => this.updatePings(), 2000);
    if (isTouch && 'wakeLock' in navigator) {
      addEventListener('pointerdown', () => (this.touched = performance.now()));
      setInterval(() => void this.stayAwake(), 3000);
    }
    this.readLink();
    if (this.state.get().name) this.mailbox.claim(this.state.get().name);
  }

  /** Loads a newer version of the game, but only when that disturbs nobody. */
  private freshen() {
    const busy = this.s.room !== null || this.s.joining !== null || this.s.invites.length > 0 || this.s.waitingFor !== null;
    if (import.meta.env.PROD && !busy && !document.hidden && !(document.activeElement instanceof HTMLInputElement)) void loadNewerVersion();
  }

  private touched = 0;
  private awake: WakeLockSentinel | null = null;

  /** Keeps a phone's screen on. A phone that dozes off misses invites and drops out of games. */
  private async stayAwake() {
    const waiting = this.s.room !== null || this.s.nameState === 'mine';
    const wanted = !document.hidden && (this.s.session !== null || (waiting && performance.now() - this.touched < AWAKE_TIME));
    if (wanted && (!this.awake || this.awake.released)) {
      this.awake = await navigator.wakeLock.request('screen').catch(() => null); // refused on low battery
    } else if (!wanted && this.awake) {
      void this.awake.release().catch(() => {});
      this.awake = null;
    }
  }

  private get s() {
    return this.state.get();
  }

  get isHost() {
    return this.s.me === 0;
  }

  get isOnline() {
    return this.guests.size > 0 || this.uplink !== null;
  }

  click() {
    audio.unlock();
    audio.play('uiClick');
  }

  toast(text: string, bad = false) {
    const id = this.counter++;
    this.state.update({ toasts: [...this.s.toasts.slice(-3), { id, text, bad }] });
    setTimeout(() => this.state.update({ toasts: this.s.toasts.filter((t) => t.id !== id) }), bad ? 8000 : 4000);
  }

  go(screen: Screen) {
    this.state.update({ screen });
  }

  // --- Username ---------------------------------------------------------------

  private typing: ReturnType<typeof setTimeout> | undefined;
  /** The person is done typing. Names remembered from last time count as done. */
  private confirmed = true;

  /** Called for every letter typed. Checks the name once the typing pauses. */
  typeName(name: string) {
    clearTimeout(this.typing);
    this.confirmed = false;
    const clean = cleanName(name);
    const nameState = clean === '' ? 'empty' : isValidName(clean) ? 'checking' : 'invalid';
    this.state.update({ name, nameState });
    if (nameState !== 'checking') this.mailbox.release();
    this.state.update({ nameState });
    if (nameState === 'checking') this.typing = setTimeout(() => this.mailbox.claim(clean), 450);
  }

  private nameChanged() {
    const { state, name, routes } = this.mailbox;
    this.state.update({ routes });
    // While somebody is still typing, the mailbox talks about the previous letters.
    if (cleanName(this.s.name) !== name) return;
    this.state.update({ nameState: state });
    if (state === 'mine' && settings.get().name !== name) settings.update({ name });
    if (this.confirmed) this.useName();
  }

  /** Done typing: continue with this name, now or as soon as it turns out to be free. */
  confirmName() {
    this.confirmed = true;
    this.useName();
  }

  private useName() {
    const name = this.username;
    if (!name) return;
    const { room } = this.s;
    if (room && this.isHost && !this.isOnline && room.host !== name) {
      this.setRoom({ ...room, host: name, seats: this.renumber(room.seats, name) });
    }
    if (this.invited) {
      const { host, code } = this.invited;
      this.invited = null;
      this.state.update({ waitingFor: null });
      this.join(host, code);
    }
  }

  /** Someone's link was opened, but the person would rather do something else. */
  forgetLink() {
    this.invited = null;
    this.state.update({ waitingFor: null });
  }

  private get username() {
    return this.s.nameState === 'mine' ? cleanName(this.s.name) : '';
  }

  // --- Room ---------------------------------------------------------------------

  openLobby() {
    this.confirmName();
    if (!this.s.room) this.openRoom(null);
    this.go('lobby');
  }

  /** A new room of our own, with nobody else in it yet. */
  private openRoom(seek: Room['seek']) {
    const room: Room = {
      host: this.username,
      code: code(),
      map: 0,
      // Strangers play by the ordinary rules.
      mode: seek ? 0 : settings.get().mode,
      rules: seek ? MODES[0].rules : rulesOf(settings.get().mode),
      playing: false,
      seats: [],
      lineup: [],
      seek,
      pings: {},
      relayed: [],
    };
    this.state.update({ me: 0 });
    this.setRoom({ ...room, seats: this.renumber([this.newSeat(0)], room.host) });
  }

  private newSeat(computer: number): Seat {
    return { id: this.counter++, name: '', computer, wins: 0 };
  }

  /** Names seats after their computer: Martin, Martin 2 ... or Player 1, Player 2 ... */
  private renumber(seats: Seat[], host = this.s.room?.host ?? '') {
    const count = new Map<number, number>();
    return seats.map((seat) => {
      const n = (count.get(seat.computer) ?? 0) + 1;
      count.set(seat.computer, n);
      const name = seat.computer === 0 ? host : (this.guests.get(seat.computer)?.name ?? '');
      return { ...seat, name: name ? (n === 1 ? name : `${name} ${n}`) : `Player ${n}` };
    });
  }

  /** Host only: changes the room and tells everyone. */
  private setRoom(room: Room) {
    this.state.update({ room });
    for (const g of this.guests.values()) if (g.seated) g.link.send({ t: 'room', room });
  }

  changeRoom(change: Partial<Pick<Room, 'map' | 'mode' | 'rules'>>) {
    if (!this.s.room || !this.isHost) return;
    this.setRoom({ ...this.s.room, ...change });
  }

  pickMode(mode: number) {
    settings.update({ mode });
    this.changeRoom({ mode, rules: rulesOf(mode) });
  }

  /** Changes the mode that is picked, also for the next time. Null: back to how it comes. */
  changeRules(rules: Rules | null) {
    const { room } = this.s;
    if (!room || !this.isHost) return;
    settings.update({ modes: settings.get().modes.map((old, mode) => (mode === room.mode ? rules : old)) });
    this.changeRoom({ rules: rulesOf(room.mode) });
  }

  /** Another player on this keyboard. */
  addLocalPlayer() {
    const { room, me } = this.s;
    if (!room) return;
    const mine = room.seats.filter((seat) => seat.computer === me).length;
    if (mine >= MAX_LOCAL || room.seats.length >= MAX_PLAYERS) return;
    if (this.isHost) this.setSeats([...room.seats, this.newSeat(0)]);
    else this.uplink?.link.send({ t: 'players', count: mine + 1 });
  }

  removeSeat(seat: Seat) {
    const { room, me } = this.s;
    if (!room) return;
    const same = room.seats.filter((other) => other.computer === seat.computer);
    if (!this.isHost) {
      if (seat.computer === me && same.length > 1) this.uplink?.link.send({ t: 'players', count: same.length - 1 });
    } else if (same.length > 1) {
      this.setSeats(room.seats.filter((other) => other.id !== seat.id));
    } else if (seat.computer !== 0) {
      const guest = this.guests.get(seat.computer);
      guest?.link.send({ t: 'bye', why: 'removed' });
      this.dropGuest(seat.computer);
    }
  }

  private setSeats(seats: Seat[]) {
    const { room } = this.s;
    if (!room) return;
    // When somebody leaves, the score starts over.
    const gone = room.seats.some((old) => !seats.some((seat) => seat.id === old.id));
    this.setRoom({ ...room, seats: this.renumber(gone ? withoutWins(seats) : seats) });
  }

  /** Anybody in the room can do this. */
  resetScore() {
    const { room } = this.s;
    if (!room) return;
    if (this.isHost) this.setRoom({ ...room, seats: withoutWins(room.seats) });
    else this.uplink?.link.send({ t: 'reset' });
  }

  private updatePings() {
    const { room } = this.s;
    if (!room || !this.isHost || this.guests.size === 0) return;
    const pings: Record<number, number> = {};
    for (const g of this.guests.values()) if (g.link.ping !== null) pings[g.number] = g.link.ping;
    const relayed = [...this.guests.values()].filter((g) => g.link.viaRelay).map((g) => g.number);
    this.setRoom({ ...room, pings, relayed });
  }

  leaveRoom() {
    this.endSearch();
    this.dropRoom();
    this.go('home');
  }

  /** Lets go of the room and of everybody in it. */
  private dropRoom() {
    this.endSession();
    if (this.uplink) {
      this.uplink.link.send({ t: 'bye' });
      this.uplink.link.close();
      this.uplink = null;
    }
    for (const g of this.guests.values()) {
      g.link.send({ t: 'bye', why: 'closed' });
      g.link.close();
    }
    this.guests.clear();
    for (const id of [...this.openInvites.keys()]) this.closeInvite(id);
    this.state.update({ room: null, me: 0, joining: null, startsAt: null, sent: [] });
  }

  // --- Searching for a game -------------------------------------------------------
  //
  // See search.ts for who goes where. Everybody has a room that others can join, or is a guest
  // in one. A room that is searching has `seek` set.

  private searcher: Searcher | null = null;
  private stopLooking: (() => void) | null = null;
  /** When somebody last came or left. */
  private changedAt = 0;
  private whereabouts: Whereabouts = { center: '', country: '' };

  /** Finds others who want to play with this many people. 0: any number is fine. */
  startSearch(want: number) {
    this.confirmName();
    if (!this.username) return;
    this.leaveRoom();
    settings.update({ want });
    void whereAmI().then((place) => (this.whereabouts = place));
    this.state.update({ screen: 'search', search: { want, since: performance.now(), people: 1, stuck: false } });
    this.searcher = new Searcher({
      now: () => performance.now(),
      room: () => this.searchRoom(),
      shout: (shout) => this.mailbox.shout(shout),
      move: (to, people) => this.moveOn(to, people),
    });
    this.mailbox.gather(SQUARE);
    this.openSearchRoom();
    this.stopLooking = every(400, () => this.lookAround());
  }

  cancelSearch() {
    this.leaveRoom();
    this.go('search');
  }

  private endSearch() {
    if (!this.searcher) return;
    this.searcher.leave();
    this.searcher = null;
    this.stopLooking?.();
    this.mailbox.gather('');
    this.state.update({ search: null, startsAt: null });
  }

  private openSearchRoom() {
    this.changedAt = performance.now();
    this.openRoom({ want: this.s.search?.want ?? 0, startsIn: null });
  }

  private get arriving() {
    return [...this.guests.values()].filter((g) => !g.seated).length;
  }

  private searchRoom() {
    const { room } = this.s;
    if (!room?.seek || !this.isHost) return null;
    const echo = Object.fromEntries(this.s.routes.flatMap((r) => (typeof r.echo === 'number' ? [[r.name, r.echo]] : [])));
    const place: Place = { ...this.whereabouts, zone: -new Date().getTimezoneOffset(), echo };
    return { host: room.host, code: room.code, want: room.seek.want, count: room.seats.length, arriving: this.arriving > 0, place };
  }

  /** Runs a few times per second while searching. */
  private lookAround() {
    this.searcher?.look();
    const { search, room } = this.s;
    if (!search || !this.searcher) return;
    const people = Math.max(this.searcher.people, room?.seats.length ?? 1);
    const stuck = !this.mailbox.canShout && performance.now() - search.since > 5000;
    if (people !== search.people || stuck !== search.stuck) this.state.update({ search: { ...search, people, stuck } });
    if (!room?.seek || !this.isHost) return;

    // Enough players: count down, and begin.
    const now = performance.now();
    const delay = startDelay(room.seek.want, room.seats.length);
    const startsAt = delay === null ? null : this.changedAt + delay;
    if (startsAt !== this.s.startsAt) {
      this.state.update({ startsAt });
      this.setRoom({ ...room, seek: { ...room.seek, startsIn: startsAt === null ? null : Math.max(0, startsAt - now) } });
    }
    // Somebody who is just connecting may still make it.
    if (startsAt === null || now < startsAt || (this.arriving > 0 && now < startsAt + 6000)) return;
    this.endSearch();
    this.setRoom({ ...room, seek: null });
    this.playRandom();
  }

  /** People came or left while searching: the game is for as many as they agree on. */
  private countSeekers() {
    const { room, search } = this.s;
    if (!room?.seek || !search) return;
    this.changedAt = performance.now();
    const want = search.want || [...this.guests.values()].find((g) => g.want)?.want || 0;
    if (want !== room.seek.want) this.setRoom({ ...room, seek: { ...room.seek, want } });
  }

  /** Sends the last ones who came to a better room. If that is everybody, we go there too. */
  private moveOn(to: Ad, people: number) {
    const { room } = this.s;
    if (!room) return;
    for (const seat of room.seats.slice(-people)) {
      this.guests.get(seat.computer)?.link.send({ t: 'move', host: to.host, code: to.code });
    }
    if (people >= room.seats.length) this.enter(to.host, to.code);
  }

  /** It did not work out with this one. On with the search, from a room of our own. */
  private searchOn(host: string, unreachable: boolean) {
    this.dropRoom();
    this.searcher?.failed(host, unreachable);
    this.openSearchRoom();
  }

  // --- Playing --------------------------------------------------------------------

  /** Host only. Without a map it plays the one that is set. */
  play(map?: number) {
    let { room } = this.s;
    if (!room || !this.isHost) return;
    this.endSession();
    room = { ...room, map: map ?? room.map, playing: true, lineup: room.seats.map((seat) => seat.id) };

    const orders = new Map([...this.guests].map(([number, g]) => [number, g.order]));
    const slotsOf = (computer: number) => room.seats.flatMap((seat, slot) => (seat.computer === computer ? [slot] : []));
    this.round = (this.round + 1) & 255;
    const session = new HostSession({
      round: this.round,
      map: room.map,
      rules: room.rules,
      seats: room.seats.map((seat) => ({
        name: seat.name,
        order: orders.get(seat.computer) ?? settings.get().order,
        // Whoever has a keyboard to themselves gets the arrow keys to look around with.
        freeLook: slotsOf(seat.computer).length === 1,
      })),
      mine: slotsOf(0),
      seed: Math.floor(Math.random() * 2 ** 31),
      keys: (index) => this.readKeys(index, slotsOf(0).length === 1),
      onEvent: this.show,
      onEnd: (winner) => this.countWin(winner),
    });
    this.setRoom(room);
    for (const g of this.guests.values()) if (g.seated) session.addGuest(g.number, g.link, slotsOf(g.number));
    this.attach(session);
  }

  playRandom() {
    const { room } = this.s;
    if (!room) return;
    const other = Math.floor(Math.random() * (MAPS.length - 1));
    this.play(other >= room.map ? other + 1 : other);
  }

  private attach(session: Session) {
    this.kills.set([]);
    this.keyboard.clear();
    (document.activeElement as HTMLElement | null)?.blur?.();
    this.state.update({ session, screen: 'game', menu: false });
    this.stopClock = every(16, () => session.advance(performance.now()));
    audio.play('gameStart');
    audio.playMusic(session.map);
  }

  private endSession() {
    this.stopClock?.();
    this.stopClock = null;
    audio.playMusic(null);
    if (this.s.session) this.state.update({ session: null, menu: false });
  }

  /** Someone alone at a keyboard walks with the first set of keys and looks with the second. */
  private readKeys(index: number, alone: boolean) {
    const { players, weapons } = settings.get().controls;
    const picks = index === 0 ? weapons.map((key, place) => [key, `pick ${place}`]) : [];
    if (alone) return this.keyboard.sampleFreeLook(players[0], players[1], picks);
    return this.keyboard.sample([players[index]], picks);
  }

  /** A click or tap on the first player's weapon bar. */
  pickWeapon(place: number) {
    this.keyboard.tap(`pick ${place}`);
  }

  /** The mouse, or a finger, moved or clicked. See Keyboard.point. */
  point(dir: Dir, tile: number | null, click: boolean) {
    this.keyboard.point(dir, tile, click);
  }

  turn(dir: Dir) {
    this.keyboard.turn(dir);
  }

  private countWin(winner: number) {
    const { room } = this.s;
    if (!room || winner < 0) return;
    const id = room.lineup[winner];
    this.setRoom({ ...room, seats: room.seats.map((seat) => (seat.id === id ? { ...seat, wins: seat.wins + 1 } : seat)) });
  }

  backToLobby() {
    const { room } = this.s;
    if (!room || !this.isHost) return;
    this.endSession();
    this.setRoom({ ...room, playing: false });
    for (const g of this.guests.values()) g.link.send({ t: 'lobby' });
    this.go('lobby');
  }

  /** The host pauses the game for everyone. A guest only opens their own menu. */
  pause(on: boolean) {
    const { session } = this.s;
    if (!session || session.hud().winner !== null) return;
    if (session instanceof HostSession) {
      session.setPaused(on);
      this.keyboard.flush();
    } else this.state.update({ menu: on });
  }

  private togglePause() {
    const { session, menu } = this.s;
    if (session) this.pause(session instanceof HostSession ? !session.hud().paused : !menu);
  }

  /** Everything that happens in the game passes here: play its sound, show its effect. */
  private show = (e: GameEvent) => {
    const { session } = this.s;
    switch (e[0]) {
      case 'sfx':
        audio.play(e[1]);
        break;
      case 'blast':
        audio.play('explosion');
        break;
      case 'item-':
        audio.play('powerUp');
        break;
      case 'die': {
        audio.play('playerDie');
        const kill = { id: this.counter++, victim: e[1], by: e[2], cause: e[3] };
        this.kills.set([...this.kills.get().slice(-4), kill]);
        setTimeout(() => this.kills.set(this.kills.get().filter((k) => k !== kill)), 5000);
        break;
      }
      case 'end':
        audio.playMusic(null);
        audio.play(e[1] >= 0 ? 'victory' : 'gameOver');
        break;
    }
    if (session) this.onEffect?.(e);
  };

  // --- Keyboard ----------------------------------------------------------------------

  private keyDown(e: KeyboardEvent) {
    audio.unlock();
    if (this.captureKey) {
      e.preventDefault();
      const capture = this.captureKey;
      this.captureKey = null;
      capture(e.code === 'Escape' ? null : e.code);
      return;
    }
    if (e.target instanceof HTMLInputElement && e.target.type === 'text') return;
    const { controls, muted } = settings.get();
    const { session, screen } = this.s;

    if (e.code === controls.mute && !e.repeat) {
      settings.update({ muted: !muted });
      audio.play('uiClick');
      return;
    }
    if (screen !== 'game' || !session || e.ctrlKey || e.metaKey) return;
    // On the pause and result screens, a selected button works as usual. During play it must not
    // catch the fire key.
    const { paused, winner } = session.hud();
    const onButton = e.target instanceof HTMLButtonElement && ['Space', 'Enter', 'Tab'].includes(e.code);
    if (onButton && (paused || winner !== null || this.s.menu)) return;
    if (allSlots(controls).some((slot) => keyAt(controls, slot) === e.code)) e.preventDefault();
    if (e.repeat) return;
    if (e.code === controls.pause || e.code === 'Escape') this.togglePause();
    else this.keyboard.down(e.code);
  }

  /** On-screen buttons act as the first player's keys, and those for looking as the second's. */
  touch(action: keyof PlayerKeys, down: boolean, set = 0) {
    const key = settings.get().controls.players[set][action];
    if (down) this.keyboard.down(key);
    else this.keyboard.up(key);
  }

  private keyUp(e: KeyboardEvent) {
    // On a Mac, keys released while Cmd is down never report back.
    if (e.code.startsWith('Meta')) this.keyboard.clear();
    this.keyboard.up(e.code);
  }

  // --- Invites ------------------------------------------------------------------------

  /** Resolves to whether it arrived. */
  private mail(to: string, mail: Mail, patience?: number, stop?: AbortSignal) {
    return this.mailbox.send(to, mail, patience, stop);
  }

  /** Sends a test letter through every service that carries invites. */
  testRoutes() {
    this.mailbox.test();
  }

  inviteLink() {
    const { room } = this.s;
    return room ? `${location.origin}${location.pathname}#join=${encodeURIComponent(room.host)}.${room.code}` : '';
  }

  private readLink() {
    const match = /^#join=(.+)\.([a-z0-9]+)$/.exec(location.hash);
    if (!match) return;
    history.replaceState(null, '', location.pathname + location.search);
    let host: string;
    try {
      host = cleanName(decodeURIComponent(match[1]));
    } catch {
      return;
    }
    if (!isValidName(host)) return;
    if (this.username) this.join(host, match[2]);
    else {
      this.invited = { host, code: match[2] };
      this.state.update({ waitingFor: host });
    }
  }

  private setSent(name: string, state: SentState | null) {
    const same = (other: { name: string }) => other.name.toLowerCase() === name.toLowerCase();
    const rest = this.s.sent.filter((s) => !same(s));
    this.state.update({ sent: state ? [...rest, { name, state }] : rest });
  }

  /** Anyone in the room can invite, not only the host. */
  invite(typed: string) {
    const { room } = this.s;
    const name = cleanName(typed);
    if (!room || !this.username || !isValidName(name)) return;
    if (name.toLowerCase() === this.username.toLowerCase()) return this.toast('That is you.', true);
    if (room.seats.some((seat) => seat.name.toLowerCase() === name.toLowerCase())) {
      return this.toast(`${name} is already here.`, true);
    }
    for (const [id, open] of this.openInvites) if (open.name.toLowerCase() === name.toLowerCase()) this.closeInvite(id);

    const id = code();
    const stop = new AbortController();
    this.openInvites.set(id, { name, stop });
    this.setSent(name, 'sending');
    const state = () => (this.openInvites.has(id) ? this.s.sent.find((s) => s.name === name)?.state : undefined);
    const letter = { k: 'invite', id, host: room.host, code: room.code } as const;
    void this.mail(name, letter, INVITE_TIME, stop.signal).then((arrived) => arrived && state() && this.setSent(name, 'waiting'));
    setTimeout(() => state() === 'sending' && this.setSent(name, 'absent'), ANSWER_TIME);
    setTimeout(() => {
      if (state()) this.setSent(name, state() === 'absent' ? 'silent' : null);
      this.closeInvite(id);
    }, INVITE_TIME);
  }

  /** Invites that are on their way or waiting for an answer. */
  private openInvites = new Map<string, { name: string; stop: AbortController }>();

  private closeInvite(id: string) {
    this.openInvites.get(id)?.stop.abort();
    this.openInvites.delete(id);
  }

  answerInvite(invite: Invite, yes: boolean) {
    this.state.update({ invites: this.s.invites.filter((i) => i.id !== invite.id) });
    this.mail(invite.from, { k: yes ? 'invite-yes' : 'invite-no', id: invite.id });
    if (!yes) return;
    this.forgetLink();
    this.confirmName();
    this.join(invite.host, invite.code);
  }

  private receive(from: string, mail: Mail) {
    switch (mail.k) {
      case 'invite': {
        if (typeof mail.host !== 'string' || !isValidName(mail.host) || typeof mail.code !== 'string') return;
        const invite = { id: mail.id, from, host: mail.host, code: mail.code };
        this.state.update({ invites: [...this.s.invites.filter((i) => i.from !== from), invite].slice(-3) });
        audio.play('powerUp');
        navigator.vibrate?.(200);
        setTimeout(() => this.state.update({ invites: this.s.invites.filter((i) => i.id !== invite.id) }), INVITE_TIME);
        break;
      }
      case 'invite-yes':
      case 'invite-no': {
        const { name } = this.openInvites.get(mail.id) ?? {};
        if (name?.toLowerCase() !== from.toLowerCase()) break;
        this.setSent(name, mail.k === 'invite-no' ? 'declined' : null);
        this.closeInvite(mail.id);
        break;
      }
      case 'join':
        this.answerJoin(from, mail);
        break;
      case 'rtc': {
        const { link } = [this.uplink, ...this.guests.values()].find((other) => other?.id === mail.id) ?? {};
        if (link) link.signal(mail.s);
        else {
          this.early.set(mail.id, [...(this.early.get(mail.id) ?? []), mail.s]);
          setTimeout(() => this.early.delete(mail.id), 20_000);
        }
        break;
      }
      case 'no':
        if (this.uplink?.id === mail.id) this.leaveWith(this.uplink.host, (REFUSALS[mail.why] ?? REFUSALS.closed)(this.uplink.host));
        break;
    }
  }

  // --- Host side of a connection --------------------------------------------------------

  private answerJoin(name: string, mail: Mail & { k: 'join' }) {
    const { room } = this.s;
    const refuse = (why: keyof typeof REFUSALS) => this.mail(name, { k: 'no', id: mail.id, why });
    if (mail.v !== PROTOCOL) return refuse('version');
    if (!room || !this.isHost || mail.code !== room.code) return refuse('closed');

    // The same person again, for example after reloading the page: the new connection counts.
    for (const g of this.guests.values()) if (g.name.toLowerCase() === name.toLowerCase()) this.dropGuest(g.number, true);
    const { arriving } = this;
    const count = (this.s.room?.seats.length ?? 0) + arriving;
    if (count >= MAX_PLAYERS) return refuse('full');
    const want = Number(mail.want) || 0;
    if (room.seek && spaceFor({ want: room.seek.want, count }, { want, count: 1 }) === 0) return refuse('full');

    let number = 1;
    while (this.guests.has(number)) number++;
    const link = new Link<FromGuest, FromHost>(false, mail.id, {
      onSignal: (s) => this.mail(name, { k: 'rtc', id: mail.id, s }),
      onOpen: () => this.seatGuest(number),
      onMessage: (message) => this.fromGuest(number, message),
      onFast: (data) => {
        const { session } = this.s;
        if (session instanceof HostSession) session.onKeys(number, data);
      },
      onClose: () => this.dropGuest(number),
    });
    this.guests.set(number, { number, name, id: mail.id, link, order: DEFAULT_ORDER, seated: false, want });
    for (const s of [mail.s, ...(this.early.get(mail.id) ?? [])]) link.signal(s);
  }

  private seatGuest(number: number) {
    const { room, session } = this.s;
    const guest = this.guests.get(number);
    if (!guest || !room) return;
    guest.seated = true;
    this.setSent(guest.name, null);
    const seats = this.renumber([...room.seats, this.newSeat(number)]);
    guest.link.send({ t: 'welcome', you: number, room: { ...room, seats } });
    this.setRoom({ ...room, seats });
    this.countSeekers();
    if (session instanceof HostSession) {
      session.addGuest(number, guest.link, []); // watches this round, plays the next
      this.toast(`${guest.name} is here and plays from the next round.`);
    } else audio.play('powerUp');
  }

  private fromGuest(number: number, message: FromGuest) {
    const { room } = this.s;
    const guest = this.guests.get(number);
    if (!guest || !room) return;
    if (message.t === 'bye') this.dropGuest(number);
    else if (message.t === 'order') {
      if (isOrder(message.order)) guest.order = message.order;
    } else if (message.t === 'reset') {
      this.resetScore();
      this.toast(`${guest.name} reset the score.`);
    } else if (message.t === 'players') {
      const theirs = room.seats.filter((seat) => seat.computer === number);
      const others = room.seats.length - theirs.length;
      const count = Math.max(1, Math.min(MAX_LOCAL, MAX_PLAYERS - others, Math.floor(message.count) || 1));
      const extra = Array.from({ length: Math.max(0, count - theirs.length) }, () => this.newSeat(number));
      const gone = theirs.slice(count).map((seat) => seat.id);
      this.setSeats([...room.seats.filter((seat) => !gone.includes(seat.id)), ...extra]);
    }
  }

  private dropGuest(number: number, quietly = false) {
    const guest = this.guests.get(number);
    if (!guest) return;
    this.guests.delete(number);
    guest.link.close();
    const { session, room } = this.s;
    if (session instanceof HostSession) session.removeGuest(number);
    if (room && guest.seated) {
      this.setSeats(room.seats.filter((seat) => seat.computer !== number));
      if (!quietly && this.s.screen !== 'lobby' && !this.s.search) this.toast(`${guest.name} left.`);
      this.countSeekers();
    }
  }

  // --- Guest side of a connection ---------------------------------------------------------

  join(host: string, roomCode: string) {
    if (host.toLowerCase() === this.username.toLowerCase()) return this.toast('That is your own lobby.', true);
    this.leaveRoom();
    this.enter(host, roomCode);
  }

  /** Goes to somebody's room, also in the middle of a search. */
  private enter(host: string, roomCode: string) {
    this.dropRoom();
    const id = secret();
    const want = this.s.search?.want;
    let called = false;
    const link = new Link<FromHost, FromGuest>(true, id, {
      onSignal: (s) => {
        if (called) return void this.mail(host, { k: 'rtc', id, s });
        called = true;
        void this.mail(host, { k: 'join', id, code: roomCode, v: PROTOCOL, s, want }).then((arrived) => {
          if (!arrived && this.uplink?.id === id) this.leaveWith(host, `${host} does not answer. Their page has to be open.`, true);
        });
      },
      onOpen: () => {},
      onMessage: (message) => this.fromHost(message),
      onFast: (data) => {
        const { session } = this.s;
        if (session instanceof GuestSession) session.onSnapshot(data, performance.now());
      },
      onClose: (why) => this.lostHost(host, why),
    });
    this.uplink = { host, id, link };
    if (!this.s.search) this.state.update({ joining: host });
  }

  cancelJoin() {
    this.leaveRoom();
  }

  private lostHost(host: string, why: CloseReason) {
    if (!this.uplink) return;
    const text =
      why === 'unreachable'
        ? `Could not connect to ${host}. One of your networks blocks it. Both open Settings and click Check to see more.`
        : why === 'lost'
          ? `Lost the connection to ${host}.`
          : `${host} closed the room.`;
    this.leaveWith(host, text, why === 'unreachable');
  }

  private leaveWith(host: string, text: string, unreachable = false) {
    if (this.s.search) return this.searchOn(host, unreachable);
    this.leaveRoom();
    this.toast(text, true);
  }

  private sendOrder() {
    this.uplink?.link.send({ t: 'order', order: settings.get().order });
  }

  private fromHost(message: FromHost) {
    const { session } = this.s;
    switch (message.t) {
      case 'welcome':
        this.state.update({ room: message.room, me: message.you, joining: null, screen: this.s.search ? 'search' : 'lobby' });
        this.sendOrder();
        break;
      case 'room': {
        const { seek } = message.room;
        const before = this.s.room?.seek?.startsIn;
        this.state.update({ room: message.room });
        if (!seek || seek.startsIn === null) this.state.update({ startsAt: null });
        else if (seek.startsIn !== before) this.state.update({ startsAt: performance.now() + seek.startsIn });
        break;
      }
      case 'move':
        if (this.s.search) this.enter(message.host, message.code);
        break;
      case 'start': {
        this.endSearch();
        this.endSession();
        const { mine } = message;
        this.attach(
          new GuestSession({
            round: message.round,
            mine,
            world: message.world,
            keys: (index) => this.readKeys(index, mine.length === 1),
            sendFast: (data) => this.uplink?.link.sendFast(data),
            onEvent: this.show,
          }),
        );
        break;
      }
      case 'lobby':
        this.endSession();
        this.go('lobby');
        break;
      case 'bye': {
        const host = this.uplink?.host ?? 'The host';
        this.leaveWith(host, message.why === 'removed' ? `${host} removed you from the room.` : `${host} closed the room.`);
        break;
      }
      default:
        if (message.t === 'pause') this.keyboard.flush();
        if (session instanceof GuestSession) session.onMessage(message);
    }
  }
}

export const app = new App();
