// Who is in the room: the list of players in the lobby, and their teams.

import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { app } from '../app/app';
import { VOICE_RULES, settings } from '../app/settings';
import { useStore } from '../app/store';
import { voice, type Mic } from '../audio/audio';
import { LEVELS } from '../game/bots';
import { MAX_LOCAL, MAX_PLAYERS } from '../game/constants';
import { SIDES, lineUpSides } from '../game/plant';
import { TEAMS, TEAM_COUNTS, lineUp, teamSize } from '../game/teams';
import type { Hand } from '../input/hands';
import { keyName } from '../input/keyboard';
import type { Room, Seat, VoiceRule } from '../play/messages';
import { Glyph } from './Glyph';
import { isTouch } from './TouchPad';
import { Button, Face, Panel } from './parts';

/** Everybody's start and colour, in the order of the seats. */
export const startsOf = ({ map, plant, teams, seats }: Room) => {
  const teamOf = seats.map((seat) => seat.team);
  return plant ? lineUpSides(plant.map, teamOf) : lineUp(map, teams, teamOf);
};

/** What the teams are called and look like: in bomb plant mode they are the two sides. */
const teamsOf = ({ plant, teams }: Room) =>
  plant ? SIDES.map(({ name, colors }) => ({ name, colors, title: name })) : TEAMS.slice(0, teams).map(({ name, colors }) => ({ name, colors, title: `${name} team` }));

const winsText = (wins: number) => `${wins} ${wins === 1 ? 'win' : 'wins'}`;

/** Where a player ends up when they are let go: in another team, or if that is full in place of somebody. */
interface Target {
  team: number;
  partner?: Seat;
}

interface Drag {
  seat: Seat;
  target: Target | null;
  /** The top left corner of the row on the screen, its width, and how much bigger the menu is drawn. */
  x: number;
  y: number;
  width: number;
  scale: number;
}

/** Pulls players out of the list with the mouse or a finger, and drops them on another team. */
function useDrag(find: (id: number, x: number, y: number) => Target | null, drop: (id: number, target: Target) => void) {
  const [drag, setDrag] = useState<Drag | null>(null);
  // The room can change on the way.
  const latest = useRef({ find, drop });
  latest.current = { find, drop };
  const stop = useRef(() => {});
  useEffect(() => () => stop.current(), []);

  const start = (e: PointerEvent, seat: Seat) => {
    const target = e.target as Element;
    // Fingers also scroll the page, so they have to take the grip.
    if (e.button !== 0 || target.closest('button') || (e.pointerType !== 'mouse' && !target.closest('[data-grip]'))) return;
    const row = target.closest('li')!;
    const box = row.getBoundingClientRect();
    const { pointerId, clientX, clientY } = e;
    let isMoving = false;
    const move = (e: globalThis.PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      const dx = e.clientX - clientX;
      const dy = e.clientY - clientY;
      isMoving ||= Math.hypot(dx, dy) > 5;
      if (!isMoving) return;
      document.documentElement.classList.add('dragging');
      const width = row.offsetWidth;
      setDrag({ seat, target: latest.current.find(seat.id, e.clientX, e.clientY), x: box.left + dx, y: box.top + dy, width, scale: box.width / width });
    };
    const end = (e: globalThis.PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      stop.current();
      const target = isMoving && e.type === 'pointerup' && latest.current.find(seat.id, e.clientX, e.clientY);
      if (target) latest.current.drop(seat.id, target);
    };
    const key = (e: KeyboardEvent) => e.code === 'Escape' && stop.current();
    stop.current();
    addEventListener('pointermove', move);
    addEventListener('pointerup', end);
    addEventListener('pointercancel', end);
    addEventListener('keydown', key);
    stop.current = () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', end);
      removeEventListener('pointercancel', end);
      removeEventListener('keydown', key);
      document.documentElement.classList.remove('dragging');
      setDrag(null);
    };
  };
  return { drag, start };
}

