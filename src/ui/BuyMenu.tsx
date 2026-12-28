// The buy menu: all weapons in five columns, and the slots of the loadout below them. Two weapons that
// are clicked one after the other trade places. That also goes with number keys: the column, the
// weapon, and then the slot. The first slot is only for the bomb.
//
// In bomb plant mode everything has its price instead, in columns like in CS2: a click buys at once, or two number
// keys, that of the column and that of the weapon. What somebody has only just bought they can also give back.

import { useEffect, useRef, useState, type CSSProperties, type DragEvent } from 'react';
import { app } from '../app/app';
import { settings } from '../app/settings';
import { useStore } from '../app/store';
import { DEFAULT_ORDER, INFINITE, MAX_LOCAL, PLAYER_COLORS, TPS, WEAPON, WEAPONS, needsOwnScreen } from '../game/constants';
import { loadoutFor } from '../game/engine';
import { MODES } from '../game/modes';
import { COLUMNS, KIT, MAIN_SLOT, MARKET_TICKS, MOST, WARES, armName, isGun, isPack, slotOf, type Refusal, type Ware } from '../game/plant';
import { ABOUT, SHOP, slotsOf, trade } from '../game/shop';
import { keyName } from '../input/keyboard';
import { HostSession } from '../play/host';
import type { HudPlayer, Session } from '../play/session';
import { ICONS } from '../render/sprites';
import { Glyph } from './Glyph';
import { dollars, pictureOf } from './Plant';
import { startsOf } from './Players';
import { isTouch } from './TouchPad';
import { padButton, useDevices } from './devices';
import { Button, Face, Icon, Unlimited } from './parts';
import { useIsSmall, useWindowScale } from './screen';

/** What each player at this computer starts with, in this room or else in one of their own. */
export function useLoadouts() {
  const { orders, limited, slots } = useStore(settings);
  const { room, session } = useStore(app.state);
  const ownScreens = session instanceof HostSession ? session.world.ownScreens : !room || (room.host !== '' && !room.party);
  return { ownScreens, loadouts: orders.map((order) => loadoutFor(order, { slots: slotsOf(room ?? { limited, slots }), ownScreens })) };
}

export function BuyMenu() {
  const { buying, session } = useStore(app.state);
  const scale = useWindowScale();
  if (buying === null) return null;
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Buy menu"
      data-layer
      className="fixed inset-0 z-40 overflow-y-auto bg-black/80"
      onPointerDown={(e) => e.target === e.currentTarget && app.closeBuyMenu()}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="pointer-events-none grid min-h-full place-items-center p-3">
        <div className={`pointer-events-auto w-full ${session?.isPlant ? 'max-w-[1180px]' : 'max-w-[980px]'}`} style={{ transform: isTouch ? undefined : `scale(${scale})` }}>
          {session?.isPlant ? <Market key={buying} session={session} player={buying} /> : <Shop key={buying} player={buying} />}
        </div>
      </div>
    </div>
  );
}

/** Online, the host only answers a moment after a change. */
const PATIENCE = 700;

/** The number of seconds left, and whether what we chose counts in this round. */
function useRound(session: Session | null, player: number, loadout: number[]) {
  const refused = useRef<number | null>(null);
  const read = () => {
    if (!session) return null;
    const { buyTime, winner, players } = session.hud();
    const mine = players.filter((p) => p.mine)[player];
    if (!mine || winner !== null) return null;
    refused.current = mine.chosen.join() === loadout.join() ? null : (refused.current ?? performance.now());
    return { buyTime, isNow: refused.current === null || (buyTime > 0 && performance.now() - refused.current < PATIENCE) };
  };
  const [round, setRound] = useState(read);
  const text = JSON.stringify(round);
  useEffect(() => {
    const timer = setInterval(() => {
      const next = read();
      if (JSON.stringify(next) !== text) setRound(next);
    }, 100);
    return () => clearInterval(timer);
  });
  return round;
}

