// The conductor: which screen is showing, who is in the room, invites, and starting games.
//
// A room always belongs to one computer, the host, which also runs the game. A local game is
// simply a room that nobody else has joined.

import { OWN_SOUNDS, audio, voice, type Mic } from '../audio/audio';
import { isVoice, signVoice, speakerOf } from '../net/packets';
import type { SfxName } from '../audio/names';
import { BOT_ORDER, Bot, LEVELS, recruit } from '../game/bots';
import { MAX_LOCAL, MAX_PLAYERS, TPS, WEAPONS, WHEEL_REST, WHEEL_TICKS } from '../game/constants';
import { pickMap } from '../game/maps';
import { MODES, isUsual, mapsFor, type Rules } from '../game/modes';
import { COUNTER, FREEZE_TICKS, GUNS, QUIET_RANGE, THROW_RANGE, addRecord, countRound, freshOutfit, gridOf, isGun, newMatch, nextRound, outfitOf, outfitsAfter, richOutfit, type Match, type Outfit } from '../game/plant';
import { slotsOf } from '../game/shop';
import { TEAM_COUNTS, fillTeams, punisherOf, teamSize } from '../game/teams';
import { AIMING, BTN_PACE, mergeInput, packOrders, type DeathCause, type Dir, type Ending, type GameEvent, type Point } from '../game/types';
import { Pads, padLabel, type Pad } from '../input/gamepad';
import { Hands, atKeyboard, describePad, findWishes, type Hand, type Wish } from '../input/hands';
import { ClickGuard, Keyboard, MouseClock, type PlayerKeys } from '../input/keyboard';
import { hideRing, keepRing, moveRing, pressBack, pressExtra, pressMain, pressRing, showRing } from '../input/ring';
import { isTouch } from '../input/touch';
import { Link, type CloseReason, type Signal } from '../net/link';
import { Mailbox, cleanName, isValidName, type NameState, type Route } from '../net/mailbox';
import { whereAmI, type Whereabouts } from '../net/place';
import { every } from '../net/ticker';
import { GuestSession } from '../play/guest';
import { HostSession } from '../play/host';
import { NOBODY, PROTOCOL, type FromGuest, type FromHost, type GameKind, type HillRoom, type PlantRoom, type Room, type Seat, type VoiceRule } from '../play/messages';
import type { Session } from '../play/session';
import { blinded, type Camera } from '../play/sight';
import { Crier, RoomList, type ListedRoom, type OpenRoom, type Place } from './search';
import { allSlots, isOrder, keyAt, padMapOf, rulesOf, settings, type PlantSettings } from './settings';
import { Store } from './store';
import { loadNewerVersion } from './update';

export type Screen = 'home' | 'lobby' | 'modes' | 'rooms' | 'game' | 'settings' | 'help';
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
  /** What the room browser shows. stuck: none of the services that carry the news is there. */
  rooms: { list: ListedRoom[]; status: 'looking' | 'ready' | 'stuck' };
  /** The buy menu is open for this player at this computer, counting from 0. */
  buying: number | null;
  /** Somebody who joined while this tab was in the background. */
  arrival: string | null;
  /** What each player at this computer plays with. */
  hands: Hand[];
  /** Whether somebody alone here has used their controller last, and not the keyboard. */
  usesPad: boolean;
  /** The walk button of the thumb pads is on. */
  pacing: boolean;
  /** Somebody moves the buttons on the screen of their phone. */
  isArranging: boolean;
  /** Somebody holds Tab to see the score. Only in bomb plant mode. */
  isPeeking: boolean;
}

export type Kill = { id: number; victim: number; by: number } & (
  | { cause: DeathCause; fate?: undefined }
  /** Not dead yet, but caught with an auto clicker. This is what they get. */
  | { cause?: undefined; fate: number }
);

type Mail =
  | { k: 'invite'; id: string; host: string; code: string }
  | { k: 'invite-yes' | 'invite-no'; id: string }
  | { k: 'join'; id: string; code: string; v: number; s: Signal }
  | { k: 'rtc'; id: string; s: Signal }
  | { k: 'no'; id: string; why: keyof typeof REFUSALS };

const REFUSALS = {
  closed: (host: string) => `${host} is not in a lobby any more.`,
  full: (host: string) => `${host}'s room is full.`,
  removed: (host: string) => `${host} removed you from the room.`,
  version: () => 'You have different versions of the game. Both reload the page and try again.',
};

const code = () => Math.random().toString(36).slice(2, 8);
/** Long enough that nobody can guess it. */
const secret = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
/** Where open rooms are made known. Different versions cannot play together. */
const SQUARE = `bomberboom-rooms-${PROTOCOL}`;
/** Bomb plant mode, as it was played last. */
const newPlantRoom = (): PlantRoom => {
  const { map, target, speed, pace } = settings.get().plant;
  return { map, target, speed, pace, match: null };
};
/** And King of the hill. */
const newHillRoom = (): HillRoom => ({ ...settings.get().hill });
/** How fast a controller scrolls, in pixels per second. */
const SCROLL_SPEED = 900;
/** How many teams there are in bomb plant mode. */
const SIDES = 2;
/** Of whoever plants or defuses. Both sides hear them, everywhere. */
const WORK_SOUNDS: SfxName[] = ['planting', 'keypad', 'defusing', 'tools', 'letGo'];
const QUIET_SOUNDS: SfxName[] = Object.values(GUNS).flatMap((gun) => (gun.isQuiet ? [gun.sound] : []));
/** What bots are called, the first one first. */
const BOT_NAMES = ['Bot Bolt', 'Bot Chip', 'Bot Zap', 'Bot Rust', 'Bot Cog', 'Bot Byte', 'Bot Nut', 'Bot Volt'];
/** How many can play at one computer. */
const localPlayers = (room: Room) => (room.plant ? 1 : MAX_LOCAL);
/** Bots make way when there are more people than places. */
const withoutSpareBots = (seats: Seat[]) => {
  const bots = seats.filter((seat) => seat.bot !== null);
  const spare = bots.slice(bots.length - Math.max(0, seats.length - MAX_PLAYERS));
  return seats.filter((seat) => !spare.includes(seat));
};
const withoutWins = (room: Room): Room => ({
  ...room,
  seats: room.seats.map((seat) => ({ ...seat, wins: 0 })),
  teamWins: room.teamWins.map(() => 0),
});
/** Nobody touches one of the thumb pads. */
const NO_THUMB: { angle: number | null; lean: number } = { angle: null, lean: 0 };
/** The rules that count for the round that is on. In bomb plant mode blocks drop nothing. */
const liveRules = ({ rules, plant }: Room) => (plant ? { ...rules, drops: 0, speed: plant.speed, pace: plant.pace } : rules);
/** The maps that can come up by chance: those that the host has selected, as far as they go with the mode. */
/** How many teams there can be in each game. Without teams nobody could come back in Team wipeout. */
export const teamCountsOf = (game: GameKind) => TEAM_COUNTS.filter((teams) => (game === 'plant' ? teams === SIDES : teams > 0 || game !== 'wipeout'));

export const mapsOf = ({ mode, rules, hill }: Room) => mapsFor(mode, rules, hill !== null);
export const choicesOf = (room: Room) => mapsOf(room).filter((map) => room.pool.includes(map));
/** Changes the map if it does not go with the mode, or with the game. */
const withMap = (room: Room): Room => {
  const maps = mapsOf(room);
  return maps.includes(room.map) ? room : { ...room, map: maps[0] };
};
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
  /** All weapons in the order that they want them, for each of the players there. */
  orders: number[][];
  seated: boolean;
  /** Up to when the pieces of voice from there have been counted, see passVoice. */
  spoken: number;
}

/** More voices than this at once nobody understands, and the host's connection has to carry all of them. */
const MOST_VOICES = 4;

