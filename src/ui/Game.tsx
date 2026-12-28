import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import { app, choicesOf } from '../app/app';
import { DEFAULT_PLANT, settings } from '../app/settings';
import { useStore } from '../app/store';
import { audio, voice } from '../audio/audio';
import { DT, FATES, GRID_H, GRID_W, INFINITE, WALK_SPEED, WEAPON, WEAPONS, fateOn, isAimed } from '../game/constants';
import { kamikazeTiles, mapName } from '../game/engine';
import { C4_TICKS, GEAR, GRENADES, armName, isGun, paceWith } from '../game/plant';
import { blocksLeft, isReady } from '../game/player';
import { hasSwaps } from '../game/shop';
import { BIG_MAPS } from '../game/sites';
import { TEAMS } from '../game/teams';
import { inGrid, tileAt, type Dir, type Point } from '../game/types';
import { keyName, moveKeys } from '../input/keyboard';
import { HostSession } from '../play/host';
import type { Room } from '../play/messages';
import type { Frame, Hud, HudHill, HudPlayer, Session, Spot } from '../play/session';
import { Camera, isUnseen, sight, sightAlong, toBoard } from '../play/sight';
import { Renderer } from '../render/renderer';
import { ICONS, dataUrl, iconOf, turnOf, wheelOf } from '../render/sprites';
import { C4Picture, Cover, Hints, PlantBar, PlantFeed, PlantNews, PlantOverlay, Radar, canShop, dollars } from './Plant';
import { FireButtons, LookPad, WalkPad, isTouch } from './TouchPad';
import { Glyph, type GlyphName } from './Glyph';
import { VoiceButton } from './Players';
import { padButton, padStick, takeName, useDevices } from './devices';
import { COLUMN, GAP, PAD, THUMB, useLayout, type Arrangement } from './layout';
import { canFullscreen, toggleFullscreen } from './screen';
import { Button, Face, FateNews, FatePicture, Icon, Unlimited } from './parts';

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
  const { plant } = hud;
  const cells = plant ? 4 : 1 + Math.max(0, ...mine.map((p) => p.loadout.length));
  const { kind, tile, scale, rows } = useLayout({ locals: mine.length, rivals: others.length, cells, touch: hasThumbs, voice: app.canTalk });
  const part = (area: string, className: string, children: ReactNode, style: CSSProperties = {}) => (
    <div key={area} className={`min-w-0 ${className}`} style={{ gridArea: area, ...style }}>
      {children}
    </div>
  );
  const column = { width: COLUMN * scale };
  const fireButtons = (flat: boolean) => (
    <FireButtons
      flat={flat}
      satchel={hasSatchel(pointing)}
      offer={plant || (room && hasSwaps(room)) ? (pointing?.offer?.kind ?? null) : undefined}
      job={plant ? (pointing?.job ?? null) : undefined}
    />
  );
  const radar = plant && <Radar session={session} />;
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
          {radar}
          <Rivals players={others} look="column" />
          <Tools session={session} hud={hud} inColumn />
        </>, column)}
      {kind === 'sides' &&
        part('left', 'flex flex-col gap-[.8em]', <>
          {watching}
          {mine.length === 1
            ? mine.map((p) => <Weapons key={p.slot} player={p} look="column" first />)
            : mine.map((p, i) => i % 2 === 0 && <Weapons key={p.slot} player={p} look="grid" first={i === first} onBuy={() => app.openBuyMenu(i)} />)}
          {mine.length > 1 && <Rivals players={others.filter((_, i) => i % 2 === 0)} look="column" />}
          {radar}
        </>, column)}
      {kind === 'thumbs' &&
        part('left', 'flex flex-col justify-between gap-[.8em]', <>
          <Rivals players={others} look="names" />
          <WalkPad isFree={plant !== null} />
        </>, { width: THUMB })}

      <Board key="board" session={session} hud={hud} tile={tile} hasRadar={plant !== null && (kind === 'stack' || kind === 'thumbs')} />

      {kind === 'sides' &&
        part('right', 'flex flex-col gap-[.8em]', <>
          {mine.map((p, i) => i % 2 === 1 && <Weapons key={p.slot} player={p} look="grid" first={i === first} onBuy={() => app.openBuyMenu(i)} />)}
          <Rivals players={mine.length > 1 ? others.filter((_, i) => i % 2 === 1) : others} look={mine.length > 1 ? 'column' : 'cards'} />
          <p className="mt-auto text-center text-[.9em] leading-[1.6] text-gray-500">{plant ? BIG_MAPS[session.map].name : mapName(session.map)}</p>
          <Tools session={session} hud={hud} inColumn />
        </>, column)}
      {kind === 'thumbs' &&
        part('right', 'flex flex-col items-center justify-between gap-[.8em]', <>
          <p className="grid justify-items-center gap-[.5em] pt-[.4em] text-center text-yellow-200">
            {pointing?.alive ? inHand(pointing) : ''}
            {pointing?.soldier && <SoldierLine player={pointing} soldier={pointing.soldier} />}
          </p>
          <div className="grid justify-items-center gap-2">
            <LookPad isFree={plant !== null} />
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
          <WalkPad isFree={plant !== null} />
          {fireButtons(false)}
          <LookPad isFree={plant !== null} />
        </>)}
    </main>
  );
}

/** How many more blocks a player has to break before they can use a weapon that they have. */
const blocksToGo = (p: HudPlayer, weapon: number) => (p.ammo[weapon] > 0 && !p.soldier ? blocksLeft(p, weapon) : 0);