export function Players({ room, me }: { room: Room; me: number }) {
  const { hands } = useStore(app.state);
  const host = me === 0;
  const { seats, teams, game } = room;
  const mine = seats.filter((seat) => seat.computer === me);
  const open = MAX_PLAYERS - seats.length;
  const hasSpaceForPeople = seats.filter((seat) => seat.bot === null).length < MAX_PLAYERS; // bots make way
  const low = seats.length + teams > 5;
  const starts = startsOf(room);

  const size = teamSize(teams);
  const membersOf = (team: number) => seats.filter((seat) => seat.team === team);
  const hasSpace = (team: number) => membersOf(team).length < size;
  /** The host can put everybody in another team, the others only their own players. */
  const isMovable = (seat: Seat) => teams > 0 && (host || seat.computer === me);

  const { drag, start } = useDrag(
    (id, x, y) => {
      const box = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-team]');
      const team = Number(box?.dataset.team);
      const seat = seats.find((other) => other.id === id);
      if (!box || !seat || seat.team === team) return null;
      if (hasSpace(team)) return { team };
      if (!host) return null;
      // Full: whoever is closest goes the other way.
      const [partner] = membersOf(team)
        .map((other) => {
          const { top, bottom } = box.querySelector(`[data-seat="${other.id}"]`)!.getBoundingClientRect();
          return { other, distance: Math.abs((top + bottom) / 2 - y) };
        })
        .sort((a, b) => a.distance - b.distance);
      return { team, partner: partner.other };
    },
    (id, { team, partner }) => {
      const seat = seats.find((other) => other.id === id)!;
      app.click();
      if (partner) app.swapTeams(seat, partner);
      else app.changeTeam(seat, team);
    },
  );
  const row = (seat: Seat) => (
    <SeatRow
      key={seat.id}
      seat={seat}
      color={starts[seats.indexOf(seat)].color}
      room={room}
      me={me}
      low={low}
      hand={hands.some((hand) => hand !== null) ? hands[mine.indexOf(seat)] : undefined}
      onChangeHand={mine.length > 1 ? () => app.changeHand(mine.indexOf(seat)) : undefined}
      onGrab={isMovable(seat) ? (e) => start(e, seat) : undefined}
      isGone={drag?.seat.id === seat.id}
      isPartner={drag?.target?.partner?.id === seat.id}
    />
  );
  const shown = teamsOf(room);
  const others = shown.flatMap((_, team) => (mine.length === 0 || team === mine[0].team ? [] : [team]));

  return (
    <Panel title="Players" side={<span className="text-xs text-gray-400">{`${seats.length} of ${MAX_PLAYERS}`}</span>}>
      {!room.plant && <TeamPicker room={room} host={host} />}
      {(game === 'wipeout' || game === 'hill') && (
        <p className="mb-3 text-[10px] leading-4 text-gray-300">
          {game === 'hill'
            ? 'A timer runs for the team that is on the hill. If both are there, it stands still.'
            : `Whoever dies comes back on a teammate after ${teams === 4 ? '5 seconds' : '5 to 10 seconds'}. When a whole team is dead at once, it is out.`}
        </p>
      )}
      {teams > 0 ? (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-1.5 select-none">
          {shown.map(({ name, title, colors: [color] }, team) => (
            <section
              key={name}
              aria-label={title}
              data-team={team}
              className={`bg-gray-950/70 pl-1.5 ${drag?.target?.team === team && !drag.target.partner ? 'outline-4 -outline-offset-4 outline-yellow-400' : ''}`}
              style={{ boxShadow: `inset 6px 0 0 ${color}` }}
            >
              <div className="flex min-h-8 flex-wrap items-center gap-x-2 gap-y-1 py-1 pr-1 pl-2.5 text-[10px] whitespace-nowrap sm:gap-x-3">
                <h3 style={{ color }}>{title}</h3>
                <span className="text-gray-400">{`${membersOf(team).length} of ${size}`}</span>
                {!room.plant && room.teamWins[team] > 0 && <span className="text-yellow-300">{winsText(room.teamWins[team])}</span>}
                {others.includes(team) && hasSpace(team) && (
                  <button
                    type="button"
                    aria-label={room.plant ? `Join the ${name}` : `Join the ${name} team`}
                    className="ml-auto h-6 bg-gray-700 px-3 text-white hover:bg-gray-600"
                    onClick={() => {
                      app.click();
                      app.changeTeam(mine[0], team);
                    }}
                  >
                    Join
                  </button>
                )}
              </div>
              {membersOf(team).length > 0 && <ul className="grid grid-cols-[minmax(0,1fr)] gap-1 pr-1 pb-1">{membersOf(team).map(row)}</ul>}
            </section>
          ))}
          <TeamHint>
            {host
              ? seats.length > 1 && 'Drag players from team to team. If there is no space, two of them trade places.'
              : !others.some(hasSpace)
                ? `The other ${teams === 2 ? 'team is' : 'teams are'} full. ${room.host} can still move you.`
                : mine.length > 1 && 'Drag your players to a team with space.'}
          </TeamHint>
          {drag &&
            createPortal(
              <div
                className="pointer-events-none fixed top-0 left-0 z-50 flex h-9 items-center gap-3 border-2 border-yellow-400 bg-gray-800 pl-3 text-xs text-white shadow-2xl"
                style={{ width: drag.width, transform: `translate(${drag.x}px, ${drag.y}px) scale(${drag.scale})`, transformOrigin: '0 0' }}
              >
                <Face color={starts[seats.findIndex((seat) => seat.id === drag.seat.id)]?.color ?? ''} className="size-7" />
                {drag.seat.name}
                {drag.target?.partner && (
                  <>
                    <Glyph name="swap" className="size-4 text-yellow-300" />
                    {drag.target.partner.name}
                  </>
                )}
              </div>,
              document.body,
            )}
        </div>
      ) : (
        <ul className="grid grid-cols-[minmax(0,1fr)] gap-1">
          {seats.map(row)}
          {open > 0 && (
            <li className={`flex items-center border-2 ${low ? 'h-[30px]' : 'h-9'} border-dashed border-gray-700 px-3 text-[10px] text-gray-400`}>
              {open === 1 ? '1 open seat' : `${open} open seats`}
            </li>
          )}
        </ul>
      )}
      {host && !room.plant && (teams ? room.teamWins : seats.map((seat) => seat.wins)).some((wins) => wins > 0) && (
        <Button className="mt-3 w-full" onClick={() => app.resetScore()}>
          Reset score
        </Button>
      )}
      {host && seats.some((seat) => seat.bot !== null) && (
        <p className="mt-2 text-[10px] leading-4 text-gray-400">Click Easy, Normal or Hard to change how well a bot plays.</p>
      )}
      <div className="mt-3 flex gap-2 empty:hidden">
        {!isTouch && !room.plant && (
          <Button className="flex-[2] !px-2" disabled={mine.length >= MAX_LOCAL || !hasSpaceForPeople} onClick={() => app.addLocalPlayer()}>
            {hands.some((hand) => hand !== null) ? 'Add player' : 'Add player on this keyboard'}
          </Button>
        )}
        {host && (
          <Button className="flex-1 !px-2" disabled={open === 0} onClick={() => app.addBot()}>
            Add bot
          </Button>
        )}
      </div>
      {room.host && !room.party && <VoiceChat room={room} host={host} />}
    </Panel>
  );
}

