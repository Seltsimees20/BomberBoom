import { useState } from 'react';
import { app } from '../app/app';
import type { ListedRoom } from '../app/search';
import { useStore } from '../app/store';
import { useIsOnline } from '../app/webapp';
import { MAX_PLAYERS } from '../game/constants';
import { MAPS } from '../game/maps';
import { MODES } from '../game/modes';
import { BIG_MAPS } from '../game/sites';
import { Glyph } from './Glyph';
import { MapPicture } from './Lobby';
import { NameField } from './NameField';
import { BigMapPicture, gameName } from './Plant';
import { Button, Panel } from './parts';

/** The room browser: open rooms that anybody can join. */
export function RoomBrowser() {
  const { nameState, rooms } = useStore(app.state);
  const isOnline = useIsOnline();
  const ready = nameState === 'mine';
  const [named] = useState(ready); // ask for a name only if there was none
  const news = !isOnline
    ? 'There is no internet right now, so there are no rooms to see.'
    : !ready
      ? 'Pick a username first. Then you see the open rooms here.'
      : rooms.status === 'stuck'
        ? 'The list of rooms does not get through on this network. Trying again.'
        : rooms.status === 'looking'
          ? 'Looking for rooms...'
          : 'No open rooms right now. Make one, and others can join you.';
  return (
    <main className="mx-auto grid w-full max-w-[820px] grid-cols-[minmax(0,1fr)] content-start gap-5">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl text-yellow-300">Rooms</h1>
        <Button data-back onClick={() => app.goHome()}>
          Back
        </Button>
      </div>
      {!named && <NameField onEnter={() => app.confirmName()} />}
      <Panel title="Open rooms" side={rooms.list.length > 0 && <span className="text-xs text-gray-400">{rooms.list.length}</span>}>
        {ready && rooms.list.length > 0 ? (
          <ul className="room-list grid gap-1.5">
            {rooms.list.map((room) => (
              <RoomRow key={room.host} room={room} />
            ))}
          </ul>
        ) : (
          <p className="grid min-h-28 place-items-center border-2 border-dashed border-gray-700 p-4 text-center text-[10px] leading-5 text-gray-400" role="status">
            {news}
          </p>
        )}
      </Panel>
      <Button look="go" big disabled={!ready} data-main onClick={() => app.openLobby(true)}>
        Make a room
      </Button>
    </main>
  );
}

function RoomRow({ room }: { room: ListedRoom }) {
  const isFull = room.players >= MAX_PLAYERS;
  const players = `${room.players} of ${MAX_PLAYERS}`;
  const ping = `~${room.ping} ms`;
  return (
    <li className="flex items-center gap-3 bg-gray-800 p-2">
      <span className="hidden w-[70px] shrink-0 sm:block">
        {room.plant !== null ? (
          <BigMapPicture map={room.plant} tile={2} />
        ) : room.random ? (
          <span className="grid h-[42px] place-items-center bg-gray-950">
            <Glyph name="dice" className="size-6 text-yellow-400" />
          </span>
        ) : (
          <MapPicture map={room.map} tile={3} />
        )}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-xs text-white">{room.host}</p>
        <p className="mt-1.5 text-[10px] leading-4 text-gray-300 sm:hidden">{`${players}, ${ping}`}</p>
        <p className="mt-0.5 text-[10px] leading-4 text-gray-400 sm:mt-1.5">
          {room.plant !== null
            ? `${BIG_MAPS[room.plant].name}, Bomb plant`
            : [
                ...(room.game === 'last' ? [] : [gameName(room.game)]),
                room.random ? 'Random maps' : MAPS[room.map].name,
                MODES[room.mode].name,
                ...(room.teams && room.game !== 'hill' ? [`${room.teams} teams`] : []),
              ].join(', ')}
          {room.playing && <span className="text-orange-300">, playing</span>}
        </p>
      </div>
      <div className="hidden shrink-0 text-right text-[10px] leading-4 text-gray-300 sm:block">
        <p>{players}</p>
        <p className="mt-1.5 text-gray-400">{ping}</p>
      </div>
      <Button look="main" className="w-20 shrink-0 !px-1" disabled={isFull} aria-label={isFull ? `${room.host}'s room is full` : `Join ${room.host}`} onClick={() => app.joinRoom(room)}>
        {isFull ? 'Full' : 'Join'}
      </Button>
    </li>
  );
}
