// Who is in the room: the list of players in the lobby, and their teams.

import { useState, type ReactNode } from 'react';
import { app } from '../app/app';
import { MAX_LOCAL, MAX_PLAYERS } from '../game/constants';
import { TEAMS, TEAM_COUNTS, lineUp, teamSize } from '../game/teams';
import type { Room, Seat } from '../play/messages';
import { Glyph } from './Glyph';
import { isTouch } from './TouchPad';
import { Button, Face, Panel } from './parts';

/** Everybody's start and colour, in the order of the seats. */
export const startsOf = (room: Room) => lineUp(room.map, room.teams, room.seats.map((seat) => seat.team));

const winsText = (wins: number) => `${wins} ${wins === 1 ? 'win' : 'wins'}`;

export function Players({ room, me }: { room: Room; me: number }) {
  const host = me === 0;
  const { seats, teams } = room;
  const mine = seats.filter((seat) => seat.computer === me);
  const open = MAX_PLAYERS - seats.length;
  const low = seats.length + teams > 5;
  const [picked, setPicked] = useState(0);
  /** Who this person can put in another team. The host can do that with everybody. */
  const movable = host ? seats : mine;
  const current = movable.find((seat) => seat.id === picked) ?? mine[0];
  const canPick = teams > 0 && movable.length > 1;

  const size = teamSize(teams);
  const membersOf = (team: number) => seats.filter((seat) => seat.team === team);
  const hasSpace = (team: number) => membersOf(team).length < size;
  const row = (seat: Seat) => (
    <SeatRow
      key={seat.id}
      seat={seat}
      color={startsOf(room)[seats.indexOf(seat)].color}
      room={room}
      me={me}
      low={low}
      isPicked={canPick && seat === current}
      onPick={canPick && movable.includes(seat) ? () => setPicked(seat.id) : undefined}
      partner={teams > 0 && host && seat.team !== current.team ? current : undefined}
    />
  );

  return (
    <Panel title="Players" side={<span className="text-xs text-gray-400">{`${seats.length} of ${MAX_PLAYERS}`}</span>}>
      <TeamPicker room={room} host={host} />
      {teams > 0 ? (
        <div className="grid gap-1.5">
          {TEAMS.slice(0, teams).map(({ name, colors: [color] }, team) => (
            <section key={name} aria-label={`${name} team`} className="bg-gray-950/70 pl-1.5" style={{ boxShadow: `inset 6px 0 0 ${color}` }}>
              <div className="flex h-8 items-center gap-3 pr-1 pl-2.5 text-[10px]">
                <h3 style={{ color }}>{`${name} team`}</h3>
                <span className="text-gray-400">{`${membersOf(team).length} of ${size}`}</span>
                {room.teamWins[team] > 0 && <span className="text-yellow-300">{winsText(room.teamWins[team])}</span>}
                {current && current.team !== team && hasSpace(team) && (
                  <button
                    type="button"
                    aria-label={current === mine[0] ? `Join the ${name} team` : `Move ${current.name} to the ${name} team`}
                    className="ml-auto h-6 bg-gray-700 px-3 text-white hover:bg-gray-600"
                    onClick={() => {
                      app.click();
                      app.changeTeam(current, team);
                    }}
                  >
                    {current === mine[0] ? 'Join' : 'Move here'}
                  </button>
                )}
              </div>
              {membersOf(team).length > 0 && <ul className="grid gap-1 pr-1 pb-1">{membersOf(team).map(row)}</ul>}
            </section>
          ))}
          <TeamHint>
            {movable.length > 1 ? (
              <>
                Click a player to pick them. Then put them in a team with space
                {host && (
                  <>
                    , or swap them with somebody: <Glyph name="swap" className="inline-block h-[1em]" />
                  </>
                )}
                .
              </>
            ) : (
              current && !room.teamWins.some((_, team) => team !== current.team && hasSpace(team)) && `The other ${teams === 2 ? 'team is' : 'teams are'} full. ${room.host} can swap two players.`
            )}
          </TeamHint>
        </div>
      ) : (
        <ul className="grid gap-1">
          {seats.map(row)}
          {open > 0 && (
            <li className={`flex items-center border-2 ${low ? 'h-[30px]' : 'h-9'} border-dashed border-gray-700 px-3 text-[10px] text-gray-400`}>
              {open === 1 ? '1 open seat' : `${open} open seats`}
            </li>
          )}
        </ul>
      )}
      {(teams ? room.teamWins : seats.map((seat) => seat.wins)).some((wins) => wins > 0) && (
        <Button className="mt-3 w-full" onClick={() => app.resetScore()}>
          Reset score
        </Button>
      )}
      {!isTouch && (
        <Button className="mt-3 w-full" disabled={mine.length >= MAX_LOCAL || open === 0} onClick={() => app.addLocalPlayer()}>
          Add player on this keyboard
        </Button>
      )}
    </Panel>
  );
}

