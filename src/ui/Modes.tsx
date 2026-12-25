import { useEffect, useRef, useState, type ReactNode } from 'react';
import { app } from '../app/app';
import { settings } from '../app/settings';
import { useStore } from '../app/store';
import { INFINITE, ITEM_FLAME, WEAPONS, isFoundOnly, needsOwnScreen } from '../game/constants';
import { MAX_START, MODES, minStart, type Rules } from '../game/modes';
import type { Room } from '../play/messages';
import { ICONS } from '../render/sprites';
import { Button, Icon, Panel, Unlimited } from './parts';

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

export function DropChance({ rules, host }: { rules: Rules; host: boolean }) {
  return (
    <label className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
      <span className="min-w-[210px] flex-1">
        <span className="block text-xs text-yellow-300">Drop chance</span>
        <span className="block text-[10px] leading-4 text-gray-400">How often a broken block drops something.</span>
      </span>
      <span className="flex min-w-[210px] flex-1 items-center gap-3">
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
      </span>
    </label>
  );
}

/** Changes the mode that is picked in the lobby. */
export function Modes() {
  const { room } = useStore(app.state);
  const { modes } = useStore(settings);
  if (!room) return null;
  const { rules, mode } = room;
  const set = (item: number, amount: number) => app.changeRules({ ...rules, start: rules.start.map((old, i) => (i === item ? amount : old)) });
  return (
    <main className="grid w-full grid-cols-[minmax(0,1fr)] content-start gap-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl text-yellow-300">Modes</h1>
        <Button look="main" data-main data-back onClick={() => app.go('lobby')}>
          Done
        </Button>
      </div>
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
          {rules.start.map(
            (amount, item) =>
              !isFoundOnly(item) && (
                <li key={`${mode} ${item}`} className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1.5 bg-gray-800 px-3 py-1.5">
                  <span className="flex min-w-[170px] flex-1 items-center gap-3 text-[10px] leading-4 text-white">
                    <Icon name={iconOf(item)} className="size-7 shrink-0" />
                    {nameOf(item)}
                    {needsOwnScreen(item) && <span className="text-gray-400">(online)</span>}
                  </span>
                  <Amount name={nameOf(item)} item={item} value={amount} onChange={(n) => set(item, n)} />
                </li>
              ),
          )}
        </ul>
        <div className="mt-4 border-t-4 border-gray-800 pt-4">
          <DropChance rules={rules} host />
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
