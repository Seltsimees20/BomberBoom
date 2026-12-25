import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { app } from '../app/app';
import { settings } from '../app/settings';
import { useStore } from '../app/store';
import { INFINITE, ITEM_FLAME, SPEEDS, WEAPONS, blocksBefore, needsOwnScreen } from '../game/constants';
import { isDropped } from '../game/engine';
import { MAX_START, MAX_WEIGHT, MODES, minStart, type Rules } from '../game/modes';
import { slotsOf } from '../game/shop';
import type { Room } from '../play/messages';
import { ICONS } from '../render/sprites';
import { Button, Icon, NumberField, Panel, Speed, Unlimited } from './parts';
import { isTouch } from './TouchPad';
import { useWindowScale } from './screen';

const nameOf = (item: number) => WEAPONS[item]?.name ?? 'Blast size';
const iconOf = (item: number) => (item === ITEM_FLAME ? 'flame' : ICONS[item]);

export function ModePicker({ room, host }: { room: Room; host: boolean }) {
  return (
    <div role="radiogroup" aria-label="Mode" className="grid grid-cols-[repeat(auto-fit,minmax(88px,1fr))] gap-1.5">
      {MODES.map(({ name }, mode) => (
        <button
          key={name}
          type="button"
          role="radio"
          aria-checked={mode === room.mode}
          disabled={!host}
          className={`tile-edge px-1 py-2 text-[10px] ${
            mode === room.mode ? 'border-yellow-600 bg-yellow-500 text-gray-950' : 'border-gray-800 bg-gray-700 text-white enabled:hover:bg-gray-600 disabled:opacity-45'
          }`}
          onClick={() => {
            app.click();
            app.pickMode(mode);
          }}
        >
          {name}
        </button>
      ))}
    </div>
  );
}

/** What everybody starts with, in one line. What there is none of is left out. */
export const StartLine = ({ rules }: { rules: Rules }) => (
  <ul aria-label="You start with" className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-[10px] text-white">
    {rules.start.map(
      (amount, item) =>
        amount > 0 && (
          <li key={item} title={nameOf(item)} className="flex items-center gap-1">
            <Icon name={iconOf(item)} className="size-5" />
            <span className="sr-only">{nameOf(item)}</span>
            {amount >= INFINITE ? <Unlimited /> : amount}
          </li>
        ),
    )}
  </ul>
);

export function DropChance({ room, host }: { room: Room; host: boolean }) {
  const { rules } = room;
  const [isOpen, setOpen] = useState(false);
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
      <div className="min-w-[210px] flex-1">
        <h3 className="text-xs text-yellow-300">Drop chance</h3>
        <p className="text-[10px] leading-4 text-gray-400">How often a broken block drops something.</p>
      </div>
      <div className="grid min-w-[210px] flex-1 gap-2">
        <label className="flex items-center gap-3">
          <input
            type="range"
            min="0"
            max="100"
            step="5"
            value={rules.drops}
            disabled={!host}
            aria-label="Drop chance"
            aria-valuetext={`${rules.drops} percent`}
            className="min-w-0 flex-1"
            onChange={(e) => app.changeRules({ ...rules, drops: Number(e.target.value) })}
            onPointerUp={() => app.click()}
          />
          <span className="w-10 shrink-0 text-right text-xs text-white">{`${rules.drops}%`}</span>
        </label>
        <Button className="!px-2 !py-1 !text-[10px]" onClick={() => setOpen(true)}>
          Advanced drop chances
        </Button>
      </div>
      {isOpen && createPortal(<DropTable room={room} host={host} onClose={() => setOpen(false)} />, document.body)}
    </div>
  );
}

