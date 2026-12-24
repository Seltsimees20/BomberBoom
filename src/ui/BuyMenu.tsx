// The buy menu: all weapons in five columns, and the six slots to put them in. Everything works with
// clicks, and quickly with number keys: the column, the weapon, and if need be the slot.

import { useEffect, useState, type DragEvent } from 'react';
import { app } from '../app/app';
import { settings } from '../app/settings';
import { useStore } from '../app/store';
import { DEFAULT_LOADOUT, INFINITE, LOADOUT_SIZE, MAX_LOCAL, PLAYER_COLORS, WEAPONS } from '../game/constants';
import { MODES } from '../game/modes';
import { ABOUT, SHOP, putIn, toLoadout, toSlots, type Slots } from '../game/shop';
import { keyName } from '../input/keyboard';
import type { Session } from '../play/session';
import { ICONS } from '../render/sprites';
import { startsOf } from './Players';
import { isTouch } from './TouchPad';
import { Button, Face, Icon, Unlimited } from './parts';
import { useWindowScale } from './screen';

export function BuyMenu() {
  const { buying } = useStore(app.state);
  const scale = useWindowScale();
  if (buying === null) return null;
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Buy menu"
      className="fixed inset-0 z-40 overflow-y-auto bg-black/80"
      onPointerDown={(e) => e.target === e.currentTarget && app.closeBuyMenu()}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="pointer-events-none grid min-h-full place-items-center p-3">
        <div className="pointer-events-auto w-full max-w-[980px]" style={{ transform: isTouch ? undefined : `scale(${scale})` }}>
          <Shop key={buying} player={buying} />
        </div>
      </div>
    </div>
  );
}

