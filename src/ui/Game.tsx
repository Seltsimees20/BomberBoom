import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import { app, choicesOf } from '../app/app';
import { settings } from '../app/settings';
import { useStore } from '../app/store';
import { audio } from '../audio/audio';
import { GRID_H, GRID_W, INFINITE, WEAPON, WEAPONS, isAimed } from '../game/constants';
import { kamikazeTiles, mapName } from '../game/engine';
import { blocksLeft, isReady } from '../game/player';
import { hasSwaps } from '../game/shop';
import { TEAMS } from '../game/teams';
import type { Dir, Point } from '../game/types';
import { keyName, moveKeys } from '../input/keyboard';
import { HostSession } from '../play/host';
import type { Frame, Hud, HudPlayer, Session, Spot } from '../play/session';
import { sight } from '../play/sight';
import { Renderer } from '../render/renderer';
import { ICONS } from '../render/sprites';
import { FireButtons, LookPad, WalkPad, isTouch } from './TouchPad';
import { Glyph, type GlyphName } from './Glyph';
import { padButton, padStick, takeName, useDevices } from './devices';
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
  const isFriend = (p: HudPlayer) => mine.some((q) => q.team === p.team);
  // With teams, your own people come first.
  const others = hud.players
    .filter((p) => !p.mine)
    .sort((a, b) => (hud.teams ? Number(isFriend(b)) - Number(isFriend(a)) || a.team - b.team : 0));
  const { room, me } = useStore(app.state);
  const devices = useDevices();
  /** Who has the number keys, and can click on their weapons. */
  const first = devices.findIndex((device) => device.isFirst);
  /** Who has the mouse, or the thumb pads on a phone. */
  const { mouseOwner } = app;
  const pointing = mouseOwner === null ? undefined : mine[mouseOwner];
  const hasThumbs = isTouch && mouseOwner !== null && !devices[mouseOwner]?.pad;
  const cells = 1 + Math.max(0, ...mine.map((p) => p.loadout.length));
  const { kind, tile, scale, rows } = useLayout({ locals: mine.length, rivals: others.length, cells, touch: hasThumbs });
  const part = (area: string, className: string, children: ReactNode, style: CSSProperties = {}) => (
    <div key={area} className={`min-w-0 ${className}`} style={{ gridArea: area, ...style }}>
      {children}
    </div>
  );
  const column = { width: COLUMN * scale };
  const fireButtons = (flat: boolean) => (
    <FireButtons flat={flat} c4={hasC4(pointing)} offer={room && hasSwaps(room) ? (pointing?.offer?.kind ?? null) : undefined} />
  );
  // A big screen without a player of its own has nothing to wait for.
  const watching = mine.length === 0 && room?.seats.some((seat) => seat.computer === me) && (
    <p className="bg-gray-800 p-[.8em] text-center text-[1em] leading-[1.8] text-yellow-200">You are watching. You play from the next round.</p>
  );

  return (
    <main
      data-play
      className="grid h-dvh touch-none content-center justify-center overflow-hidden bg-soot select-none"
      style={{
        gridTemplateAreas: AREAS[kind],
        gap: GAP * scale,
        padding: PAD,
        fontSize: 10 * scale,
        cursor: pointing?.alive ? 'crosshair' : 'default',
      }}
      onContextMenu={(e) => e.preventDefault()} // the right button is secondary fire
    >
      {kind === 'stack' &&
        part('top', 'flex h-[3.4em] items-center gap-[.8em]', <>
          <Rivals players={others} look="row" />
          <Tools session={session} hud={hud} />
        </>)}
      {kind === 'thumbs' &&
        part('top', 'flex h-[3.4em] items-center gap-[.8em]', <>
          {mine.map((p) => <Weapons key={p.slot} player={p} look="strip" first />)}
          <Tools session={session} hud={hud} />
        </>)}
      {kind === 'side' &&
        part('left', 'flex flex-col gap-[.8em]', <>
          {watching}
          {mine.map((p) => <Weapons key={p.slot} player={p} look="column" first />)}
          <Rivals players={others} look="column" />
          <Tools session={session} hud={hud} />
        </>, column)}
      {kind === 'sides' &&
        part('left', 'flex flex-col gap-[.8em]', <>
          {watching}
          {mine.length === 1
            ? mine.map((p) => <Weapons key={p.slot} player={p} look="column" first />)
            : mine.map((p, i) => i % 2 === 0 && <Weapons key={p.slot} player={p} look="grid" first={i === first} onBuy={() => app.openBuyMenu(i)} />)}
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
          {mine.map((p, i) => i % 2 === 1 && <Weapons key={p.slot} player={p} look="grid" first={i === first} onBuy={() => app.openBuyMenu(i)} />)}
          <Rivals players={mine.length > 1 ? others.filter((_, i) => i % 2 === 1) : others} look={mine.length > 1 ? 'column' : 'cards'} />
          <p className="mt-auto text-center text-[.9em] leading-[1.6] text-gray-500">{mapName(session.map)}</p>
          <Tools session={session} hud={hud} />
        </>, column)}
      {kind === 'thumbs' &&
        part('right', 'flex flex-col items-center justify-between gap-[.8em]', <>
          <p className="pt-[.4em] text-center text-yellow-200">{pointing?.alive ? inHand(pointing) : ''}</p>
          <div className="grid justify-items-center gap-2">
            <LookPad />
            {fireButtons(true)}
          </div>
        </>, { width: THUMB })}
      {kind === 'stack' &&
        part('bottom', `grid gap-x-[1em] gap-y-[.6em] ${mine.length > 1 ? 'min-[1000px]:grid-cols-2' : ''}`, <>
          {mine.length === 1
            ? mine.map((p) => <Weapons key={p.slot} player={p} look="bar" rows={rows} first />)
            : mine.map((p, i) => <Weapons key={p.slot} player={p} look="bar" first={i === first} onBuy={() => app.openBuyMenu(i)} />)}
          {watching}
        </>)}
      {kind === 'stack' && hasThumbs && mine.length > 0 &&
        part('thumbs', 'flex items-end justify-between px-2', <>
          <WalkPad />
          {fireButtons(false)}
          <LookPad />
        </>)}
    </main>
  );
}