/** In bomb plant mode some have another name. */
const nameOf = (p: HudPlayer, weapon: number) => (p.soldier ? armName(weapon) : WEAPONS[weapon].name);

/** The weapon in a player's hand, or what it takes to use it. In some modes they start with nothing at all. */
function inHand(p: HudPlayer) {
  const blocks = blocksToGo(p, p.weapon);
  if (blocks > 0) return blocks === 1 ? '1 block to go' : `${blocks} blocks to go`;
  return p.loadout.includes(p.weapon) ? nameOf(p, p.weapon) : '';
}

/** Whether this player has any use for secondary fire. */
const hasSatchel = (p?: HudPlayer) => p !== undefined && (p.loadout.includes(WEAPON.satchel) || p.ammo[WEAPON.satchel] > 0 || p.hasCharges);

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
const hasCrosshair = (p: HudPlayer) => !p.soldier && isAimed(p.weapon) && isReady(p, p.weapon);

/**
 * Aiming with the mouse, for whoever is alone at the keyboard: the player looks towards it, and a click
 * fires. On phones a finger places the crosshair, and fires when it lets go.
 */
function usePointer(session: Session, canvas: { current: HTMLCanvasElement | null }, camera: Camera) {
  /** Where the mouse or finger is, in tiles from the top left corner of the picture. */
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
  /** The same from the top left corner of the board. */
  const spot = () => at.current && toBoard(camera.view, at.current);
  const tile = () => {
    const point = spot();
    const board = session.frame(performance.now());
    if (!point || !inGrid(board, Math.floor(point.x), Math.floor(point.y))) return null;
    return tileAt(board, Math.floor(point.x), Math.floor(point.y));
  };
  /** Up, down, left or right, whichever is closest. 0 when the mouse is on the player. */
  const direction = (): Dir => {
    const p = session.frame(performance.now()).players[me()?.slot ?? -1];
    const point = spot();
    if (!p || !point) return 0;
    const dx = point.x - 0.5 - p.x;
    const dy = point.y - 0.5 - p.y;
    if (session.isPlant) app.aimMouse(dx, dy);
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
      if (e.button === 2) return p && app.shootSecond(e.timeStamp);
      if (!p) camera.next(); // whoever is out looks at the next one
      if (!p || (hasCrosshair(p) && tile() === null)) return; // there is nothing beside the board
      app.point(direction(), tile());
      app.shoot(tile(), e.timeStamp);
    };
    const release = (e: globalThis.PointerEvent) => e.button === 0 && app.stopShooting();
    addEventListener('pointermove', move);
    addEventListener('pointerdown', press);
    addEventListener('pointerup', release);
    return () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerdown', press);
      removeEventListener('pointerup', release);
    };
  }, [session]);

  return {
    /** Where the crosshair belongs, on the board, if the mouse or a finger moves it. */
    place: () => (tile() !== null && (isFinger.current || app.followsMouse) ? spot() : null),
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
        if (!p) camera.next();
        else if (hasCrosshair(p) && tile() !== null) app.shoot(tile());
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
      const mouse = i === app.mouseOwner ? place : null;
      if (p?.soldier) {
        if (!me.alive) return;
        if (mouse && app.followsMouse) seen.pointers = [...seen.pointers, { slot, x: mouse.x - 0.5, y: mouse.y - 0.5 }];
        if (isGun(me.weapon) && me.ammo[me.weapon] > 0) seen.sights = [...seen.sights, { slot, ...sightAlong(frame, p, (q) => isUnseen(frame, q)) }];
        return;
      }
      if (!me.freeLook || !me.alive || !p) return;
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
      if (me.weapon === WEAPON.kamikaze) seen.reach = [...seen.reach, ...kamikazeTiles(frame, Math.round(p.x), Math.round(p.y)).all.slice(1)];
    });
  return seen;
}

/** The crosshairs of our own players, as they see them. Those of the weapons that can aim anywhere are
 *  part of the game anyway. */
const ownCrosshairs = ({ players, pointers, sights }: Frame): Spot[] =>
  [...new Map([...sights, ...pointers].map((spot) => [spot.slot, spot])).values()].filter(({ slot }) => players[slot].mine);

