import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { app, type SentState } from '../app/app';
import { settings } from '../app/settings';
import { useStore } from '../app/store';
import { MAX_LOCAL, MAX_PLAYERS, PLAYER_COLORS } from '../game/constants';
import { MAPS, buildTiles, spawnsFor } from '../game/maps';
import { keyName, moveKeys } from '../input/keyboard';
import { NAME_MAX, cleanName, isValidName } from '../net/mailbox';
import type { Room, Seat } from '../play/messages';
import { paintMap } from '../render/renderer';
import { DropChance, ModePicker, StartLine } from './Modes';
import { NameField } from './NameField';
import { isTouch } from './TouchPad';
import { Button, Face, Panel } from './parts';

export function Lobby() {
  const { room, me } = useStore(app.state);
  if (!room) return null;
  const host = me === 0;
  const mine = room.seats.filter((seat) => seat.computer === me).length;
  const open = MAX_PLAYERS - room.seats.length;
  const keys = !isTouch && <KeyHints count={mine} />; // goes where there is room
  return (
    <main className="@container flex w-full flex-col">
      <div className="grid flex-1 content-start items-start gap-5 @3xl:grid-cols-2">
        <div className="grid gap-5">
          <Panel title="Players" side={<span className="text-xs text-gray-400">{`${room.seats.length} of ${MAX_PLAYERS}`}</span>}>
            <ul className="grid gap-1">
              {room.seats.map((seat, slot) => (
                <SeatRow key={seat.id} slot={slot} seat={seat} room={room} me={me} mine={mine} low={room.seats.length > 5} />
              ))}
              {open > 0 && (
                <li className={`flex items-center border-2 ${room.seats.length > 5 ? 'h-[30px]' : 'h-9'} border-dashed border-gray-700 px-3 text-[10px] text-gray-400`}>
                  {open === 1 ? '1 open seat' : `${open} open seats`}
                </li>
              )}
            </ul>
            {room.seats.some((seat) => seat.wins > 0) && (
              <Button className="mt-3 w-full" onClick={() => app.resetScore()}>
                Reset score
              </Button>
            )}
            {!isTouch && (
              <Button
                className="mt-3 w-full"
                disabled={mine >= MAX_LOCAL || room.seats.length >= MAX_PLAYERS}
                onClick={() => app.addLocalPlayer()}
              >
                Add player on this keyboard
              </Button>
            )}
          </Panel>
          <Invites room={room} host={host} />
          {room.seats.length <= 4 && keys}
        </div>
        <div className="grid gap-5">
          <MapPanel room={room} host={host} />
          <ModePanel room={room} host={host} />
          {room.seats.length > 4 && keys}
        </div>
      </div>
      {/* Stays in view on small screens, so starting never needs scrolling. */}
      <div className="sticky bottom-0 z-10 mt-4 flex items-stretch justify-between gap-5 border-t-4 border-gray-800 bg-soot py-3">
        <Button className="px-6" onClick={() => app.leaveRoom()}>
          Leave
        </Button>
        {host ? (
          <Button look="go" big className="min-w-0 flex-1 sm:max-w-md" onClick={() => app.play()}>
            {room.seats.length === 1 ? 'Practice alone' : 'Start game'}
          </Button>
        ) : (
          <p className="flex-1 py-4 text-right text-xs text-yellow-200">Waiting for {room.host} to start</p>
        )}
      </div>
    </main>
  );
}

function ModePanel({ room, host }: { room: Room; host: boolean }) {
  return (
    <Panel title="Mode" side={host ? <Button onClick={() => app.go('modes')}>Change</Button> : undefined}>
      <ModePicker room={room} host={host} />
      <div className="mt-3 mb-3 border-b-4 border-gray-800 pb-3">
        <StartLine rules={room.rules} />
      </div>
      <DropChance rules={room.rules} host={host} />
    </Panel>
  );
}

type SeatRowProps = { slot: number; seat: Seat; room: Room; me: number; mine: number; low: boolean };