function Shop({ player }: { player: number }) {
  const { orders, controls } = useStore(settings);
  const { room, me, session } = useStore(app.state);
  const { loadouts, ownScreens } = useLoadouts();
  const order = orders[player];
  const loadout = loadouts[player];
  const isLimited = !room || room.limited;
  /** The first of two weapons that are to trade places, and a column picked with its number key. */
  const [chosen, setChosen] = useState<number | null>(null);
  const [column, setColumn] = useState<number | null>(null);
  const [seen, setSeen] = useState<number | null>(null);
  const [dragging, setDragging] = useState<number | null>(null);
  const round = useRound(session, player, loadout);
  const { start } = room?.rules ?? MODES[0].rules;
  const isIn = (weapon: number) => loadout.includes(weapon);
  const isOnlyBombs = loadout.length === 1;
  /** Cannot be moved: the bomb, and whatever does not work here. */
  const isFixed = (weapon: number) => isOnlyBombs || weapon === WEAPON.bomb || (!ownScreens && needsOwnScreen(weapon));

  const seats = room?.seats.filter((seat) => seat.computer === me) ?? [];
  const people = seats.length > 0 ? seats.map((seat) => ({ name: seat.name, color: startsOf(room!)[room!.seats.indexOf(seat)].color })) : null;
  const tabs = people ?? Array.from({ length: isTouch ? 1 : MAX_LOCAL }, (_, i) => ({ name: `Player ${i + 1}`, color: PLAYER_COLORS[i] }));

  const save = (next: number[]) => {
    setChosen(null);
    settings.update({ orders: orders.map((old, i) => (i === player ? next : old)) });
  };
  const pick = (weapon: number) => {
    app.click();
    setSeen(weapon);
    if (isFixed(weapon)) return;
    if (chosen === weapon) setChosen(null);
    else if (chosen !== null && (isIn(chosen) || isIn(weapon))) save(trade(order, chosen, weapon));
    else setChosen(weapon);
  };
  const drag = (weapon: number) => ({
    draggable: !isTouch && !isFixed(weapon),
    onDragStart: (e: DragEvent) => {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', WEAPONS[weapon].name);
      setDragging(weapon);
      setSeen(weapon);
    },
    onDragEnd: () => setDragging(null),
  });

  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      const key = /^(?:Digit|Numpad)([0-9])$/.exec(e.code)?.[1];
      if (!key || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const digit = Number(key) || 10;
      if (chosen !== null && !isIn(chosen)) {
        if (loadout[digit - 1] !== undefined) pick(loadout[digit - 1]);
      } else if (column === null) {
        if (SHOP[digit - 1]) setColumn(digit - 1);
      } else {
        const weapon = SHOP[column].weapons[digit - 1];
        setColumn(null);
        if (weapon !== undefined) pick(weapon);
      }
    };
    addEventListener('keydown', press);
    return () => removeEventListener('keydown', press);
  });

  // On a phone, more than seven slots take two rows.
  const rows = (perRow: number) => `repeat(${Math.ceil(loadout.length / Math.ceil(loadout.length / perRow))}, minmax(0, 1fr))`;
  return (
    <div className="@container border-4 border-gray-700 bg-gray-900 p-2.5 sm:p-4 short:p-2">
      <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 sm:gap-x-5 short:mb-1.5">
        <h2 className="text-base text-yellow-300">Buy menu</h2>
        {tabs.length > 1 && (
          <div role="radiogroup" aria-label="Whose loadout" className="flex flex-wrap gap-1.5">
            {tabs.map(({ name, color }, i) => (
              <button
                key={i}
                type="button"
                role="radio"
                aria-checked={i === player}
                className={`flex items-center gap-2 border-2 py-1 pr-3 pl-1.5 text-[10px] ${i === player ? 'border-yellow-400 bg-gray-700 text-white' : 'border-gray-700 bg-gray-800 text-gray-300 hover:bg-gray-700'}`}
                onClick={() => {
                  app.click();
                  app.openBuyMenu(i);
                }}
              >
                <Face color={color} className="size-5" />
                {name}
              </button>
            ))}
          </div>
        )}
        {round && (
          <span className={`text-[10px] ${round.buyTime > 0 && round.isNow ? 'text-green-400' : 'text-orange-300'}`} role="timer">
            {round.buyTime === 0
              ? `Buy time is over${round.isNow ? '' : '. This counts from the next round.'}`
              : !round.isNow
                ? 'What you have used has to stay. This counts from the next round.'
                : Number.isFinite(round.buyTime) && `Buy time: ${round.buyTime} s`}
          </span>
        )}
        <span className="ml-auto flex gap-2">
          <Button className="short:!py-1" onClick={() => save(DEFAULT_ORDER)}>
            Reset
          </Button>
          <Button look="go" className="short:!py-1" data-main data-back onClick={() => app.closeBuyMenu()}>
            Done
          </Button>
        </span>
      </div>

      <div className="grid gap-2.5 @2xl:grid-cols-5 short:gap-1.5">
        {SHOP.map(({ name, weapons }, c) => (
          <section key={name} aria-label={name} className={`p-1.5 short:p-1 ${column === c ? 'bg-yellow-400/20' : 'bg-gray-950/60'}`}>
            <h3 className={`mb-1.5 px-1 text-[10px] short:mb-1 short:leading-3 ${column === c ? 'text-yellow-200' : 'text-gray-400'}`}>
              {!isTouch && <span className="mr-2 text-yellow-400">{c + 1}</span>}
              {name}
            </h3>
            <div className="grid grid-cols-3 gap-1.5 @2xl:grid-cols-1 short:gap-1">
              {weapons.map((weapon, i) => {
                const place = loadout.indexOf(weapon);
                const amount = start[weapon];
                return (
                  <button
                    key={weapon}
                    type="button"
                    data-first={c === 0 && i === 0 ? '' : undefined}
                    aria-pressed={place >= 0}
                    aria-label={`${WEAPONS[weapon].name}${place >= 0 ? `, in slot ${place + 1}` : ''}`}
                    onPointerEnter={() => setSeen(weapon)}
                    onFocus={() => setSeen(weapon)}
                    onClick={() => pick(weapon)}
                    {...drag(weapon)}
                    className={`relative grid h-[88px] justify-items-center gap-1.5 border-4 pt-2.5 pb-2 text-[10px] leading-3 @max-[850px]:text-[8px] @max-[850px]:tracking-tighter short:h-14 short:gap-0.5 short:pt-1.5 short:pb-1 short:text-[8px] short:leading-2 ${
                      chosen === weapon
                        ? 'border-yellow-300 bg-yellow-400/40 text-white'
                        : place >= 0
                          ? 'border-yellow-600 bg-yellow-500/15 text-yellow-100 hover:bg-yellow-500/25'
                          : isFixed(weapon)
                            ? 'border-gray-700 bg-gray-800 text-gray-200 opacity-40'
                            : 'border-gray-700 bg-gray-800 text-gray-200 hover:border-gray-500'
                    }`}
                  >
                    {column === c && <span className="absolute top-1.5 left-2 text-yellow-400">{i + 1}</span>}
                    {place >= 0 && column !== c && <span className="absolute top-1.5 left-2 text-yellow-400">{place + 1}</span>}
                    <span className="absolute top-1.5 right-2 text-gray-400">
                      {amount >= INFINITE ? <Unlimited /> : amount}
                    </span>
                    <Icon name={ICONS[weapon]} className="size-11 @max-2xl:size-9 short:size-7" />
                    <span className="self-end text-center">{WEAPONS[weapon].name.replace('fication', 'fi\u00adcation')}</span>
                  </button>
                );
              })}
            </div>
          </section>
        ))}
      </div>

      {/* Stays in view on a phone, where the rest has to be scrolled. */}
      <div className="sticky bottom-0 bg-gray-900 pb-1">
        <p className="my-3 grid min-h-8 content-center text-[10px] leading-4 text-gray-300 short:my-1 short:min-h-6 short:text-[8px] short:leading-3" role="status">
          {chosen !== null ? (
            <span className="text-yellow-200">
              {seen === WEAPON.bomb
                ? `Slot 1 is only for the bomb. Choose another one for ${WEAPONS[chosen].name}.`
                : isIn(chosen)
                  ? `Click the weapon that should trade places with ${WEAPONS[chosen].name}.`
                  : `Click the slot where ${WEAPONS[chosen].name} should go.`}
            </span>
          ) : seen !== null ? (
            <span>
              <span className="text-yellow-200">{`${WEAPONS[seen].name}: `}</span>
              {ABOUT[WEAPONS[seen].id]}
              {start[seen] === 0 && ' In this mode you have to find it first.'}
            </span>
          ) : isOnlyBombs ? (
            'There is only one slot in this game, so everybody just has bombs.'
          ) : (
            `${isLimited ? `You carry ${loadout.length} weapons.` : 'Everybody carries every weapon in this game.'} Click two weapons to swap them.${isTouch ? '' : ' Number keys work too: first the column, then the weapon.'}`
          )}
        </p>

        <ol
          aria-label="Your loadout"
          className="grid grid-cols-(--few) gap-1.5 @2xl:grid-cols-(--many)"
          style={{ '--few': rows(7), '--many': rows(WEAPONS.length) } as CSSProperties}
        >
          {loadout.map((weapon, place) => (
            <li
              key={place}
              onDragOver={(e) => dragging !== null && !isFixed(weapon) && e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (dragging !== null && !isFixed(weapon)) save(trade(order, dragging, weapon));
                setDragging(null);
              }}
            >
              <button
                type="button"
                aria-label={`Slot ${place + 1}: ${WEAPONS[weapon].name}`}
                aria-pressed={chosen === weapon}
                onPointerEnter={() => setSeen(weapon)}
                onClick={() => pick(weapon)}
                {...drag(weapon)}
                className={`relative grid h-[68px] w-full place-items-center border-4 text-[10px] @max-[850px]:text-[8px] short:h-11 ${
                  chosen === weapon
                    ? 'border-yellow-300 bg-yellow-400/40'
                    : isFixed(weapon)
                      ? `cursor-default border-gray-600 bg-gray-950 ${chosen !== null ? 'opacity-40' : ''}`
                      : chosen !== null && !isIn(chosen)
                        ? 'animate-pulse border-yellow-300 bg-yellow-400/20 hover:bg-yellow-400/40'
                        : 'border-yellow-600 bg-gray-800 hover:bg-gray-700'
                }`}
              >
                <span className="absolute top-1.5 left-2 text-gray-400">
                  {player > 0 || isTouch ? place + 1 : controls.weapons[place] && keyName(controls.weapons[place])}
                </span>
                <Icon name={ICONS[weapon]} className="size-10 max-w-full short:size-7" />
                {isFixed(weapon) && <Glyph name="lock" className="absolute top-1.5 right-1.5 size-3 text-gray-400" />}
              </button>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

// --- Bomb plant mode ------------------------------------------------------------------

/** Whatever only the other side can buy is not shown at all. */
type Reason = Exclude<Refusal, 'side'>;

const WHY_NOT: Record<Reason, string> = {
  screen: 'Only when everybody has a screen of their own.',
  full: 'You have as much of it as you can carry.',
  time: 'Buy time is over.',
  place: 'You can only buy where you start.',
  money: 'You do not have enough money.',
};

const has = ({ ammo, soldier }: HudPlayer, item: number) => (item === KIT ? Number(soldier?.kit ?? false) : (ammo[item] ?? 0));

function useBuyers(session: Session) {
  const read = () => {
    const { players, countdown, winner } = session.hud();
    return { mine: players.filter((p) => p.mine), countdown: Math.ceil(countdown), isOver: winner !== null };
  };
  const [state, setState] = useState(read);
  useEffect(() => {
    let shown = '';
    const timer = setInterval(() => {
      const next = read();
      const text = JSON.stringify(next);
      if (text === shown) return;
      shown = text;
      setState(structuredClone(next));
    }, 60);
    return () => clearInterval(timer);
  }, [session]);
  return state;
}

function Market({ session, player }: { session: Session; player: number }) {
  const { mine, countdown } = useBuyers(session);
  const [seen, setSeen] = useState<Ware | null>(null);
  const [refused, setRefused] = useState<Reason | null>(null);
  /** The column that was picked with its number key. */
  const [picked, setPicked] = useState<number | null>(null);
  const isSmall = useIsSmall();
  const p = mine[player];
  const { pad } = useDevices()[player] ?? {};
  const undo = pad && padButton(player, pad, 'take');
  const whyNot = (ware: Ware) => p?.wares[WARES.indexOf(ware)] ?? null;
  const canReturn = (ware: Ware) => p?.refunds[WARES.indexOf(ware)] ?? false;
  const columns = COLUMNS.map(({ name, wares }, i) => ({ key: i + 1, name, wares: wares.filter((ware) => whyNot(ware) !== 'side') }));

  // What counts is how things are at this very moment. What is on the screen can be a blink older.
  const now = (ware: Ware) => {
    const { wares, refunds } = session.hud().players.filter((q) => q.mine)[player];
    const i = WARES.indexOf(ware);
    return { why: wares[i], canReturn: refunds[i] };
  };
  const buy = (ware: Ware) => {
    setPicked(null);
    if (!p) return;
    const { why } = now(ware);
    if (why === 'side') return;
    setSeen(ware);
    setRefused(why);
    if (!why) app.trade('buy', player, ware.item);
  };
  const giveBack = (ware: Ware) => {
    if (!now(ware).canReturn) return;
    app.click();
    setSeen(ware);
    setRefused(null);
    app.trade('refund', player, ware.item);
  };
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.code === 'Backspace') return setPicked(null);
      const key = Number(/^(?:Digit|Numpad)([1-9])$/.exec(e.code)?.[1]);
      if (!key || e.repeat) return;
      if (picked !== null) {
        const ware = columns[picked - 1].wares[key - 1];
        return ware ? buy(ware) : setPicked(null);
      }
      const column = columns[key - 1];
      if (column?.wares.length === 1) buy(column.wares[0]);
      else setPicked(column?.key ?? null);
    };
    addEventListener('keydown', press);
    return () => removeEventListener('keydown', press);
  });
  const closed = p?.wares.find((why) => why === 'time' || why === 'place');
  const wasOpen = useRef(false);
  useEffect(() => {
    // It closes by itself when buy time ends, and for somebody who is out: it should not hide the game.
    if (closed && wasOpen.current) app.closeBuyMenu();
    wasOpen.current = !closed;
  }, [closed]);
  if (!p) return null;

  return (
    <div className="@container border-4 border-gray-700 bg-gray-900 p-2.5 sm:p-4 short:p-2">
      <div className="mb-3 flex flex-wrap items-center gap-x-5 gap-y-2 short:mb-1">
        <h2 className="text-base text-yellow-300">Buy</h2>
        {mine.length > 1 && (
          <div role="radiogroup" aria-label="Who buys" className="flex flex-wrap gap-1.5">
            {mine.map(({ name, color }, i) => (
              <button
                key={i}
                type="button"
                role="radio"
                aria-checked={i === player}
                className={`flex items-center gap-2 border-2 py-1 pr-3 pl-1.5 text-[10px] ${i === player ? 'border-yellow-400 bg-gray-700 text-white' : 'border-gray-700 bg-gray-800 text-gray-300 hover:bg-gray-700'}`}
                onClick={() => {
                  app.click();
                  app.openBuyMenu(i);
                }}
              >
                <Face color={color} className="size-5" />
                {name}
              </button>
            ))}
          </div>
        )}
        <span aria-label="Money" className="text-lg text-green-400">
          {dollars(p.soldier?.money ?? 0)}
        </span>
        <span role="timer" className={`order-1 basis-full text-[10px] @2xl:order-none @2xl:basis-auto ${closed ? 'text-orange-300' : 'text-gray-300'}`}>
          {closed ? WHY_NOT[closed] : countdown > 0 ? `The round starts in ${countdown}` : `Until ${MARKET_TICKS / TPS} seconds after the start`}
        </span>
        <Button look="go" className="ml-auto short:!py-1" data-main data-back onClick={() => app.closeBuyMenu()}>
          Done
        </Button>
      </div>

      <div className={`grid ${isSmall ? 'grid-cols-2 gap-1.5 @2xl:grid-cols-5 @2xl:gap-1' : 'grid-cols-5 gap-2.5'}`}>
        {columns.map(({ key, name, wares }) => {
          const isPicked = key === picked;
          return (
            <section
              key={key}
              aria-label={name}
              className={`min-w-0 ${isSmall ? 'p-1 last:col-span-2 @2xl:last:col-span-1' : 'p-2'} ${isPicked ? 'bg-yellow-500/15' : 'bg-gray-950/60'}`}
            >
              <h3 className={`flex items-center gap-2 px-0.5 text-[10px] ${isSmall ? 'mb-1' : 'mb-2'} ${isPicked ? 'text-yellow-200' : 'text-gray-300'}`}>
                {!isTouch && <kbd className={`px-1.5 py-1 leading-none ${isPicked ? 'bg-yellow-400 text-gray-950' : 'bg-gray-700 text-white'}`}>{key}</kbd>}
                {name}
              </h3>
              <ul className={`grid ${isSmall ? `gap-1 ${key === columns.length ? 'grid-cols-2 @2xl:grid-cols-1' : ''}` : 'gap-1.5'}`}>
                {wares.map((ware, nth) => (
                  <Card
                    key={ware.item}
                    ware={ware}
                    nth={wares.length > 1 ? nth + 1 : null}
                    isFirst={key === 1 && nth === 0}
                    isPicked={isPicked}
                    isSmall={isSmall}
                    p={p}
                    why={whyNot(ware)}
                    undo={canReturn(ware) ? (undo ?? '') : null}
                    onSee={() => {
                      setSeen(ware);
                      setRefused(null);
                    }}
                    onBuy={() => {
                      app.click();
                      buy(ware);
                    }}
                    onGiveBack={() => giveBack(ware)}
                  />
                ))}
              </ul>
            </section>
          );
        })}
      </div>

      <p role="status" className="mt-3 grid min-h-8 content-center text-[10px] leading-4 text-gray-300 short:my-1 short:min-h-6 short:text-[8px]">
        {seen ? (
          <span>
            <span className="text-yellow-200">{`${armName(seen.item)}: `}</span>
            {refused && !canReturn(seen) ? (
              <span className="text-orange-300">{WHY_NOT[refused]}</span>
            ) : canReturn(seen) ? (
              `${undo ?? 'The red button'} gives it back for the full ${dollars(seen.price)}, as long as you have not used it.`
            ) : (
              seen.about
            )}
          </span>
        ) : (
          `The bomb and the first pistol are free. If you survive the round, you keep what you have.${isTouch ? '' : ' Keys: first the number of the column, then that of the weapon.'}`
        )}
      </p>
    </div>
  );
}