function Board({ session, hud, tile, hasRadar }: { session: Session; hud: Hud; tile: number; hasRadar: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [camera] = useState(() => new Camera());
  const pointer = usePointer(session, canvas, camera);
  const [watched, setWatched] = useState<string | null>(null);
  /** So much of the map is in view that nobody needs a small picture of it. */
  const [isWide, setWide] = useState(false);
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
    app.ear = camera;
    renderer.current.onImpact = session.isPlant ? (at) => audio.play('ricochet', 0.8 * camera.loudness(at, 20), { side: 0.7 * camera.sideOf(at) }) : null;
    resize();
    const steps = session.isPlant ? softFootsteps(camera) : footsteps();
    const beep = beeper(camera);
    const isShared = session.party && session instanceof HostSession;
    let id = 0;
    const loop = () => {
      id = requestAnimationFrame(loop);
      const now = performance.now();
      session.advance(now);
      pointer.update();
      const picture = session.frame(now);
      const view = camera.follow(picture, now, isShared);
      const frame = withCrosshairs(picture, session.hud().players, pointer.place());
      if (session.party) session.share(ownCrosshairs(frame));
      renderer.current!.beat = beep(frame, now);
      renderer.current!.ownWheel = ownScreenOf(frame.players, session)?.slot ?? null;
      renderer.current!.draw(frame, now, view);
      steps(frame);
      setWatched(camera.watching(picture)?.name ?? null);
      setWide(view.width > 1.6 * GRID_W);
    };
    loop();
    return () => {
      cancelAnimationFrame(id);
      app.onEffect = app.ear = null;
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
      <Fates session={session} players={hud.players} tile={tile} />
      {hud.plant ? (
        <>
          {hasRadar && !isWide && <Radar session={session} className="pointer-events-none !absolute top-[.6em] left-[.6em] w-[24%] opacity-85" />}
          <PlantBar hud={hud} tile={tile} />
          <PlantFeed players={hud.players} tile={tile} />
          <Hints hud={hud} tile={tile} />
          <PlantNews hud={hud} tile={tile} />
          <Talkers hud={hud} tile={tile} />
          {watched && (
            <p className="pointer-events-none absolute inset-x-0 bottom-[3%] text-center leading-[1.8] text-gray-200" style={{ fontSize: Math.max(8, tile * 0.3) }}>
              <span className="bg-gray-950/85 px-[.9em] py-[.5em]">{`You are out. Watching ${watched}`}</span>
            </p>
          )}
          <PlantOverlay session={session} hud={hud} />
        </>
      ) : (
        <>
          <Offers players={hud.players} tile={tile} party={session.party} />
          <Talkers hud={hud} tile={tile} />
          <KeyHint hud={hud} tile={tile} />
          <KillFeed players={hud.players} tile={tile} />
          {hud.hill ? <HillScore hud={hud} hill={hud.hill} tile={tile} party={session.party} /> : hud.isWipeout ? <WipeoutScore hud={hud} tile={tile} /> : <Score hud={hud} tile={tile} />}
          <Comeback hud={hud} tile={tile} />
          <Overlay session={session} hud={hud} tile={tile} />
        </>
      )}
    </div>
  );
}

/** On a big map steps tell you that somebody is close by. Whoever holds the walk button makes none. */
function softFootsteps(camera: Camera) {
  const { speed } = app.state.get().room?.plant ?? DEFAULT_PLANT;
  const last = new Map<number, { x: number; y: number; tick: number }>();
  return (frame: Frame) => {
    for (const p of frame.players) {
      const from = last.get(p.slot);
      const far = from ? Math.hypot(from.x - p.x, from.y - p.y) : 0;
      if (from && far < 0.8) continue;
      last.set(p.slot, { x: p.x, y: p.y, tick: frame.tick });
      const isFast = from && far / Math.max(1, frame.tick - from.tick) > WALK_SPEED * speed * paceWith(p.weapon) * DT * 0.85;
      if (isFast && p.alive) audio.play('playerMove', camera.loudness(p, 18));
    }
  };
}

/** The C4 beeps, faster and faster. Tells how long ago that was, in seconds. */
function beeper(camera: Camera) {
  let last = -Infinity;
  return ({ plant, tick }: Frame, now: number) => {
    if (!plant || plant.end === null || plant.isOver) return Infinity;
    const left = Math.max(0, (plant.end - tick) / C4_TICKS);
    if (now - last > 120 + 900 * left) {
      last = now;
      audio.play('beep', Math.max(0.15, camera.loudness(plant, 40)));
    }
    return (now - last) / 1000;
  };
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

/** Team wipeout, in the same place: who is there in every team, who comes back when, and the rounds they have won. */
function WipeoutScore({ hud, tile }: { hud: Hud; tile: number }) {
  const score = useScore(hud);
  if (hud.players.length < 2) return null;
  return (
    <ul
      aria-label="Teams"
      className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-center gap-x-[1.2em] overflow-hidden leading-none whitespace-nowrap"
      style={{ height: tile, fontSize: Math.max(7, tile * 0.32) }}
    >
      {score.map(({ id: team, name, color, wins }) => {
        const members = hud.players.filter((p) => p.team === team);
        const isOut = members.every((p) => !p.alive);
        return (
          <li key={team} aria-label={`${name} team${isOut ? ', out' : ''}`} className={`flex h-full items-center gap-[.35em] bg-gray-950/85 px-[.7em] ${isOut ? 'opacity-45' : ''}`} style={{ boxShadow: `inset 0 -.25em 0 ${color}` }}>
            {members.map((p) => (
              <span key={p.slot} title={p.name} className="relative grid size-[2.1em] place-items-center">
                <Face color={p.color} className={`size-full ${p.alive ? '' : 'opacity-30 grayscale'}`} />
                {p.back !== null && <span className="absolute text-[.95em] text-white">{p.back}</span>}
              </span>
            ))}
            <span className="ml-[.3em] text-[1.2em] text-white">{wins}</span>
          </li>
        );
      })}
    </ul>
  );
}

/** Whose timers they may not see, if the host has made them secret. Nothing is hidden from whoever only watches. */
function secretsOf({ players, winner, hill }: Hud, room: Room | null, party: boolean) {
  const own = players.filter((p) => p.mine).map((p) => p.team);
  if (!room?.hill?.isSecret || !hill || party || winner !== null || own.length === 0) return [];
  return [...hill.held.keys()].filter((side) => !own.includes(side));
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

interface Timer {
  hill: HudHill;
  /** Whose it is: a team, or without teams a player. */
  side: number;
  name: string;
  color: string;
  isSecret?: boolean;
  /** It fills up from the right. */
  isRight?: boolean;
  width?: number;
  /** All of it has their colour, because there is nothing else to tell whose it is. */
  isTinted?: boolean;
}

/** How long they still have to be there. */
export function HillTimer({ hill, side, name, color, isSecret = false, isRight = false, width = 8.5, isTinted = false }: Timer) {
  const isThere = hill.there.includes(side);
  const text = isSecret ? '?' : clock(secondsLeft(hill, side));
  return (
    <span
      role="timer"
      aria-label={`${name}: ${isSecret ? 'secret' : `${text} left`}${isThere ? ', on the hill' : ''}`}
      className={`relative grid h-[2em] shrink-0 place-items-center overflow-hidden border-[.15em] bg-gray-900 leading-none ${isThere ? 'border-white' : 'border-gray-600'}`}
      style={{ width: `${width}em` }}
    >
      {isTinted && <span className="absolute inset-0 opacity-40" style={{ background: color }} />}
      {!isSecret && <span className={`absolute inset-y-0 ${isRight ? 'right-0' : 'left-0'}`} style={{ width: `${Math.min(100, (hill.held[side] / hill.goal) * 100)}%`, background: color }} />}
      <span className={`relative text-white [text-shadow:0_0_.3em_#000,0_0_.3em_#000] ${width < 5 ? '' : 'text-[1.15em]'}`}>{text}</span>
    </span>
  );
}

const secondsLeft = ({ goal, held }: HudHill, side: number) => Math.max(0, Math.ceil(goal - held[side] - 1e-6));

/** Everybody who has a timer: the teams, or without teams the players. */
const sidesOf = ({ teams, players }: Hud) =>
  (teams ? TEAMS.slice(0, teams).map(({ name, colors: [color] }) => ({ name: `${name} team`, color })) : players)
    .map(({ name, color }, side) => ({ side, name, color, members: players.filter((p) => p.team === side) }))
    .filter(({ members }) => members.length > 0);

/** King of the hill, in the same place: who is there on every side, and how long each of them still has to be there. */
function HillScore({ hud, hill, tile, party }: { hud: Hud; hill: HudHill; tile: number; party: boolean }) {
  const { room } = useStore(app.state);
  const secrets = secretsOf(hud, room, party);
  // The last seconds can be heard, but not those that are a secret.
  const [holder, ...others] = hill.there;
  const left = holder !== undefined && others.length === 0 && !secrets.includes(holder) ? secondsLeft(hill, holder) : 0;
  const urgent = left <= 5 ? left : 0;
  useEffect(() => {
    if (urgent > 0 && hud.winner === null) audio.play('beep', 0.8);
  }, [urgent, hud.winner]);

  const sides = sidesOf(hud);
  const winsOf = (side: number) => (hud.teams ? room?.teamWins[side] : room?.seats.find((seat) => seat.id === room.lineup[side])?.wins) ?? 0;
  const fontSize = Math.max(7, tile * 0.32);
  // Up to eight timers next to each other, also on a phone. What there is no space for goes: first the faces, then the
  // rounds won, and then the timers get as narrow as they can be. All of these are in em.
  const space = (30 * tile) / fontSize;
  const isPair = sides.length <= 2;
  const gap = isPair ? 0.6 : 0.35;
  const digits = Math.max(...sides.map(({ side }) => (winsOf(side) > 0 ? String(winsOf(side)).length : 0)));
  const need = (hasFaces: boolean, hasWins: boolean) =>
    sides.length * (5.6 + 0.7 + 0.5 + (hasWins && digits > 0 ? gap + 1.1 * digits : 0)) + (hasFaces ? 2.4 * hud.players.length : 0);
  const hasFaces = isPair || need(true, true) <= space;
  const hasWins = isPair || need(false, true) <= space;
  const width = isPair ? 8.5 : need(hasFaces, hasWins) <= space ? 5.6 : 4.6;
  return (
    <ul
      aria-label="The hill"
      className={`pointer-events-none absolute inset-x-0 top-0 flex items-center justify-center overflow-hidden leading-none whitespace-nowrap ${isPair ? 'gap-x-[.9em]' : 'gap-x-[.5em]'}`}
      style={{ height: tile, fontSize }}
    >
      {sides.map(({ side, name, color, members }, n) => {
        // Of two, each one starts at its own end.
        const isRight = isPair && n > 0;
        const isOut = members.every((p) => !p.alive);
        return (
          <li
            key={side}
            className={`flex h-full items-center bg-gray-950/85 ${isPair ? 'px-[.7em]' : hasFaces ? 'px-[.35em]' : 'px-[.15em]'} ${isRight ? 'flex-row-reverse' : ''} ${!hasFaces && isOut ? 'opacity-45' : ''}`}
            style={{ boxShadow: `inset 0 -.25em 0 ${color}`, gap: `${gap}em` }}
          >
            {hasFaces && (
              <span className={`flex gap-[.3em] ${isRight ? 'flex-row-reverse' : ''}`}>
                {members.map((p) => (
                  <span key={p.slot} title={p.name} className="relative grid size-[2.1em] place-items-center">
                    <Face color={p.color} className={`size-full ${p.alive ? '' : 'opacity-30 grayscale'}`} />
                    {p.back !== null && <span className="absolute text-[.95em] text-white">{p.back}</span>}
                  </span>
                ))}
              </span>
            )}
            <HillTimer hill={hill} side={side} name={name} color={color} isSecret={secrets.includes(side)} isRight={isRight} width={width} isTinted={!hasFaces} />
            {hasWins && winsOf(side) > 0 && (
              <span title="Rounds won" className="text-[1.1em] text-yellow-300">
                {winsOf(side)}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** When our own players are back. While one of them still plays, this would be in the way. */
function Comeback({ hud: { players, isWipeout, hill, winner }, tile }: { hud: Hud; tile: number }) {
  const mine = players.filter((p) => p.mine);
  const dead = mine.filter((p) => !p.alive);
  if (!(isWipeout || hill) || players.length < 2 || winner !== null || dead.length === 0 || dead.length < mine.length) return null;
  return (
    <ul className="pointer-events-none absolute inset-x-0 top-[38%] grid justify-items-center gap-[.6em] text-center leading-[1.4]" style={{ fontSize: Math.max(8, tile * 0.42) }}>
      {dead.map((p) => (
        <li key={p.slot} className="border-[.17em] bg-gray-950/90 px-[1.2em] py-[.7em]" style={{ borderColor: p.color, color: p.color }}>
          {p.back === null
            ? 'Your team is out'
            : `${mine.length > 1 ? `${p.name} is` : 'You are'} back in ${p.back}`}
        </li>
      ))}
    </ul>
  );
}

/** The player who has this screen all to themselves, if there is one. */
function ownScreenOf<T extends { mine: boolean }>(players: T[], session: Session) {
  const [own, ...others] = players.filter((p) => p.mine);
  return others.length === 0 && !(session.party && session instanceof HostSession) ? own : undefined;
}

/** What the wheel has brought our own players, and for how long. */
function Fates({ session, players, tile }: { session: Session; players: HudPlayer[]; tile: number }) {
  const own = ownScreenOf(players, session);
  if (own?.fate && own.fate.left === null) return <BigWheel key={session.round} session={session} player={own} fate={own.fate} />;
  const caught = players.flatMap((p) => (p.mine && p.fate ? [{ p, fate: p.fate }] : []));
  if (caught.length === 0) return null;
  return (
    <ul role="alert" className="pointer-events-none absolute inset-x-0 top-[9%] z-10 grid justify-items-center gap-[.4em] leading-[1.5]" style={{ fontSize: Math.max(8, tile * 0.34) }}>
      {caught.map(({ p, fate }) => {
        const { name, about } = fateOn(fate.kind, session.isPlant);
        return (
          <li key={p.slot} className={`flex max-w-[94%] items-center gap-[.8em] border-[.17em] px-[.9em] py-[.45em] ${fate.hasStopped ? 'bg-gray-950/90' : 'flashing'}`} style={{ borderColor: p.color }}>
            {fate.hasStopped ? (
              <>
                <FatePicture kind={fate.kind} isPlant={session.isPlant} className="size-[2.7em]" />
                <span>
                  <span className="text-yellow-300">{own ? name : `${p.name}: ${name}`}</span>
                  <span className="block text-[.8em] text-white">{about}</span>
                </span>
                {fate.left !== null && <span className="text-[1.5em] text-white">{fate.left}</span>}
              </>
            ) : (
              <span className="text-white">{`Nice try, ${p.name}!`}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** For whoever lets a program click for them: the screen flashes, and the wheel decides what they get. */
function BigWheel({ session, player: { slot, color }, fate }: { session: Session; player: HudPlayer; fate: NonNullable<HudPlayer['fate']> }) {
  const turning = useRef<HTMLDivElement>(null);
  const { isPlant } = session;
  const { name, about } = fateOn(fate.kind, isPlant);
  useEffect(() => {
    let id = 0;
    let field = 0;
    let clicked = -Infinity;
    const loop = (now: number) => {
      id = requestAnimationFrame(loop);
      const spun = session.frame(performance.now()).players[slot]?.fate;
      if (!spun || !turning.current) return;
      const turn = turnOf(spun);
      turning.current.style.transform = `rotate(${turn}turn)`;
      // It clicks with every line that passes the top, but at first they are too fast for that.
      const passed = Math.floor(turn * FATES.length);
      if (passed === field || now - clicked < 45) return;
      field = passed;
      clicked = now;
      audio.play('uiClick', 0.7);
    };
    id = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(id);
  }, [session, slot]);
  useEffect(() => {
    if (fate.hasStopped) audio.play('gameOver');
  }, [fate.hasStopped]);
  return (
    <div role="alert" className="flashing pointer-events-none fixed inset-0 z-40 grid place-content-center justify-items-center p-2 text-center leading-[1.4]" style={{ fontSize: 'min(3.1dvh, 4.4vw)' }}>
      <p className="mb-[.55em] text-[2.3em] text-white [text-shadow:.09em_.09em_0_#0b0f17]">Nice try!</p>
      <div className="relative size-[20em]">
        <div ref={turning} className="absolute inset-0">
          <img src={dataUrl(wheelOf(isPlant))} alt="" draggable={false} className="size-full" />
          {FATES.map((_, i) => (
            <span key={i} className="absolute inset-0" style={{ transform: `rotate(${(i + 0.5) / FATES.length}turn)` }}>
              <span className="absolute inset-x-0 top-[27%] text-[.36em] leading-[1.25] whitespace-pre-line text-gray-950">{fateOn(i, isPlant).name.replace(' ', '\n')}</span>
            </span>
          ))}
        </div>
        <Face color={color} className="absolute inset-0 m-auto size-[3.4em]" />
        <svg viewBox="0 0 24 27" className="absolute -top-[1.1em] left-1/2 w-[2.1em] -translate-x-1/2">
          <path d="M2.5 2.5 H21.5 L12 24 Z" fill="#fde047" stroke="#0b0f17" strokeWidth="3" strokeLinejoin="round" />
        </svg>
      </div>
      <div className="mt-[.7em] grid h-[4.4em] content-start justify-items-center gap-[.35em]">
        {fate.hasStopped ? (
          <>
            <span className="text-[1.6em] text-yellow-300 [text-shadow:.12em_.12em_0_#0b0f17]">{name}</span>
            <span className="text-[max(.72em,9px)] text-white [text-shadow:.15em_.15em_0_#0b0f17]">{about}</span>
          </>
        ) : (
          <span className="text-[max(.8em,9px)] text-white [text-shadow:.15em_.15em_0_#0b0f17]">No auto clickers here. What do you get for it?</span>
        )}
      </div>
    </div>
  );
}

/** Whether the computer plays this one. A bot that has made way for somebody still plays until the round is over. */
function isBot(room: Room | null, { slot, alive }: HudPlayer) {
  const seat = room?.seats.find(({ id }) => id === room.lineup[slot]);
  return seat ? seat.bot !== null : alive;
}

/** What the take key would pick up, and what it would put down for it, above the player who stands there. A big
 *  screen shows it for everybody, as far as this computer knows it. */
function Offers({ players, tile, party }: { players: HudPlayer[]; tile: number; party: boolean }) {
  const devices = useDevices();
  const mine = players.filter((p) => p.mine);
  return players
    .filter((p) => (p.mine || party) && !p.soldier)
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
      className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-center gap-x-[1.7em] overflow-hidden bg-gray-950 leading-none whitespace-nowrap"
      style={{ height: tile, fontSize: Math.max(6, tile * 0.28) }}
    >
      {pad ? (
        <>
          {hint('move', padStick(player, pad, 'walk'))}
          {hint('aim', padStick(player, pad, 'aim'))}
          {hint('fire', padButton(player, pad, 'fire'))}
          {hud.players.some((p) => p.mine && hasSatchel(p)) && hint('Satchel', padButton(player, pad, 'second'))}
          {hint('weapons', `${padButton(player, pad, 'prevWeapon')} ${padButton(player, pad, 'nextWeapon')}`)}
          {hint('walk', padButton(player, pad, 'pace'))}
          {hint('buy menu', padButton(player, pad, 'buy'))}
        </>
      ) : (
        <>
          {hint('move', moveKeys(players[0]).join(' '))}
          {hint('aim', `${moveKeys(players[1]).join(' ')} or mouse`)}
          {hint('fire', `${keyName(players[0].action)} or click`)}
          {hasSatchel(hud.players.find((p) => p.mine)) && hint('Satchel', `${keyName(players[0].second)} or right click`)}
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
function Tools({ session, hud: { buyTime, players, plant }, inColumn = false }: { session: Session; hud: Hud; inColumn?: boolean }) {
  const { muted, controls } = useStore(settings);
  const { canTalk } = app;
  const host = session instanceof HostSession;
  const isPlaying = players.some((p) => p.mine);
  const isTimeToBuy = plant ? players.some((p) => p.mine && canShop(p)) : buyTime > 0 && Number.isFinite(buyTime);
  const tool = (glyph: GlyphName, label: string, key: string, onClick: () => void, isBright = false) => (
    <Button
      key={label}
      aria-label={label}
      title={isTouch || !key ? label : `${label} (${keyName(key)})`}
      look={isBright ? 'main' : 'stone'}
      className="grid h-[3.2em] flex-1 place-items-center !border-[.3em] !p-0 !text-[1.2em]"
      onClick={onClick}
    >
      <Glyph name={glyph} className="h-[1.4em]" />
    </Button>
  );
  const tools = (
    <div className={`flex shrink-0 gap-[.4em] self-center text-[1em] ${canTalk && !inColumn ? 'w-[13.6em]' : 'w-[10.8em]'}`}>
      {canTalk && !inColumn && <MicButton />}
      {isPlaying && tool('cart', 'Buy menu', controls.buy, () => app.openBuyMenu(), isTimeToBuy)}
      {tool(muted ? 'soundOff' : 'soundOn', muted ? 'Sound on' : 'Sound off', controls.mute, () => settings.update({ muted: !muted }))}
      {canFullscreen && tool('screen', 'Full screen', '', toggleFullscreen)}
      {tool(host ? 'pause' : 'menu', host ? 'Pause' : 'Menu', controls.pause, () => app.pause(true))}
    </div>
  );
  if (!canTalk || !inColumn) return tools;
  return (
    <div className="grid justify-items-center gap-[.4em]">
      <MicButton hasText />
      {tools}
    </div>
  );
}

/** The microphone of this computer. It lights up while the others hear it. */
function MicButton({ hasText = false }: { hasText?: boolean }) {
  const { mic, isTalking } = useStore(voice.state);
  const key = isTouch ? '' : keyName(useStore(settings).controls.talk);
  const isOn = mic === 'on';
  const text = { off: key ? `Hold ${key}` : 'Talk', asking: 'Asking', on: 'Mic on', refused: 'No mic', missing: 'No mic', gone: 'No mic' }[mic];
  return (
    <Button
      role="switch"
      aria-checked={isOn}
      aria-label="Microphone"
      title={isOn ? 'Switch the microphone off' : `Switch the microphone on${key ? `, or hold ${key} while you talk` : ''}`}
      data-talking={isTalking || undefined}
      look={isTalking ? 'go' : 'stone'}
      className={`flex h-[3.2em] items-center justify-center gap-[.7em] !border-[.3em] !p-0 !text-[1.2em] ${hasText ? 'w-[9em]' : 'flex-1'} ${isOn ? '' : 'text-gray-300'}`}
      onClick={() => app.switchMic()}
    >
      <Glyph name={isOn ? 'mic' : 'micOff'} className="h-[1.4em] shrink-0" />
      {hasText && <span className="text-[.83em] leading-none">{text}</span>}
    </Button>
  );
}

/** Who can be heard right now, in a corner. Outside Bomb plant that is on the bottom wall, where it covers nobody. */
function Talkers({ hud, tile }: { hud: Hud; tile: number }) {
  const { talking, isTalking } = useStore(voice.state);
  const { room, me } = useStore(app.state);
  if (!room) return null;
  const people = [...(isTalking ? [me] : []), ...talking].flatMap((computer) => {
    const seat = room.seats.find((other) => other.computer === computer);
    if (!seat) return [];
    const player = hud.players.find((p) => room.lineup[p.slot] === seat.id);
    return [{ computer, name: computer === me ? 'You' : seat.name, color: player?.color ?? '#d1d5db' }];
  });
  if (people.length === 0) return null;
  return (
    <ul
      aria-label="Talking"
      className={`pointer-events-none absolute flex leading-none whitespace-nowrap ${
        hud.plant ? 'bottom-[.6em] left-[.6em] flex-col items-start gap-[.35em]' : 'bottom-0 left-0 max-w-full gap-[.4em] overflow-hidden'
      }`}
      style={{ fontSize: Math.max(8, tile * 0.26), height: hud.plant ? undefined : tile }}
    >
      {people.map(({ computer, name, color }) => (
        <li key={computer} className={`flex items-center gap-[.7em] bg-gray-950/85 px-[.8em] ${hud.plant ? 'py-[.5em]' : 'h-full'}`} style={{ color }}>
          <Glyph name={computer === me ? 'mic' : 'soundOn'} className="size-[1.4em] shrink-0 text-green-400" />
          {name}
        </li>
      ))}
    </ul>
  );
}

/** Everybody who plays on another computer. In bomb plant mode the other side does not show what it has. */
function Rivals({ players, look }: { players: HudPlayer[]; look: 'row' | 'column' | 'cards' | 'names' }) {
  const { session, room, me } = useStore(app.state);
  const row = look === 'row';
  /** Everybody at one computer has one voice, and the first of them has the button for it. */
  const computerOf = ({ slot }: HudPlayer) => {
    if (!room || !app.canTalk) return null;
    const seat = room.seats.find(({ id }) => id === room.lineup[slot]);
    if (!seat || seat.computer === me || seat.bot !== null) return null;
    return room.seats.find((other) => other.computer === seat.computer) === seat ? seat.computer : null;
  };
  const mine = session?.isPlant ? session.hud().players.filter((p) => p.mine) : [];
  const isSecret = (p: HudPlayer) => mine.length > 0 && mine.every((q) => q.team !== p.team);
  return (
    <ul className={row ? 'flex min-w-0 flex-1 gap-[.5em]' : 'grid gap-[.3em]'}>
      {players.map((p) => ({ p, computer: computerOf(p) })).map(({ p, computer }) => (
        <li
          key={p.slot}
          className={`flex min-w-0 items-center gap-[.5em] ${p.alive ? '' : 'opacity-45 grayscale'} ${
            look === 'names' ? 'h-[1.6em]' : 'bg-gray-800 px-[.5em]'
          } ${row ? '@container h-[2.8em] max-w-[17em] flex-1 justify-center' : look === 'cards' ? 'h-[4em]' : look === 'column' ? 'h-[2.4em]' : ''}`}
          style={look === 'names' ? { color: p.color } : { boxShadow: row ? `inset 0 -.3em 0 ${p.color}` : `inset .3em 0 0 ${p.color}`, paddingLeft: row ? undefined : '.8em' }}
          title={!p.alive ? `${p.name}: eliminated` : isSecret(p) ? p.name : `${p.name}: ${nameOf(p, p.weapon)}`}
        >
          {look !== 'names' && <Face color={p.color} className={`${look === 'cards' ? 'size-[2.4em]' : 'size-[1.8em]'} shrink-0`} />}
          <span className={`grid min-w-0 flex-1 gap-[.5em] leading-[1.2] ${row ? '@max-[72px]:hidden' : ''}`}>
            <span className={`truncate text-[.9em] ${p.alive ? '' : 'line-through'}`}>{p.name}</span>
            {look === 'cards' && p.alive && !isSecret(p) && <span className="truncate text-[.7em] text-gray-400">{nameOf(p, p.weapon)}</span>}
          </span>
          {row && p.alive && !isSecret(p) && <Icon name={ICONS[p.weapon]} className="hidden size-[1.8em] shrink-0 lg:block" />}
          {computer !== null && <VoiceButton computer={computer} name={p.name} className={`grid h-full shrink-0 place-items-center px-[.2em] ${row ? '@max-[40px]:hidden' : ''}`} />}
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
      style={big ? { gridTemplateColumns: `repeat(${Math.ceil((p.loadout.length + (p.soldier ? 0 : 1)) / rows)}, minmax(0, 1fr))` } : undefined}
    >
      {p.loadout.map((weapon, place) =>
        weapon === null
          ? emptyCell(place)
          : cell(ICONS[weapon], <Icon name={ICONS[weapon]} className={`${icon} shrink-0`} />, p.ammo[weapon], nameOf(p, weapon), place, blocksToGo(p, weapon)),
      )}
      {!p.soldier && cell('flame', <Icon name="flame" className={`${icon} shrink-0`} />, p.flame, 'Blast size')}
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
          <span className={look === 'column' && inHand(p).length > 10 ? 'text-[.72em]' : ''}>{p.alive ? inHand(p) : p.back === null ? 'Eliminated' : `Back in ${p.back}`}</span>
        </span>
        {p.soldier && <SoldierLine player={p} soldier={p.soldier} />}
        {onBuy && (
          <button
            type="button"
            aria-label={`Buy menu of ${p.name}`}
            title={p.soldier ? 'Buy' : 'Change the loadout'}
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

/** Bomb plant mode: health, money, and what else they carry. */
function SoldierLine({ player: { loadout, ammo, slot }, soldier: { health, money, kit } }: { player: HudPlayer; soldier: NonNullable<HudPlayer['soldier']> }) {
  const { session } = useStore(app.state);
  const others = [...GRENADES, ...GEAR].filter((kind) => ammo[kind] > 0 && !loadout.includes(kind));
  const hasIt = session?.hud().plant?.carrier === slot;
  return (
    <span className="flex flex-wrap items-center gap-x-[.9em] gap-y-[.3em]">
      <span className="text-green-400" aria-label="Money">
        {dollars(money)}
      </span>
      <span className={health > 60 ? 'text-gray-100' : health > 30 ? 'text-yellow-300' : 'text-red-400'} aria-label="Health">
        {`+${Math.max(0, health)}`}
      </span>
      {(kit || hasIt || others.length > 0) && (
        <span className="flex gap-[.3em]">
          {hasIt && <C4Picture className="size-[1.6em]" />}
          {kit && <Icon name="kit" className="size-[1.6em]" />}
          {others.map((kind) => (
            <Icon key={kind} name={ICONS[kind]} className="size-[1.6em]" />
          ))}
        </span>
      )}
    </span>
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
          {k.fate !== undefined ? (
            <FateNews name={name(k.victim)} kind={k.fate} isPlant={false} />
          ) : k.cause === 'left' ? (
            <>{name(k.victim)} left</>
          ) : k.by === k.victim || k.by < 0 ? (
            <>{name(k.victim)} blew up</>
          ) : (
            <>
              {name(k.by)}
              <Icon name={iconOf(k.cause)} className="size-[1.6em]" />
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
          <div className="grid w-64 gap-3 short:w-[420px] short:grid-cols-2">
            {room?.random ? (
              <>
                <Button look="go" big className="short:col-span-2" data-main onClick={() => app.play()}>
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
                <Button look="go" big className="short:col-span-2" data-main onClick={() => app.play()}>
                  Play again
                </Button>
                <Button look="brick" onClick={() => app.playRandom()}>
                  Random map
                </Button>
              </>
            )}
            <Button className="short:even:col-span-2" onClick={() => app.backToLobby()}>
              Lobby
            </Button>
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
            <Button onClick={() => app.go('help')}>How to play</Button>
            <Button onClick={() => app.backToLobby()}>Lobby</Button>
          </div>
        ) : (
          <div className="grid w-64 gap-3">
            <p className="mb-2 text-xs text-gray-300">{room?.host} paused the game</p>
            <Button onClick={() => app.go('settings')}>Settings</Button>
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
        <div className="grid w-64 gap-3">
          <Button look="go" big data-main data-back onClick={() => app.pause(false)}>
            Keep playing
          </Button>
          <Button onClick={() => app.go('settings')}>Settings</Button>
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
  const people = hud.players.filter((p) => !isBot(room, p));
  const isGone = (p: HudPlayer) => !p.alive && p.back === null;
  if (hud.winner === null && started && people.length > 0 && people.length < hud.players.length && people.every(isGone)) {
    // Nobody has to wait until the bots are done with each other.
    return (
      <div data-layer className="absolute inset-x-0 bottom-[9%] flex justify-center">
        <div className="flex items-center gap-4 border-4 border-gray-700 bg-gray-950/90 py-2.5 pr-2.5 pl-5 text-xs text-gray-200">
          Only bots are left.
          {host ? (
            <Button look="go" data-main onClick={() => app.play()}>
              New round
            </Button>
          ) : (
            <span className="pr-2.5 text-gray-400">{`${room?.host} can start a new round.`}</span>
          )}
        </div>
      </div>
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
          {!started && hud.hill && <span className="mt-[.6em] block text-[.5em] text-gray-200">{`Be on the hill for ${hud.hill.goal} seconds before the others`}</span>}
        </p>
      </div>
    );
  }
  return null;
}

function FinalScore({ hud, host }: { hud: Hud; host: boolean }) {
  const { hill } = hud;
  const score = useScore(hud).sort((a, b) => b.wins - a.wins || (hill ? hill.held[b.id] - hill.held[a.id] : 0));
  if (score.length < 2) return null;
  return (
    <div className="grid justify-items-center gap-4">
      <table className="text-left text-xs">
        {hill ? (
          <thead className="text-[10px] text-gray-400">
            <tr>
              <td />
              <th scope="col" className="pb-3 text-right font-normal">On the hill</th>
              <th scope="col" className="pb-3 pl-6 text-right font-normal">Rounds won</th>
            </tr>
          </thead>
        ) : (
          <caption className="pb-3 text-[10px] text-gray-400">Rounds won</caption>
        )}
        <tbody>
          {score.map((s) => (
            <tr key={s.id}>
              <td className="py-1 pr-4 whitespace-nowrap sm:pr-8" style={{ color: s.color }}>
                {`${s.name}${hud.teams ? ' team' : ''}`}
              </td>
              {hill && <td className="py-1 text-right text-white">{clock(Math.floor(hill.held[s.id]))}</td>}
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