/** How many more blocks a player has to break before they can use a weapon that they have. */
const blocksToGo = (p: HudPlayer, weapon: number) => (p.ammo[weapon] > 0 ? blocksLeft(p, weapon) : 0);

/** The weapon in a player's hand, or what it takes to use it. In some modes they start with nothing at all. */
function inHand(p: HudPlayer) {
  const blocks = blocksToGo(p, p.weapon);
  if (blocks > 0) return blocks === 1 ? '1 block to go' : `${blocks} blocks to go`;
  return p.loadout.includes(p.weapon) ? WEAPONS[p.weapon].name : '';
}

/** Whether this player has any use for secondary fire. */
const hasC4 = (p?: HudPlayer) => p !== undefined && (p.loadout.includes(WEAPON.c4) || p.hasCharges);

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

/** Somebody who aims with the keys may bump into the mouse. That moves it less than this, in pixels. */
const NUDGE = 10;
/** A hand that only rests on the mouse does not get it any further than this. */
const TREMBLE = 4;

/** Whether this player holds a weapon with a crosshair that can go anywhere on the board. */
const hasCrosshair = (p: HudPlayer) => isAimed(p.weapon) && isReady(p, p.weapon);

/**
 * Aiming with the mouse, for whoever is alone at the keyboard: the player looks towards it, and a click
 * fires. On phones a finger places the crosshair, and fires when it lets go.
 */