const RULE_NAMES: Record<VoiceRule, string> = { all: 'All', team: 'Team', off: 'Off' };
const MIC_NAMES: Record<Mic, string> = { off: 'Mic: off', asking: 'Asking...', on: 'Mic: on', refused: 'Mic: off', missing: 'Mic: off', gone: 'Mic: off' };

/** What somebody has to know before the others can hear them. */
export const MIC_NEWS: Partial<Record<Mic, string>> = {
  asking: 'Your browser asks whether this page may use the microphone.',
  refused: 'Your browser does not let this page listen. Click the sign to the left of the address, allow the microphone, and try again.',
  missing: 'There is no microphone that this browser can use. Maybe another program is using it.',
  gone: 'Your microphone is gone. Connect it again, or try again with another one.',
};
export const isProblem = (mic: Mic) => mic !== 'asking' && mic in MIC_NEWS;

/** Who hears whom, and the microphone of this computer. */
function VoiceChat({ room, host }: { room: Room; host: boolean }) {
  const { mic, isTalking } = useStore(voice.state);
  const key = keyName(useStore(settings).controls.talk);
  const isOn = mic === 'on';
  const hold = isTouch || !key ? '' : `, or hold ${key} while you talk`;
  return (
    <section aria-label="Voice chat" className="mt-3 border-t-4 border-gray-800 pt-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div role="radiogroup" aria-label="Voice chat" className="flex items-center gap-1.5">
          <span className="mr-2 text-xs text-yellow-300">Voice chat</span>
          {VOICE_RULES.map((rule) => (
            <button
              key={rule}
              type="button"
              role="radio"
              aria-checked={rule === room.voice}
              disabled={!host}
              className={`tile-edge min-w-9 px-1.5 py-1.5 text-[10px] ${
                rule === room.voice ? 'border-yellow-600 bg-yellow-500 text-gray-950' : 'border-gray-800 bg-gray-700 text-white enabled:hover:bg-gray-600 disabled:opacity-45'
              }`}
              onClick={() => {
                app.click();
                app.setVoiceRule(rule);
              }}
            >
              {RULE_NAMES[rule]}
            </button>
          ))}
        </div>
        {room.voice !== 'off' && (
          <button
            type="button"
            role="switch"
            aria-checked={isOn}
            aria-label="Microphone"
            className={`tile-edge flex items-center gap-2 px-2.5 py-1 text-[10px] text-white ${
              isTalking ? 'border-green-300 bg-green-500 !text-gray-950' : isOn ? 'border-green-900 bg-green-700 hover:bg-green-600' : 'border-gray-800 bg-gray-700 hover:bg-gray-600'
            }`}
            onClick={() => {
              app.click();
              app.switchMic();
            }}
          >
            <Glyph name={isOn ? 'mic' : 'micOff'} className="size-[18px]" />
            {MIC_NAMES[mic]}
          </button>
        )}
      </div>
      <p className={`mt-2 text-[10px] leading-4 ${isProblem(mic) ? 'text-red-300' : 'text-gray-400'}`} role="status">
        {room.voice === 'off'
          ? host
            ? 'Nobody hears anybody.'
            : `${room.host} has switched it off.`
          : (MIC_NEWS[mic] ?? (mic === 'on' ? 'The others hear you when you speak. Best with headphones.' : `Switch your microphone on${hold}.`))}
        {room.voice === 'team' && room.teams > 0 && ' During a game only your own team hears you.'}
      </p>
      {room.voice !== 'off' && (
        <button
          type="button"
          className="mt-1.5 text-[10px] leading-4 text-yellow-300 underline underline-offset-4 hover:text-white"
          onClick={() => {
            app.click();
            app.chooseMic();
          }}
        >
          Choose a microphone
        </button>
      )}
    </section>
  );
}