/** The number of seconds left, and whether what we chose is what we have in this round. */
function useRound(session: Session | null, player: number, loadout: number[]) {
  const read = () => {
    if (!session) return null;
    const { buyTime, winner, players } = session.hud();
    const mine = players.filter((p) => p.mine)[player];
    if (!mine || winner !== null) return null;
    return { buyTime, isUsed: mine.loadout.join() === loadout.join() };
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
  const { loadouts, controls } = useStore(settings);
  const { room, me, session } = useStore(app.state);
  const [slots, setSlots] = useState<Slots>(() => toSlots(loadouts[player]));
  /** A weapon that waits for one of six full slots, and a column picked with its number key. */
  const [waiting, setWaiting] = useState<number | null>(null);
  const [column, setColumn] = useState<number | null>(null);
  const [seen, setSeen] = useState<number | null>(null);
  const [dragging, setDragging] = useState<{ weapon: number; from: number | null } | null>(null);
  const round = useRound(session, player, toLoadout(slots));
  const count = toLoadout(slots).length;
  const { start } = room?.rules ?? MODES[0].rules;

  const seats = room?.seats.filter((seat) => seat.computer === me) ?? [];
  const people = seats.length > 0 ? seats.map((seat) => ({ name: seat.name, color: startsOf(room!)[room!.seats.indexOf(seat)].color })) : null;
  const tabs = people ?? Array.from({ length: isTouch ? 1 : MAX_LOCAL }, (_, i) => ({ name: `Player ${i + 1}`, color: PLAYER_COLORS[i] }));

  const save = (next: Slots) => {
    setSlots(next);
    setWaiting(null);
    settings.update({ loadouts: loadouts.map((old, i) => (i === player ? toLoadout(next) : old)) });
  };
  /** Takes a weapon, or puts it back. With all slots full it has to wait until one is chosen. */
  const pick = (weapon: number) => {
    app.click();
    setSeen(weapon);
    const at = slots.indexOf(weapon);
    const free = slots.indexOf(null);
    if (at >= 0) {
      if (count > 1) save(putIn(slots, at, null));
    } else if (free >= 0) save(putIn(slots, free, weapon));
    else setWaiting(waiting === weapon ? null : weapon);
  };
  const pickSlot = (place: number) => {
    app.click();
    if (waiting !== null) save(putIn(slots, place, waiting));
    else if (slots[place] !== null && count > 1) save(putIn(slots, place, null));
  };
  const drop = (e: DragEvent, place: number) => {
    e.preventDefault();
    if (!dragging) return;
    const { weapon, from } = dragging;
    const old = slots[place];
    const at = from ?? slots.indexOf(weapon);
    save(putIn(at >= 0 ? putIn(slots, at, old) : slots, place, weapon));
    setDragging(null);
  };
  const drag = (weapon: number, from: number | null) => ({
    draggable: !isTouch,
    onDragStart: (e: DragEvent) => {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', WEAPONS[weapon].name);
      setDragging({ weapon, from });
      setSeen(weapon);
    },
    onDragEnd: () => setDragging(null),
  });

  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      const digit = Number(/^(?:Digit|Numpad)([1-9])$/.exec(e.code)?.[1] ?? 0);
      if (!digit || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      if (waiting !== null) {
        if (digit <= LOADOUT_SIZE) pickSlot(digit - 1);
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

  const about = waiting ?? seen;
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
          <span className={`text-[10px] ${round.buyTime > 0 ? 'text-green-400' : 'text-orange-300'}`} role="timer">
            {round.buyTime > 0 ? (Number.isFinite(round.buyTime) ? `Buy time: ${round.buyTime} s` : '') : round.isUsed ? 'Buy time is over' : 'Buy time is over. This counts from the next round.'}
          </span>
        )}
        <span className="ml-auto flex gap-2">
          <Button className="short:!py-1" onClick={() => save(toSlots(DEFAULT_LOADOUT))}>
            Reset
          </Button>
          <Button look="go" className="short:!py-1" onClick={() => app.closeBuyMenu()}>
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
                const place = slots.indexOf(weapon);
                const amount = start[weapon];
                return (
                  <button
                    key={weapon}
                    type="button"
                    aria-pressed={place >= 0}
                    aria-label={`${WEAPONS[weapon].name}${place >= 0 ? `, in slot ${place + 1}` : ''}`}
                    onPointerEnter={() => setSeen(weapon)}
                    onFocus={() => setSeen(weapon)}
                    onClick={() => pick(weapon)}
                    {...drag(weapon, null)}
                    className={`relative grid h-[88px] justify-items-center gap-1.5 border-4 pt-2.5 pb-2 text-[10px] leading-3 @max-[850px]:text-[8px] @max-[850px]:tracking-tighter short:h-14 short:gap-0.5 short:pt-1.5 short:pb-1 short:text-[8px] short:leading-2 ${
                      waiting === weapon
                        ? 'border-yellow-300 bg-yellow-400/30 text-white'
                        : place >= 0
                          ? 'border-yellow-600 bg-yellow-500/15 text-yellow-100 hover:bg-yellow-500/25'
                          : 'border-gray-700 bg-gray-800 text-gray-200 hover:border-gray-500'
                    }`}
                  >
                    {column === c && <span className="absolute top-1.5 left-2 text-yellow-400">{i + 1}</span>}
                    {place >= 0 && column !== c && <span className="absolute top-1.5 left-2 text-yellow-400">{place + 1}</span>}
                    <span className="absolute top-1.5 right-2 text-gray-400">{amount >= INFINITE ? <Unlimited /> : amount}</span>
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
          {waiting !== null ? (
            <span className="text-yellow-200">{`All ${LOADOUT_SIZE} slots are full. Click the slot where ${WEAPONS[waiting].name} should go.`}</span>
          ) : about !== null ? (
            <span>
              <span className="text-yellow-200">{`${WEAPONS[about].name}: `}</span>
              {ABOUT[WEAPONS[about].id]}
            </span>
          ) : (
            `Click a weapon to take it or to put it back. You can carry ${LOADOUT_SIZE}.${isTouch ? '' : ' Number keys work too: first the column, then the weapon.'}`
          )}
        </p>

        <ol aria-label="Your loadout" className="grid grid-cols-6 gap-1.5">
          {slots.map((weapon, place) => (
            <li key={place} onDragOver={(e) => dragging && e.preventDefault()} onDrop={(e) => drop(e, place)}>
              <button
                type="button"
                aria-label={weapon === null ? `Slot ${place + 1}, empty` : `Slot ${place + 1}: ${WEAPONS[weapon].name}`}
                onPointerEnter={() => weapon !== null && setSeen(weapon)}
                onClick={() => pickSlot(place)}
                {...(weapon !== null && drag(weapon, place))}
                className={`relative grid h-[68px] w-full place-items-center border-4 text-[10px] @max-[850px]:text-[8px] short:h-11 ${
                  waiting !== null
                    ? 'animate-pulse border-yellow-300 bg-yellow-400/20 hover:bg-yellow-400/40'
                    : weapon === null
                      ? 'border-dashed border-gray-600 text-gray-500'
                      : 'border-yellow-600 bg-gray-800 hover:bg-gray-700'
                }`}
              >
                <span className="absolute top-1.5 left-2 text-gray-400">{player === 0 && !isTouch ? keyName(controls.weapons[place]) : place + 1}</span>
                {weapon === null ? 'Empty' : <Icon name={ICONS[weapon]} className="size-10 max-w-full short:size-7" />}
              </button>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
