import { useEffect, useState } from 'react';
import { app } from '../app/app';
import { roomSize } from '../app/search';
import { settings } from '../app/settings';
import { useStore } from '../app/store';
import { MAX_PLAYERS, PLAYER_COLORS } from '../game/constants';
import { NameField } from './NameField';
import { Button, Face, Panel } from './parts';

const SIZES = [0, ...Array.from({ length: MAX_PLAYERS - 1 }, (_, i) => i + 2)];

/** Pick how many people to play with, then wait until they are found. */
export function Search() {
  const { search } = useStore(app.state);
  return <main className="mx-auto grid w-full max-w-[640px] content-center gap-5">{search ? <Searching /> : <Choice />}</main>;
}

function Choice() {
  const { nameState } = useStore(app.state);
  const [want, setWant] = useState(() => settings.get().want);
  const [named] = useState(nameState === 'mine'); // ask for a name only if there was none
  const ready = nameState === 'mine';
  const go = () => ready && app.startSearch(want);
  return (
    <>
      <h1 className="text-2xl text-yellow-300">Search game</h1>
      {!named && <NameField onEnter={go} />}
      <Panel title="How many players?">
        <div role="radiogroup" aria-label="How many players" className="grid grid-cols-7 gap-2">
          {SIZES.map((size) => (
            <button
              key={size}
              type="button"
              role="radio"
              aria-checked={want === size}
              className={`tile-edge py-3 ${size === 0 ? 'col-span-7 text-sm' : 'text-base'} ${
                want === size ? 'border-yellow-600 bg-yellow-500 text-gray-950' : 'border-gray-800 bg-gray-700 text-white hover:bg-gray-600'
              }`}
              onClick={() => {
                app.click();
                setWant(size);
              }}
            >
              {size || 'Any number'}
            </button>
          ))}
        </div>
        <p className="mt-4 min-h-10 text-[10px] leading-5 text-gray-400">
          {want
            ? `Starts as soon as ${want} players are together, you included.`
            : 'Starts with whoever is there, from 2 to 8 players.'}{' '}
          People with the lowest ping come first.
        </p>
      </Panel>
      <div className="flex items-stretch justify-between gap-5">
        <Button className="px-6" onClick={() => app.go('home')}>
          Back
        </Button>
        <Button look="go" big className="flex-1" disabled={!ready} onClick={go}>
          Search
        </Button>
      </div>
    </>
  );
}

function Searching() {
  const { search, room, me, startsAt } = useStore(app.state);
  const now = useNow();
  if (!search) return null;
  const seats = room?.seats ?? [];
  const want = room?.seek?.want ?? search.want;
  const others = search.people - Math.max(1, seats.length);
  const seconds = Math.floor((now - search.since) / 1000);
  const status = search.stuck
    ? 'The search cannot reach its services from this network. Trying again.'
    : startsAt !== null
      ? want
        ? 'Everybody is here.'
        : 'Enough players found. More can still join.'
      : others > 0
        ? `${others} more ${others === 1 ? 'person is' : 'people are'} searching right now.`
        : 'Nobody else is searching right now. The search goes on, also in the background.';
  return (
    <>
      <div className="flex items-baseline justify-between gap-4">
        <h1 className="text-2xl text-yellow-300">{startsAt === null ? 'Searching...' : `Starts in ${Math.max(0, Math.ceil((startsAt - now) / 1000))}`}</h1>
        <span className="text-xs text-gray-400">{`${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`}</span>
      </div>
      <Panel title="Players" side={<span className="text-xs text-gray-400">{want ? `${Math.max(1, seats.length)} of ${want}` : 'Any number'}</span>}>
        <ul className="grid gap-1" aria-live="polite">
          {seats.map((seat, slot) => (
            <li key={seat.id} className="flex h-9 items-center gap-3 bg-gray-800 px-3" style={{ boxShadow: `inset 6px 0 0 ${PLAYER_COLORS[slot]}` }}>
              <Face color={PLAYER_COLORS[slot]} className="size-7 shrink-0" />
              <span className="min-w-0 flex-1 truncate text-xs text-white">
                {seat.name}
                {seat.computer === me && <span className="text-gray-400"> (you)</span>}
              </span>
              {room?.pings[seat.computer] !== undefined && <span className="text-[10px] text-gray-400">{`${room.pings[seat.computer]} ms`}</span>}
            </li>
          ))}
          {Array.from({ length: want ? Math.max(0, roomSize(want) - Math.max(1, seats.length)) : 1 }, (_, i) => (
            <li key={`open ${i}`} className="flex h-9 items-center border-2 border-dashed border-gray-700 px-3 text-[10px] text-gray-400">
              {want ? 'Searching' : 'Anybody can join'}
            </li>
          ))}
        </ul>
        <p className={`mt-4 min-h-10 text-[10px] leading-5 ${search.stuck ? 'text-orange-300' : 'text-gray-400'}`} role="status">
          {status}
        </p>
      </Panel>
      <Button look="leave" onClick={() => app.cancelSearch()}>
        Cancel
      </Button>
    </>
  );
}

/** The time, a few times per second. */
function useNow() {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(performance.now()), 200);
    return () => clearInterval(timer);
  }, []);
  return now;
}