function usePointer(session: Session, canvas: { current: HTMLCanvasElement | null }) {
  /** Where the mouse or finger is, in tiles from the top left corner of the board. */
  const at = useRef<{ x: number; y: number } | null>(null);
  const isFinger = useRef(false);
  const lastDir = useRef<Dir>(0);
  /** The mouse on its way: where and when it was last seen, and how far it has come in one go. */
  const trip = useRef({ x: NaN, y: NaN, time: 0, length: 0 });
  /** Where it was when it last went anywhere. */
  const mark = useRef({ x: NaN, y: NaN });
  const me = () => {
    const p = session.hud().players.filter((p) => p.mine)[app.mouseOwner ?? -1];
    return p?.alive ? p : undefined;
  };

  const follow = (e: { clientX: number; clientY: number; pointerType: string }) => {
    const box = canvas.current!.getBoundingClientRect();
    at.current = { x: ((e.clientX - box.left) / box.width) * GRID_W, y: ((e.clientY - box.top) / box.height) * GRID_H };
    isFinger.current = e.pointerType !== 'mouse';
    if (!session.party || isFinger.current) return;
    // They look at the big screen and not at this one, so the crosshair never leaves the board.
    at.current.x = Math.max(0, Math.min(GRID_W - 0.01, at.current.x));
    at.current.y = Math.max(0, Math.min(GRID_H - 0.01, at.current.y));
  };
  const tile = () => {
    if (!at.current) return null;
    const x = Math.floor(at.current.x);
    const y = Math.floor(at.current.y);
    return x >= 0 && y >= 0 && x < GRID_W && y < GRID_H ? y * GRID_W + x : null;
  };
  /** Up, down, left or right, whichever is closest. 0 when the mouse is on the player. */
  const direction = (): Dir => {
    const p = session.frame(performance.now()).players[me()?.slot ?? -1];
    if (!p || !at.current) return 0;
    const dx = at.current.x - 0.5 - p.x;
    const dy = at.current.y - 0.5 - p.y;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 0.45) return 0;
    // Near a diagonal, stick to the direction there is, so that the player does not twitch.
    const isSideways = Math.abs(dx) * (lastDir.current > 2 ? 1.1 : 1 / 1.1) > Math.abs(dy);
    return (lastDir.current = isSideways ? (dx > 0 ? 4 : 3) : dy > 0 ? 2 : 1);
  };
  // The mouse counts wherever it is, also beside the board.
  useEffect(() => {
    const move = (e: globalThis.PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      follow(e);
      const { x, y, time, length } = trip.current;
      const step = Math.hypot(e.clientX - x, e.clientY - y) || 0;
      const now = performance.now();
      trip.current = { x: e.clientX, y: e.clientY, time: now, length: (now - time < 1000 ? length : 0) + step };
      const isTremble = Math.hypot(e.clientX - mark.current.x, e.clientY - mark.current.y) < TREMBLE;
      if (!isTremble) mark.current = { x: e.clientX, y: e.clientY };
      if (me() && (app.followsMouse || trip.current.length >= NUDGE)) app.point(direction(), tile(), isTremble);
    };
    const press = (e: globalThis.PointerEvent) => {
      if (e.pointerType !== 'mouse' || (e.button !== 0 && e.button !== 2)) return;
      // On the board or in the empty space around it, but not on a weapon, a button or a message.
      if (e.target !== canvas.current && !(e.target as Element).matches('main, main > div')) return;
      follow(e);
      const p = me();
      if (e.button === 2) return p && app.shootSecond();
      if (!p || (hasCrosshair(p) && tile() === null)) return; // there is nothing beside the board
      app.point(direction(), tile());
      app.shoot(tile());
    };
    addEventListener('pointermove', move);
    addEventListener('pointerdown', press);
    return () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerdown', press);
    };
  }, [session]);

  return {
    /** Where the crosshair belongs, on the board, if the mouse or a finger moves it. */
    place: () => (tile() !== null && (isFinger.current || app.followsMouse) ? at.current : null),
    /** Runs with every picture: the player may have walked past the mouse. */
    update: () => at.current && !isFinger.current && app.turn(direction()),
    events: {
      onPointerDown(e: PointerEvent) {
        if (e.pointerType !== 'mouse') follow(e);
      },
      onPointerMove(e: PointerEvent) {
        if (e.pointerType !== 'mouse') follow(e);
      },
      onPointerUp(e: PointerEvent) {
        if (e.pointerType === 'mouse') return;
        follow(e);
        const p = me();
        if (p && hasCrosshair(p) && tile() !== null) app.shoot(tile());
        at.current = null;
      },
      onPointerCancel: () => (at.current = null),
    },
  };
}

/** Adds the crosshairs of the players at this computer, if they look around on their own. `place` is where
 *  the mouse is. */