interface CardProps {
  ware: Ware;
  /** Its number key, or null if there is nothing else in that column. */
  nth: number | null;
  isFirst: boolean;
  isPicked: boolean;
  isSmall: boolean;
  p: HudPlayer;
  why: Refusal | null;
  /** Null if they cannot give it back, and otherwise the button of the controller for that, if they have one. */
  undo: string | null;
  onSee(): void;
  onBuy(): void;
  onGiveBack(): void;
}

/** One thing in a column. On a small screen there is only space for it in one line. */
function Card({ ware, nth, isFirst, isPicked, isSmall, p, why, undo, onSee, onBuy, onGiveBack }: CardProps) {
  const { item, price } = ware;
  const amount = has(p, item);
  const isOurs = isGun(item) ? p.loadout.includes(item) : amount > 0;
  const number = !isTouch && nth !== null && <span className={isPicked ? 'text-yellow-400' : 'text-gray-500'}>{nth}</span>;
  const count = isOurs && (isGun(item) || MOST[item] === 1 ? 'yours' : `${amount} of ${MOST[item]}`);
  const cost = <span className={`tracking-normal ${why === 'money' ? 'text-red-400' : 'text-green-400'}`}>{dollars(price)}</span>;
  const look =
    why === null
      ? 'border-gray-600 bg-gray-800 text-white hover:border-yellow-400'
      : why === 'full'
        ? 'border-yellow-600 bg-yellow-500/15 text-yellow-100'
        : 'border-gray-700 bg-gray-800 text-gray-300 opacity-45';
  return (
    <li className="relative min-w-0" onPointerEnter={onSee}>
      <button
        type="button"
        data-first={isFirst ? '' : undefined}
        aria-label={`${armName(item)}, ${dollars(price)}`}
        aria-disabled={why !== null}
        onFocus={onSee}
        onClick={onBuy}
        onContextMenu={onGiveBack}
        className={`relative w-full border-4 ${look} ${
          isSmall ? `flex h-11 items-center gap-1.5 pl-1 text-left text-[8px] leading-[10px] short:h-[42px] ${undo === null ? 'pr-1' : 'pr-8'}` : 'grid h-[86px] grid-rows-[1fr_auto] justify-items-center px-1 pt-1.5 pb-2 text-[10px] leading-3'
        }`}
      >
        {isSmall ? (
          <>
            <span className="grid w-9 shrink-0 place-items-center">
              <img src={pictureOf(item)} alt="" draggable={false} className={slotOf(item) === MAIN_SLOT ? 'w-9' : 'size-7'} />
            </span>
            <span className="grid min-w-0 flex-1 gap-0.5">
              <span className="tracking-tighter">
                {number} {armName(item).replace('Flashb', 'Flash\u00adb')}
              </span>
              {why === 'full' ? <span className="text-yellow-200">{count}</span> : cost}
            </span>
          </>
        ) : (
          <>
            <span className="absolute top-1.5 left-2">{number}</span>
            {count && <span className="absolute bottom-7 left-2 text-[8px] text-yellow-200">{count}</span>}
            {why !== 'full' && <span className="absolute top-1.5 right-2">{cost}</span>}
            <img src={pictureOf(item)} alt="" draggable={false} className="h-[50px] self-center" />
            <span>{armName(item)}</span>
          </>
        )}
      </button>
      {undo !== null && (
        <button
          type="button"
          data-extra
          aria-label={`Give back: ${armName(item)}`}
          title={`Give back, ${dollars(price)}`}
          className={`absolute right-1 flex items-center gap-1.5 border-2 border-red-900 bg-red-700 text-[9px] leading-none text-white hover:bg-red-600 ${isSmall ? 'top-1 bottom-1' : 'top-[26px]'} ${isTouch ? 'px-2 py-1.5' : 'px-1.5 py-1'}`}
          onClick={onGiveBack}
        >
          {amount > 1 && !isPack(item) && amount}
          {undo && <kbd className="bg-gray-950 px-1 py-0.5">{undo}</kbd>}
          <Glyph name="undo" className="size-3 short:size-2.5" />
        </button>
      )}
    </li>
  );
}
