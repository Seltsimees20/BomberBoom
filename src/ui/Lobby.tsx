import { useEffect, useRef, useState, type FormEvent } from 'react';
import { app, type SentState } from '../app/app';
import { settings } from '../app/settings';
import { useStore } from '../app/store';
import { MAX_PLAYERS, MAX_SLOTS } from '../game/constants';
import { MAPS, buildTiles } from '../game/maps';
import { slotsOf } from '../game/shop';
import { keyName, moveKeys } from '../input/keyboard';
import { NAME_MAX, cleanName, isValidName } from '../net/mailbox';
import type { Room } from '../play/messages';
import { paintMap } from '../render/renderer';
import { ICONS } from '../render/sprites';
import { useLoadouts } from './BuyMenu';
import { DropChance, ModePicker, StartLine } from './Modes';
import { NameField } from './NameField';
import { Players, startsOf } from './Players';
import { isTouch } from './TouchPad';
import { Button, Face, Icon, Panel } from './parts';

export function Lobby() {
  const { room, me } = useStore(app.state);
  if (!room) return null;
  const host = me === 0;
  const mine = room.seats.filter((seat) => seat.computer === me).length;
  const keys = !isTouch && <KeyHints room={room} count={mine} />;
  // Goes to the column that is shorter without it: roughly how much taller each of them gets.
  const isLeft = 34 * room.seats.length + (room.teams && 35 + 38 * room.teams) <= 218 + 38 * mine;
  return (
    <main className="@container flex w-full flex-col">
      <div className="grid flex-1 grid-cols-[minmax(0,1fr)] content-start items-start gap-5 @3xl:grid-cols-2">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
          <Players room={room} me={me} />
          <Invites room={room} host={host} />
          {isLeft && keys}
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
          <MapPanel room={room} host={host} />
          <ModePanel room={room} host={host} />
          <Loadouts room={room} me={me} host={host} />
          {!isLeft && keys}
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

/** What everybody at this computer carries, and how much that can be. */
function Loadouts({ room, me, host }: { room: Room; me: number; host: boolean }) {
  const { controls } = useStore(settings);
  const { loadouts } = useLoadouts();
  const starts = startsOf(room);
  const mine = room.seats.flatMap((seat, slot) => (seat.computer === me ? [{ ...seat, color: starts[slot].color }] : []));
  return (
    <Panel
      title={mine.length > 1 ? 'Loadouts' : 'Loadout'}
      side={
        <Button look="main" onClick={() => app.openBuyMenu()}>
          {isTouch || !controls.buy ? 'Buy menu' : `Buy menu (${keyName(controls.buy)})`}
        </Button>
      }
    >
      <ul className="grid gap-1.5">
        {mine.map((seat, player) => (
          <li key={seat.id}>
            <button
              type="button"
              aria-label={`Buy menu of ${seat.name}`}
              className="flex min-h-9 w-full items-center gap-3 bg-gray-800 px-2.5 py-1 hover:bg-gray-700"
              onClick={() => {
                app.click();
                app.openBuyMenu(player);
              }}
            >
              {mine.length > 1 && (
                <>
                  <Face color={seat.color} className="size-6 shrink-0" />
                  <span className="w-20 shrink-0 truncate text-left text-[10px] text-white">{seat.name}</span>
                </>
              )}
              <span className={`flex min-w-0 flex-1 flex-wrap items-center gap-y-1 ${mine.length > 1 ? 'gap-x-1.5' : 'gap-x-3'}`}>
                {loadouts[player].map((weapon) => (
                  <Icon key={weapon} name={ICONS[weapon]} className="size-6" />
                ))}
              </span>
              {mine.length > 1 && <span className="shrink-0 bg-gray-600 px-2.5 py-1.5 text-[10px] text-white">Change</span>}
            </button>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex items-center justify-between gap-6 border-t-4 border-gray-800 pt-3">
        <div className="min-w-0 flex-1">
          <h3 className="mb-1 text-xs text-yellow-300">Limited loadout</h3>
          {room.limited ? (
            <label className="flex h-7 items-center gap-3 text-[10px] text-gray-300">
              Slots
              <input
                type="range"
                min="1"
                max={MAX_SLOTS}
                value={room.slots}
                disabled={!host}
                aria-label="Slots in a loadout"
                className="min-w-0 flex-1"
                onChange={(e) => app.changeSlots({ slots: Number(e.target.value) })}
                onPointerUp={() => app.click()}
              />
              <span className="w-6 shrink-0 text-right text-xs text-white">{room.slots}</span>
            </label>
          ) : (
            <p className="flex h-7 items-center text-[10px] text-gray-400">Everybody carries every weapon.</p>
          )}
        </div>
        <Button
          className="shrink-0"
          role="switch"
          aria-checked={room.limited}
          aria-label="Limited loadout"
          disabled={!host}
          look={room.limited ? 'go' : 'stone'}
          onClick={() => app.changeSlots({ limited: !room.limited })}
        >
          {room.limited ? 'On' : 'Off'}
        </Button>
      </div>
    </Panel>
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
export function MapPicture({ map, tile, room, className = '' }: { map: number; tile: number; room?: Room; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const players = JSON.stringify(room ? startsOf(room) : []);
  useEffect(() => {
    if (!ref.current) return;
    let seed = 7;
    const starts = JSON.parse(players) as ReturnType<typeof startsOf>;
    const tiles = buildTiles(map, starts, () => (seed = (seed * 48271) % 2147483647) / 2147483647);
    paintMap(ref.current, tiles, tile, starts);
  }, [map, tile, players]);
  return <canvas ref={ref} className={`block w-full ${className}`} style={{ imageRendering: 'pixelated' }} />;
}

function MapPanel({ room, host }: { room: Room; host: boolean }) {
  return (
    <Panel title="Map" side={<span className="text-xs text-white">{MAPS[room.map].name}</span>}>
      <div className="@container">
        <div className="grid gap-3 @md:grid-cols-[minmax(0,1fr)_224px]">
          <MapPicture map={room.map} tile={16} room={room} className="mx-auto max-w-[350px]" />
          <div role="radiogroup" aria-label="Map" className="grid grid-cols-5 content-between gap-1.5 @md:grid-cols-4">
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
                <MapPicture map={map} tile={3} />
              </button>
            ))}
          </div>
        </div>
      </div>
    </Panel>
  );
}

/** Which keys each player on this keyboard uses. */
function KeyHints({ room, count }: { room: Room; count: number }) {
  const { controls } = useStore(settings);
  const lastWeapon = controls.weapons.slice(0, slotsOf(room)).findLast((key) => key) ?? '';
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
            <li>
              Set off C4 <Keys names={[keyName(walk.second)]} />
              or <Keys names={[keyName(look.second)]} />
              or right click
            </li>
            {room.limited && (
              <li>
                Swap a weapon for one on the floor <Keys names={[keyName(walk.take)]} />
              </li>
            )}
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
              <span>
                C4 <Keys names={[keyName(keys.second)]} />
              </span>
              {room.limited && (
                <span>
                  Take <Keys names={[keyName(keys.take)]} />
                </span>
              )}
            </li>
          ))
        )}
        {slotsOf(room) > 1 && (
          <li>
            Weapons <Keys names={[keyName(controls.weapons[0])]} />
            to <Keys names={[keyName(lastWeapon)]} />
            or <Keys names={[keyName(sets[0].prevWeapon), keyName(sets[0].nextWeapon)]} />
          </li>
        )}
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