function withCrosshairs(frame: Frame, players: HudPlayer[], place: Point | null): Frame {
  const seen = { ...frame };
  players
    .filter((me) => me.mine)
    .forEach((me, i) => {
      const { slot } = me;
      const p = frame.players[slot];
      if (!me.freeLook || !me.alive || !p) return;
      const mouse = i === app.mouseOwner ? place : null;
      if (hasCrosshair(me)) {
        if (!mouse) return;
        // The game knows it too, but a moment later.
        const pointed = { ...p, aiming: true, ax: Math.floor(mouse.x), ay: Math.floor(mouse.y) };
        seen.players = seen.players.map((q) => (q === p ? pointed : q));
        return;
      }
      if (mouse && app.followsMouse) seen.pointers = [...seen.pointers, { slot, x: mouse.x - 0.5, y: mouse.y - 0.5 }];
      if (!isReady(me, me.weapon)) return;
      const target = sight(frame, { ...p, weapon: me.weapon });
      if (target) seen.sights = [...seen.sights, { slot, ...target }];
      if (me.weapon === WEAPON.kamikaze) seen.reach = [...seen.reach, ...kamikazeTiles(frame.tiles, Math.round(p.x), Math.round(p.y)).all.slice(1)];
    });
  return seen;
}

/** The crosshairs of our own players, as they see them. Those of the weapons that can aim anywhere are
 *  part of the game anyway. */
const ownCrosshairs = ({ players, pointers, sights }: Frame): Spot[] =>
  [...new Map([...sights, ...pointers].map((spot) => [spot.slot, spot])).values()].filter(({ slot }) => players[slot].mine);

function Board({ session, hud, tile }: { session: Session; hud: Hud; tile: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const pointer = usePointer(session, canvas);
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
      pointer.update();
      const frame = withCrosshairs(session.frame(now), session.hud().players, pointer.place());
      if (session.party) session.share(ownCrosshairs(frame));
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
      <canvas
        ref={canvas}
        className="block size-full"
        role="img"
        aria-label="Game board"
        {...pointer.events}
      />
      <Offers players={hud.players} tile={tile} party={session.party} />
      <KeyHint hud={hud} tile={tile} />
      <KillFeed players={hud.players} tile={tile} />
      <Score hud={hud} tile={tile} />
      <Overlay session={session} hud={hud} tile={tile} />
    </div>
  );
}

/** Which team, or without teams which player, has won how many rounds. Whoever left the room is not in
 *  it any more. */
function useScore({ players, teams }: Hud) {
  const { room } = useStore(app.state);
  if (teams) {
    return TEAMS.slice(0, teams).flatMap(({ name, colors: [color] }, team) =>
      players.some((p) => p.team === team) ? [{ id: team, name, color, wins: room?.teamWins[team] ?? 0 }] : [],
    );
  }
  return players.flatMap((p) => {
    const seat = room?.seats.find((s) => s.id === room.lineup[p.slot]);
    return seat ? [{ id: p.slot, name: seat.name, color: p.color, wins: seat.wins }] : [];
  });
}

/** Rounds won, on the top border wall, where it never covers a player. */
function Score({ hud, tile }: { hud: Hud; tile: number }) {
  const score = useScore(hud);
  if (hud.players.length < 2) return null;
  return (
    <ul
      aria-label="Rounds won"
      className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-center gap-x-[1.6em] overflow-hidden leading-none whitespace-nowrap"
      style={{ height: tile, fontSize: Math.max(7, tile * 0.32) }}
    >
      {score.map((s) => (
        <li key={s.id} className="flex h-full items-center gap-[.7em] bg-gray-950/85 px-[.9em]">
          {score.length > 4 ? <Face color={s.color} className="size-[2.2em]" /> : <span style={{ color: s.color }}>{s.name}</span>}
          <span className="text-[1.2em] text-white">{s.wins}</span>
        </li>
      ))}
    </ul>
  );
}

/** What the take key would pick up, and what it would put down for it, above the player who stands there. A big
 *  screen shows it for everybody, as far as this computer knows it. */