/** What it is that a block drops: a number for every item, and what that means in percent. */
function DropTable({ room, host, onClose }: { room: Room; host: boolean; onClose: () => void }) {
  const scale = useWindowScale();
  const { rules, mode, party, seats } = room;
  const { weights, start, drops } = rules;
  const usual = MODES[mode].rules.weights;
  const isOnline = seats.some((seat) => seat.computer !== 0);
  const shares = weights.map((weight, item) => (isDropped({ rules, slots: slotsOf(room), ownScreens: isOnline && !party }, item) ? weight : 0));
  const sum = shares.reduce((a, b) => a + b, 0);
  const isEndless = WEAPONS.some((_, weapon) => weights[weapon] > 0 && start[weapon] >= INFINITE);
  const noteOf = (item: number) =>
    needsOwnScreen(item) ? 'online' : blocksBefore(item) > 0 ? `after ${blocksBefore(item)} blocks` : item === ITEM_FLAME && start[item] >= INFINITE ? 'no end anyway' : '';
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Advanced drop chances"
      data-layer
      className="fixed inset-0 z-40 overflow-y-auto bg-black/80"
      onPointerDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="pointer-events-none grid min-h-full place-items-center p-3">
        <div className="pointer-events-auto w-full max-w-[820px] border-4 border-gray-700 bg-gray-900 p-3 sm:p-4" style={{ transform: isTouch ? undefined : `scale(${scale})` }}>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base text-yellow-300">Drop chances</h2>
            <span className="flex gap-2">
              {host && (
                <Button disabled={weights.join() === usual.join()} onClick={() => app.changeRules({ ...rules, weights: usual })}>
                  Reset to default
                </Button>
              )}
              <Button look="go" data-main data-back onClick={onClose}>
                Done
              </Button>
            </span>
          </div>
          <p className="mb-3 text-[10px] leading-5 text-gray-300">
            {`${drops} % of the blocks drop something. This is what it is then: the higher the number, the more often. With 1 for the bomb and 2 for the gun, the gun comes twice as often. You can also just type percent.`}
            {isEndless && ' A weapon that never runs out only drops for somebody who does not have it.'}
          </p>
          <ul className="grid grid-cols-[minmax(0,1fr)] gap-x-6 gap-y-1.5 sm:grid-flow-col sm:grid-cols-2 sm:grid-rows-7">
            {weights.map((weight, item) => (
              <li key={item} className="flex items-center gap-3 bg-gray-800 px-2.5 py-1 text-[10px] text-white">
                <Icon name={iconOf(item)} className="size-6 shrink-0" />
                <span className="min-w-0 flex-1 truncate">
                  {nameOf(item)}
                  {noteOf(item) && <span className="block text-[8px] leading-3 text-gray-400">{noteOf(item)}</span>}
                </span>
                <NumberField
                  label={`Number for ${nameOf(item)}`}
                  value={weight}
                  min={0}
                  max={MAX_WEIGHT}
                  disabled={!host}
                  className="w-16"
                  onChange={(value) => app.changeRules({ ...rules, weights: weights.with(item, value) })}
                />
                <span className={`w-14 shrink-0 text-right ${shares[item] > 0 ? 'text-yellow-200' : 'text-gray-500'}`} aria-label={`Chance of ${nameOf(item)}`}>
                  {`${(sum > 0 ? (shares[item] / sum) * 100 : 0).toFixed(1)}%`}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}

/** How fast everybody is, and with the walk button. */
function Speeds({ rules }: { rules: Rules }) {
  const { mode } = useStore(app.state).room!;
  const usual = MODES[mode].rules;
  return (
    <div className="grid gap-x-10 gap-y-4 sm:grid-cols-2">
      <Speed label="Player speed" value={rules.speed} usual={usual.speed} {...SPEEDS} onChange={(speed) => app.changeRules({ ...rules, speed })}>
        1 is the usual speed, and 2 is twice as fast.
      </Speed>
      <Speed label="Speed with the walk button" value={rules.pace} usual={usual.pace} {...SPEEDS} onChange={(pace) => app.changeRules({ ...rules, pace })}>
        While you hold it: 0.6 is 60 % of the player speed, and 2 is 200 %.
      </Speed>
    </div>
  );
}

/** Changes the mode that is picked in the lobby. */
export function Modes() {
  const { room, session } = useStore(app.state);
  const { modes } = useStore(settings);
  if (!room) return null;
  const { rules, mode } = room;
  const set = (item: number, amount: number) => app.changeRules({ ...rules, start: rules.start.map((old, i) => (i === item ? amount : old)) });
  return (
    <main className="grid w-full grid-cols-[minmax(0,1fr)] content-start gap-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl text-yellow-300">Modes</h1>
        <Button look="main" data-main data-back onClick={() => app.goBack()}>
          Done
        </Button>
      </div>
      {session && (
        <p className="text-[10px] leading-5 text-yellow-200">
          The speeds and what blocks drop count at once. Everything else counts from the next round.
        </p>
      )}
      <ModePicker room={room} host />
      <Panel
        title={MODES[mode].name}
        side={
          <Button disabled={!modes[mode]} onClick={() => app.changeRules(null)}>
            Reset
          </Button>
        }
      >
        <h2 className="mb-3 text-[10px] text-gray-300">Everybody starts with</h2>
        <ul className="grid grid-cols-[minmax(0,1fr)] gap-x-10 gap-y-2 sm:grid-flow-col sm:grid-cols-2 sm:grid-rows-7">
          {rules.start.map((amount, item) => (
            <li key={`${mode} ${item}`} className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1.5 bg-gray-800 px-3 py-1.5">
              <span className="flex min-w-[170px] flex-1 items-center gap-3 text-[10px] leading-4 text-white">
                <Icon name={iconOf(item)} className="size-7 shrink-0" />
                {nameOf(item)}
                {needsOwnScreen(item) && <span className="text-gray-400">(online)</span>}
              </span>
              <Amount name={nameOf(item)} item={item} value={amount} onChange={(n) => set(item, n)} />
            </li>
          ))}
        </ul>
        <div className="mt-4 border-t-4 border-gray-800 pt-4">
          <Speeds rules={rules} />
        </div>
        <div className="mt-4 border-t-4 border-gray-800 pt-4">
          <DropChance room={room} host />
        </div>
      </Panel>
    </main>
  );
}

type AmountProps = { name: string; item: number; value: number; onChange(value: number): void };

/** Minus, a number to type in, plus, and a switch for "never runs out". */
function Amount({ name, item, value, onChange }: AmountProps) {
  const [typed, setTyped] = useState<string | null>(null);
  const unlimited = value >= INFINITE;
  const low = minStart(item);
  const change = (to: number) => {
    setTyped(null);
    onChange(Math.max(low, Math.min(MAX_START, to)));
  };
  return (
    <span className="flex shrink-0 items-center gap-1" role="group" aria-label={name}>
      <Step label={`Less: ${name}`} disabled={value <= low} onStep={() => change(unlimited ? MAX_START : value - 1)}>
        -
      </Step>
      {unlimited ? (
        <span className="grid h-8 w-11 place-items-center border-2 border-gray-700 bg-gray-950 text-xs text-white">
          <Unlimited />
        </span>
      ) : (
        <input
          type="text"
          inputMode="numeric"
          aria-label={name}
          value={typed ?? value}
          className="h-8 w-11 border-2 border-gray-700 bg-gray-950 text-center text-xs text-white"
          onFocus={(e) => e.target.select()}
          onChange={(e) => {
            const digits = e.target.value.replace(/\D/g, '').slice(0, 2);
            change(Number(digits));
            setTyped(digits);
          }}
          onBlur={() => setTyped(null)}
        />
      )}
      <Step label={`More: ${name}`} disabled={unlimited || value >= MAX_START} onStep={() => change(value + 1)}>
        +
      </Step>
      <button
        type="button"
        role="switch"
        aria-checked={unlimited}
        aria-label={`Never runs out: ${name}`}
        title="Never runs out"
        className={`grid size-8 place-items-center text-[10px] ${unlimited ? 'bg-yellow-500 text-gray-950' : 'bg-gray-700 text-white hover:bg-gray-600'}`}
        onClick={() => {
          app.click();
          if (unlimited) change(MODES[0].rules.start[item]);
          else onChange(INFINITE);
        }}
      >
        <Unlimited />
      </button>
    </span>
  );
}

type StepProps = { label: string; disabled: boolean; onStep(): void; children: ReactNode };

/** A button that goes on and on for as long as it is held down. */
function Step({ label, disabled, onStep, children }: StepProps) {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const latest = useRef({ disabled, onStep });
  latest.current = { disabled, onStep };
  const stop = () => clearTimeout(timer.current);
  useEffect(() => stop, []);
  const repeat = (wait: number) => {
    timer.current = setTimeout(() => {
      if (latest.current.disabled) return;
      latest.current.onStep();
      repeat(70);
    }, wait);
  };
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      className="grid size-8 touch-none place-items-center bg-gray-700 text-xs text-white hover:bg-gray-600 disabled:opacity-30"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        app.click();
        onStep();
        stop();
        repeat(400);
      }}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onContextMenu={(e) => e.preventDefault()}
      // The pointer has been dealt with above. This is for Enter and Space.
      onClick={(e) => e.detail === 0 && onStep()}
    >
      {children}
    </button>
  );
}
