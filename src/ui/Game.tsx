import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { app } from '../app/app';
import { settings } from '../app/settings';
import { useStore } from '../app/store';
import { audio } from '../audio/audio';
import { INFINITE, WEAPONS } from '../game/constants';
import { mapName } from '../game/engine';
import { keyName } from '../input/keyboard';
import { HostSession } from '../play/host';
import type { Frame, Hud, HudPlayer, Session } from '../play/session';
import { Renderer } from '../render/renderer';
import { ICONS } from '../render/sprites';
import { FireButtons, WalkPad, isTouch } from './TouchPad';
import { Glyph, type GlyphName } from './Glyph';
import { COLUMN, GAP, PAD, THUMB, useLayout, type Arrangement } from './layout';
import { canFullscreen, toggleFullscreen, useWindowScale } from './screen';
import { Button, Face, Icon, Unlimited } from './parts';

/** How long the last explosion stays in view before the result covers it. */
const RESULT_DELAY = 1100;

const AREAS: Record<Arrangement, string> = {
  stack: '"top" "board" "bottom" "thumbs"',
  side: '"left board"',
  sides: '"left board right"',
  thumbs: '"top top top" "left board right"',
};

// Everything around the board is sized in em, so that one font size scales all of it.
export function Game({ session }: { session: Session }) {
  const hud = useHud(session);
  const mine = hud.players.filter((p) => p.mine);
  const others = hud.players.filter((p) => !p.mine);
  const { kind, tile, scale } = useLayout(mine.length, others.length, isTouch);
  const part = (area: string, className: string, children: ReactNode, style: CSSProperties = {}) => (
    <div key={area} className={`min-w-0 ${className}`} style={{ gridArea: area, ...style }}>
      {children}
    </div>
  );
  const column = { width: COLUMN * scale };
  const watching = mine.length === 0 && (
    <p className="bg-gray-800 p-[.8em] text-center text-[1em] leading-[1.8] text-yellow-200">You are watching. You play from the next round.</p>
  );

  return (
    <main
      className="grid h-dvh touch-none content-center justify-center overflow-hidden bg-soot select-none"
      style={{ gridTemplateAreas: AREAS[kind], gap: GAP * scale, padding: PAD, fontSize: 10 * scale }}
    >
      {kind === 'stack' &&
        part('top', 'flex h-[3.4em] items-center gap-[.8em]', <>
          <Rivals players={others} look="row" />
          <Tools session={session} />
        </>)}
      {kind === 'thumbs' &&
        part('top', 'flex h-[3.4em] items-center gap-[.8em]', <>
          {mine.slice(0, 1).map((p) => <Weapons key={p.slot} player={p} look="strip" first />)}
          <Tools session={session} />
        </>)}
      {kind === 'side' &&
        part('left', 'flex flex-col gap-[.8em]', <>
          {watching}
          {mine.map((p) => <Weapons key={p.slot} player={p} look="column" first />)}
          <Rivals players={others} look="column" />
          <Tools session={session} />
        </>, column)}
      {kind === 'sides' &&
        part('left', 'flex flex-col gap-[.8em]', <>
          {watching}
          {mine.length === 1
            ? mine.map((p) => <Weapons key={p.slot} player={p} look="column" first />)
            : mine.filter((_, i) => i % 2 === 0).map((p, i) => <Weapons key={p.slot} player={p} look="grid" first={i === 0} />)}
          {mine.length > 1 && <Rivals players={others.filter((_, i) => i % 2 === 0)} look="column" />}
        </>, column)}
      {kind === 'thumbs' &&
        part('left', 'flex flex-col justify-between gap-[.8em]', <>
          <Rivals players={others} look="names" />
          <WalkPad />
        </>, { width: THUMB })}

      <Board key="board" session={session} hud={hud} tile={tile} />

      {kind === 'sides' &&
        part('right', 'flex flex-col gap-[.8em]', <>
          {mine.length > 1 && mine.filter((_, i) => i % 2 === 1).map((p) => <Weapons key={p.slot} player={p} look="grid" />)}
          <Rivals players={mine.length > 1 ? others.filter((_, i) => i % 2 === 1) : others} look={mine.length > 1 ? 'column' : 'cards'} />
          <p className="mt-auto text-center text-[.9em] leading-[1.6] text-gray-500">{mapName(session.map)}</p>
          <Tools session={session} />
        </>, column)}
      {kind === 'thumbs' &&
        part('right', 'flex flex-col items-center justify-between gap-[.8em]', <>
          <p className="pt-[.4em] text-center text-yellow-200">{mine[0]?.alive ? WEAPONS[mine[0].weapon].name : ''}</p>
          <FireButtons upright />
        </>, { width: THUMB })}
      {kind === 'stack' &&
        part('bottom', `grid gap-x-[1em] gap-y-[.6em] ${mine.length > 1 ? 'min-[1000px]:grid-cols-2' : ''}`, <>
          {mine.map((p, i) => <Weapons key={p.slot} player={p} look="bar" big={mine.length === 1} first={i === 0} />)}
          {watching}
        </>)}
      {kind === 'stack' && isTouch && mine.length > 0 &&
        part('thumbs', 'flex items-center justify-between px-2', <>
          <WalkPad />
          <FireButtons />
        </>)}
    </main>
  );
}

