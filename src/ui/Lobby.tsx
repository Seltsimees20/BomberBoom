import { useEffect, useRef, useState, type FormEvent } from 'react';
import { app, choicesOf, mapsOf, type SentState } from '../app/app';
import { DEFAULT_HILL, HILL_BACK, HILL_GOAL, settings } from '../app/settings';
import { useStore } from '../app/store';
import { GRID_H, GRID_W, MAX_LOCAL, MAX_PLAYERS, MAX_SLOTS } from '../game/constants';
import { USUAL } from '../game/types';
import { MAPS, buildTiles } from '../game/maps';
import { HILL_MAPS } from '../game/modes';
import { GEAR_SLOT, GRENADE_SLOT, SLOTS } from '../game/plant';
import { hasSwaps, slotsOf } from '../game/shop';
import { PAD_ACTIONS, type PadAction } from '../input/gamepad';
import { atKeyboard } from '../input/hands';
import { keyName, moveKeys } from '../input/keyboard';
import { NAME_MAX, cleanName, isValidName } from '../net/mailbox';
import type { HillRoom, Room } from '../play/messages';
import { paintMap } from '../render/renderer';
import { ICONS } from '../render/sprites';
import { useLoadouts } from './BuyMenu';
import { Glyph } from './Glyph';
import { DropChance, ModePicker, StartLine } from './Modes';
import { NameField } from './NameField';
import { BigMapPanel, GameBar, MatchPanel, PricePanel } from './Plant';
import { Players, startsOf } from './Players';
import { isTouch } from './TouchPad';
import { padButton, padStick } from './devices';
import { Button, Face, Icon, Keys, Panel, Speed, Switch } from './parts';

export function Lobby() {
  const { room, me } = useStore(app.state);
  if (!room) return null;
  const host = me === 0;
  const mine = room.seats.filter((seat) => seat.computer === me).length;
  const hasKeys = !isTouch && mine > 0;
  const keys = hasKeys && <KeyHints room={room} />;
  if (room.plant) {
    const isFull = room.seats.length > 4; // then the players need more space than the keys
    return (
      <main className="@container flex w-full flex-col">
        <GameBar room={room} host={host} />
        <div className="grid flex-1 grid-cols-[minmax(0,1fr)] content-start items-start gap-5 @3xl:grid-cols-2">
          <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
            <Players room={room} me={me} />
            <Invites room={room} host={host} />
            {isFull ? <PricePanel /> : keys}
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
            <BigMapPanel plant={room.plant} host={host} />
            <MatchPanel room={room} plant={room.plant} host={host} />
            {isFull ? keys : <PricePanel />}
          </div>
        </div>
        <StartBar room={room} host={host} isReady={room.seats.length > 0} />
      </main>
    );
  }
  // The loadout is always on the right and the keys are on the left, until the players take up nearly all of the space
  // there: with one line for each of them, one for each team, and what there is to know about Team wipeout. With the
  // hill there is so much on the right that the keys always fit.
  const isFull = !room.hill && room.seats.length + room.teams + (room.game === 'last' ? 0 : 1) > 8;
  return (
    <main className="@container flex w-full flex-col">
      <GameBar room={room} host={host} />
      <div className="grid flex-1 grid-cols-[minmax(0,1fr)] content-start items-start gap-5 @3xl:grid-cols-2">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
          <Players room={room} me={me} />
          <Invites room={room} host={host} />
          {!isFull && keys}
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
          {room.hill && <HillPanel hill={room.hill} teams={room.teams} host={host} />}
          <MapPanel room={room} host={host} />
          <ModePanel room={room} host={host} />
          <Loadouts room={room} me={me} host={host} />
          {isFull && keys}
        </div>
      </div>
      <StartBar room={room} host={host} isReady={room.seats.length > 0 && !(room.random && choicesOf(room).length === 0)} />
    </main>
  );
}

