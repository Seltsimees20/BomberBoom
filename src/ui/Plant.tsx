// The screens of bomb plant mode. In the lobby: the map, the length of the match, and the prices. During the
// game: the clock and the score, the way to the bombsites, what the interact button does, and who has won.

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { app } from '../app/app';
import { DEFAULT_PLANT } from '../app/settings';
import { useStore } from '../app/store';
import { COLUMNS, COUNTER, MAIN_SLOT, REST_TICKS, SIDES, TARGETS, TERRORISTS, armName, halfOf, slotOf, type Match } from '../game/plant';
import { BIG_MAPS } from '../game/sites';
import { TEAMS } from '../game/teams';
import { SPEEDS, TPS } from '../game/constants';
import type { Ending } from '../game/types';
import { HostSession } from '../play/host';
import type { GameKind, PlantRoom, Room } from '../play/messages';
import type { Hud, HudPlayer, Session } from '../play/session';
import { paintMap } from '../render/renderer';
import { ICONS, SPRITES, dataUrl, iconOf, spriteUrl, wideUrl } from '../render/sprites';
import { takeName, useDevices } from './devices';
import { SettingsButtons, isTouch } from './TouchPad';
import { useWindowScale } from './screen';
import { Button, Face, FateNews, Icon, Panel, Speed, Switch } from './parts';

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
/** Whether there is anything left for somebody to buy at this moment, even if they have no money for it. */
export const canShop = ({ wares }: HudPlayer) => wares.some((why) => why === null || why === 'money');
export const dollars = (amount: number) => `$${amount.toLocaleString('en-US')}`;

export const C4Picture = ({ className = '' }: { className?: string }) => <img src={dataUrl(SPRITES.c4)} alt="C4" draggable={false} className={className} />;

// --- In the lobby -----------------------------------------------------------------------

/** What can be played, and a picture for each of them. */
const GAMES: { game: GameKind; name: string; picture: ReactNode }[] = [
  { game: 'last', name: 'Last man standing', picture: <img src={spriteUrl('bomb')} alt="" draggable={false} className="size-6" /> },
  {
    game: 'wipeout',
    name: 'Team wipeout',
    picture: (
      <span className="flex">
        <Face color={TEAMS[0].colors[0]} dir={4} className="size-6" />
        <Face color={TEAMS[1].colors[0]} dir={3} className="-ml-1.5 size-6" />
      </span>
    ),
  },
  { game: 'hill', name: 'King of the hill', picture: <img src={spriteUrl('crown')} alt="" draggable={false} className="size-6" /> },
  { game: 'plant', name: 'Bomb plant', picture: <img src={dataUrl(SPRITES.c4)} alt="" draggable={false} className="size-6" /> },
];
export const gameName = (game: GameKind) => GAMES.find((other) => other.game === game)!.name;

/** Only the host can change what is played. Bomb plant is only there online. */
export function GameBar({ room, host }: { room: Room; host: boolean }) {
  return (
    <div role="radiogroup" aria-label="Game" className="mb-5 grid grid-cols-2 gap-2 @xl:grid-cols-[repeat(auto-fit,minmax(0,1fr))] @xl:grid-flow-col">
      {GAMES.filter(({ game }) => game !== 'plant' || room.host).map(({ game, name, picture }) => (
        <button
          key={game}
          type="button"
          role="radio"
          aria-checked={game === room.game}
          disabled={!host}
          className={`tile-edge flex items-center justify-center gap-x-3 px-2 py-2.5 text-xs leading-4 max-sm:gap-x-2 max-sm:text-[10px] @max-xl:last:odd:col-span-2 ${
            game === room.game ? 'border-yellow-600 bg-yellow-500 text-gray-950' : 'border-gray-800 bg-gray-700 text-white enabled:hover:bg-gray-600 disabled:opacity-45'
          }`}
          onClick={() => {
            app.click();
            app.setGame(game);
          }}
        >
          {picture}
          {name}
        </button>
      ))}
    </div>
  );
}