/** Shows who is talking, and a click makes them silent for whoever clicks. */
export function VoiceButton({ computer, name, className }: { computer: number; name: string; className: string }) {
  const { talking, muted } = useStore(voice.state);
  const isMuted = muted.includes(computer);
  const label = isMuted ? `Hear ${name} again` : `Mute ${name}`;
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={isMuted}
      title={label}
      data-talking={talking.includes(computer) || undefined}
      // A thumb needs more space than there is to see.
      className={`${className} ${isMuted ? 'text-red-400' : talking.includes(computer) ? 'text-green-400' : 'text-gray-500'} relative before:absolute before:-inset-x-[.6em] before:-inset-y-[.15em] hover:text-white`}
      onClick={() => {
        app.click();
        voice.setMuted(computer, !isMuted);
      }}
    >
      <Glyph name={isMuted ? 'soundOff' : 'soundOn'} className="size-[1.2em]" />
    </button>
  );
}

const TeamHint = ({ children }: { children: ReactNode }) => (children ? <p className="text-[10px] leading-4 text-gray-400">{children}</p> : null);

function TeamPicker({ room, host }: { room: Room; host: boolean }) {
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <div role="radiogroup" aria-label="Teams" className="flex items-center gap-1.5">
        <span className="mr-2 text-xs text-yellow-300">Teams</span>
        {TEAM_COUNTS.filter((teams) => (room.game === 'hill' ? teams === 2 : teams > 0 || room.game === 'last')).map((teams) => (
          <button
            key={teams}
            type="button"
            role="radio"
            aria-checked={teams === room.teams}
            aria-label={teams ? `${teams} teams` : 'No teams'}
            disabled={!host}
            className={`tile-edge min-w-9 px-1.5 py-1.5 text-[10px] ${
              teams === room.teams ? 'border-yellow-600 bg-yellow-500 text-gray-950' : 'border-gray-800 bg-gray-700 text-white enabled:hover:bg-gray-600 disabled:opacity-45'
            }`}
            onClick={() => {
              app.click();
              app.setTeams(teams);
            }}
          >
            {teams || 'Off'}
          </button>
        ))}
      </div>
      {room.teams > 0 && (
        <button
          type="button"
          role="switch"
          aria-checked={room.friendlyFire}
          aria-label="Friendly fire"
          title="Whether your weapons can hurt your own team"
          disabled={!host}
          className={`tile-edge px-2.5 py-1.5 text-[10px] ${
            room.friendlyFire ? 'border-red-900 bg-red-700 text-white enabled:hover:bg-red-600' : 'border-gray-800 bg-gray-700 text-white enabled:hover:bg-gray-600'
          }`}
          onClick={() => {
            app.click();
            app.changeRoom({ friendlyFire: !room.friendlyFire });
          }}
        >
          {`Friendly fire: ${room.friendlyFire ? 'on' : 'off'}`}
        </button>
      )}
    </div>
  );
}

interface SeatRowProps {
  seat: Seat;
  color: string;
  room: Room;
  me: number;
  low: boolean;
  /** What they play with, if somebody at this computer has a controller. */
  hand?: Hand;
  onChangeHand?: () => void;
  /** Somebody takes hold of it to put this player in another team. */
  onGrab?: (e: PointerEvent) => void;
  /** It is on its way to another team, or would trade places with the one that is. */
  isGone: boolean;
  isPartner: boolean;
}