function Offers({ players, tile, party }: { players: HudPlayer[]; tile: number; party: boolean }) {
  const devices = useDevices();
  const mine = players.filter((p) => p.mine);
  return players
    .filter((p) => p.mine || party)
    .map((p) => {
      const { slot, offer, color } = p;
      if (!offer) return null;
      const { kind, instead } = offer;
      const device = devices[mine.indexOf(p)];
      const name = `Take ${WEAPONS[kind].name}${instead === null ? '' : ` for ${WEAPONS[instead].name}`}`;
      return (
        <p
          key={slot}
          aria-label={name}
          className="pointer-events-none absolute flex -translate-x-1/2 -translate-y-full items-center gap-[.5em] border-[.15em] bg-gray-950/90 p-[.35em] leading-none text-white"
          style={{
            left: Math.max(1.7, Math.min(GRID_W - 1.7, (offer.i % GRID_W) + 0.5)) * tile,
            top: (Math.floor(offer.i / GRID_W) - 0.4) * tile,
            borderColor: color,
            fontSize: Math.max(8, tile * 0.3),
          }}
        >
          {device && !(isTouch && !device.pad) && <kbd className="bg-yellow-400 px-[.4em] py-[.3em] text-gray-950">{takeName(device)}</kbd>}
          <span className="flex items-center gap-[.15em] text-green-400">
            +<Icon name={ICONS[kind]} className="size-[2em]" />
          </span>
          {instead !== null && (
            <span className="flex items-center gap-[.15em] text-red-400">
              -<Icon name={ICONS[instead]} className="size-[2em]" />
            </span>
          )}
        </p>
      );
    });
}

/** How many more rounds start with a reminder of the keys. */
let reminders = 2;