class App {
  readonly state: Store<AppState>;
  readonly kills = new Store<Kill[]>([]);
  /** The board listens here to add sparks and debris. */
  onEffect: ((e: GameEvent) => void) | null = null;
  /** How loud something is on a big map, from 0 to 1. The board knows, because it knows what is in view. */
  ear: Pick<Camera, 'loudness' | 'sideOf'> | null = null;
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
  /** Counts the rounds that are played here, so that nobody mixes them up. Which song there is depends on it, too: that is why it
   *  does not always begin with the same number. */
  private round = Math.floor(Math.random() * 256);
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
      rooms: { list: [], status: 'looking' },
      buying: null,
      arrival: null,
      hands: [],
      usesPad: false,
      pacing: false,
      isArranging: false,
      isPeeking: false,
    });
    this.mailbox = new Mailbox(
      () => this.nameChanged(),
      (from, body) => this.receive(from, body as Mail),
      (body) => this.hearShout(body),
    );
  }

  /** Starts listening to the browser. Called once. */
  start() {
    addEventListener('keydown', (e) => this.keyDown(e));
    addEventListener('keyup', (e) => this.keyUp(e));
    addEventListener('pointerdown', (e) => {
      audio.unlock();
      // In a game on a phone the thumb pads come back. With a controller they are only in the way.
      if (e.pointerType === 'touch' && this.s.screen === 'game' && this.s.usesPad) this.state.update({ usesPad: false });
    });
    voice.onPiece = (data) => this.sendVoice(data);
    voice.state.subscribe(() => {
      const { mic, lost } = voice.state.get();
      if (lost && lost !== this.lastLost) {
        this.toast(`${lost} is not connected. The game uses the default microphone.`);
        this.lastLost = lost; // once is enough
      }
      if (mic === this.lastMic) return;
      this.lastMic = mic;
      // The lobby and the settings have their own line about it.
      if (this.s.screen === 'lobby' || this.s.screen === 'settings') return;
      if (mic === 'gone') this.toast('Your microphone is gone. Click the microphone to use another one.', true);
      if (mic === 'refused') this.toast('Your browser does not let this page use the microphone. You can allow it at the left of the address.', true);
      if (mic === 'missing') this.toast('There is no microphone that this browser can use.', true);
    });
    addEventListener('blur', () => {
      voice.hold(false);
      this.keyboard.clear();
      this.peek(false);
    });
    addEventListener('hashchange', () => this.readLink());
    addEventListener('pagehide', () => this.leaveRoom());
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        this.state.update({ arrival: null });
        return this.freshen();
      }
      this.keyboard.clear();
      if (!this.isOnline) this.pause(true);
    });
    if (import.meta.env.PROD) {
      setInterval(() => this.freshen(), 10 * 60_000);
      // It may have started from what was stored here, because the network was slow or not there at all.
      setTimeout(() => this.freshen(), 6000);
      addEventListener('online', () => this.freshen());
    }
    // For friends who have the game open in another tab.
    this.state.subscribe(() => {
      const { invites: [invite], arrival } = this.s;
      document.title = invite ? `${invite.from} invites you!` : arrival ? `${arrival} joined you!` : 'BomberBoom';
      this.mindRooms();
      this.mindHands();
      this.mindVoices();
    });
    addEventListener('gamepadconnected', () => this.watchPads());
    addEventListener('pointermove', (e) => this.moveMouse(e));
    addEventListener('pointermove', (e) => {
      // Between two pictures it has often moved several times, and only here one hears of all of them.
      if (e.pointerType === 'mouse') this.mouseClock.move((e.getCoalescedEvents?.() ?? []).map((move) => move.timeStamp));
    });
    let { orders } = settings.get();
    settings.subscribe(() => {
      if (settings.get().orders === orders) return;
      ({ orders } = settings.get());
      this.sendOrders();
    });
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

  /** From the settings or the tutorial to where we came from: into the game, if there is one. */
  goBack() {
    const { session, room } = this.s;
    this.keyboard.clear();
    this.go(session ? 'game' : room ? 'lobby' : 'home');
  }

  // --- Voice chat ---------------------------------------------------------------
  //
  // Everybody sends what they say to the host, and the host passes it on to all who may hear it.

  /** Whether voice chat is on. In a game only if there is somebody to talk to, and not if everybody is in the same room with
   *  one big screen anyway. */
  get canTalk() {
    const { room, session } = this.s;
    return room !== null && room.host !== '' && room.voice !== 'off' && !room.party && (this.isOnline || !session);
  }

  /** From the lobby straight to the list of microphones. */
  chooseMic() {
    this.go('settings');
    requestAnimationFrame(() => document.getElementById('microphone')?.scrollIntoView({ block: 'center' }));
  }

  /** Somebody clicks on the microphone. */
  switchMic() {
    audio.unlock();
    const { mic } = voice.state.get();
    voice.setMic(mic !== 'on' && mic !== 'asking');
  }

  private computers: number[] = [];
  private lastMic: Mic = 'off';
  private lastLost: string | null = null;

  /** The microphone does not stay on when nobody is meant to hear it, and whoever leaves is forgotten. */
  private mindVoices() {
    if (!this.canTalk) voice.stop();
    const computers = [...new Set(this.s.room?.seats.map((seat) => seat.computer))];
    for (const computer of this.computers) if (!computers.includes(computer)) voice.part(computer);
    this.computers = computers;
  }

  /** Host only, and remembered for the next room. */
  setVoiceRule(rule: VoiceRule) {
    settings.update({ voice: rule });
    this.changeRoom({ voice: rule });
  }

  /** What somebody at this computer says goes out. */
  private sendVoice(data: ArrayBuffer) {
    if (!this.canTalk) return;
    if (this.isHost) this.passVoice(0, data);
    else this.uplink?.link.sendVoice(data);
  }

  /** When something came from each computer that is talking right now. */
  private speaking = new Map<number, number>();

  /** Host only. */
  private passVoice(from: number, data: ArrayBuffer) {
    const guest = this.guests.get(from);
    if (!this.canTalk || guest?.seated === false) return;
    const now = performance.now();
    if (guest) {
      // Twice as much as a voice needs is fine, and after a hiccup a second of it at once. More than that nobody can say.
      guest.spoken = Math.max(guest.spoken, now - 1000) + 20;
      if (guest.spoken > now) return;
    }
    for (const [other, at] of this.speaking) if (now - at > 300) this.speaking.delete(other);
    if (!this.speaking.has(from) && this.speaking.size >= MOST_VOICES) return;
    this.speaking.set(from, now);
    signVoice(data, from);
    for (const g of this.guests.values()) if (g.seated && g.number !== from && this.hears(g.number, from)) g.link.sendVoice(data);
    if (from !== 0 && this.hears(0, from)) voice.hear(data);
  }

  /** Whether those at one computer may hear those at another one. */
  private hears(listener: number, speaker: number) {
    const { room, session } = this.s;
    if (!room) return false;
    if (room.voice === 'all' || room.teams === 0 || !session) return true;
    const teamsOf = (computer: number) => room.seats.filter((seat) => seat.computer === computer).map((seat) => seat.team);
    return teamsOf(listener).some((team) => teamsOf(speaker).includes(team));
  }

  // --- Buy menu -----------------------------------------------------------------

  /** The game waits while the buy menu is open. Not online, where it would be in the way of others. */
  private isWaiting = false;

  /** For one of the players at this computer. In the lobby, in the settings, or during the game. */
  openBuyMenu(player = 0) {
    const { session } = this.s;
    this.keyboard.clear();
    if (session instanceof HostSession && !this.isOnline && !session.hud().paused) {
      session.setPaused(true);
      this.isWaiting = true;
    }
    this.state.update({ buying: player });
  }

  closeBuyMenu() {
    const { session } = this.s;
    if (this.isWaiting && session instanceof HostSession) session.setPaused(false);
    this.isWaiting = false;
    this.keyboard.clear();
    this.state.update({ buying: null });
  }

  /** What our players want to carry has changed: tell the game, on this computer or at the host. */
  private sendOrders() {
    const { orders } = settings.get();
    const { session } = this.s;
    this.uplink?.link.send({ t: 'orders', orders });
    if (session instanceof HostSession) session.setOrders(0, orders);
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
      this.setRoom({ ...room, host: name, seats: this.arrange(room.seats, { ...room, host: name }) });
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

  /** A new room of our own. An open one is in the room browser, for anybody to join. */
  openLobby(open = false) {
    this.confirmName();
    if (!this.s.room) this.makeRoom(open);
    this.go('lobby');
  }

  /** From the tutorial: straight into a round with easy bots. One is enough if there are no teams. */
  tryOut(game: GameKind) {
    if (this.s.room || (game === 'plant' && !this.username)) return;
    this.openLobby();
    this.setGame(game);
    settings.update({ bot: 0 });
    for (let bots = game === 'last' ? 1 : 5; bots > 0; bots--) this.addBot();
    this.play();
  }

  private makeRoom(open: boolean) {
    this.removed.clear();
    this.before = {};
    this.sharing = [];
    const { mode, limited, slots, random, pool, plant, voice: rule, ...chosen } = settings.get();
    const isPlant = chosen.game === 'plant' && this.username !== '';
    const game = isPlant || chosen.game !== 'plant' ? chosen.game : 'last'; // without a username it is a local game
    const teams = game === 'last' ? 0 : SIDES;
    const room: Room = {
      host: this.username,
      code: code(),
      map: 0,
      random,
      pool,
      mode,
      rules: rulesOf(mode),
      game,
      plant: isPlant ? newPlantRoom() : null,
      hill: game === 'hill' ? newHillRoom() : null,
      teams,
      friendlyFire: isPlant && plant.friendlyFire,
      teamWins: Array.from({ length: teams }, () => 0),
      limited,
      slots,
      playing: false,
      seats: [],
      lineup: [],
      open,
      party: false,
      voice: rule,
      pings: {},
      relayed: [],
    };
    this.state.update({ me: 0 });
    this.setRoom(withMap({ ...room, seats: this.arrange([this.newSeat(0)], room) }));
  }

  private newSeat(computer: number, bot: number | null = null): Seat {
    return { id: this.counter++, name: '', computer, bot, team: -1, wins: 0 };
  }

  /** Names seats after their computer: Martin, Martin 2 ... or Player 1, Player 2 ... Newcomers get
   *  a team too, if there are teams. */
  private arrange(seats: Seat[], { host, teams }: Room) {
    const count = new Map<number, number>();
    const taken = new Set(seats.flatMap((seat) => (seat.bot === null ? [] : [seat.name])));
    const named = seats.map((seat) => {
      // A bot keeps its name when others come and go.
      if (seat.bot !== null) {
        if (seat.name) return seat;
        const name = BOT_NAMES.find((other) => !taken.has(other))!;
        taken.add(name);
        return { ...seat, name };
      }
      const n = (count.get(seat.computer) ?? 0) + 1;
      count.set(seat.computer, n);
      const name = seat.computer === 0 ? host : (this.guests.get(seat.computer)?.name ?? '');
      return { ...seat, name: name ? (n === 1 ? name : `${name} ${n}`) : `Player ${n}` };
    });
    return fillTeams(named, teams);
  }

  /** Host only: changes the room and tells everyone. */
  private setRoom(room: Room) {
    this.state.update({ room });
    this.s.session?.setRules(liveRules(room));
    for (const g of this.guests.values()) if (g.seated) g.link.send({ t: 'room', room });
  }

  changeRoom(change: Partial<Pick<Room, 'map' | 'random' | 'pool' | 'mode' | 'rules' | 'open' | 'party' | 'voice' | 'friendlyFire' | 'limited' | 'slots'>>) {
    if (!this.s.room || !this.isHost) return;
    this.setRoom(withMap({ ...this.s.room, ...change }));
  }

  /** Whether every round takes another map, and which ones can come up. Also for the next time. */
  changeMaps(change: Partial<Pick<Room, 'random' | 'pool'>>) {
    if (!this.s.room || !this.isHost) return;
    settings.update(change);
    this.changeRoom(change);
  }

  /** How many weapons everybody can carry, also for the next time. */
  changeSlots(change: Partial<Pick<Room, 'limited' | 'slots'>>) {
    settings.update(change);
    this.changeRoom(change);
  }

  /** Host only: everybody looks at one big screen, which shows everybody's crosshair. */
  setParty(party: boolean) {
    if (!party) this.setPlaying(true); // only at a party somebody else can do without a player here
    this.changeRoom({ party });
  }

  /** Host only: whether somebody plays at this computer, or it is just the big screen. */
  setPlaying(isPlaying: boolean) {
    const { room } = this.s;
    if (!room || !this.isHost || isPlaying === room.seats.some((seat) => seat.computer === 0)) return;
    if (isPlaying && this.people.length >= MAX_PLAYERS) return;
    const others = room.seats.filter((seat) => seat.computer !== 0);
    this.setSeats(isPlaying ? [this.newSeat(0), ...others] : others);
  }

  pickMode(mode: number) {
    settings.update({ mode });
    this.changeRoom({ mode, rules: rulesOf(mode) });
  }

  /** Changes the mode that is picked, also for the next time. Null: back to how it comes. */
  changeRules(rules: Rules | null) {
    const { room } = this.s;
    if (!room || !this.isHost) return;
    const own = rules && !isUsual(room.mode, rules) ? rules : null;
    settings.update({ modes: settings.get().modes.map((old, mode) => (mode === room.mode ? own : old)) });
    this.changeRoom({ rules: rulesOf(room.mode) });
  }

  // --- Bomb plant mode ---

  /** The map and the teams of the other games, for when the host comes back to them. */
  private before: Partial<Record<GameKind, Pick<Room, 'map' | 'teams' | 'friendlyFire'>>> = {};
  /** Those who share a computer with somebody, and so cannot play bomb plant mode. */
  private sharing: Seat[] = [];

  /** Host only: what is played. That is a choice of its own, and changes nothing else. Bomb plant is only for games
   *  online, with a computer for everybody. */
  setGame(game: GameKind) {
    const { room } = this.s;
    if (!room || !this.isHost || game === room.game || (game === 'plant' && !room.host)) return;
    settings.update({ game });
    const { map: old, teams: oldTeams, friendlyFire: oldFire, seats: all } = room;
    this.before[room.game] = { map: old, teams: oldTeams, friendlyFire: oldFire };
    const { map, teams, friendlyFire } = this.before[game] ?? { map: old, teams: game === 'last' ? 0 : SIDES, friendlyFire: game === 'plant' && settings.get().plant.friendlyFire };
    const next = withMap({
      ...room,
      game,
      map,
      plant: game === 'plant' ? newPlantRoom() : null,
      hill: game === 'hill' ? newHillRoom() : null,
      teams,
      friendlyFire,
      teamWins: Array.from({ length: teams }, () => 0),
    });
    // They are back in the next game that is not only for one at each computer, if their computer is still there.
    const isThere = (seat: Seat) => all.some((other) => other.computer === seat.computer);
    const everybody = [...all.filter((seat) => seat.bot === null), ...this.sharing.filter(isThere)].slice(0, MAX_PLAYERS);
    const isSharing = (seat: Seat, i: number) => game === 'plant' && everybody.findIndex((other) => other.computer === seat.computer) !== i;
    this.sharing = everybody.filter(isSharing);
    const people = everybody.filter((seat, i) => !isSharing(seat, i));
    const bots = all.filter((seat) => seat.bot !== null);
    const seats = withoutSpareBots([...people, ...bots]).map((seat) => ({ ...seat, team: -1 }));
    this.setRoom(withoutWins({ ...next, seats: this.arrange(seats, next) }));
  }

  // --- Bots ---

  /** Host only. With teams it comes into the smallest one, or into the one that is asked for. */
  addBot(team = -1) {
    const { room } = this.s;
    if (!room || !this.isHost || room.seats.length >= MAX_PLAYERS) return;
    const isFull = room.teams > 0 && room.seats.filter((seat) => seat.team === team).length >= teamSize(room.teams);
    this.setSeats([...room.seats, { ...this.newSeat(NOBODY, settings.get().bot), team: isFull ? -1 : team }]);
  }

  /** How well it plays. The next one that is added is as good as this one. */
  setLevel(seat: Seat, bot: number) {
    const { room } = this.s;
    if (!room || !this.isHost || seat.bot === null || !LEVELS[bot]) return;
    settings.update({ bot });
    this.setRoom({ ...room, seats: room.seats.map((other) => (other.id === seat.id ? { ...other, bot } : other)) });
  }

  /** Host only: how long King of the hill takes, and what everybody knows. Also for the next time. */
  changeHill(change: Partial<HillRoom>) {
    const { room } = this.s;
    if (!room?.hill || !this.isHost) return;
    settings.update({ hill: { ...settings.get().hill, ...change } });
    this.setRoom({ ...room, hill: { ...room.hill, ...change } });
  }

  /** Host only: the map, the length, and the speeds. Also for the next time. */
  changePlant({ friendlyFire, ...change }: Partial<PlantSettings>) {
    const { room } = this.s;
    if (!room?.plant || !this.isHost) return;
    settings.update({ plant: { ...settings.get().plant, ...change, ...(friendlyFire === undefined ? {} : { friendlyFire }) } });
    this.setRoom({ ...room, friendlyFire: friendlyFire ?? room.friendlyFire, plant: { ...room.plant, ...change } });
  }

  /** King of the hill: the last team that had it to themselves, or without teams the last player. -1 at first. */
  private holder = -1;

  /** What everybody brings into the next round, by the id of their seat. */
  private outfits = new Map<number, Outfit>();

  /** Host only: the first round of a new match. */
  private startMatch() {
    const { room } = this.s;
    if (!room?.plant) return;
    this.outfits.clear();
    this.playRound(newMatch(room.plant.target));
  }

  private playRound(match: Match) {
    const { room } = this.s;
    if (!room?.plant) return;
    const isAlone = room.seats.length === 1;
    if (!isAlone && !this.hasBothSides) {
      this.toast('Both sides need at least one player. Somebody has to change.', true);
      if (this.s.session) this.backToLobby();
      return;
    }
    this.begin({ ...room, plant: { ...room.plant, match: isAlone ? null : match }, teamWins: match.score }, (seat) =>
      isAlone ? richOutfit() : (this.outfits.get(seat.id) ?? freshOutfit()),
    );
  }

  private get hasBothSides() {
    return new Set(this.s.room?.seats.map((seat) => seat.team)).size === SIDES;
  }

  private endRound(winner: number, how: Ending) {
    const { room, session } = this.s;
    const match = room?.plant?.match;
    if (!room?.plant || !match || !(session instanceof HostSession)) return;
    const { world } = session;
    outfitsAfter(world, match, winner, how).forEach((outfit, slot) => this.outfits.set(room.lineup[slot], outfit));
    const next = countRound(match, winner);
    this.setRoom({ ...room, teamWins: next.score, plant: { ...room.plant, match: next } });
  }

  /** Everybody has had a moment to see who has won. */
  private goOn() {
    const { room } = this.s;
    if (!room?.plant || !this.isHost) return;
    const { match } = room.plant;
    if (!match) return this.startMatch(); // somebody alone tries everything out
    if (match.winner !== null) return; // they have to say what they want now
    if (!this.hasBothSides) {
      this.toast('There is nobody left on the other side.', true);
      return this.backToLobby();
    }
    if (match.isHalfTime) {
      this.outfits.clear();
      this.state.update({ room: { ...room, seats: room.seats.map((seat) => ({ ...seat, team: 1 - seat.team })) } });
    } else this.keepLoot();
    this.playRound(nextRound(match));
  }

  /** After the end of a round there is a moment to look around. A gun that somebody takes then is theirs as well. */
  private keepLoot() {
    const { room, session } = this.s;
    if (!room || !(session instanceof HostSession)) return;
    for (const p of session.world.players) {
      const id = room.lineup[p.slot];
      const outfit = this.outfits.get(id);
      if (p.alive && p.soldier && outfit) this.outfits.set(id, { ...outfitOf(p), money: outfit.money });
    }
  }

  private countDeath([, victim, by]: GameEvent & ['die', ...unknown[]]) {
    const { room, session } = this.s;
    const match = room?.plant?.match;
    if (!room?.plant || !match || !(session instanceof HostSession)) return;
    const { players } = session.world;
    let next = addRecord(match, room.lineup[victim], { deaths: 1 });
    if (players[by] && players[by].team !== players[victim].team) next = addRecord(next, room.lineup[by], { kills: 1 });
    this.setRoom({ ...room, plant: { ...room.plant, match: next } });
  }

  /** One of the players here, counting from 0, buys something or gives it back. */
  trade(what: 'buy' | 'refund', player: number, item: number) {
    const { session } = this.s;
    if (session instanceof HostSession) session.trade(what, 0, player, item);
    else this.uplink?.link.send({ t: what, player, item });
  }

  // --- Teams ---

  /** Host only: so many teams, or 0 for none. Everybody is dealt out anew, one after the other. */
  setTeams(teams: number) {
    const { room } = this.s;
    if (!room || !this.isHost || teams === room.teams || !teamCountsOf(room.game).includes(teams)) return;
    const seats = fillTeams(room.seats.map((seat) => ({ ...seat, team: -1 })), teams);
    this.setRoom({ ...room, teams, teamWins: Array.from({ length: teams }, () => 0), seats });
  }

  /** To a team with space. Everybody can do this with their own players, the host with all of them. */
  changeTeam(seat: Seat, team: number) {
    const { room } = this.s;
    if (!room) return;
    if (!this.isHost) return void this.uplink?.link.send({ t: 'team', seat: seat.id, team });
    const isTeam = Number.isInteger(team) && team >= 0 && team < room.teams;
    if (!isTeam || room.seats.filter((other) => other.team === team).length >= teamSize(room.teams)) return;
    this.setRoom({ ...room, seats: room.seats.map((other) => (other.id === seat.id ? { ...other, team } : other)) });
  }

  /** Host only: two players trade places, which always works. */
  swapTeams(a: Seat, b: Seat) {
    const { room } = this.s;
    if (!room || !this.isHost) return;
    const teams = new Map([[a.id, b.team], [b.id, a.team]]);
    this.setRoom({ ...room, seats: room.seats.map((seat) => ({ ...seat, team: teams.get(seat.id) ?? seat.team })) });
  }

  // --- Players ---

  private get canAddPlayer() {
    const { room } = this.s;
    return room !== null && this.namesHere.length < localPlayers(room) && this.people.length < MAX_PLAYERS;
  }

  /** Everybody in the room who is not a bot. */
  private get people() {
    return this.s.room?.seats.filter((seat) => seat.bot === null) ?? [];
  }

  /** Another player at this computer. */
  addLocalPlayer() {
    const { room } = this.s;
    if (!room || !this.canAddPlayer) return;
    if (this.isHost) this.setSeats([...room.seats, this.newSeat(0)]);
    else this.uplink?.link.send({ t: 'players', count: this.namesHere.length + 1 });
  }

  removeSeat(seat: Seat) {
    const { room, me } = this.s;
    if (!room) return;
    if (seat.bot !== null) {
      if (this.isHost) this.setSeats(room.seats.filter((other) => other.id !== seat.id));
      return;
    }
    const same = room.seats.filter((other) => other.computer === seat.computer);
    if (!this.isHost) {
      if (seat.computer === me && same.length > 1) this.uplink?.link.send({ t: 'players', count: same.length - 1 });
    } else if (same.length > 1) {
      this.setSeats(room.seats.filter((other) => other.id !== seat.id));
    } else if (seat.computer !== 0) {
      const guest = this.guests.get(seat.computer);
      if (guest) this.removed.add(guest.name.toLowerCase());
      guest?.link.send({ t: 'bye', why: 'removed' });
      this.dropGuest(seat.computer);
    }
  }

  private setSeats(seats: Seat[]) {
    const { room } = this.s;
    if (!room) return;
    // When somebody leaves, the score starts over. A bot does not count.
    const gone = room.seats.some((old) => old.bot === null && !seats.some((seat) => seat.id === old.id));
    const next = { ...room, seats: this.arrange(withoutSpareBots(seats), room) };
    this.setRoom(gone ? withoutWins(next) : next);
  }

  resetScore() {
    const { room } = this.s;
    if (room && this.isHost) this.setRoom(withoutWins(room));
  }

  private updatePings() {
    const { room } = this.s;
    if (!room || !this.isHost || this.guests.size === 0) return;
    const pings: Record<number, number> = {};
    for (const g of this.guests.values()) if (g.link.ping !== null) pings[g.number] = g.link.ping;
    const relayed = [...this.guests.values()].filter((g) => g.link.viaRelay).map((g) => g.number);
    this.setRoom({ ...room, pings, relayed });
  }

  /** Back to where we came from: the start page or the room browser. */
  leaveRoom() {
    this.dropRoom();
    this.go(this.base);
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
    voice.leave();
    for (const id of [...this.openInvites.keys()]) this.closeInvite(id);
    this.state.update({ room: null, me: 0, joining: null, sent: [], buying: null });
  }

  // --- Open rooms -----------------------------------------------------------------
  //
  // See search.ts. While our own room is open we tell everybody about it, and while the room
  // browser is on screen we listen to what others tell.

  private base: 'home' | 'rooms' = 'home';
  private crier = new Crier((shout) => this.mailbox.shout(shout));
  private roomList = new RoomList();
  /** Who was removed from this room can only come back when invited. */
  private removed = new Set<string>();
  private whereabouts: Whereabouts | null = null;
  private stopMinding: (() => void) | null = null;
  /** Asking around: how often so far, when to do it again, and how many services there were. */
  private asks = { count: 0, next: 0, squares: 0 };
  private browsingSince = 0;

  /** To the room browser. */
  browse() {
    this.base = 'rooms';
    this.dropRoom();
    this.go('rooms');
  }

  goHome() {
    this.base = 'home';
    this.leaveRoom();
  }

  joinRoom(room: OpenRoom) {
    this.confirmName();
    if (this.username) this.enter(room.host, room.code);
  }

  private get place(): Place {
    const echo = Object.fromEntries(this.s.routes.flatMap((r) => (typeof r.echo === 'number' ? [[r.name, r.echo]] : [])));
    return { center: '', country: '', ...this.whereabouts, zone: -new Date().getTimezoneOffset(), echo };
  }

  /** Our own room, if it is open. */
  private get openRoom(): OpenRoom | null {
    const { room } = this.s;
    if (!room?.open || !this.isHost || !room.host) return null;
    const { host, code, map, random, mode, game, plant, teams, playing } = room;
    return { host, code, map, random, mode, game, plant: plant?.map ?? null, teams, playing, players: this.people.length, place: this.place };
  }

  /** Runs after every change, and a few times per second while there is something to do. */
  private mindRooms() {
    const isBrowsing = this.s.screen === 'rooms';
    const now = performance.now();
    this.crier.look(this.openRoom, now);
    if (!isBrowsing && !this.openRoom) {
      this.stopMinding?.();
      this.stopMinding = null;
      this.mailbox.gather('');
      return;
    }
    if (!this.whereabouts) {
      this.whereabouts = { center: '', country: '' };
      void whereAmI().then((place) => (this.whereabouts = place));
    }
    this.mailbox.gather(SQUARE);
    if (!this.stopMinding) {
      this.stopMinding = every(400, () => this.mindRooms());
      this.asks = { count: 0, next: 0, squares: 0 };
      this.browsingSince = now;
      this.roomList = new RoomList();
    }
    // Whenever one more of the services is there: ask around, and tell about our room again.
    const { squares } = this.mailbox;
    if (squares > this.asks.squares) {
      this.asks = { count: 0, next: now + 300, squares };
      this.crier.hear({ k: 'ask' }, now);
    }
    this.asks.squares = squares;
    if (isBrowsing) this.lookForRooms(now);
  }

  private lookForRooms(now: number) {
    // A few times, because messages can get lost.
    const { squares } = this.asks;
    if (squares > 0 && this.asks.count < 4 && now >= this.asks.next) {
      this.mailbox.shout({ k: 'ask' });
      this.asks.next = now + 800 * ++this.asks.count;
    }
    const own = this.username.toLowerCase();
    const list = this.roomList.list(this.place, now).filter((room) => room.host.toLowerCase() !== own);
    const waited = now - this.browsingSince;
    const status = squares === 0 && waited > 9000 ? 'stuck' : list.length > 0 || (squares > 0 && this.asks.count > 2) ? 'ready' : 'looking';
    const rooms = { list, status } as const;
    if (JSON.stringify(rooms) !== JSON.stringify(this.s.rooms)) this.state.update({ rooms });
  }

  private hearShout(shout: unknown) {
    const now = performance.now();
    this.crier.hear(shout, now);
    this.roomList.hear(shout, now);
    if (this.s.screen === 'rooms') this.lookForRooms(now);
  }

  // --- Playing --------------------------------------------------------------------

  private lastMap: number | null = null;

  /** Host only. Without a map it plays the one that is set, or one by chance if every round takes another one. */
  play(map?: number) {
    const { room } = this.s;
    if (!room || !this.isHost || room.seats.length === 0) return;
    if (room.plant) return this.startMatch();
    if (map === undefined && room.random) return this.playRandom();
    if (room.teams && room.seats.length > 1 && new Set(room.seats.map((seat) => seat.team)).size < 2) {
      this.toast('Everybody is in the same team. Somebody has to change.', true);
      if (this.s.session) this.backToLobby();
      return;
    }
    this.lastMap = map ?? room.map;
    this.begin({ ...room, map: this.lastMap });
  }

  /** One round. In bomb plant mode everybody brings something along. */
  private begin(next: Room, outfitFor?: (seat: Seat) => Outfit) {
    this.endSession(true);
    const room = { ...next, playing: true, lineup: next.seats.map((seat) => seat.id) };

    const orderOf = (seat: Seat) => {
      if (seat.bot !== null) return BOT_ORDER;
      const player = room.seats.filter((other) => other.computer === seat.computer).indexOf(seat);
      return (this.guests.get(seat.computer)?.orders ?? settings.get().orders)[player];
    };
    const playersAt = (computer: number) => room.seats.flatMap((seat, slot) => (seat.computer === computer ? [slot] : []));
    const online = room.seats.some((seat) => seat.computer > 0);
    const bots = room.seats.flatMap(({ bot, team }, slot) => (bot === null ? [] : [{ slot, team, level: bot }]));
    this.round = (this.round + 1) & 255;
    const seed = Math.floor(Math.random() * 2 ** 31);
    const session = new HostSession({
      round: this.round,
      map: room.plant?.map ?? room.map,
      rules: room.plant ? { ...MODES[0].rules, ...liveRules(room) } : room.rules,
      seats: room.seats.map((seat) => ({
        name: seat.name,
        team: seat.team,
        order: orderOf(seat),
        // Whoever has a keyboard to themselves gets the arrow keys to look around with. That is only until
        // the first key is pressed, see BTN_FREE.
        freeLook: seat.bot !== null || playersAt(seat.computer).length === 1,
      })),
      teams: room.teams,
      friendlyFire: room.friendlyFire,
      isWipeout: room.game === 'wipeout',
      hill: room.hill ? { goal: room.hill.goal * TPS, back: room.hill.back * TPS } : undefined,
      bots: room.plant ? recruit(bots, seed) : bots.map(({ slot, level }) => new Bot(slot, level, seed)),
      online,
      // In Bomb plant everybody has one, also whoever practices it alone.
      ownScreens: (online || room.game === 'plant') && !room.party,
      party: room.party,
      slots: slotsOf(room),
      outfits: outfitFor && room.seats.map(outfitFor),
      mine: playersAt(0),
      seed,
      keys: (index) => this.readKeys(index),
      onEvent: (e) => {
        if (e[0] === 'die') this.countDeath(e);
        this.show(e);
      },
      onEnd: (winner, how) => (how ? this.endRound(winner, how) : this.countWin(winner)),
      onRested: () => this.goOn(),
    });
    this.setRoom(room);
    for (const g of this.guests.values()) if (g.seated) session.addGuest(g.number, g.link, playersAt(g.number));
    this.attach(session);
  }

  playRandom() {
    const { room } = this.s;
    if (!room) return;
    let choices = choicesOf(room);
    // While every round is played on one map, nobody sees what is selected. It should not leave them without a choice.
    if (!room.random && choices.length < 2) choices = mapsOf(room);
    if (choices.length > 0) this.play(pickMap(choices, this.lastMap));
    else this.toast('Select at least one map.', true);
  }

  private attach(session: Session) {
    this.kills.set([]);
    this.holder = -1;
    this.keyboard.clear();
    const { isPlant, round } = session;
    this.aims.clear();
    this.thumbs = [NO_THUMB, NO_THUMB];
    this.pads.flush();
    // In a match the rounds go on by themselves. Whoever is just changing their settings can take their time.
    const { screen } = this.s;
    const isAway = isPlant && (screen === 'settings' || screen === 'help') && (this.s.room?.plant?.match?.round ?? 1) > 1;
    if (!isAway) {
      hideRing();
      (document.activeElement as HTMLElement | null)?.blur?.();
    }
    this.state.update({ session, screen: isAway ? screen : 'game', menu: false, pacing: false });
    this.stopClock = every(16, () => session.advance(performance.now()));
    audio.play('gameStart');
    // In bomb plant mode it matters what you can hear.
    if (!isPlant) return audio.playMusic(round);
    this.hush = setTimeout(() => audio.stop('t', 'ct'), (FREEZE_TICKS / TPS) * 1000);
    if (!isAway && session.hud().players.some((p) => p.mine)) this.openBuyMenu();
  }

  /** What is played at the end of a round can go on until the next one really begins. */
  private hush: ReturnType<typeof setTimeout> | undefined;

  /** `goesOn`: another round follows. */
  private endSession(goesOn = false) {
    this.stopClock?.();
    this.stopClock = null;
    audio.playMusic(null);
    audio.stop(...OWN_SOUNDS.filter((name) => !goesOn || (name !== 't' && name !== 'ct')));
    clearTimeout(this.hush);
    this.guards.clear();
    this.isWaiting = false;
    const { session, buying } = this.s;
    // What there is to buy in bomb plant mode is gone with the round.
    if (session) this.state.update({ session: null, menu: false, isPeeking: false, buying: session.isPlant ? null : buying });
  }

  /** One tick of input for one of the players here, from the keyboard, a controller or both. */
  private readKeys(index: number) {
    if (this.s.session?.isPlant) return this.readSoldier(index);
    const { list } = this.hands;
    const nth = atKeyboard(list).indexOf(index);
    const keys = nth < 0 ? 0 : this.readKeyboard(nth, this.mouseOwner !== null) | (this.s.pacing ? BTN_PACE : 0);
    this.pads.read(performance.now());
    const pad = this.pads.at(list[index]);
    if (!pad || this.isInMenu) return keys;
    if (pad.isShot(padMapOf(index, pad))) this.clicked(index, 'controller');
    const own = pad.sample(padMapOf(index, pad), settings.get().pads[index].aim);
    if (own & AIMING && index === this.mouseOwner) this.keyboard.leaveMouse();
    return mergeInput(own, keys);
  }

  /** Someone alone at a keyboard walks with the first set of keys and looks with the second. Otherwise
   *  everybody there has a set of their own. */
  private readKeyboard(nth: number, alone: boolean) {
    const { controls: { players }, keyAim, friendly } = settings.get();
    if (alone) return this.keyboard.sampleFreeLook(players[0], players[1], keyAim, this.picksOf(nth), friendly);
    return this.keyboard.sample(nth, players[nth], keyAim, this.picksOf(nth));
  }

  /** The number keys and the clicks on the weapon bar belong to the first player at the keyboard. */
  private picksOf(nth: number) {
    const { weapons } = settings.get().controls;
    return nth === 0 ? WEAPONS.map((_, place) => [weapons[place], `pick ${place}`].filter(Boolean)) : [];
  }

  // Bomb plant mode: everybody moves and aims in any direction. What counts for aiming is what somebody has used
  // last for it: the mouse, the arrow keys, the right stick or a thumb. Without any of them they aim where they go.

  /** By player here: where they aim, and whether they have used anything for it yet. */
  private aims = new Map<number, { angle: number; reach: number; isOwn: boolean }>();
  /** From the player to the mouse, in tiles. */
  private mouseAim: { angle: number; reach: number } | null = null;
  /** The two pads for the thumbs: where they point, and how far. */
  private thumbs = [NO_THUMB, NO_THUMB];

  aimMouse(dx: number, dy: number) {
    this.mouseAim = { angle: Math.atan2(dy, dx), reach: Math.hypot(dx, dy) };
  }

  thumb(set: number, angle: number | null, lean = 0) {
    this.thumbs = this.thumbs.with(set, { angle, lean });
  }

  private readSoldier(index: number) {
    const { list } = this.hands;
    const { controls: { players }, friendly } = settings.get();
    const nth = atKeyboard(list).indexOf(index);
    const isAlone = this.mouseOwner === index;
    const keys = nth < 0 ? null : this.keyboard.sampleSoldier(isAlone ? [players[0], players[1]] : [players[nth]], this.picksOf(nth), isAlone);
    this.pads.read(performance.now());
    const pad = this.isInMenu ? undefined : this.pads.at(list[index]);
    if (pad?.isShot(padMapOf(index, pad))) this.clicked(index, 'controller');
    const own = pad?.sampleSoldier(padMapOf(index, pad));
    const [left, right] = isAlone ? this.thumbs : [NO_THUMB, NO_THUMB];

    const move = own?.move ?? keys?.move ?? left.angle;
    const look = own?.look ?? keys?.look ?? right.angle;
    let aim = this.aims.get(index) ?? { angle: this.straightAhead(index), reach: THROW_RANGE * 0.6, isOwn: false };
    if (look !== null && look !== undefined) {
      if (isAlone) this.keyboard.leaveMouse();
      const lean = own?.look != null ? (own.lean ?? 1) : right.angle !== null ? right.lean : 0.6;
      aim = { angle: look, reach: THROW_RANGE * (0.2 + 0.8 * lean), isOwn: true };
    } else if (isAlone && this.keyboard.followsMouse && this.mouseAim && !(friendly && move !== null && this.keyboard.isResting)) {
      aim = { ...this.mouseAim, isOwn: true };
    } else if (move !== null && (friendly || !aim.isOwn)) aim = { ...aim, angle: move };
    this.aims.set(index, aim);
    // On a phone the right thumb fires as well, if it is pushed all the way and there is a gun in hand.
    const isPushed = right.angle !== null && right.lean > 0.85 && this.hasGun(index);
    return packOrders({
      move,
      fire: Boolean(keys?.fire || own?.fire || isPushed),
      second: Boolean(keys?.second || own?.second),
      use: Boolean(keys?.use || own?.use),
      pace: Boolean(keys?.pace || own?.pace || (isAlone && this.s.pacing)),
      change: own?.change || keys?.change || 0,
      aim: aim.angle,
      reach: aim.reach,
    });
  }

  private hasGun(index: number) {
    const p = this.s.session?.hud().players.filter((q) => q.mine)[index];
    return p !== undefined && isGun(p.weapon);
  }

  /** At the start everybody looks into the map. */
  private straightAhead(index: number) {
    const { session } = this.s;
    const p = session?.frame(performance.now()).players.filter((q) => q.mine)[index];
    return p && session && p.x > gridOf(session.map).width / 2 ? Math.PI : 0;
  }

  /** Which of the players here has the mouse: whoever is the only one at the keyboard. */
  get mouseOwner(): number | null {
    const [player, ...others] = atKeyboard(this.hands.list);
    return others.length === 0 ? (player ?? null) : null;
  }

  /** A click or tap on the weapon bar of the first player at the keyboard. */
  pickWeapon(place: number) {
    this.keyboard.tap(`pick ${place}`);
  }

  /** The mouse aims, see Keyboard. */
  point(dir: Dir, tile: number | null, isTremble = false) {
    this.keyboard.point(dir, tile, isTremble);
  }

  turn(dir: Dir) {
    this.keyboard.turn(dir);
  }

  /** `time` is when the mouse was clicked, and nothing for a finger. */
  shoot(tile: number | null, time?: number) {
    this.clicked(this.mouseOwner, 'left', time);
    this.keyboard.shoot(tile);
  }

  /** The mouse button is up again, or the finger. */
  stopShooting() {
    this.keyboard.stopShooting();
  }

  shootSecond(time: number) {
    this.clicked(this.mouseOwner, 'right', time);
    this.keyboard.shootSecond();
  }

  // Auto clickers. Every computer looks after its own players, so that a bad connection can never look like one. The host
  // turns the wheel, see punish in engine.ts.

  /** By player here and by button. Two fingers on two keys are not a program. */
  private guards = new Map<string, ClickGuard>();
  private mouseClock = new MouseClock();
  /** When each key was let go. */
  private released = new Map<string, number>();

  /** One of the players here has fired, with this button. `time` is when it was pressed, if that is known exactly. */
  private clicked(player: number | null | undefined, button: string, time?: number) {
    const { session } = this.s;
    if (player === null || player === undefined || !session) return;
    const hud = session.hud();
    const p = hud.players.filter((q) => q.mine)[player];
    if (hud.paused || hud.countdown > 0 || hud.winner !== null || !p?.alive || p.fate) return this.guards.clear();
    const name = `${player} ${button}`;
    const guard = this.guards.get(name) ?? new ClickGuard();
    this.guards.set(name, guard);
    if (!guard.click(performance.now(), time, this.mouseClock.isExact)) return;
    this.guards.clear();
    if (session instanceof HostSession) session.punish(0, player);
    else this.uplink?.link.send({ t: 'caught', player });
  }

  /** A key goes down. Those that fire count as clicks. */
  private press(code: string, time?: number) {
    if (!this.keyboard.down(code)) return;
    const { players } = settings.get().controls;
    const set = players.findIndex(({ action, second }) => code === action || code === second);
    // On some computers a key that is held lets go and comes back again and again, all in the same moment.
    if (set < 0 || performance.now() - (this.released.get(code) ?? -Infinity) < 3) return;
    // Somebody who is alone at the keyboard has two sets of keys.
    this.clicked(this.mouseOwner === null ? atKeyboard(this.hands.list)[set] : set < 2 ? this.mouseOwner : null, code, time);
  }

  private letGo(code: string) {
    this.keyboard.up(code);
    this.released.set(code, performance.now());
  }

  get followsMouse() {
    return this.keyboard.followsMouse;
  }

  private countWin(winner: number) {
    const { room } = this.s;
    if (!room || winner < 0) return;
    if (room.teams) {
      return this.setRoom({ ...room, teamWins: room.teamWins.map((wins, team) => (team === winner ? wins + 1 : wins)) });
    }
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
    this.pads.flush();
  }

  private togglePause() {
    const { session, menu } = this.s;
    if (session) this.pause(session instanceof HostSession ? !session.hud().paused : !menu);
  }

  /** Everything that happens in the game passes here: play its sound, show its effect. */
  private show = (e: GameEvent) => {
    const { session } = this.s;
    if (e[0] === 'die') {
      this.report({ id: this.counter++, victim: e[1], by: e[2], cause: e[3] });
    }
    // Everybody hears what the wheel has brought them, but not before it has stopped.
    if (e[0] === 'fate') {
      setTimeout(() => {
        if (session && this.s.session === session) this.report({ id: this.counter++, victim: e[1], by: -1, fate: e[2] });
      }, ((WHEEL_TICKS - WHEEL_REST) / TPS) * 1000);
    }
    if (session?.isPlant) this.hear(e, session);
    else this.sound(e);
    if (session) this.onEffect?.(e);
  };

  private report(kill: Kill) {
    this.kills.set([...this.kills.get().slice(-4), kill]);
    setTimeout(() => this.kills.set(this.kills.get().filter((k) => k !== kill)), 5000);
  }

  private sound(e: GameEvent) {
    switch (e[0]) {
      case 'sfx':
        audio.play(e[1]);
        break;
      case 'blast':
        audio.play('explosion');
        break;
      case 'flash': {
        audio.play('flashbang');
        this.ring(e);
        break;
      }
      case 'item-':
        if (e[2] >= 0) audio.play('powerUp');
        break;
      case 'die':
        audio.play('playerDie');
        break;
      case 'hill': {
        // Only when another team than before has it to themselves, or without teams another player. Whoever just watches
        // hears the same for all of them.
        const [team, ...others] = e[1];
        if (team === undefined || others.length > 0 || team === this.holder) break;
        this.holder = team;
        const mine = this.s.session?.hud().players.filter((p) => p.mine) ?? [];
        audio.play(mine.length > 0 && mine.every((p) => p.team !== team) ? 'hillTheirs' : 'hillOurs');
        break;
      }
      case 'end':
        audio.playMusic(null);
        audio.play(e[1] >= 0 ? 'victory' : 'gameOver');
        break;
    }
  }

  /** Somebody here is blinded by a flashbang. */
  private ring([, x, y, by]: GameEvent & ['flash', ...unknown[]]) {
    const frame = this.s.session?.frame(performance.now());
    if (!frame) return;
    const slots = blinded(frame, x, y, by);
    if (frame.players.some((p) => p.mine && slots.has(p.slot))) audio.play('ringing');
  }

  /** Who was the last to start on the C4. */
  private defuser: number | null = null;

  /** On a big map everything sounds as far away as it is. */
  private hear(e: GameEvent, session: Session) {
    const now = performance.now();
    const near = (at: Point, far: number, least = 0) => Math.max(least, this.ear?.loudness(at, far) ?? 0.5);
    /** The same, but it also comes from one side, and from far away it sounds dull. */
    const from = (name: SfxName, at: Point, far: number, least = 0, volume = 1) =>
      audio.play(name, volume * near(at, far, least), { side: 0.75 * (this.ear?.sideOf(at) ?? 0), distance: 1 - near(at, 60) });
    const player = (slot: number | null) => (slot === null ? undefined : session.frame(now).players[slot]);
    switch (e[0]) {
      case 'sfx': {
        // For everything else there is a word of its own below.
        const p = player(e[2] < -1 ? punisherOf(e[2]) : e[2]);
        if (!p) break;
        if (e[1] === 'letGo') audio.stop('planting', 'defusing');
        if (e[1] === 'defusing') this.defuser = e[2];
        if (WORK_SOUNDS.includes(e[1])) audio.play(e[1], near(p, 45, 0.6)); // that is heard everywhere, by both sides
        else from(e[1], p, QUIET_SOUNDS.includes(e[1]) ? QUIET_RANGE : 45);
        break;
      }
      case 'fizzle':
        audio.play('projectileHit', near({ x: e[1], y: e[2] }, 30));
        break;
      case 'blast': {
        const middle = e[2][e[2].length >> 1];
        const { width } = session.frame(now);
        if (e[1] === 'c4') audio.play('explosion', 2.4, { pace: 0.62 }); // everybody hears that, and it is a big one
        else from('explosion', e[4] ?? { x: middle % width, y: Math.floor(middle / width) }, 60, 0.12, 1.5);
        break;
      }
      case 'flash':
        audio.play('flashbang', near({ x: e[1], y: e[2] }, 45, 0.08));
        this.ring(e);
        break;
      case 'smoke':
      case 'fire':
        from(e[0], e[1], 40);
        break;
      case 'item-':
        if (player(e[2])?.mine) audio.play('powerUp');
        break;
      case 'c4':
        if (e[1] === null) audio.stop('planting'); // whoever was planting it is dead
        if (player(e[1])?.mine) audio.play('powerUp');
        break;
      case 'bought':
      case 'refund':
        if (player(e[1])?.mine) audio.play(e[0] === 'bought' ? 'buy' : 'refund');
        break;
      case 'hurt':
        // Whoever fired should know that they have hit somebody.
        if (player(e[2])?.mine && e[1] !== e[2]) audio.play('hit');
        from('hurt', { x: e[3], y: e[4] }, 30, player(e[1])?.mine ? 1 : 0);
        break;
      case 'die':
        if (e[1] === this.defuser) audio.stop('defusing');
        if (player(e[2])?.mine && e[1] !== e[2]) audio.play('hit');
        audio.play('playerDie', near({ x: e[4], y: e[5] }, 60, 0.25));
        break;
      case 'planted':
        audio.stop('planting');
        audio.play('planted');
        break;
      case 'defused':
        audio.stop('defusing');
        audio.play('defused');
        break;
      case 'end': {
        audio.stop('planting', 'planted', 'defusing');
        // Whoever only practices as a terrorist can defuse it too.
        const winner = e[2] === 'defused' || (e[1] === COUNTER && e[2] !== 'exploded') ? 'ct' : 't';
        // After what has just been said, or after the bang.
        audio.play(winner, 1, { after: e[2] === 'defused' ? audio.leftOf('defused', 5) : e[2] === 'exploded' ? 1 : 0.4 });
        if (audio.hasFile(winner)) break; // then that is the only thing to hear
        const mine = session.hud().players.filter((p) => p.mine);
        audio.play(mine.length > 0 && mine.every((p) => p.team !== e[1]) ? 'gameOver' : 'victory', 0.6);
        break;
      }
    }
  }

  // --- Controllers -------------------------------------------------------------------

  private pads = new Pads();
  private hands = new Hands();
  /** The controllers that the players have chosen in the settings, as far as they are there. */
  private wishes: Wish[] = [];
  private lastUsed: Hand = null;
  private isWatching = false;
  private wasInMenu = false;
  /** The settings screen listens to a controller itself, to learn which button is which. */
  isLearning = false;

  private watchedAt = 0;
  private lookUntil = 0;

  /** Runs with every picture for as long as there is a controller. In between, the game asks too. */
  private watchPads(isRunning = false) {
    if (this.isWatching && !isRunning) return;
    const now = performance.now();
    // The browser has just said that there is a new one. The list can still be from a moment ago, when the game has asked,
    // and not have it yet. So this goes on looking for a while.
    if (!isRunning) this.lookUntil = now + 500;
    // The press that makes the browser show a controller counts like any other.
    if (!this.isWatching) this.wasInMenu = this.isInMenu;
    this.pads.read(now);
    this.mindHands();
    if (this.isInMenu && !this.wasInMenu) this.pads.letGo();
    this.wasInMenu = this.isInMenu;
    if (!this.isLearning) for (const pad of this.pads.all) this.serve(pad, now, now - this.watchedAt);
    this.watchedAt = now;
    if (this.isInMenu) keepRing();
    this.isWatching = this.pads.all.length > 0 || now < this.lookUntil;
    if (this.isWatching) requestAnimationFrame(() => this.watchPads(true));
  }

  /** Something other than a game is on screen, or covers it. */
  private get isInMenu() {
    const { screen, buying } = this.s;
    return screen !== 'game' || buying !== null || document.querySelector('main [data-layer]') !== null;
  }

  /** Everything on a controller that is not for the player: menus, pause, and picking it up. */
  private serve(pad: Pad, now: number, passed: number) {
    const map = padMapOf(this.playerOf(pad), pad);
    const { room, buying, screen } = this.s;
    const player = this.hands.list.indexOf(pad.index);
    // In the settings people press buttons just to find out which controller is which.
    const isNew = pad.fresh !== undefined && room !== null && player < 0 && screen !== 'settings';
    const isUsed = pad.fresh !== undefined || pad.hasMoved;
    if (isNew) this.pickUp(pad);
    if (isUsed) {
      this.lastUsed = pad.index;
      this.hideMouse();
      if (!this.s.usesPad) this.state.update({ usesPad: true });
    }
    if (isNew) return;
    if (player >= 0 && this.canBuy && pad.use(map.buttons.buy)) {
      if (buying !== null) return this.closeBuyMenu();
      this.openBuyMenu(player);
      return showRing();
    }
    if (pad.use(map.buttons.pause)) {
      if (this.isInMenu) pressMain();
      else this.togglePause();
    }
    if (!this.isInMenu) return;
    const dir = pad.step(map, now);
    if (dir) moveRing(dir);
    // Where there is something to scroll, the stick to aim with does that.
    const { y } = pad.stick(map.aim);
    if (Math.abs(y) > 0.35) scrollBy(0, y * SCROLL_SPEED * Math.min(0.05, passed / 1000));
    if (pad.use(map.buttons.fire)) pressRing();
    else if (pad.use(map.buttons.second)) pressBack();
    else if (pad.use(map.buttons.take)) pressExtra();
    pad.flush();
  }

  /** The first press on a controller that nobody plays with: somebody wants to, and it does nothing else. */
  private pickUp(pad: Pad) {
    pad.flush();
    const { session, usesPad } = this.s;
    const before = this.hands.list;
    const player = this.hands.pickUp(pad.index, (index) => this.pads.at(index) !== undefined, { isPlaying: session !== null, canJoin: this.canAddPlayer });
    // Whoever has chosen it may have got it, and others then move up.
    this.tellHands(this.hands.list.flatMap((hand, i) => (hand === before[i] ? [] : [i])));
    if (player === null) {
      const { room } = this.s;
      if (room?.plant && this.namesHere.length > 0) return this.toast('In Bomb plant everybody needs a computer of their own.', true);
      if (!this.canAddPlayer) return this.toast(`No space for another player: ${MAX_LOCAL} at one computer, and ${MAX_PLAYERS} in a room.`, true);
      if (!usesPad) this.hands.keepKeyboard();
      this.addLocalPlayer();
      // Nobody minds a new round when somebody was only practicing. Otherwise they have to wait for it.
      if (session instanceof HostSession && session.world.players.length === 1) this.play(session.map);
    }
    audio.play('powerUp');
  }

  /** These players have just got another controller. */
  private tellHands(players: number[]) {
    this.showHands();
    const names = this.namesHere;
    for (const player of players) {
      const pad = this.pads.at(this.hands.list[player]);
      if (!pad) continue;
      if (names.length > 1) this.toast(`${names[player]} plays with the ${this.nameOf(pad)} now.`);
      else this.toast(`${this.nameOf(pad)} is ready. Press a button on another one to join as well.`);
    }
  }

  nameOf(pad: Pad) {
    return padLabel(pad, this.pads.all);
  }

  /** Of the players at this computer. */
  private get namesHere() {
    const { room, me } = this.s;
    return room?.seats.flatMap((seat) => (seat.computer === me ? [seat.name] : [])) ?? [];
  }

  /** Whoever clicks on what a player plays with gives them the next thing: the keyboard, or a controller. */
  changeHand(player: number) {
    this.hands.change(player, this.pads.all.map((pad) => pad.index));
    this.showHands();
  }

  /** From the settings: a player at this computer wants this controller, by its number, or only the keyboard.
   *  Null: whichever they press a button on. */
  choosePad(player: number, choice: number | 'keyboard' | null) {
    const pad = typeof choice === 'number' ? this.pads.at(choice) : undefined;
    if (typeof choice === 'number' && !pad) return; // unplugged just now
    const { pads } = settings.get();
    const device = pad ? describePad(pad, this.pads.all) : (choice as 'keyboard' | null);
    // Nobody else can have the same one. They get what this player had.
    const other = pad ? this.wishes.findIndex((wish, i) => wish === pad.index && i !== player) : -1;
    const old = { device: pads[player].device, wish: this.wishes[player] };
    this.wishes = pads.map((_, i) => (i === player ? (pad?.index ?? (choice === 'keyboard' ? null : undefined)) : i === other ? old.wish : this.wishes[i]));
    settings.update({ pads: pads.map((own, i) => (i === player ? { ...own, device } : i === other ? { ...own, device: old.device } : own)) });
    if (choice !== null) this.hands.choose(player, pad?.index ?? null);
    this.mindHands();
    this.showHands();
  }

  /** The controller that a player has chosen in the settings, if it is there. */
  chosenPad(player: number) {
    return this.pads.at(this.wishes[player]);
  }

  /** The controller that a player's settings are about: the one they have chosen, or that they have in their
   *  hands, or else the one that was used last. */
  padOf(player: number): Pad | undefined {
    const { device } = settings.get().pads[player];
    if (device !== null) return this.chosenPad(player);
    const all = this.pads.all;
    const isFree = (pad?: Pad) => pad && !this.hands.list.includes(pad.index) && this.hands.chooserOf(pad.index) < 0;
    const last = this.pads.at(this.lastUsed);
    return this.pads.at(this.hands.list[player]) ?? [last, ...all].find(isFree) ?? last ?? all[0];
  }

  /** Whose buttons count on a controller: those of the player who has it, or who has chosen it. */
  playerOf(pad: Pad) {
    const holder = this.hands.list.indexOf(pad.index);
    return Math.max(0, holder >= 0 ? holder : this.hands.chooserOf(pad.index));
  }

  padAt(hand: Hand | undefined) {
    return this.pads.at(hand);
  }

  get allPads() {
    return this.pads.all;
  }

  get lastPad() {
    return this.pads.at(this.lastUsed) ?? this.pads.all[0];
  }

  private showHands() {
    if (JSON.stringify(this.hands.list) !== JSON.stringify(this.s.hands)) this.state.update({ hands: this.hands.list });
  }

  private seatsHere = '';
  private hasLost = false;

  /** Players come and go, and so do controllers. */
  private mindHands() {
    const { room, me, session } = this.s;
    const seats = room?.seats.filter((seat) => seat.computer === me) ?? [];
    const ids = seats.map((seat) => seat.id);
    this.wishes = findWishes(settings.get().pads.map(({ device }) => device), this.pads.all, this.wishes, this.hands.list);
    const served = this.hands.wish(this.wishes, (index) => this.pads.at(index) !== undefined);
    if (ids.join() !== this.seatsHere) {
      this.seatsHere = ids.join();
      const added = this.hands.follow(ids);
      const pad = added === null ? undefined : this.pads.at(this.hands.list[added]);
      if (pad && ids.length > 1) {
        const isLater = this.s.session !== null && this.s.session.hud().players.length > 1;
        this.toast(`${seats[added!].name} joins with the ${this.nameOf(pad)}${isLater ? ' in the next round' : ''}.`);
      }
    }
    const lost = this.hands.list.filter((hand): hand is number => hand !== null && !this.pads.at(hand));
    const isWaiting = lost.length > 0 && session !== null && seats.length > 1;
    if (lost.length > 0 && !isWaiting) this.hands.putDown(lost);
    // All of this first, because everything below changes the state, and that brings us back here.
    const isNews = isWaiting && !this.hasLost;
    this.hasLost = isWaiting;
    this.showHands();
    for (const player of served) this.pads.at(this.hands.list[player])?.flush(); // the press that has only woken it up
    if (served.length > 0) {
      this.tellHands(served);
      audio.play('powerUp');
    }
    if (!isNews) return;
    // In the middle of a round it is probably the battery. They get their player back with the next press.
    const player = seats[this.hands.list.indexOf(lost[0])];
    this.toast(`${player.name} has lost the controller. Press a button on it to go on.`, true);
    if (!this.isOnline) this.pause(true);
  }

  /** Where the mouse was when it last moved, and when that was. */
  private mouse = { x: NaN, y: NaN, time: -Infinity };

  private moveMouse({ clientX: x, clientY: y }: PointerEvent) {
    // Browsers also report a mouse that lies still, when something else appears below it.
    if (Math.abs(x - this.mouse.x) + Math.abs(y - this.mouse.y) < 4) return;
    const isFirst = Number.isNaN(this.mouse.x);
    this.mouse = { x, y, time: isFirst ? -Infinity : performance.now() };
    if (isFirst) return;
    delete document.documentElement.dataset.mouse;
    hideRing();
  }

  /** With a controller in use the mouse pointer is only in the way, unless somebody else has the mouse. */
  private hideMouse() {
    if (performance.now() - this.mouse.time > 3000) document.documentElement.dataset.mouse = 'hidden';
  }

  // --- Keyboard ----------------------------------------------------------------------

  private keyDown(e: KeyboardEvent) {
    audio.unlock();
    hideRing();
    if (this.s.usesPad) this.state.update({ usesPad: false });
    if (this.captureKey) {
      e.preventDefault();
      const capture = this.captureKey;
      this.captureKey = null;
      capture(e.code === 'Escape' ? null : e.code);
      return;
    }
    if (e.target instanceof HTMLInputElement && e.target.type === 'text') return;
    if (!e.code) return; // some phones do not say which key it was
    const { controls, muted } = settings.get();
    const { session, screen } = this.s;

    if (e.code === controls.talk && !e.repeat && !e.ctrlKey && !e.metaKey && this.canTalk) voice.hold(true);
    if (e.code === controls.mute && !e.repeat) {
      settings.update({ muted: !muted });
      audio.play('uiClick');
      return;
    }
    if (e.code === controls.buy || (e.code === 'Escape' && this.s.buying !== null)) {
      if (e.repeat || e.ctrlKey || e.metaKey) return;
      if (this.s.buying !== null) this.closeBuyMenu();
      else if (this.s.hands.length > 0 && this.canBuy) this.openBuyMenu(atKeyboard(this.s.hands)[0]);
      return;
    }
    // Whoever starts to run in bomb plant mode is done with buying.
    if (this.s.buying !== null && session?.isPlant && session.hud().countdown === 0 && this.isMoveKey(e.code)) this.closeBuyMenu();
    // Esc leads out of every menu, but while a controller is being set up it only stops that.
    if (e.code === 'Escape' && screen !== 'game' && !this.isLearning && !e.repeat) return pressBack();
    if (screen !== 'game' || !session || this.s.buying !== null || e.ctrlKey || e.metaKey) return;
    // On the pause and result screens, a selected button works as usual. During play it must not
    // catch the fire key.
    const { paused, winner } = session.hud();
    const onButton = e.target instanceof HTMLButtonElement && ['Space', 'Enter', 'Tab'].includes(e.code);
    if (onButton && (paused || winner !== null || this.s.menu)) return;
    const isControl = allSlots(controls).some((slot) => keyAt(controls, slot) === e.code);
    const isPeek = e.code === 'Tab' && session.isPlant && !isControl;
    if (isControl || isPeek) e.preventDefault();
    if (e.repeat) return;
    if (isPeek) return this.peek(true);
    if (e.code === controls.pause || e.code === 'Escape') this.togglePause();
    else this.press(e.code, e.timeStamp);
  }

  /** There is something to choose or to buy on this screen. In the lobby of bomb plant mode there is not. */
  private get canBuy() {
    const { screen, room } = this.s;
    return screen === 'game' || (screen === 'lobby' && !room?.plant);
  }

  private isMoveKey(code: string) {
    const { players } = settings.get().controls;
    return players.some(({ up, down, left, right, action }, set) => (this.mouseOwner === null || set === 0) && [up, down, left, right, action].includes(code));
  }

  /** On-screen buttons act as the first player's keys, and those for looking as the second's. */
  touch(action: keyof PlayerKeys, down: boolean, set = 0) {
    const key = settings.get().controls.players[set][action];
    if (down) this.press(key);
    else this.letGo(key);
  }

  togglePace() {
    this.state.update({ pacing: !this.s.pacing });
  }

  private peek(isPeeking: boolean) {
    if (isPeeking !== this.s.isPeeking) this.state.update({ isPeeking });
  }

  private keyUp(e: KeyboardEvent) {
    if (e.code === 'Tab') this.peek(false);
    // On a Mac, keys released while Cmd is down never report back.
    if (e.code.startsWith('Meta')) this.keyboard.clear();
    if (e.code === settings.get().controls.talk) voice.hold(false);
    this.letGo(e.code);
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

    this.removed.delete(name.toLowerCase());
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

    if (this.removed.has(name.toLowerCase())) return refuse('removed');

    // The same person again, for example after reloading the page: the new connection counts.
    for (const g of this.guests.values()) if (g.name.toLowerCase() === name.toLowerCase()) this.dropGuest(g.number, true);
    const arriving = [...this.guests.values()].filter((g) => !g.seated).length;
    if (this.people.length + arriving >= MAX_PLAYERS) return refuse('full'); // bots make way

    let number = 1;
    while (this.guests.has(number)) number++;
    const link = new Link<FromGuest, FromHost>(false, mail.id, {
      onSignal: (s) => this.mail(name, { k: 'rtc', id: mail.id, s }),
      onOpen: () => this.seatGuest(number),
      onMessage: (message) => this.fromGuest(number, message),
      onFast: (data) => {
        if (isVoice(data)) return this.passVoice(number, data);
        const { session } = this.s;
        if (session instanceof HostSession) session.onKeys(number, data);
      },
      onClose: () => this.dropGuest(number),
    });
    this.guests.set(number, { number, name, id: mail.id, link, orders: [], seated: false, spoken: 0 });
    for (const s of [mail.s, ...(this.early.get(mail.id) ?? [])]) link.signal(s);
  }

  private seatGuest(number: number) {
    const { room, session } = this.s;
    const guest = this.guests.get(number);
    if (!guest || !room) return;
    guest.seated = true;
    this.setSent(guest.name, null);
    const seats = this.arrange(withoutSpareBots([...room.seats, this.newSeat(number)]), room);
    guest.link.send({ t: 'welcome', you: number, room: { ...room, seats } });
    this.setRoom({ ...room, seats });
    if (document.hidden) this.state.update({ arrival: guest.name });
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
    else if (message.t === 'orders') {
      if (!Array.isArray(message.orders) || !message.orders.every(isOrder)) return;
      guest.orders = message.orders;
      if (this.s.session instanceof HostSession) this.s.session.setOrders(number, guest.orders);
    } else if (message.t === 'team') {
      const seat = room.seats.find((other) => other.id === message.seat && other.computer === number);
      if (seat) this.changeTeam(seat, message.team);
    } else if (message.t === 'buy' || message.t === 'refund') {
      if (this.s.session instanceof HostSession) this.s.session.trade(message.t, number, message.player, message.item);
    } else if (message.t === 'caught') {
      if (this.s.session instanceof HostSession) this.s.session.punish(number, message.player);
    } else if (message.t === 'players') {
      const theirs = room.seats.filter((seat) => seat.computer === number);
      const others = this.people.length - theirs.length;
      const count = Math.max(1, Math.min(localPlayers(room), MAX_PLAYERS - others, Math.floor(message.count) || 1));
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
      if (!quietly && this.s.screen !== 'lobby') this.toast(`${guest.name} left.`);
    }
  }

  // --- Guest side of a connection ---------------------------------------------------------

  join(host: string, roomCode: string) {
    if (host.toLowerCase() === this.username.toLowerCase()) return this.toast('That is your own lobby.', true);
    this.leaveRoom();
    this.enter(host, roomCode);
  }

  private enter(host: string, roomCode: string) {
    this.dropRoom();
    const id = secret();
    let called = false;
    const link = new Link<FromHost, FromGuest>(true, id, {
      onSignal: (s) => {
        if (called) return void this.mail(host, { k: 'rtc', id, s });
        called = true;
        void this.mail(host, { k: 'join', id, code: roomCode, v: PROTOCOL, s }).then((arrived) => {
          if (!arrived && this.uplink?.id === id) this.leaveWith(host, `${host} does not answer. Their page has to be open.`);
        });
      },
      onOpen: () => {},
      onMessage: (message) => this.fromHost(message),
      onFast: (data) => {
        if (isVoice(data)) return speakerOf(data) === this.s.me ? undefined : voice.hear(data);
        const { session } = this.s;
        if (session instanceof GuestSession) session.onSnapshot(data, performance.now());
      },
      onClose: (why) => this.lostHost(host, why),
    });
    this.uplink = { host, id, link };
    this.state.update({ joining: host });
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
    this.leaveWith(host, text);
  }

  private leaveWith(host: string, text: string) {
    this.roomList.forget(host); // until we hear of it again
    this.leaveRoom();
    this.toast(text, true);
  }

  private fromHost(message: FromHost) {
    const { session } = this.s;
    switch (message.t) {
      case 'welcome':
        this.state.update({ room: message.room, me: message.you, joining: null, screen: 'lobby' });
        this.sendOrders();
        break;
      case 'room':
        this.state.update({ room: message.room });
        session?.setRules(liveRules(message.room));
        break;
      case 'start': {
        this.endSession(true);
        const { mine } = message;
        this.attach(
          new GuestSession({
            round: message.round,
            mine,
            world: message.world,
            keys: (index) => this.readKeys(index),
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