export function BigMapPicture({ map, tile, className = '' }: { map: number; tile: number; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (ref.current) paintMap(ref.current, BIG_MAPS[map], tile, [], BIG_MAPS[map]);
  }, [map, tile]);
  return <canvas ref={ref} className={`block w-full ${className}`} />;
}

export function BigMapPanel({ plant, host }: { plant: PlantRoom; host: boolean }) {
  return (
    <Panel title="Map" side={<span className="text-xs text-white">{BIG_MAPS[plant.map].name}</span>}>
      <div role="radiogroup" aria-label="Map" className="grid grid-cols-3 gap-2">
        {BIG_MAPS.map(({ name }, map) => (
          <button
            key={name}
            type="button"
            role="radio"
            aria-checked={map === plant.map}
            aria-label={name}
            disabled={!host}
            className={`border-4 disabled:cursor-default ${map === plant.map ? 'border-yellow-400' : 'border-gray-800 opacity-60 enabled:hover:border-gray-500 enabled:hover:opacity-100'}`}
            onClick={() => {
              app.click();
              app.changePlant({ map });
            }}
          >
            <BigMapPicture map={map} tile={4} />
          </button>
        ))}
      </div>
    </Panel>
  );
}

export function MatchPanel({ room, plant, host }: { room: Room; plant: PlantRoom; host: boolean }) {
  return (
    <Panel title="Match">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <div className="min-w-[180px] flex-1">
          <h3 className="text-xs text-yellow-300">Rounds to win</h3>
          <p className="mt-1.5 text-[10px] leading-4 text-gray-400">{`After ${halfOf(plant.target)} rounds the sides change places.`}</p>
        </div>
        <div role="radiogroup" aria-label="Rounds to win" className="flex gap-1.5">
          {TARGETS.map((target) => (
            <button
              key={target}
              type="button"
              role="radio"
              aria-checked={target === plant.target}
              disabled={!host}
              className={`tile-edge min-w-11 px-2 py-1.5 text-xs ${
                target === plant.target ? 'border-yellow-600 bg-yellow-500 text-gray-950' : 'border-gray-800 bg-gray-700 text-white enabled:hover:bg-gray-600 disabled:opacity-45'
              }`}
              onClick={() => {
                app.click();
                app.changePlant({ target });
              }}
            >
              {target}
            </button>
          ))}
        </div>
      </div>
      <div className="grid gap-y-4 border-t-4 border-gray-800 pt-4">
        <Speed label="Player speed" value={plant.speed} usual={DEFAULT_PLANT.speed} {...SPEEDS} disabled={!host} onChange={(speed) => app.changePlant({ speed })} />
        <Speed label="Speed with the walk button" value={plant.pace} usual={DEFAULT_PLANT.pace} {...SPEEDS} disabled={!host} onChange={(pace) => app.changePlant({ pace })} />
      </div>
      <Switch
        label="Friendly fire"
        on={room.friendlyFire}
        disabled={!host}
        onChange={(friendlyFire) => app.changePlant({ friendlyFire })}
        className="mt-4 border-t-4 border-gray-800 pt-4"
      >
        {room.friendlyFire ? 'Your weapons hurt your own side, too.' : 'Your weapons cannot hurt your own side.'}
      </Switch>
    </Panel>
  );
}

/** What there is to buy, in the same columns as in the buy menu. */
export const PriceList = () => (
  <div className="grid grid-cols-2 gap-x-3 gap-y-5 @2xl:grid-cols-5">
    {COLUMNS.map(({ name, wares }) => (
      <section key={name} aria-label={name} className="min-w-0">
        <h4 className="mb-2.5 text-[10px] text-yellow-200">{name}</h4>
        <ul className="grid gap-2.5 text-[10px] leading-3 text-white">
          {wares.map(({ item, price }) => (
            <li key={item} className="flex items-center gap-2">
              <span className="grid w-8 shrink-0 place-items-center">
                <img src={pictureOf(item)} alt="" draggable={false} className={slotOf(item) === MAIN_SLOT ? 'w-8' : 'size-6'} />
              </span>
              <span className="grid min-w-0 gap-1">
                {armName(item)}
                <span className="text-green-400">{dollars(price)}</span>
              </span>
            </li>
          ))}
        </ul>
      </section>
    ))}
  </div>
);

