import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { app } from '../app/app';
import { settings } from '../app/settings';
import { useStore } from '../app/store';
import { playerSvg, dataUrl, spriteUrl, type SpriteName } from '../render/sprites';
import type { Dir } from '../game/types';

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
