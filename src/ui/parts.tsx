import { useState, type ButtonHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from 'react';
import { app } from '../app/app';
import { settings } from '../app/settings';
import { useStore } from '../app/store';
import { MAX_LOCAL, fateOn } from '../game/constants';
import { FIELDS, playerSvg, dataUrl, fatePicture, spriteUrl, type SpriteName } from '../render/sprites';
import type { Dir } from '../game/types';
import { Glyph } from './Glyph';

const LOOKS = {
  go: 'bg-green-600 border-green-800 enabled:hover:bg-green-500',
  main: 'bg-yellow-500 border-yellow-600 text-gray-950 enabled:hover:bg-yellow-400',
  brick: 'bg-yellow-700 border-yellow-800 enabled:hover:bg-yellow-600',
  stone: 'bg-gray-700 border-gray-800 enabled:hover:bg-gray-600',
  leave: 'bg-red-700 border-red-900 enabled:hover:bg-red-600',
};

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { look?: keyof typeof LOOKS; big?: boolean };

export function Button({ look = 'stone', big, className = '', onClick, ...rest }: ButtonProps) {
  return (
    <button
      type="button"
      className={`tile-edge disabled:cursor-not-allowed disabled:opacity-45 ${big ? 'px-6 py-4 text-base' : 'px-4 py-2.5 text-xs'} ${LOOKS[look]} ${className}`}
      onClick={(e) => {
        app.click();
        onClick?.(e);
      }}
      {...rest}
    />
  );
}

/** One field of the wheel. */
export const FatePicture = ({ kind, isPlant, className }: { kind: number; isPlant: boolean; className: string }) => (
  <span className={`grid shrink-0 place-items-center ${className}`} style={{ background: FIELDS[kind] }}>
    <Icon name={fatePicture(kind, isPlant)} className="size-[84%]" />
  </span>
);

/** A line for everybody: what the wheel has brought somebody with an auto clicker. */
export const FateNews = ({ name, kind, isPlant }: { name: ReactNode; kind: number; isPlant: boolean }) => (
  <>
    {name}
    <span className="text-gray-300">auto clicker</span>
    <FatePicture kind={kind} isPlant={isPlant} className="size-[1.8em]" />
    <span className="text-yellow-300">{fateOn(kind, isPlant).name}</span>
  </>
);

/** Something that is on or off, with a word of explanation. */
export function Switch({ label, on, disabled, onChange, children, className = '' }: SwitchProps) {
  return (
    <div className={className}>
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-xs text-yellow-300">{label}</h3>
        <Button
          className="shrink-0 !px-3 !py-1.5"
          role="switch"
          aria-checked={on}
          aria-label={label}
          disabled={disabled}
          look={on ? 'go' : 'stone'}
          onClick={() => onChange(!on)}
        >
          {on ? 'On' : 'Off'}
        </Button>
      </div>
      <p className="mt-1.5 text-[10px] leading-4 text-gray-400">{children}</p>
    </div>
  );
}

/** Something with a size. `text` is how it reads next to the name, for example "50 %". */
export function Slider({ label, text, value, min, max, step, onChange, onDone, children }: SliderProps) {
  return (
    <div className="grid gap-2 text-[10px] text-gray-300">
      <label className="grid gap-2">
        <span className="flex justify-between">
          {label}
          <span className="text-white">{text}</span>
        </span>
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          aria-valuetext={text}
          onChange={(e) => onChange(Number(e.target.value))}
          onPointerUp={onDone}
        />
      </label>
      {children && <p className="leading-4 text-gray-400">{children}</p>}
    </div>
  );
}

interface SliderProps {
  label: string;
  text: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
  onDone?: () => void;
  children?: ReactNode;
}

interface SpeedProps {
  label: string;
  value: number;
  /** What the reset button goes back to. */
  usual: number;
  min: number;
  max: number;
  step?: number;
  disabled?: boolean;
  onChange: (value: number) => void;
  children?: ReactNode;
}

interface NumberProps {
  label: string;
  value: number;
  min: number;
  max: number;
  disabled?: boolean;
  className?: string;
  onChange: (value: number) => void;
}

/** A field for any number, with up to two decimals. It counts while it is being typed, and what is too much
 *  or too little becomes as much or as little as there can be. */
export function NumberField({ label, value, min, max, disabled, className = '', onChange }: NumberProps) {
  const [typed, setTyped] = useState<string | null>(null);
  const read = (text: string) => (/\d/.test(text) ? Math.round(Number(text.replace(',', '.')) * 100) / 100 : NaN);
  return (
    <input
      type="text"
      inputMode="decimal"
      aria-label={label}
      title={`Any number from ${min} to ${max}`}
      value={typed ?? value}
      disabled={disabled}
      className={`h-8 shrink-0 border-2 border-gray-600 bg-gray-950 text-center text-xs text-white disabled:opacity-60 ${className}`}
      onFocus={(e) => e.target.select()}
      onChange={(e) => {
        const text = e.target.value.replace(/[^\d.,]/g, '').slice(0, 6);
        setTyped(text);
        const number = read(text);
        if (number >= min && number <= max) onChange(number);
      }}
      onBlur={() => {
        const number = read(typed ?? '');
        if (!Number.isNaN(number)) onChange(Math.max(min, Math.min(max, number)));
        setTyped(null);
      }}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
    />
  );
}

/** A slider, mostly for something that is so many times as fast, with a field for the exact number, and a button
 *  back to how it comes. */
export function Speed({ label, value, usual, min, max, step = 0.05, disabled, onChange, children }: SpeedProps) {
  return (
    <div role="group" aria-label={label} className="grid content-start gap-2 text-[10px] text-gray-300">
      <h3 className="text-xs text-yellow-300">{label}</h3>
      <div className="flex items-center gap-2.5">
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          disabled={disabled}
          aria-label={label}
          className="min-w-0 flex-1"
          onChange={(e) => onChange(Number(e.target.value))}
          onPointerUp={() => app.click()}
        />
        <NumberField label={`${label}, exact number`} value={value} min={min} max={max} disabled={disabled} className="w-14" onChange={onChange} />
        <Button className="shrink-0 !px-2.5 !py-1.5 !text-[10px]" aria-label={`Reset ${label}`} disabled={disabled || value === usual} onClick={() => onChange(usual)}>
          Reset
        </Button>
      </div>
      {children && <p className="leading-4 text-gray-400">{children}</p>}
    </div>
  );
}

/** P1 to P4: whose settings these are, of the players at this computer. */
export function PlayerTabs({ label, player, onChange }: { label: string; player: number; onChange: (player: number) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="grid grid-cols-4 gap-1.5">
      {Array.from({ length: MAX_LOCAL }, (_, i) => (
        <button
          key={i}
          type="button"
          role="radio"
          aria-checked={i === player}
          aria-label={`Player ${i + 1}`}
          className={`tile-edge py-1.5 text-[10px] ${i === player ? 'border-yellow-600 bg-yellow-500 text-gray-950' : 'border-gray-800 bg-gray-700 text-white hover:bg-gray-600'}`}
          onClick={() => {
            app.click();
            onChange(i);
          }}
        >
          {`P${i + 1}`}
        </button>
      ))}
    </div>
  );
}

/** A drop-down list. */
export const Select = ({ className = '', ...rest }: SelectHTMLAttributes<HTMLSelectElement>) => (
  <span className={`relative ${className}`}>
    <select className="w-full appearance-none truncate border-4 border-gray-600 bg-gray-950 py-1.5 pr-9 pl-3 text-[10px] text-white" {...rest} />
    <Glyph name="down" className="pointer-events-none absolute top-1/2 right-3 size-3 -translate-y-1/2 text-gray-300" />
  </span>
);

interface SwitchProps {
  label: string;
  on: boolean;
  disabled?: boolean;
  onChange: (on: boolean) => void;
  children: ReactNode;
  className?: string;
}

export function Panel({ title, side, children, className = '' }: { title?: string; side?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`border-4 border-gray-700 bg-gray-900 p-4 ${className}`}>
      {title && (
        <div className="mb-4 flex items-baseline justify-between gap-4">
          <h2 className="text-base text-yellow-300">{title}</h2>
          {side}
        </div>
      )}
      {children}
    </section>
  );
}