/** Follows the numbers around the board. Only re-renders when one of them changes. */
function useHud(session: Session) {
  const [hud, setHud] = useState<Hud>(() => session.hud());
  useEffect(() => {
    let shown = '';
    const timer = setInterval(() => {
      const next = session.hud();
      const text = JSON.stringify({ ...next, countdown: Math.ceil(next.countdown * 2) });
      if (text === shown) return;
      shown = text;
      setHud(structuredClone(next));
    }, 50);
    return () => clearInterval(timer);
  }, [session]);
  return hud;
}

function Board({ session, hud, tile }: { session: Session; hud: Hud; tile: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const renderer = useRef<Renderer | null>(null);
  const size = useRef(tile);
  size.current = tile;

  const resize = () => {
    const density = devicePixelRatio || 1;
    renderer.current?.resize(Math.max(6, Math.round(size.current * density)));
  };
  useEffect(() => {
    renderer.current = new Renderer(canvas.current!);
    app.onEffect = renderer.current.effect;
    resize();
    const steps = footsteps();
    let id = 0;
    const loop = () => {
      id = requestAnimationFrame(loop);
      const now = performance.now();
      session.advance(now);
      const frame = session.frame(now);
      renderer.current!.draw(frame, now);
      steps(frame);
    };
    loop();
    return () => {
      cancelAnimationFrame(id);
      app.onEffect = null;
    };
  }, [session]);
  useEffect(resize, [tile]);

  return (
    <div className="relative border-4 border-gray-600" style={{ gridArea: 'board', width: tile * 30 + 8, height: tile * 18 + 8, justifySelf: 'center' }}>
      <canvas ref={canvas} className="block size-full" role="img" aria-label="Game board" />
      <KillFeed players={hud.players} tile={tile} />
      <Overlay session={session} hud={hud} tile={tile} />
    </div>
  );
}

/** A step sound every half tile: clear for your own players, faint for everyone else. */
function footsteps() {
  const last = new Map<number, { x: number; y: number }>();
  return (frame: Frame) => {
    for (const p of frame.players) {
      const from = last.get(p.slot);
      if (from && (from.x - p.x) ** 2 + (from.y - p.y) ** 2 < 0.25) continue;
      last.set(p.slot, { x: p.x, y: p.y });
      if (from && p.alive && p.moving) audio.play('playerMove', p.mine ? 1 : 0.25);
    }
  };
}

/** Sound, full screen, pause. */
function Tools({ session }: { session: Session }) {
  const { muted, controls } = useStore(settings);
  const host = session instanceof HostSession;
  const tool = (glyph: GlyphName, label: string, key: string, onClick: () => void) => (
    <Button
      key={label}
      aria-label={label}
      title={isTouch || !key ? label : `${label} (${keyName(key)})`}
      className="grid h-[3.2em] flex-1 place-items-center !border-[.3em] !p-0"
      onClick={onClick}
    >
      <Glyph name={glyph} className="h-[1.4em]" />
    </Button>
  );
  return (
    <div className="flex w-[10.8em] shrink-0 gap-[.4em] self-center text-[1em]">
      {tool(muted ? 'soundOff' : 'soundOn', muted ? 'Sound on' : 'Sound off', controls.mute, () => settings.update({ muted: !muted }))}
      {canFullscreen && tool('screen', 'Full screen', '', toggleFullscreen)}
      {tool(host ? 'pause' : 'menu', host ? 'Pause' : 'Menu', controls.pause, () => app.pause(true))}
    </div>
  );
}

/** Everybody who plays on another computer. */
function Rivals({ players, look }: { players: HudPlayer[]; look: 'row' | 'column' | 'cards' | 'names' }) {
  const row = look === 'row';
  return (
    <ul className={row ? 'flex min-w-0 flex-1 gap-[.5em]' : 'grid gap-[.3em]'}>
      {players.map((p) => (
        <li
          key={p.slot}
          className={`flex min-w-0 items-center gap-[.5em] ${p.alive ? '' : 'opacity-45 grayscale'} ${
            look === 'names' ? 'h-[1.6em]' : 'bg-gray-800 px-[.5em]'
          } ${row ? '@container h-[2.8em] max-w-[17em] flex-1 justify-center' : look === 'cards' ? 'h-[4em]' : look === 'column' ? 'h-[2.4em]' : ''}`}
          style={look === 'names' ? { color: p.color } : { boxShadow: row ? `inset 0 -.3em 0 ${p.color}` : `inset .3em 0 0 ${p.color}`, paddingLeft: row ? undefined : '.8em' }}
          title={p.alive ? `${p.name}: ${WEAPONS[p.weapon].name}` : `${p.name}: eliminated`}
        >
          {look !== 'names' && <Face color={p.color} className={`${look === 'cards' ? 'size-[2.4em]' : 'size-[1.8em]'} shrink-0`} />}
          <span className={`grid min-w-0 flex-1 gap-[.5em] leading-[1.2] ${row ? '@max-[72px]:hidden' : ''}`}>
            <span className={`truncate text-[.9em] ${p.alive ? '' : 'line-through'}`}>{p.name}</span>
            {look === 'cards' && p.alive && <span className="truncate text-[.7em] text-gray-400">{WEAPONS[p.weapon].name}</span>}
          </span>
          {row && p.alive && <Icon name={ICONS[p.weapon]} className="hidden size-[1.8em] shrink-0 lg:block" />}
        </li>
      ))}
    </ul>
  );
}

const amount = (n: number): ReactNode => (n > INFINITE / 2 ? <Unlimited /> : n);

const SHAPES = {
  /** All in a row below the board, or two rows on a phone. */
  bar: { list: 'grid grid-cols-6 gap-[.4em] sm:flex', cell: 'h-[3.2em]' },
  /** One row without the name, for a phone held sideways. */
  strip: { list: 'flex min-w-0 flex-1 gap-[.3em]', cell: 'h-[3.2em]' },
  /** One below the other. */
  column: { list: 'flex min-h-0 flex-1 flex-col gap-[.3em]', cell: 'max-h-[4.6em] min-h-[2.5em]' },
  /** Two next to each other, for several players at one keyboard. */
  grid: { list: 'grid grid-cols-2 gap-[.4em]', cell: 'h-[2.9em]' },
};

function Weapons({ player: p, look, big, first }: { player: HudPlayer; look: keyof typeof SHAPES; big?: boolean; first?: boolean }) {
  const { weapons } = useStore(settings).controls;
  const shape = SHAPES[look];
  const cell = (id: string, icon: ReactNode, value: number, name: string, place?: number) => {
    const active = place !== undefined && p.order[place] === p.weapon;
    // The number keys, and clicks, belong to the first player at this keyboard.
    const key = first && !isTouch && place !== undefined ? weapons[place] : '';
    return (
      <li
        key={id}
        title={key ? `${name} (${keyName(key)})` : name}
        aria-current={active || undefined}
        onPointerDown={first && place !== undefined ? () => app.pickWeapon(place) : undefined}
        className={`relative flex min-w-0 flex-1 items-center justify-center gap-[.6em] px-[.3em] ${big ? 'h-[4.4em]' : shape.cell} ${
          first && place !== undefined ? 'cursor-pointer hover:brightness-125' : ''
        } ${look === 'column' ? 'pl-[1.6em]' : key ? 'pl-[1em]' : ''} ${
          active
            ? 'bg-yellow-400/20 shadow-[inset_0_-.35em_0_#facc15,0_0_1.4em_rgba(250,204,21,.6)]'
            : value > 0
              ? 'bg-gray-800'
              : 'bg-gray-800 opacity-40'
        }`}
      >
        {key && <span className="absolute top-[.6em] left-[.5em] text-[.75em] leading-none text-gray-400">{keyName(key)}</span>}
        {icon}
        <span className={`${look === 'column' ? 'min-w-[2.4em] text-right' : ''} ${big || look === 'column' ? 'text-[1.2em]' : 'text-[1em]'} leading-none text-yellow-100`}>
          {amount(value)}
        </span>
      </li>
    );
  };
  const icon = big ? 'size-[2.8em]' : look === 'column' ? 'size-[2.9em]' : 'size-[2em]';
  const cells = (
    <ul className={`${shape.list} ${p.alive ? '' : 'opacity-40 grayscale'}`}>
      {p.order.map((weapon, place) =>
        cell(WEAPONS[weapon].id, <Icon name={ICONS[weapon]} className={`${icon} shrink-0`} />, p.ammo[weapon], WEAPONS[weapon].name, place),
      )}
      {cell('flame', <Icon name="flame" className={`${icon} shrink-0`} />, p.flame, 'Blast size')}
    </ul>
  );
  if (look === 'strip') return cells;
  const tall = look === 'column' || look === 'grid';
  return (
    <section className={look === 'column' ? 'flex min-h-0 flex-1 flex-col' : ''}>
      <div className={`leading-[1.4] ${tall ? 'mb-[.5em] grid gap-[.2em]' : 'mb-[.4em] flex items-center gap-[1.2em]'}`}>
        <span className="truncate" style={{ color: p.color }}>
          {p.name}
        </span>
        <span className={`truncate ${p.alive ? 'text-yellow-200' : 'text-red-400'}`}>{p.alive ? WEAPONS[p.weapon].name : 'Eliminated'}</span>
      </div>
      {cells}
    </section>
  );
}

function KillFeed({ players, tile }: { players: HudPlayer[]; tile: number }) {
  const kills = useStore(app.kills);
  if (players.length < 2) return null;
  const name = (slot: number) => {
    const p = players[slot];
    return p ? <span style={{ color: p.color }}>{p.name}</span> : null;
  };
  return (
    // On the bottom border wall, the one row where it never covers a player. Newest first:
    // what does not fit wraps to a second line, which is out of sight.
    <ul
      className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-wrap content-start justify-center gap-x-[.8em] overflow-hidden leading-none whitespace-nowrap"
      style={{ height: tile, fontSize: Math.max(8, tile * 0.26) }}
    >
      {kills.toReversed().map((k) => (
        <li key={k.id} className="flex h-full items-center gap-[.8em] bg-gray-950/85 px-[.8em]">
          {k.cause === 'left' ? (
            <>{name(k.victim)} left</>
          ) : k.by === k.victim || k.by < 0 ? (
            <>{name(k.victim)} blew up</>
          ) : (
            <>
              {name(k.by)}
              <Icon name={({ bomb: 'bomb', rocket: 'rocket', air: 'airstrike', gun: 'gun' } as const)[k.cause]} className="size-[1.6em]" />
              {name(k.victim)}
            </>
          )}
        </li>
      ))}
    </ul>
  );
}

function Overlay({ session, hud, tile }: { session: Session; hud: Hud; tile: number }) {
  const { room, menu } = useStore(app.state);
  const host = session instanceof HostSession;
  const [result, setResult] = useState(false);
  const [go, setGo] = useState(false);
  const started = hud.countdown <= 0;
  const [fromStart] = useState(!started); // false when joining halfway, to watch

  useEffect(() => {
    if (hud.winner === null) return;
    const timer = setTimeout(() => setResult(true), RESULT_DELAY);
    return () => clearTimeout(timer);
  }, [hud.winner]);
  useEffect(() => {
    if (!started || !fromStart) return;
    setGo(true);
    const timer = setTimeout(() => setGo(false), 600);
    return () => clearTimeout(timer);
  }, [started, fromStart]);

  if (result && hud.winner !== null) {
    const winner = hud.players[hud.winner];
    return (
      <Cover>
        <h2 className="text-2xl leading-10 md:text-[32px]" style={{ color: winner?.color ?? '#f87171' }}>
          {winner ? `${winner.name} wins!` : "It's a draw!"}
        </h2>
        {host ? (
          <div className="grid w-64 gap-3">
            <Button look="go" big onClick={() => app.play()}>
              Play again
            </Button>
            <Button look="brick" onClick={() => app.playRandom()}>
              Random map
            </Button>
            <Button onClick={() => app.backToLobby()}>Lobby</Button>
          </div>
        ) : (
          <div className="grid w-64 gap-5">
            <p className="text-xs text-gray-300">Waiting for {room?.host} to start the next round</p>
            <Button look="leave" onClick={() => app.leaveRoom()}>
              Leave game
            </Button>
          </div>
        )}
      </Cover>
    );
  }
  if (hud.paused) {
    return (
      <Cover>
        <h2 className="text-2xl text-yellow-400 md:text-[32px]">Paused</h2>
        {host ? (
          <div className="grid w-64 gap-3">
            <Button look="go" big onClick={() => app.pause(false)}>
              Continue
            </Button>
            <Button look="brick" onClick={() => app.play()}>
              New round
            </Button>
            <Button onClick={() => app.backToLobby()}>Lobby</Button>
          </div>
        ) : (
          <div className="grid w-64 gap-5">
            <p className="text-xs text-gray-300">{room?.host} paused the game</p>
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
        <div className="grid w-64 gap-3">
          <Button look="go" big onClick={() => app.pause(false)}>
            Keep playing
          </Button>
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
  if (!started || go) {
    return (
      <div className="pointer-events-none absolute inset-0 grid place-items-center" style={{ fontSize: Math.max(8, tile * 0.6) }}>
        <p className="border-[.17em] border-yellow-600 bg-gray-950/90 px-[1.4em] py-[.8em] leading-[1.4] text-yellow-300">{started ? 'Go!' : 'Get ready'}</p>
      </div>
    );
  }
  return null;
}

/** Covers the whole window, and grows with it. */
function Cover({ children }: { children: ReactNode }) {
  const scale = useWindowScale();
  return (
    <div className="fixed inset-0 z-30 grid place-items-center bg-black/70">
      <div className="flex flex-col items-center gap-7 p-4 text-center" style={{ transform: `scale(${scale})` }}>
        {children}
      </div>
    </div>
  );
}