/** All of it as pictures, a row for each column of the buy menu. So nobody has to find out in the first ten seconds. */
export const PricePanel = () => (
  <Panel title="Prices">
    <ul className="grid gap-2">
      {COLUMNS.map(({ name, wares }) => (
        <li key={name} className="flex flex-wrap items-center gap-y-1.5">
          <span className="w-[92px] text-[10px] text-yellow-200">{name}</span>
          <ul className="flex flex-wrap gap-y-1.5" aria-label={name}>
            {wares.map(({ item, price }) => (
              <li key={item} title={armName(item)} aria-label={`${armName(item)}, ${dollars(price)}`} className="grid w-[56px] justify-items-center gap-1 text-[8px] leading-none text-green-400">
                <img src={pictureOf(item)} alt="" draggable={false} className="h-[26px]" />
                {dollars(price)}
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  </Panel>
);

/** A long gun is drawn larger, if there is space for it. */
export const pictureOf = (item: number) => (slotOf(item) === MAIN_SLOT ? wideUrl : spriteUrl)(ICONS[item]);

// --- During the game --------------------------------------------------------------------

/** The score of the two sides with the clock in between, and who is still there. Once the C4 is planted there is only a
 *  picture of it: how long it takes from then on is not written anywhere. It beeps and blinks faster and faster. */
export function PlantBar({ hud, tile }: { hud: Hud; tile: number }) {
  const { room } = useStore(app.state);
  const { plant, players } = hud;
  if (!plant) return null;
  const score = room?.plant?.match?.score;
  const isPlanted = plant.site !== null;
  const isUrgent = plant.left <= 10 && plant.how === null && hud.countdown === 0;
  const side = (team: number) => (
    <div className={`flex items-center gap-[.6em] ${team === COUNTER ? 'flex-row-reverse' : ''}`}>
      <span className="flex gap-[.25em]">
        {players
          .filter((p) => p.team === team)
          .map((p) => (
            <span key={p.slot} title={p.name} className={p.alive ? '' : 'opacity-30 grayscale'}>
              <Face color={p.color} className="size-[1.7em]" />
            </span>
          ))}
      </span>
      {score && (
        <span aria-label={`${SIDES[team].name}: ${score[team]}`} className="grid h-[2.2em] min-w-[2.2em] place-items-center px-[.4em] text-[1.15em] text-gray-950" style={{ background: SIDES[team].colors[0] }}>
          {score[team]}
        </span>
      )}
    </div>
  );
  return (
    <div className="pointer-events-none absolute inset-x-0 top-[.5em] flex justify-center leading-none whitespace-nowrap" style={{ fontSize: Math.max(8, tile * 0.34) }}>
      <div className="flex items-center gap-[.7em] bg-gray-950/85 px-[.8em] py-[.45em]">
        {side(TERRORISTS)}
        <span role="timer" className={`flex min-w-[4.6em] items-center justify-center gap-[.4em] text-[1.15em] ${isPlanted || isUrgent ? 'text-red-400' : 'text-white'}`}>
          {isPlanted ? <C4Picture className="size-[1.8em]" /> : plant.isPractice ? 'Practice' : clock(plant.left)}
        </span>
        {side(COUNTER)}
      </div>
    </div>
  );
}

const HOW: Record<Ending, (winner: number) => string> = {
  dead: (winner) => `All ${SIDES[1 - winner].name.toLowerCase()} are out`,
  time: () => 'The time is up',
  exploded: () => 'The C4 went off',
  defused: () => 'The C4 is defused',
};

/** Above everything, but out of the way: what to do in this round, and how it has ended. */
export function PlantNews({ hud, tile }: { hud: Hud; tile: number }) {
  const { room, buying } = useStore(app.state);
  const { plant, players, winner, countdown } = hud;
  const hasResult = useResult(hud);
  const [rest, setRest] = useState(REST_TICKS / TPS);
  const isOver = winner !== null;
  useEffect(() => {
    if (!isOver) return;
    const timer = setInterval(() => setRest((n) => Math.max(1, n - 1)), 1000);
    return () => clearInterval(timer);
  }, [isOver]);
  const [isEarly, setEarly] = useState(true);
  const isWaiting = countdown > 0;
  useEffect(() => {
    if (isWaiting) return;
    const timer = setTimeout(() => setEarly(false), 2500);
    return () => clearTimeout(timer);
  }, [isWaiting]);
  if (!plant || hasResult || (buying !== null && !isOver)) return null;
  const match = room?.plant?.match;
  const mine = players.filter((p) => p.mine);
  const [me] = mine;

  if (winner !== null && plant.how) {
    const won = mine.length > 0 && mine.every((p) => p.team === winner);
    const lost = mine.length > 0 && mine.every((p) => p.team !== winner);
    return (
      <Banner tile={tile} color={SIDES[winner].colors[0]}>
        <span className="text-[1.25em]">{`${SIDES[winner].name} win`}</span>
        <span className="text-gray-200">{HOW[plant.how](winner)}</span>
        {match && match.winner === null && (
          <span className="text-[.8em] text-gray-400">
            {match.isHalfTime ? `Half time: the sides change places, and everybody starts over. ${rest}` : `${won ? 'Well done. ' : lost ? 'You get money for that, too. ' : ''}Next round in ${rest}`}
          </span>
        )}
      </Banner>
    );
  }
  if (!isEarly || !me || isOver) return null;
  const isMixed = mine.some((p) => p.team !== me.team);
  const hasIt = mine.some((p) => p.slot === plant.carrier);
  return (
    <Banner tile={tile} color={isMixed ? '#fde047' : SIDES[me.team].colors[0]}>
      <span className="text-[1.15em]">{isWaiting ? `Round ${match?.round ?? 1} starts in ${Math.ceil(countdown)}` : 'Go!'}</span>
      <span className="text-gray-200">
        {plant.isPractice
          ? 'Try it out: plant the C4 at A or B, and defuse it again'
          : isMixed
            ? 'Terrorists plant the C4, counter-terrorists stop them'
            : me.team === COUNTER
              ? 'Do not let them plant at A or B, or defuse it'
              : hasIt
                ? 'You have the C4: plant it at A or B'
                : 'Help to get the C4 to A or B'}
      </span>
    </Banner>
  );
}

const Banner = ({ tile, color, children }: { tile: number; color: string; children: ReactNode }) => (
  <div className="pointer-events-none absolute inset-x-0 top-[17%] flex justify-center px-[1em] text-center" style={{ fontSize: Math.max(8, tile * 0.38) }}>
    <p role="status" className="grid gap-[.7em] border-[.2em] bg-gray-950/90 px-[1.4em] py-[1em] leading-[1.3]" style={{ borderColor: color, color }}>
      {children}
    </p>
  </div>
);

/** What the interact button does right here, for every player at this computer. */
export function Hints({ hud, tile }: { hud: Hud; tile: number }) {
  const devices = useDevices();
  const mine = hud.players.filter((p) => p.mine);
  const lines = mine.flatMap((p, i) => {
    if (!p.alive || hud.countdown > 0 || hud.winner !== null) return [];
    const { offer, job, soldier } = p;
    const text = job === 'plant' ? 'Hold to plant' : job === 'defuse' ? `Hold to defuse, ${soldier?.kit ? 5 : 10} s` : offer ? `Take the ${armName(offer.kind).toLowerCase()}` : null;
    return text ? [{ p, device: devices[i], text, kind: offer && !job ? offer.kind : null }] : [];
  });
  if (lines.length === 0) return null;
  return (
    <ul className="pointer-events-none absolute inset-x-0 bottom-[7%] grid justify-items-center gap-[.5em]" style={{ fontSize: Math.max(8, tile * 0.32) }}>
      {lines.map(({ p, device, text, kind }) => (
        <li key={p.slot} className="flex items-center gap-[.7em] border-[.15em] bg-gray-950/90 px-[.7em] py-[.45em] leading-none text-white" style={{ borderColor: p.color }}>
          {device && !(isTouch && !device.pad) && <kbd className="bg-yellow-400 px-[.5em] py-[.35em] text-gray-950">{takeName(device)}</kbd>}
          {kind === null ? <C4Picture className="size-[1.8em]" /> : <Icon name={ICONS[kind]} className="size-[1.8em]" />}
          {text}
        </li>
      ))}
    </ul>
  );
}

/** Who got whom, at the top right. */
export function PlantFeed({ players, tile }: { players: HudPlayer[]; tile: number }) {
  const kills = useStore(app.kills);
  const name = (slot: number) => (players[slot] ? <span style={{ color: players[slot].color }}>{players[slot].name}</span> : null);
  return (
    <ul className="pointer-events-none absolute top-[.6em] right-[.6em] grid justify-items-end gap-[.35em] leading-none whitespace-nowrap" style={{ fontSize: Math.max(7, tile * 0.26) }}>
      {kills.toReversed().map((k) => (
        <li key={k.id} className="flex items-center gap-[.7em] bg-gray-950/85 px-[.7em] py-[.45em]">
          {k.fate !== undefined ? (
            <FateNews name={name(k.victim)} kind={k.fate} isPlant />
          ) : k.cause === 'left' ? (
            <>{name(k.victim)} left</>
          ) : (
            <>
              {k.by >= 0 && k.by !== k.victim && name(k.by)}
              {k.cause === 'c4' ? <C4Picture className="size-[1.7em]" /> : <Icon name={iconOf(k.cause)} className="size-[1.7em]" />}
              {name(k.victim)}
            </>
          )}
        </li>
      ))}
    </ul>
  );
}

/** The whole map, small: the bombsites, our own people, and the C4 as far as we know where it is. */
export function Radar({ session, className = '' }: { session: Session; className?: string }) {
  const ground = useRef<HTMLCanvasElement>(null);
  const dots = useRef<HTMLCanvasElement>(null);
  const big = BIG_MAPS[session.map];
  const S = 6;
  useEffect(() => {
    let shown = '';
    const draw = () => {
      const frame = session.frame(performance.now());
      const { tiles, plant, players, tick } = frame;
      const text = tiles.join('');
      if (text !== shown && ground.current) paintMap(ground.current, { width: big.width, height: big.height, tiles }, S, [], big);
      shown = text;
      const ctx = dots.current?.getContext('2d');
      if (!ctx || !dots.current) return;
      const { width, height } = dots.current;
      ctx.clearRect(0, 0, width, height);
      const mine = players.filter((p) => p.mine);
      const dot = (x: number, y: number, r: number, color: string) => {
        ctx.fillStyle = color;
        ctx.strokeStyle = '#0b0f17';
        ctx.lineWidth = S * 0.4;
        ctx.beginPath();
        ctx.arc((x + 0.5) * S, (y + 0.5) * S, r * S, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      };
      for (const p of players) {
        const isFriend = mine.length === 0 || mine.some((q) => q.team === p.team);
        if (p.alive && isFriend) dot(p.x, p.y, p.mine ? 1.7 : 1.3, p.color);
        if (p.alive && p.mine) dot(p.x, p.y, 0.7, '#fff');
      }
      if (!plant || plant.isOver) return;
      // Only the terrorists know where it is. The others have to see it for themselves.
      const isSecret = mine.some((p) => p.team === COUNTER);
      const holder = plant.carrier === null ? plant : players[plant.carrier];
      if (!isSecret && holder && Math.floor(tick / 20) % 2) dot(holder.x, holder.y, 1.2, '#ef4444');
    };
    draw();
    const timer = setInterval(draw, 80);
    return () => clearInterval(timer);
  }, [session]);
  return (
    <div role="img" aria-label={`Map of ${big.name}`} className={`relative border-[.3em] border-gray-700 bg-gray-900 ${className}`} style={{ aspectRatio: `${big.width} / ${big.height}` }}>
      <canvas ref={ground} className="absolute inset-0 size-full" />
      <canvas ref={dots} width={big.width * S} height={big.height * S} className="absolute inset-0 size-full" />
    </div>
  );
}

/** Everybody in the match, one side next to the other. */
export function Scoreboard({ hud, match }: { hud: Hud; match: Match | null | undefined }) {
  const { room } = useStore(app.state);
  const mine = hud.players.filter((p) => p.mine);
  return (
    <div className="grid w-full max-w-[760px] gap-4 text-left text-xs sm:grid-cols-2">
      {SIDES.map(({ name, colors: [color] }, side) => (
        <table key={name} className="w-full self-start bg-gray-900/90">
          <thead>
            <tr className="text-[10px] text-gray-400" style={{ boxShadow: `inset 0 -4px 0 ${color}` }}>
              <th className="px-3 py-3 text-left font-normal" style={{ color }}>
                {name}
                {match && <span className="ml-3 text-white">{match.score[side]}</span>}
              </th>
              {match && <th className="w-10 px-1 font-normal">K</th>}
              {match && <th className="w-10 px-1 font-normal">D</th>}
              <th className="w-20 px-3 text-right font-normal">Money</th>
            </tr>
          </thead>
          <tbody>
            {hud.players
              .filter((p) => p.team === side)
              .map((p) => {
                const record = match?.records[room?.lineup[p.slot] ?? -1];
                return (
                  <tr key={p.slot} className={p.alive ? 'text-white' : 'text-gray-500'}>
                    <td className="px-3 py-2">
                      <span className="flex items-center gap-2">
                        <Face color={p.color} className="size-5 shrink-0" />
                        <span className="truncate">{p.name}</span>
                      </span>
                    </td>
                    {match && <td className="px-1 text-center">{record?.kills ?? 0}</td>}
                    {match && <td className="px-1 text-center">{record?.deaths ?? 0}</td>}
                    {/* What the others have is their secret. */}
                    <td className="px-3 text-right text-green-400">{mine.length === 0 || mine.some((q) => q.team === side) ? dollars(p.soldier?.money ?? 0) : '-'}</td>
                  </tr>
                );
              })}
          </tbody>
        </table>
      ))}
    </div>
  );
}

/** How long the last explosion stays in view before the result of the match covers it. */
const RESULT_DELAY = 3000;

/** Whether it is time to show who has won the whole match. */
function useResult({ winner }: Hud) {
  const match = useStore(app.state).room?.plant?.match;
  const isDecided = match != null && match.winner !== null && winner !== null;
  const [isTime, setTime] = useState(false);
  useEffect(() => {
    if (!isDecided) return;
    const timer = setTimeout(() => setTime(true), RESULT_DELAY);
    return () => clearTimeout(timer);
  }, [isDecided]);
  return isTime;
}

/** Pause, the menu of a guest, the end of the match, and the score for as long as Tab is held. */
export function PlantOverlay({ session, hud }: { session: Session; hud: Hud }) {
  const { room, menu, buying, isPeeking } = useStore(app.state);
  const host = session instanceof HostSession;
  const match = room?.plant?.match;
  const hasResult = useResult(hud);

  if (hasResult && match && match.winner !== null) {
    const winner = SIDES[match.winner];
    return (
      <Cover>
        <h2 className="text-2xl leading-10 md:text-[32px]" style={{ color: winner?.colors[0] ?? '#fde047' }}>
          {winner ? `${winner.name} win the match!` : "It's a draw!"}
        </h2>
        <Scoreboard hud={hud} match={match} />
        {host ? (
          <div className="grid w-64 gap-3">
            <Button look="go" big data-main onClick={() => app.play()}>
              New match
            </Button>
            <Button onClick={() => app.backToLobby()}>Lobby</Button>
          </div>
        ) : (
          <div className="grid w-64 gap-5">
            <p className="text-xs text-gray-300">Waiting for {room?.host}</p>
            <Button look="leave" onClick={() => app.leaveRoom()}>
              Leave game
            </Button>
          </div>
        )}
      </Cover>
    );
  }
  const rounds = match && (
    <p className="text-[10px] leading-5 text-gray-400">{`Round ${match.round}. First to ${match.target} wins, and after ${halfOf(match.target)} rounds the sides change places.`}</p>
  );
  if (hud.paused && buying === null) {
    return (
      <Cover>
        <h2 className="text-2xl text-yellow-400 md:text-[32px]">Paused</h2>
        <Scoreboard hud={hud} match={match} />
        {rounds}
        {host ? (
          <div className="grid w-64 gap-3 short:w-[600px] short:grid-cols-3">
            <Button look="go" big className="short:col-span-3" data-main data-back onClick={() => app.pause(false)}>
              Continue
            </Button>
            <Button look="brick" onClick={() => app.play()}>
              New match
            </Button>
            <SettingsButtons />
            <Button onClick={() => app.go('help')}>How to play</Button>
            <Button onClick={() => app.backToLobby()}>Lobby</Button>
          </div>
        ) : (
          <div className="grid w-64 gap-3 short:w-[420px] short:grid-cols-2">
            <p className="mb-2 text-xs text-gray-300 short:col-span-2">{room?.host} paused the game</p>
            <SettingsButtons />
            <Button onClick={() => app.go('help')}>How to play</Button>
            <Button look="leave" onClick={() => app.leaveRoom()}>
              Leave game
            </Button>
          </div>
        )}
      </Cover>
    );
  }
  if (menu) {
    return (
      <Cover>
        <p className="text-xs leading-6 text-gray-300">The game goes on while this is open.</p>
        <Scoreboard hud={hud} match={match} />
        {rounds}
        <div className="grid w-64 gap-3 short:w-[420px] short:grid-cols-2">
          <Button look="go" big className="short:col-span-2" data-main data-back onClick={() => app.pause(false)}>
            Keep playing
          </Button>
          <SettingsButtons />
          <Button onClick={() => app.go('help')}>How to play</Button>
          <Button look="leave" onClick={() => app.leaveRoom()}>
            Leave game
          </Button>
        </div>
      </Cover>
    );
  }
  if (hud.waiting) {
    return (
      <Cover>
        <p className="text-base leading-8 text-yellow-300">Waiting for {room?.host}...</p>
        <p className="text-xs text-gray-300">The connection dropped out for a moment.</p>
      </Cover>
    );
  }
  if (isPeeking) {
    return (
      <div className="pointer-events-none absolute inset-0 z-20 grid content-center justify-items-center gap-4 bg-black/50 p-4">
        <Scoreboard hud={hud} match={match} />
        {rounds}
      </div>
    );
  }
  return null;
}

/** Covers the whole window, and grows with it. */
export function Cover({ children }: { children: ReactNode }) {
  const scale = useWindowScale();
  return (
    <div data-layer className="fixed inset-0 z-30 grid cursor-default touch-pan-y grid-rows-[minmax(100%,auto)] place-items-center overflow-y-auto bg-black/70">
      <div className="flex flex-col items-center gap-7 p-4 text-center short:gap-3" style={{ transform: `scale(${scale})` }}>
        {children}
      </div>
    </div>
  );
}