/** The names of keys, each of them as a key. */
export const Keys = ({ names }: { names: string[] }) => (
  <>
    {names.map((name, i) => (
      <kbd key={i} className="mr-1 inline-block bg-gray-700 px-1.5 py-0.5 text-white">
        {name}
      </kbd>
    ))}
  </>
);

export const Icon = ({ name, className = '' }: { name: SpriteName; className?: string }) => (
  <img src={spriteUrl(name)} alt="" draggable={false} className={className} />
);

export const Face = ({ color, dir = 2, className = '' }: { color: string; dir?: Dir; className?: string }) => (
  <img src={dataUrl(playerSvg(color, dir, 0))} alt="" draggable={false} className={className} />
);

/** The font has no infinity sign, so this one is drawn in the same 8 x 8 pixels. */
export const Unlimited = ({ className = '' }: { className?: string }) => (
  <svg viewBox="0 0 15 7" className={`inline-block h-[0.75em] ${className}`} role="img" aria-label="unlimited" shapeRendering="crispEdges">
    <path
      fill="currentColor"
      d="M2 0h3v1h1v1h1v1h1V2h1V1h1V0h3v1h1v1h1v3h-1v1h-1v1h-3V6H9V5H8V4H7v1H6v1H5v1H2V6H1V5H0V2h1V1h1zM3 2H2v3h3V4h1V3H5V2zm7 0v1H9v1h1v1h3V2z"
    />
  </svg>
);

export function SoundButton({ className = '' }: { className?: string }) {
  const { muted } = useStore(settings);
  return (
    <button
      type="button"
      className={`tile-edge px-3 py-2 text-xs ${muted ? LOOKS.stone : LOOKS.brick} ${className}`}
      onClick={() => {
        settings.update({ muted: !muted });
        app.click();
      }}
      aria-pressed={!muted}
    >
      Sound: {muted ? 'off' : 'on'}
    </button>
  );
}