/** Stays in view on small screens, so starting never needs scrolling. */
const StartBar = ({ room, host, isReady }: { room: Room; host: boolean; isReady: boolean }) => (
  <div className="sticky bottom-0 z-10 mt-4 flex items-stretch justify-between gap-5 border-t-4 border-gray-800 bg-soot py-3 max-sm:gap-2">
    <div className="flex items-stretch gap-3 max-sm:gap-2">
      <Button className="max-sm:!px-2.5 sm:px-6" onClick={() => app.leaveRoom()}>
        Leave
      </Button>
      <Button className="max-sm:!px-2.5" onClick={() => app.go('help')}>
        <span className="max-sm:hidden">How to play</span>
        <span className="sm:hidden">Help</span>
      </Button>
    </div>
    {host ? (
      <Button look="go" big className="min-w-0 flex-1 max-sm:!px-1 max-sm:!text-xs sm:max-w-md" disabled={!isReady} data-main onClick={() => app.play()}>
        {room.seats.length === 1 ? 'Practice alone' : room.plant ? 'Start match' : 'Start game'}
      </Button>
    ) : (
      <p className="flex-1 py-4 text-right text-xs text-yellow-200">Waiting for {room.host} to start</p>
    )}
  </div>
);

function HillPanel({ hill, teams, host }: { hill: HillRoom; teams: number; host: boolean }) {
  return (
    <Panel title="The hill">
      <div className="grid gap-y-4">
        <Speed label="Seconds to win" value={hill.goal} usual={DEFAULT_HILL.goal} {...HILL_GOAL} step={5} disabled={!host} onChange={(goal) => app.changeHill({ goal: Math.round(goal) })}>
          {`How long ${teams > 0 ? 'a team has' : 'you have'} to be on the hill in total.${teams === 2 ? '' : ' Rounds take longer this way: try 30.'}`}
        </Speed>
        <Speed label="Seconds until you are back" value={hill.back} usual={DEFAULT_HILL.back} {...HILL_BACK} step={1} disabled={!host} onChange={(back) => app.changeHill({ back: Math.round(back) })} />
      </div>
      <Switch label="Secret timers" on={hill.isSecret} disabled={!host} onChange={(isSecret) => app.changeHill({ isSecret })} className="mt-4 border-t-4 border-gray-800 pt-4">
        {hill.isSecret ? `You only see ${teams > 0 ? 'the timer of your own team' : 'your own timer'}.` : 'Off: everybody sees all timers.'}
      </Switch>
    </Panel>
  );
}