function SeatRow({ slot, seat, room, me, mine, low }: SeatRowProps) {
  const own = seat.computer === me;
  const first = room.seats.find((other) => other.computer === seat.computer) === seat;
  const ping = room.pings[seat.computer];
  const note =
    seat.computer === 0 && first && room.seats.some((other) => other.computer !== 0)
      ? 'host'
      : seat.computer !== 0 && first && ping !== undefined
        ? `${ping} ms${room.relayed.includes(seat.computer) ? ', relay' : ''}`
        : '';
  const removable = seat.computer === 0 ? me === 0 && mine > 1 && !first : me === 0 || (own && !first);
  return (
    <li className={`flex items-center gap-3 bg-gray-800 pr-1 pl-3 ${low ? 'h-[30px]' : 'h-9'}`} style={{ boxShadow: `inset 6px 0 0 ${PLAYER_COLORS[slot]}` }}>
      <Face color={PLAYER_COLORS[slot]} className={`${low ? 'size-6' : 'size-7'} shrink-0`} />
      <span className="min-w-0 flex-1 truncate text-xs text-white">
        {seat.name}
        {own && first && room.host && <span className="text-gray-400"> (you)</span>}
      </span>
      {seat.wins > 0 && <span className="text-[10px] text-yellow-300">{`${seat.wins} ${seat.wins === 1 ? 'win' : 'wins'}`}</span>}
      {note && <span className="text-[10px] text-gray-400">{note}</span>}
      {removable && (
        <button
          type="button"
          aria-label={`Remove ${seat.name}`}
          className={`grid place-items-center bg-red-800 text-xs text-white hover:bg-red-600 ${low ? 'size-6' : 'size-7'}`}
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

const SENT: Record<SentState, { text: string; tone: string }> = {
  sending: { text: 'Sending...', tone: 'text-gray-400' },
  waiting: { text: 'Invited', tone: 'text-green-400' },
  absent: { text: 'No answer yet', tone: 'text-orange-300' },
  silent: { text: 'No answer', tone: 'text-red-400' },
  declined: { text: 'Said no', tone: 'text-red-400' },
};

function Invites({ room, host }: { room: Room; host: boolean }) {
  const { nameState, sent } = useStore(app.state);
  const [friend, setFriend] = useState('');
  const [copied, setCopied] = useState(false);
  const full = room.seats.length >= MAX_PLAYERS;

  if (!room.host) {
    return (
      <Panel title="Play online">
        <NameField onEnter={() => app.confirmName()} />
        <Button look="main" className="mt-2 w-full" disabled={nameState !== 'mine'} onClick={() => app.confirmName()}>
          Use this name
        </Button>
      </Panel>
    );
  }
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!isValidName(cleanName(friend))) return;
    app.click();
    app.invite(friend);
    setFriend('');
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(app.inviteLink());
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      prompt('Copy this link and send it to your friends:', app.inviteLink());
    }
  };
  return (
    <Panel title="Invite friends">
      <form onSubmit={submit} className="flex gap-2">
        <input
          type="text"
          value={friend}
          maxLength={NAME_MAX}
          placeholder="Their username"
          aria-label="Your friend's username"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          onChange={(e) => setFriend(e.target.value)}
          className="min-w-0 flex-1 border-4 border-gray-600 bg-gray-950 px-3 text-xs text-white placeholder:text-gray-500"
        />
        <Button type="submit" look="main" disabled={full || nameState !== 'mine' || !isValidName(cleanName(friend))} onClick={() => {}}>
          Invite
        </Button>
      </form>
      {sent.length > 0 && (
        <ul className="mt-3 grid gap-1" aria-live="polite">
          {sent.map(({ name, state }) => (
            <li key={name} className="flex justify-between gap-4 text-[10px]">
              <span className="truncate text-gray-200">{name}</span>
              <span className={SENT[state].tone}>{SENT[state].text}</span>
            </li>
          ))}
        </ul>
      )}
      {sent.some((s) => s.state === 'absent' || s.state === 'silent') && (
        <p className="mt-3 text-[10px] leading-5 text-gray-400">
          They need to have the page open, with the screen on. You can also send them the link.
        </p>
      )}
      {nameState !== 'mine' && (
        <p className="mt-3 text-[10px] leading-5 text-orange-300">
          The name service does not answer right now, so invites have to wait. Trying again.
        </p>
      )}
      <div className="mt-4 flex items-center justify-between gap-3 border-t-4 border-gray-800 pt-4">
        <p className="text-[10px] leading-5 text-gray-400">Not on the site yet? Send them a link.</p>
        <Button className="shrink-0" onClick={() => void copy()}>
          {copied ? 'Copied' : 'Copy link'}
        </Button>
      </div>
      <div className="mt-4 flex items-center justify-between gap-3 border-t-4 border-gray-800 pt-4">
        <div>
          <h3 className="text-xs text-yellow-300">Open room</h3>
          <p className="text-[10px] leading-5 text-gray-400">
            {room.open ? 'Anybody can find it under Rooms and join.' : 'Off: only people you invite can join.'}
          </p>
        </div>
        <Button
          className="shrink-0"
          role="switch"
          aria-checked={room.open}
          aria-label="Open room"
          disabled={!host}
          look={room.open ? 'go' : 'stone'}
          onClick={() => app.changeRoom({ open: !room.open })}
        >
          {room.open ? 'On' : 'Off'}
        </Button>
      </div>
    </Panel>
  );
}

/** A fixed picture of each map. Twin Peaks is random, so this shows one possible version. */
export function MapPicture({ map, tile, players, className = '' }: { map: number; tile: number; players: number; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const tiles = useMemo(() => {
    let seed = 7;
    return buildTiles(map, players, () => (seed = (seed * 48271) % 2147483647) / 2147483647);
  }, [map, players]);
  useEffect(() => {
    const starts = spawnsFor(map).slice(0, players).map((spawn, i) => ({ ...spawn, color: PLAYER_COLORS[i] }));
    if (ref.current) paintMap(ref.current, tiles, tile, starts);
  }, [map, tile, tiles, players]);
  return <canvas ref={ref} className={`block w-full ${className}`} style={{ imageRendering: 'pixelated' }} />;
}

function MapPanel({ room, host }: { room: Room; host: boolean }) {
  return (
    <Panel title="Map" side={<span className="text-xs text-white">{MAPS[room.map].name}</span>}>
      <MapPicture map={room.map} tile={16} players={room.seats.length} className="mx-auto max-w-[350px]" />
      <div role="radiogroup" aria-label="Map" className="mt-3 grid grid-cols-5 gap-1.5 sm:grid-cols-7">
        {MAPS.map(({ name }, map) => (
          <button
            key={name}
            type="button"
            role="radio"
            aria-checked={map === room.map}
            aria-label={name}
            title={name}
            disabled={!host}
            className={`border-4 disabled:cursor-default ${map === room.map ? 'border-yellow-400' : 'border-gray-800 enabled:hover:border-gray-500'}`}
            onClick={() => {
              app.click();
              app.changeRoom({ map });
            }}
          >
            <MapPicture map={map} tile={3} players={0} />
          </button>
        ))}
      </div>
    </Panel>
  );
}

/** Which keys each player on this keyboard uses. */
function KeyHints({ count }: { count: number }) {
  const { controls } = useStore(settings);
  const sets = controls.players.slice(0, count);
  const [walk, look] = controls.players;
  return (
    <Panel title={count === 1 ? 'Your keys' : 'Keys'} side={<Button onClick={() => app.go('settings')}>Change</Button>}>
      <ul className="grid gap-2 text-[10px] leading-4 text-gray-300">
        {count === 1 ? (
          <>
            <li className="flex flex-wrap gap-x-4 gap-y-1">
              <span>
                Walk <Keys names={moveKeys(walk)} />
              </span>
              <span>
                Look and aim <Keys names={moveKeys(look)} />
                or the mouse
              </span>
            </li>
            <li>
              Fire <Keys names={[keyName(walk.action)]} />
              or <Keys names={[keyName(look.action)]} />
              or click
            </li>
          </>
        ) : (
          sets.map((keys, i) => (
            <li key={i} className="flex flex-wrap gap-x-4 gap-y-1">
              <span className="text-yellow-200">{`P${i + 1}`}</span>
              <span>
                Move <Keys names={moveKeys(keys)} />
              </span>
              <span>
                Fire <Keys names={[keyName(keys.action)]} />
              </span>
            </li>
          ))
        )}
        <li>
          Weapons <Keys names={[keyName(controls.weapons[0])]} />
          to <Keys names={[keyName(controls.weapons[9])]} />
          or <Keys names={[keyName(sets[0].prevWeapon), keyName(sets[0].nextWeapon)]} />
        </li>
      </ul>
    </Panel>
  );
}

const Keys = ({ names }: { names: string[] }) => (
  <>
    {names.map((name, i) => (
      <kbd key={i} className="mr-1 inline-block bg-gray-700 px-1.5 py-0.5 text-white">
        {name}
      </kbd>
    ))}
  </>
);
