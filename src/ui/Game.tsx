import { useEffect, useRef, useState, type ReactNode } from 'react';
import { app } from '../app/app';
import { settings } from '../app/settings';
import { useStore } from '../app/store';
import { audio } from '../audio/audio';
import { GRID_H, GRID_W, INFINITE, WEAPONS } from '../game/constants';
import { mapName } from '../game/engine';
import { keyName } from '../input/keyboard';
import { HostSession } from '../play/host';
import type { Frame, Hud, HudPlayer, Session } from '../play/session';
import { Renderer } from '../render/renderer';
import { ICONS } from '../render/sprites';
import { Button, Face, Icon, SoundButton, Unlimited } from './parts';
import { TouchPad, isTouch } from './TouchPad';

/** How long the last explosion stays in view before the result covers it. */
const RESULT_DELAY = 1100;

export function Game({ session }: { session: Session }) {
  const hud = useHud(session);
  const mine = hud.players.filter((p) => p.mine);
  const others = hud.players.filter((p) => !p.mine);
  const { controls } = useStore(settings);
  const host = session instanceof HostSession;
  return (
    <main className="flex h-dvh touch-none flex-col gap-2 overflow-hidden bg-soot p-2 select-none">
      <header className="flex h-9 shrink-0 items-center gap-2">
        <span className="hidden shrink-0 px-1 text-[10px] text-gray-400 md:block">{mapName(session.map)}</span>
        <ul className="flex min-w-0 flex-1 gap-1.5">
          {others.map((p) => (
            <Rival key={p.slot} player={p} />
          ))}
        </ul>
        <SoundButton className="!border-2 !py-1 !text-[10px]" />
        <Button className="!border-2 !py-1 !text-[10px]" onClick={() => app.pause(true)}>
          {`${host ? 'Pause' : 'Menu'}${isTouch ? '' : ` (${keyName(controls.pause)})`}`}
        </Button>
      </header>
      <Board session={session} hud={hud} />
      <footer className={`grid shrink-0 gap-x-3 gap-y-1.5 ${mine.length > 1 ? 'lg:grid-cols-2' : ''}`}>
        {mine.map((p) => (
          <WeaponBar key={p.slot} player={p} large={mine.length === 1} />
        ))}
        {mine.length === 0 && (
          <p className="py-3 text-center text-xs text-yellow-200">You are watching. You play from the next round.</p>
        )}
      </footer>
      {isTouch && mine.length > 0 && <TouchPad />}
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

function Board({ session, hud }: { session: Session; hud: Hud }) {
  const space = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const renderer = new Renderer(canvas.current!);
    app.onEffect = renderer.effect;

    // As big as fits, with every tile a whole number of screen pixels so that edges stay sharp.
    const fit = () => {
      const { clientWidth, clientHeight } = space.current!;
      const dpr = devicePixelRatio || 1;
      const tile = Math.max(8, Math.floor(Math.min((clientWidth - 8) / GRID_W, (clientHeight - 8) / GRID_H) * dpr));
      renderer.resize(tile);
      canvas.current!.style.width = `${(canvas.current!.width / dpr).toFixed(3)}px`;
    };
    const observer = new ResizeObserver(fit);
    observer.observe(space.current!);
    fit();

    const steps = footsteps();
    let id = 0;
    const loop = () => {
      id = requestAnimationFrame(loop);
      const now = performance.now();
      session.advance(now);
      const frame = session.frame(now);
      renderer.draw(frame, now);
      steps(frame);
    };
    loop();
    return () => {
      cancelAnimationFrame(id);
      observer.disconnect();
      app.onEffect = null;
    };
  }, [session]);

  return (
    <div ref={space} className="grid min-h-0 flex-1 place-items-center">
      <div className="relative border-4 border-gray-600">
        <canvas ref={canvas} className="block" role="img" aria-label="Game board" />
        <KillFeed players={hud.players} />
        <Overlay session={session} hud={hud} />
      </div>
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

function Rival({ player: p }: { player: HudPlayer }) {
  return (
    <li
      className={`flex max-w-44 min-w-0 flex-1 items-center gap-1.5 bg-gray-800 px-1.5 py-1 ${p.alive ? '' : 'opacity-45 grayscale'}`}
      style={{ boxShadow: `inset 0 -3px 0 ${p.color}` }}
      title={p.alive ? `${p.name}: ${WEAPONS[p.weapon].name}` : `${p.name}: eliminated`}
    >
      <Face color={p.color} className="size-5 shrink-0" />
      <span className={`min-w-0 flex-1 truncate text-[10px] ${p.alive ? 'text-white' : 'line-through'}`}>{p.name}</span>
      {p.alive && <Icon name={ICONS[p.weapon]} className="hidden size-5 shrink-0 lg:block" />}
    </li>
  );
}

const amount = (n: number): ReactNode => (n > INFINITE / 2 ? <Unlimited /> : n);

function WeaponBar({ player: p, large }: { player: HudPlayer; large: boolean }) {
  const cell = (key: string, icon: ReactNode, value: number, active: boolean, name: string) => (
    <li
      key={key}
      title={name}
      aria-current={active || undefined}
      className={`flex min-w-0 flex-1 items-center justify-center gap-1.5 border-b-4 px-0.5 ${large ? 'h-8 sm:h-11' : 'h-8'} ${
        active
          ? 'border-yellow-400 bg-yellow-400/20 shadow-[0_0_14px_rgba(250,204,21,.65)]'
          : value > 0
            ? 'border-transparent bg-gray-800'
            : 'border-transparent bg-gray-800 opacity-40'
      }`}
    >
      {icon}
      <span className={`${large ? 'text-xs' : 'text-[10px]'} text-yellow-100`}>{amount(value)}</span>
    </li>
  );
  const size = large ? 'size-5 sm:size-7' : 'size-5';
  return (
    <section className={p.alive ? '' : 'grayscale'}>
      <div className="mb-1 flex items-center gap-3 text-[10px]">
        <span className="truncate" style={{ color: p.color }}>
          {p.name}
        </span>
        {p.alive && <span className="text-yellow-200">{WEAPONS[p.weapon].name}</span>}
      </div>
      {p.alive ? (
        <ul className="grid grid-cols-6 gap-1 sm:flex">
          {p.order.map((weapon) =>
            cell(WEAPONS[weapon].id, <Icon name={ICONS[weapon]} className={`${size} shrink-0`} />, p.ammo[weapon], weapon === p.weapon, WEAPONS[weapon].name),
          )}
          <li className="mx-1 hidden w-1 bg-gray-700 sm:block" aria-hidden />
          {cell('flame', <Icon name="flame" className={`${size} shrink-0`} />, p.flame, false, 'Blast size')}
        </ul>
      ) : (
        <p className={`grid place-items-center bg-gray-800 text-red-400 ${large ? 'h-11 text-base' : 'h-8 text-xs'}`}>Eliminated</p>
      )}
    </section>
  );
}

function KillFeed({ players }: { players: HudPlayer[] }) {
  const kills = useStore(app.kills);
  if (players.length < 2) return null;
  const name = (slot: number) => {
    const p = players[slot];
    return p ? <span style={{ color: p.color }}>{p.name}</span> : null;
  };
  return (
    // On the bottom border wall, the one row where it never covers a player. Newest first:
    // what does not fit wraps to a second line, which is out of sight.
    <ul className="pointer-events-none absolute inset-x-0 bottom-0 flex h-[5.55%] flex-wrap content-start justify-center gap-x-2 overflow-hidden text-[10px] leading-none whitespace-nowrap">
      {kills.toReversed().map((k) => (
        <li key={k.id} className="flex h-full items-center gap-2 bg-gray-950/85 px-2">
          {k.cause === 'left' ? (
            <>{name(k.victim)} left</>
          ) : k.by === k.victim || k.by < 0 ? (
            <>{name(k.victim)} blew up</>
          ) : (
            <>
              {name(k.by)}
              <Icon name={({ bomb: 'bomb', rocket: 'rocket', air: 'airstrike', gun: 'gun' } as const)[k.cause]} className="size-4" />
              {name(k.victim)}
            </>
          )}
        </li>
      ))}
    </ul>
  );
}

function Overlay({ session, hud }: { session: Session; hud: Hud }) {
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
        <h2 className="text-2xl leading-10 lg:text-[32px]" style={{ color: winner?.color ?? '#f87171' }}>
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
        <h2 className="text-2xl text-yellow-400 lg:text-[32px]">Paused</h2>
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
      <div className="pointer-events-none absolute inset-0 grid place-items-center">
        <p className="border-4 border-yellow-600 bg-gray-950/90 px-8 py-5 text-2xl text-yellow-300">{started ? 'Go!' : 'Get ready'}</p>
      </div>
    );
  }
  return null;
}

const Cover = ({ children }: { children: ReactNode }) => (
  <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-7 bg-black/70 p-4 text-center">{children}</div>
);