function ModePanel({ room, host }: { room: Room; host: boolean }) {
  return (
    <Panel title="Mode" side={host ? <Button onClick={() => app.go('modes')}>Change</Button> : undefined}>
      <ModePicker room={room} host={host} />
      <div className="mt-3 mb-3 border-b-4 border-gray-800 pb-3">
        <StartLine rules={room.rules} />
      </div>
      <DropChance room={room} host={host} />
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
        mine.length > 0 && (
          <Button look="main" onClick={() => app.openBuyMenu()}>
            {isTouch || !controls.buy ? 'Buy menu' : `Buy menu (${keyName(controls.buy)})`}
          </Button>
        )
      }
    >
      {mine.length === 0 && <p className="text-[10px] leading-5 text-gray-400">Nobody plays on this computer.</p>}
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
  const isPlaying = room.seats.some((seat) => seat.computer === 0);

  if (!room.host) {
    return (
      <Panel title="Play online">
        <NameField onEnter={() => app.confirmName()} />
        <Button look="main" className="mt-2 w-full" disabled={nameState !== 'mine'} onClick={() => app.confirmName()}>
          Use this name
        </Button>
        <p className="mt-3 text-[10px] leading-4 text-gray-400">Then you can invite friends, open the room to everybody, and play Bomb plant.</p>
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
    <Panel
      title="Invite friends"
      side={
        <Button className="shrink-0" title="For friends who are not on the site yet" onClick={() => void copy()}>
          {copied ? 'Copied' : 'Copy link'}
        </Button>
      }
    >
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
          They need to have the page open, with the screen on. You can also click Copy link and send them that.
        </p>
      )}
      {nameState !== 'mine' && (
        <p className="mt-3 text-[10px] leading-5 text-orange-300">
          The name service does not answer right now, so invites have to wait. Trying again.
        </p>
      )}
      <div className="@container mt-4 border-t-4 border-gray-800 pt-3">
        <div className="grid gap-x-6 gap-y-3 @md:grid-cols-2">
          <Switch label="Open room" on={room.open} disabled={!host} onChange={(open) => app.changeRoom({ open })}>
            {room.open ? 'Anybody can find it under Rooms and join.' : 'Off: only people you invite can join.'}
          </Switch>
          <Switch label="Party mode" on={room.party} disabled={!host} onChange={(party) => app.setParty(party)}>
            One big screen, with everybody's cursor.
          </Switch>
          {room.party && host && (
            <Switch label="Just the big screen" on={!isPlaying} onChange={(on) => app.setPlaying(!on)} className="@md:col-span-2">
              {isPlaying ? 'Off: somebody plays on this computer too.' : 'Nobody plays on this computer, it only shows the game.'}
            </Switch>
          )}
        </div>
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
    paintMap(ref.current, { ...USUAL, tiles }, tile, starts, undefined, MAPS[map].hill);
  }, [map, tile, players]);
  return <canvas ref={ref} className={`block w-full ${className}`} style={{ imageRendering: 'pixelated' }} />;
}

/** The map that is played next, or all of those that take turns by chance. The host selects, and everybody sees it. */
function MapPanel({ room, host }: { room: Room; host: boolean }) {
  const { random, pool } = room;
  const allowed = mapsOf(room);
  const choices = choicesOf(room);
  /** All maps of this game, and those of them that do not go with the mode. */
  const all = MAPS.flatMap((_, map) => (HILL_MAPS.includes(map) === (room.hill !== null) ? [map] : []));
  const others = all.filter((map) => !allowed.includes(map)).map((map) => MAPS[map].name);
  /** The host's choice for the other game stays as it is. */
  const select = (maps: number[]) => app.changeMaps({ pool: [...pool.filter((map) => !all.includes(map)), ...maps] });
  const pick = (map: number) => {
    app.click();
    if (!random) app.changeRoom({ map });
    else app.changeMaps({ pool: pool.includes(map) ? pool.filter((other) => other !== map) : [...pool, map] });
  };
  return (
    <Panel
      title="Map"
      side={
        <span className="flex flex-wrap items-center justify-end gap-x-4 gap-y-2">
          <span className="text-xs text-white">{random ? `${choices.length} selected` : MAPS[room.map].name}</span>
          <Button
            className="shrink-0 !px-3 !py-1.5"
            role="switch"
            aria-checked={random}
            aria-label="Random map"
            disabled={!host}
            look={random ? 'go' : 'stone'}
            onClick={() => app.changeMaps({ random: !random })}
          >
            {random ? 'Random: on' : 'Random: off'}
          </Button>
        </span>
      }
    >
      <div className="@container">
        <div className="grid gap-3 @md:grid-cols-[minmax(0,1fr)_224px]">
          {random ? (
            <div
              className="mx-auto grid w-full max-w-[350px] place-content-center justify-items-center gap-2.5 border-4 border-dashed border-gray-700 p-2 text-center"
              style={{ aspectRatio: `${GRID_W} / ${GRID_H}` }}
            >
              <Glyph name="dice" className="size-9 text-yellow-400" />
              <p className={`text-[10px] leading-4 ${choices.length > 0 ? 'text-gray-300' : 'text-orange-300'}`} role="status">
                {choices.length === 0
                  ? 'Select at least one map.'
                  : choices.length === 1
                    ? 'Only one is selected, so every round is played there.'
                    : 'Every round takes another one of the selected maps.'}
              </p>
              {host && (
                <span className="flex gap-2">
                  <Button className="!px-3 !py-1.5" onClick={() => select(all)}>
                    All
                  </Button>
                  <Button className="!px-3 !py-1.5" onClick={() => select([])}>
                    None
                  </Button>
                </span>
              )}
            </div>
          ) : (
            <MapPicture map={room.map} tile={16} room={room} className="mx-auto max-w-[350px]" />
          )}
          <div role={random ? 'group' : 'radiogroup'} aria-label={random ? 'Maps' : 'Map'} className={`grid content-start gap-1.5 ${all.length > 6 ? 'grid-cols-5 @md:grid-cols-4 @md:content-between' : 'grid-cols-3 @md:grid-cols-2'}`}>
            {all.map((map) => {
              const { name } = MAPS[map];
              const isAllowed = allowed.includes(map);
              const isChosen = isAllowed && (random ? pool.includes(map) : map === room.map);
              return (
                <button
                  key={name}
                  type="button"
                  role={random ? 'checkbox' : 'radio'}
                  aria-checked={isChosen}
                  aria-label={name}
                  title={isAllowed ? name : `${name}: not for this mode`}
                  disabled={!host || !isAllowed}
                  className={`border-4 disabled:cursor-default ${isChosen ? 'border-yellow-400' : 'border-gray-800 enabled:hover:border-gray-500'} ${
                    !isAllowed ? 'opacity-20' : random && !isChosen ? 'opacity-50 enabled:hover:opacity-100' : ''
                  }`}
                  onClick={() => pick(map)}
                >
                  <MapPicture map={map} tile={3} />
                </button>
              );
            })}
          </div>
        </div>
      </div>
      {others.length > 0 && (
        <p className="mt-3 text-[10px] leading-4 text-gray-400">{`Not for this mode, because there is nothing to find: ${others.join(', ')}.`}</p>
      )}
    </Panel>
  );
}