const TeamHint = ({ children }: { children: ReactNode }) => (children ? <p className="text-[10px] leading-4 text-gray-400">{children}</p> : null);

function TeamPicker({ room, host }: { room: Room; host: boolean }) {
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <div role="radiogroup" aria-label="Teams" className="flex items-center gap-1.5">
        <span className="mr-2 text-xs text-yellow-300">Teams</span>
        {TEAM_COUNTS.map((teams) => (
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
  isPicked: boolean;
  onPick?: () => void;
  /** The player this one can trade teams with. */
  partner?: Seat;
}

function SeatRow({ seat, color, room, me, low, isPicked, onPick, partner }: SeatRowProps) {
  const host = me === 0;
  const own = seat.computer === me;
  const first = room.seats.find((other) => other.computer === seat.computer) === seat;
  const ping = room.pings[seat.computer];
  const note =
    seat.computer === 0 && first && room.seats.some((other) => other.computer !== 0)
      ? 'host'
      : seat.computer !== 0 && first && ping !== undefined
        ? `${ping} ms${room.relayed.includes(seat.computer) ? ', relay' : ''}`
        : '';
  const removable = seat.computer === 0 ? host && !first : host || (own && !first);
  const button = `grid shrink-0 place-items-center text-xs text-white ${low ? 'size-6' : 'size-7'}`;
  const who = (
    <>
      <Face color={color} className={`${low ? 'size-6' : 'size-7'} shrink-0`} />
      <span className="min-w-0 flex-1 truncate text-xs text-white">
        {seat.name}
        {own && first && room.host && <span className="text-gray-400"> (you)</span>}
      </span>
    </>
  );
  return (
    <li
      className={`flex items-center gap-2 bg-gray-800 pr-1 pl-3 ${low ? 'h-[30px]' : 'h-9'} ${isPicked ? 'outline-2 -outline-offset-2 outline-yellow-400' : ''}`}
      style={{ boxShadow: `inset 6px 0 0 ${color}` }}
    >
      {onPick ? (
        <button
          type="button"
          aria-pressed={isPicked}
          className="flex min-w-0 flex-1 items-center gap-3 self-stretch text-left"
          onClick={() => {
            app.click();
            onPick();
          }}
        >
          {who}
        </button>
      ) : (
        <span className="flex min-w-0 flex-1 items-center gap-3">{who}</span>
      )}
      {!room.teams && seat.wins > 0 && <span className="text-[10px] text-yellow-300">{winsText(seat.wins)}</span>}
      {note && <span className="text-[10px] text-gray-400">{note}</span>}
      {partner && (
        <button
          type="button"
          aria-label={`Swap ${seat.name} with ${partner.name}`}
          title={`Swap with ${partner.name}`}
          className={`${button} bg-gray-700 hover:bg-gray-600`}
          onClick={() => {
            app.click();
            app.swapTeams(seat, partner);
          }}
        >
          <Glyph name="swap" className="h-[1.1em]" />
        </button>
      )}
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