function SeatRow({ seat, color, room, me, low, hand, onChangeHand, onGrab, isGone, isPartner }: SeatRowProps) {
  const host = me === 0;
  const own = seat.computer === me;
  const isBot = seat.bot !== null;
  const first = !isBot && room.seats.find((other) => other.computer === seat.computer) === seat;
  const ping = room.pings[seat.computer];
  const note =
    seat.computer === 0 && first && room.seats.some((other) => other.computer > 0)
      ? 'host'
      : seat.computer !== 0 && first && ping !== undefined
        ? `${ping} ms${room.relayed.includes(seat.computer) ? ', relay' : ''}`
        : '';
  const removable = seat.computer <= 0 ? host && !first : host || (own && !first);
  const square = `grid shrink-0 place-items-center ${low ? 'size-6' : 'size-7'}`;
  const button = `${square} text-xs text-white`;
  return (
    <li
      data-seat={seat.id}
      className={`flex items-center gap-2 bg-gray-800 pr-1 pl-3 ${low ? 'h-[30px]' : 'h-9'} ${onGrab ? 'cursor-grab hover:bg-gray-700' : ''} ${isGone ? 'opacity-35' : ''} ${
        isPartner ? 'outline-4 -outline-offset-4 outline-yellow-400' : ''
      }`}
      style={{ boxShadow: `inset 6px 0 0 ${color}` }}
      onPointerDown={onGrab}
    >
      {room.teams > 0 && (
        <span data-grip={onGrab && ''} className={`-my-1 -ml-1 grid w-7 shrink-0 place-items-center self-stretch text-gray-500 ${onGrab ? 'touch-none' : ''}`}>
          {onGrab && <Glyph name="grip" className="size-4" />}
        </span>
      )}
      <span className="flex min-w-0 flex-1 items-center gap-3">
        <Face color={color} className={`${low ? 'size-6' : 'size-7'} shrink-0`} />
        <span className="min-w-0 flex-1 truncate text-xs text-white">
          {seat.name}
          {own && first && room.host && <span className="text-gray-400"> (you)</span>}
        </span>
      </span>
      {isBot && <LevelPicker seat={seat} host={host} />}
      {hand !== undefined && <HandSign hand={hand} onChange={onChangeHand} className={button} />}
      {!room.teams && seat.wins > 0 && <span className="text-[10px] text-yellow-300">{winsText(seat.wins)}</span>}
      {note && <span className="text-[10px] text-gray-400">{note}</span>}
      {first && !own && app.canTalk && <VoiceButton computer={seat.computer} name={seat.name} className={`${square} text-[15px]`} />}
      {removable && (
        <button
          type="button"
          aria-label={`Remove ${seat.name}`}
          title="Remove"
          className={`${button} bg-red-800 hover:bg-red-600`}
          onClick={() => {
            app.click();
            app.removeSeat(seat);
          }}
        >
          x
        </button>
      )}
    </li>
  );
}

/** How well a bot plays. A click takes the next level. */
function LevelPicker({ seat, host }: { seat: Seat; host: boolean }) {
  const level = seat.bot!;
  const { name } = LEVELS[level];
  const color = ['text-green-300', 'text-yellow-300', 'text-red-300'][level];
  if (!host) return <span className={`text-[10px] ${color}`}>{name}</span>;
  return (
    <button
      type="button"
      aria-label={`${seat.name} plays: ${name}. Change`}
      title="Click for the next level"
      className={`h-6 w-[68px] shrink-0 bg-gray-700 text-[10px] hover:bg-gray-600 ${color}`}
      onClick={() => {
        app.click();
        app.setLevel(seat, (level + 1) % LEVELS.length);
      }}
    >
      {name}
    </button>
  );
}

/** The keyboard or the controller. With several players here, a click gives them something else. */
function HandSign({ hand, onChange, className }: { hand: Hand; onChange?: () => void; className: string }) {
  const pad = app.padAt(hand);
  const name = pad ? app.nameOf(pad) : 'Keyboard';
  const glyph = <Glyph name={hand === null ? 'keyboard' : 'gamepad'} className="size-[18px]" />;
  if (!onChange) {
    return (
      <span role="img" aria-label={name} title={name} className={`${className} text-green-400`}>
        {glyph}
      </span>
    );
  }
  return (
    <button
      type="button"
      aria-label={`${name}. Change`}
      title={`${name}. Click to change`}
      className={`${className} bg-gray-700 hover:bg-gray-600 ${hand === null ? 'text-gray-300' : 'text-green-400'}`}
      onClick={() => {
        app.click();
        onChange();
      }}
    >
      {glyph}
    </button>
  );
}