/** Which keys do what, on the bottom border wall for the first few seconds. */
function KeyHint({ hud, tile }: { hud: Hud; tile: number }) {
  const { controls } = useStore(settings);
  const { players } = controls;
  const devices = useDevices();
  const { pad, player = 0 } = devices.find((device) => device.pad) ?? {};
  const isAlone = devices.some((device) => device.isAlone) && !isTouch;
  const [shown, setShown] = useState(() => hud.countdown > 0 && reminders > 0 && hud.players.some((p) => p.mine) && (isAlone || pad !== undefined));
  useEffect(() => {
    if (!shown) return;
    reminders--;
    const timer = setTimeout(() => setShown(false), 9000);
    return () => clearTimeout(timer);
  }, []);
  if (!shown) return null;
  const hint = (what: string, keys: string) => (
    <span className="flex items-center gap-[.7em]">
      <span className="text-yellow-200">{keys}</span>
      {what}
    </span>
  );
  return (
    <p
      className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-center gap-x-[1.7em] overflow-hidden bg-gray-950/85 leading-none whitespace-nowrap"
      style={{ height: tile, fontSize: Math.max(6, tile * 0.28) }}
    >
      {pad ? (
        <>
          {hint('move', padStick(player, pad, 'walk'))}
          {hint('aim', padStick(player, pad, 'aim'))}
          {hint('fire', padButton(player, pad, 'fire'))}
          {hud.players.some((p) => p.mine && hasC4(p)) && hint('C4', padButton(player, pad, 'second'))}
          {hint('weapons', `${padButton(player, pad, 'prevWeapon')} ${padButton(player, pad, 'nextWeapon')}`)}
          {hint('walk', padButton(player, pad, 'pace'))}
          {hint('buy menu', padButton(player, pad, 'buy'))}
        </>
      ) : (
        <>
          {hint('move', moveKeys(players[0]).join(' '))}
          {hint('aim', `${moveKeys(players[1]).join(' ')} or mouse`)}
          {hint('fire', `${keyName(players[0].action)} or click`)}
          {hasC4(hud.players.find((p) => p.mine)) && hint('C4', `${keyName(players[0].second)} or right click`)}
          {hint('walk', keyName(players[0].pace))}
          {hint('buy menu', keyName(controls.buy))}
        </>
      )}
    </p>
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

/** Buy menu, sound, full screen, pause. */
function Tools({ session, hud: { buyTime, players } }: { session: Session; hud: Hud }) {
  const { muted, controls } = useStore(settings);
  const host = session instanceof HostSession;
  const isPlaying = players.some((p) => p.mine);
  const tool = (glyph: GlyphName, label: string, key: string, onClick: () => void, isBright = false) => (
    <Button
      key={label}
      aria-label={label}
      title={isTouch || !key ? label : `${label} (${keyName(key)})`}
      look={isBright ? 'main' : 'stone'}
      className="grid h-[3.2em] flex-1 place-items-center !border-[.3em] !p-0"
      onClick={onClick}
    >
      <Glyph name={glyph} className="h-[1.4em]" />
    </Button>
  );
  return (
    <div className="flex w-[10.8em] shrink-0 gap-[.4em] self-center text-[1em]">
      {isPlaying && tool('cart', 'Buy menu', controls.buy, () => app.openBuyMenu(), buyTime > 0 && Number.isFinite(buyTime))}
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

const amount = (n: number): ReactNode => (n >= INFINITE ? <Unlimited /> : n);

const SHAPES = {
  /** All in a row below the board. */
  bar: { list: 'flex gap-[.4em]', cell: 'h-[3.2em]' },
  /** One row without the name, for a phone held sideways. */
  strip: { list: 'flex min-w-0 flex-1 gap-[.3em]', cell: 'h-[3.2em]' },
  /** One below the other. */
  column: { list: 'flex min-h-0 flex-1 flex-col gap-[.3em]', cell: 'max-h-[4.6em] min-h-[1.8em]' },
  /** Two next to each other, for several players at one keyboard. */
  grid: { list: 'grid grid-cols-2 gap-[.4em]', cell: 'h-[2.9em]' },
};

interface WeaponsProps {
  player: HudPlayer;
  look: keyof typeof SHAPES;
  /** Large cells in so many rows, for a player who has the space below the board to themselves. */
  rows?: number;
  first?: boolean;
  /** Opens their buy menu, when there are several players here. */
  onBuy?: () => void;
}

function Weapons({ player: p, look, rows, first, onBuy }: WeaponsProps) {
  const { weapons } = useStore(settings).controls;
  const shape = SHAPES[look];
  const big = rows !== undefined;
  // In a row, the number moves below the picture when there is not enough space next to it.
  const inside = big ? '@max-[6.6em]:flex-col @max-[6.6em]:gap-[.1em]' : look === 'bar' || look === 'strip' ? '@max-[4.6em]:flex-col @max-[4.6em]:gap-[.1em]' : '';
  // The number keys, and clicks, belong to the first player at the keyboard.
  const keyOf = (place?: number) => (first && !isTouch && place !== undefined ? weapons[place] : '');
  const cell = (id: string, icon: ReactNode, value: number, name: string, place?: number, blocks = 0) => {
    const active = place !== undefined && p.loadout[place] === p.weapon;
    const key = keyOf(place);
    return (
      <li
        key={id}
        title={blocks > 0 ? `${name}: break ${blocks} more blocks first` : key ? `${name} (${keyName(key)})` : name}
        aria-current={active || undefined}
        onPointerDown={first && place !== undefined ? () => app.pickWeapon(place) : undefined}
        className={`@container relative min-w-0 flex-1 px-[.3em] ${big ? 'h-[4.4em]' : shape.cell} ${
          first && place !== undefined ? 'cursor-pointer hover:brightness-125' : ''
        } ${look === 'column' ? 'pl-[1.6em]' : key ? 'pl-[1em]' : ''} ${
          active
            ? 'bg-yellow-400/20 shadow-[inset_0_-.35em_0_#facc15,0_0_1.4em_rgba(250,204,21,.6)]'
            : value > 0 && blocks === 0
              ? 'bg-gray-800'
              : 'bg-gray-800 opacity-40'
        }`}
      >
        {key && <span className="absolute top-[.6em] left-[.5em] text-[.75em] leading-none text-gray-400">{keyName(key)}</span>}
        <span className={`flex h-full items-center justify-center gap-[.6em] ${inside}`}>
          {icon}
          <span className={`${look === 'column' ? 'min-w-[2.4em] text-right' : ''} ${big || look === 'column' ? 'text-[1.2em]' : 'text-[1em]'} leading-none text-yellow-100`}>
            {blocks > 0 ? (
              <span className="inline-flex items-center gap-[.3em]">
                <Glyph name="lock" className="h-[1em]" />
                {blocks}
              </span>
            ) : (
              amount(value)
            )}
          </span>
        </span>
      </li>
    );
  };
  /** A slot with nothing in it. A weapon that is used up still has its picture and a zero. */
  const emptyCell = (place: number) => (
    <li key={`slot ${place}`} aria-label={`Slot ${place + 1}, empty`} className={`relative min-w-0 flex-1 bg-gray-800/35 ${big ? 'h-[4.4em]' : shape.cell}`}>
      {keyOf(place) && <span className="absolute top-[.6em] left-[.5em] text-[.75em] leading-none text-gray-600">{keyName(keyOf(place))}</span>}
    </li>
  );
  const icon = big
    ? 'size-[2.8em] @max-[6.6em]:size-[2.5em]'
    : look === 'column'
      ? 'size-[2.9em] max-h-full object-contain'
      : 'size-[2em] @max-[4.6em]:size-[1.7em]';
  const cells = (
    <ul
      className={`${big ? 'grid gap-[.4em]' : shape.list} ${p.alive ? '' : 'opacity-40 grayscale'}`}
      style={big ? { gridTemplateColumns: `repeat(${Math.ceil((p.loadout.length + 1) / rows)}, minmax(0, 1fr))` } : undefined}
    >
      {p.loadout.map((weapon, place) =>
        weapon === null
          ? emptyCell(place)
          : cell(WEAPONS[weapon].id, <Icon name={ICONS[weapon]} className={`${icon} shrink-0`} />, p.ammo[weapon], WEAPONS[weapon].name, place, blocksToGo(p, weapon)),
      )}
      {cell('flame', <Icon name="flame" className={`${icon} shrink-0`} />, p.flame, 'Blast size')}
    </ul>
  );
  if (look === 'strip') return cells;
  const tall = look === 'column' || look === 'grid';
  return (
    <section className={look === 'column' ? 'flex min-h-0 flex-1 flex-col' : ''}>
      <div className={`relative leading-[1.4] ${tall ? 'mb-[.5em] grid gap-[.2em]' : 'mb-[.4em] flex items-center gap-[1.2em]'} ${onBuy ? 'pr-[3em]' : ''}`}>
        <span className="truncate" style={{ color: p.color }}>
          {p.name}
        </span>
        <span className={`truncate ${tall ? 'min-h-[1.4em]' : ''} ${p.alive ? 'text-yellow-200' : 'text-red-400'}`}>
          {/* A few words more than the name of a weapon, but the column stays as narrow as it is. */}
          <span className={look === 'column' && blocksToGo(p, p.weapon) > 0 ? 'text-[.72em]' : ''}>{p.alive ? inHand(p) : 'Eliminated'}</span>
        </span>
        {onBuy && (
          <button
            type="button"
            aria-label={`Buy menu of ${p.name}`}
            title="Change the loadout"
            className={`absolute top-0 right-0 grid w-[2.6em] place-items-center bg-gray-700 text-white hover:bg-gray-600 ${tall ? 'h-[2.8em]' : 'h-[1.6em]'}`}
            onClick={(e) => {
              app.click();
              e.currentTarget.blur(); // or the fire key would press it again
              onBuy();
            }}
          >
            <Glyph name="cart" className="h-[1.2em]" />
          </button>
        )}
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
              <Icon name={k.cause === 'air' ? 'airstrike' : k.cause} className="size-[1.6em]" />
              {name(k.victim)}
            </>
          )}
        </li>
      ))}
    </ul>
  );
}