/** Which keys or sticks each player at this computer uses. */
function KeyHints({ room }: { room: Room }) {
  const { controls } = useStore(settings);
  const { hands } = useStore(app.state);
  const keyboard = atKeyboard(hands);
  const { plant } = room;
  const slots = plant ? SLOTS : slotsOf(room);
  const lastWeapon = controls.weapons.slice(0, slots).findLast((key) => key) ?? '';
  const canTake = plant !== null || hasSwaps(room);
  const take = plant ? 'Interact' : 'Take';
  const [walk, look] = controls.players;
  const isAlone = keyboard.length === 1;
  /** Controllers whose buttons have the same names share a line. */
  const pads: { players: number[]; names: Record<PadAction | 'walk' | 'aim', string> }[] = [];
  hands.forEach((hand, player) => {
    const pad = app.padAt(hand);
    if (!pad) return;
    const buttons = Object.fromEntries(PAD_ACTIONS.map((action) => [action, padButton(player, pad, action)])) as Record<PadAction, string>;
    const names = { ...buttons, walk: padStick(player, pad, 'walk'), aim: padStick(player, pad, 'aim') };
    const same = pads.find((other) => JSON.stringify(other.names) === JSON.stringify(names));
    if (same) same.players.push(player);
    else pads.push({ players: [player], names });
  });
  const hide = keyboard.length > 0 ? keyName(walk.pace) : pads[0]?.names.pace;
  return (
    <Panel title={hands.length === 1 ? 'Your keys' : 'Keys'} side={<Button onClick={() => app.go('settings')}>Change</Button>}>
      <ul className="grid gap-2 text-[10px] leading-4 text-gray-300">
        {isAlone && (
          <>
            {hands.length > 1 && <li className="text-yellow-200">{`P${keyboard[0] + 1}`}</li>}
            <li className="flex flex-wrap gap-x-4 gap-y-1">
              <span>
                Move <Keys names={moveKeys(walk)} />
              </span>
              <span>
                Look and aim <Keys names={moveKeys(look)} />
                or the mouse
              </span>
            </li>
            <li className="flex flex-wrap gap-x-4 gap-y-1">
              <span>
                Fire <Keys names={[keyName(walk.action)]} />
                or <Keys names={[keyName(look.action)]} />
                or click
              </span>
              <span>
                Walk <Keys names={[keyName(walk.pace)]} />
              </span>
            </li>
            <li>
              Set off satchels <Keys names={[keyName(walk.second)]} />
              or <Keys names={[keyName(look.second)]} />
              or right click
            </li>
            {canTake && (
              <li>
                {plant ? 'Plant, defuse, take a gun: hold' : 'Swap a weapon for one on the floor'} <Keys names={[keyName(walk.take)]} />
              </li>
            )}
          </>
        )}
        {!isAlone &&
          keyboard.map((player, nth) => {
            const keys = controls.players[nth];
            return (
              <li key={player} className="flex flex-wrap gap-x-4 gap-y-1">
                <span className="text-yellow-200">{`P${player + 1}`}</span>
                <span>
                  Move <Keys names={moveKeys(keys)} />
                </span>
                <span>
                  Fire <Keys names={[keyName(keys.action)]} />
                </span>
                <span>
                  Satchel <Keys names={[keyName(keys.second)]} />
                </span>
                {canTake && (
                  <span>
                    {take} <Keys names={[keyName(keys.take)]} />
                  </span>
                )}
                <span>
                  Walk <Keys names={[keyName(keys.pace)]} />
                </span>
              </li>
            );
          })}
        {slots > 1 && keyboard.length > 0 && (
          <li>
            Weapons <Keys names={[keyName(controls.weapons[0])]} />
            to <Keys names={[keyName(lastWeapon)]} />
            or <Keys names={[keyName(walk.prevWeapon), keyName(walk.nextWeapon)]} />
          </li>
        )}
        {plant && hide && (
          <li>
            Hide: stand still and hold <Keys names={[hide]} />
          </li>
        )}
        {plant && keyboard.length > 0 && (
          <li className="flex flex-wrap gap-x-4 gap-y-1">
            <span>
              Next grenade <Keys names={[keyName(controls.weapons[GRENADE_SLOT])]} />
              again
            </span>
            <span>
              Satchels, blocks <Keys names={[keyName(controls.weapons[GEAR_SLOT])]} />
              again
            </span>
            <span>
              Buy menu <Keys names={[keyName(controls.buy)]} />
            </span>
            <span>
              Score <Keys names={['Tab']} />
            </span>
          </li>
        )}
        {pads.map(({ players, names }) => (
          <li key={`pad ${players[0]}`} className="flex flex-wrap gap-x-4 gap-y-1">
            <span className="text-yellow-200">{hands.length > 1 ? players.map((player) => `P${player + 1}`).join(' ') : 'Controller'}</span>
            <span>
              Move <Keys names={[names.walk]} />
            </span>
            <span>
              Aim <Keys names={[names.aim]} />
            </span>
            <span>
              Fire <Keys names={[names.fire]} />
            </span>
            <span>
              Satchel <Keys names={[names.second]} />
            </span>
            {canTake && (
              <span>
                {take} <Keys names={[names.take]} />
              </span>
            )}
            {slots > 1 && (
              <span>
                Weapons <Keys names={[names.prevWeapon, names.nextWeapon]} />
              </span>
            )}
            <span>
              Walk <Keys names={[names.pace]} />
            </span>
          </li>
        ))}
        {hands.length < MAX_LOCAL && (
          <li className="text-gray-400">
            {pads.length === 0 ? 'Controller: press any button on it to play with it.' : 'Another controller: press any button on it to join.'}
          </li>
        )}
      </ul>
    </Panel>
  );
}