function Overlay({ session, hud, tile }: { session: Session; hud: Hud; tile: number }) {
  const { room, menu, buying } = useStore(app.state);
  const host = session instanceof HostSession;
  const hasChoice = room !== null && choicesOf(room).length > 1;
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
    const winner = hud.teams ? TEAMS[hud.winner] : hud.players[hud.winner];
    const color = winner && ('colors' in winner ? winner.colors[0] : winner.color);
    return (
      <Cover>
        <h2 className="text-2xl leading-10 md:text-[32px]" style={{ color: color ?? '#f87171' }}>
          {winner ? `${winner.name}${hud.teams ? ' team' : ''} wins!` : "It's a draw!"}
        </h2>
        <FinalScore hud={hud} host={host} />
        {host ? (
          <div className="grid w-64 gap-3">
            {room?.random ? (
              <>
                <Button look="go" big data-main onClick={() => app.play()}>
                  {hasChoice ? 'Next map' : 'Play again'}
                </Button>
                {hasChoice && (
                  <Button look="brick" onClick={() => app.play(room.map)}>
                    Same map again
                  </Button>
                )}
              </>
            ) : (
              <>
                <Button look="go" big data-main onClick={() => app.play()}>
                  Play again
                </Button>
                <Button look="brick" onClick={() => app.playRandom()}>
                  Random map
                </Button>
              </>
            )}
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
  if (hud.paused && buying === null) {
    return (
      <Cover>
        <h2 className="text-2xl text-yellow-400 md:text-[32px]">Paused</h2>
        {host ? (
          <div className="grid w-64 gap-3 short:w-[420px] short:grid-cols-2">
            <Button look="go" big className="short:col-span-2" data-main data-back onClick={() => app.pause(false)}>
              Continue
            </Button>
            <Button look="brick" onClick={() => app.play()}>
              New round
            </Button>
            <Button onClick={() => app.go('settings')}>Settings</Button>
            <Button onClick={() => app.go('modes')}>Mode and speeds</Button>
            <Button onClick={() => app.backToLobby()}>Lobby</Button>
          </div>
        ) : (
          <div className="grid w-64 gap-3">
            <p className="mb-2 text-xs text-gray-300">{room?.host} paused the game</p>
            <Button onClick={() => app.go('settings')}>Settings</Button>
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
          <Button look="go" big data-main data-back onClick={() => app.pause(false)}>
            Keep playing
          </Button>
          <Button onClick={() => app.go('settings')}>Settings</Button>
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
    const [team, ...more] = new Set(hud.players.filter((p) => p.mine).map((p) => p.team));
    const own = hud.teams > 0 && more.length === 0 && TEAMS[team];
    return (
      <div className="pointer-events-none absolute inset-0 grid place-items-center" style={{ fontSize: Math.max(8, tile * 0.6) }}>
        <p className="border-[.17em] border-yellow-600 bg-gray-950/90 px-[1.4em] py-[.8em] text-center leading-[1.4] text-yellow-300">
          {started ? 'Go!' : 'Get ready'}
          {!started && own && (
            <span className="mt-[.6em] block text-[.6em]" style={{ color: own.colors[0] }}>
              {`${own.name} team`}
            </span>
          )}
        </p>
      </div>
    );
  }
  return null;
}

function FinalScore({ hud, host }: { hud: Hud; host: boolean }) {
  const score = useScore(hud).sort((a, b) => b.wins - a.wins);
  if (score.length < 2) return null;
  return (
    <div className="grid justify-items-center gap-4">
      <table className="text-left text-xs">
        <caption className="pb-3 text-[10px] text-gray-400">Rounds won</caption>
        <tbody>
          {score.map((s) => (
            <tr key={s.id}>
              <td className="py-1 pr-8" style={{ color: s.color }}>
                {`${s.name}${hud.teams ? ' team' : ''}`}
              </td>
              <td className="py-1 text-right text-white">{s.wins}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {host && score.some((s) => s.wins > 0) && (
        <button
          type="button"
          className="text-[10px] text-gray-400 underline decoration-2 underline-offset-4 hover:text-white"
          onClick={() => {
            app.click();
            app.resetScore();
          }}
        >
          Reset score
        </button>
      )}
    </div>
  );
}

/** Covers the whole window, and grows with it. */
function Cover({ children }: { children: ReactNode }) {
  const scale = useWindowScale();
  return (
    <div data-layer className="fixed inset-0 z-30 grid cursor-default place-items-center bg-black/70">
      <div className="flex flex-col items-center gap-7 p-4 text-center" style={{ transform: `scale(${scale})` }}>
        {children}
      </div>
    </div>
  );
}
