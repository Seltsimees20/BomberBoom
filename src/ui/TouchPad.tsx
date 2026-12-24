// Buttons for phones and tablets: a pad to walk with, one to look and aim with, and in between
// fire and switching weapons.

import { useRef, type PointerEvent, type ReactNode } from 'react';
import { app } from '../app/app';
import type { PlayerKeys } from '../input/keyboard';
import { Glyph } from './Glyph';
import { Icon } from './parts';

export { isTouch } from '../input/touch';

type Way = 'up' | 'down' | 'left' | 'right';

/** Fire, and the previous and next weapon. `flat` puts them side by side, to save height. Whoever
 *  carries C4 also gets a button to set it off. */
export function FireButtons({ flat, c4 }: { flat?: boolean; c4: boolean }) {
  const change = flat ? (c4 ? 'h-[38px] w-8' : 'h-20 w-8') : 'size-9';
  const previous = (
    <Press key="previous" action="prevWeapon" label="Previous weapon" className={change}>
      {'<'}
    </Press>
  );
  const next = (
    <Press key="next" action="nextWeapon" label="Next weapon" className={change}>
      {'>'}
    </Press>
  );
  const fire = (
    <Press
      key="fire"
      action="action"
      label="Fire"
      className={`w-20 max-w-[21vw] !border-red-900 !bg-red-700 text-xs ${c4 && !flat ? 'h-14' : 'h-20'}`}
    >
      Fire
    </Press>
  );
  const second = c4 && (
    <Press key="second" action="second" label="Set off C4" className={`grid place-items-center ${flat ? 'h-20 w-8' : 'h-9 w-20 max-w-[21vw]'}`}>
      <Icon name="c4" className="size-6" />
    </Press>
  );
  return flat ? (
    <div className="flex shrink-0 gap-1">
      {c4 ? (
        <div className="grid gap-1">
          {previous}
          {next}
        </div>
      ) : (
        previous
      )}
      {fire}
      {second || next}
    </div>
  ) : (
    <div className={`grid shrink-0 justify-items-center ${c4 ? 'gap-1' : 'gap-2'}`}>
      <div className="flex w-full justify-between">
        {previous}
        {next}
      </div>
      {fire}
      {second}
    </div>
  );
}

export const WalkPad = () => <Pad label="Walk" set={0} />;

/** Turns you on the spot, looks aside while you walk, and steers the crosshair. */
export const LookPad = () => (
  <Pad label="Look and aim" set={1}>
    <Glyph name="aim" className="absolute inset-[39%] text-yellow-400" />
  </Pad>
);

/** One big pad: the direction follows your thumb, so you can turn without lifting it. */
function Pad({ label, set, children }: { label: string; set: number; children?: ReactNode }) {
  const held = useRef<Way | null>(null);
  const hold = (way: Way | null) => {
    if (way === held.current) return;
    if (held.current) app.touch(held.current, false, set);
    if (way) app.touch(way, true, set);
    held.current = way;
  };
  const follow = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - box.left - box.width / 2;
    const y = e.clientY - box.top - box.height / 2;
    if (Math.hypot(x, y) < box.width * 0.1) return;
    hold(Math.abs(x) > Math.abs(y) ? (x > 0 ? 'right' : 'left') : y > 0 ? 'down' : 'up');
  };
  return (
    <div
      role="group"
      aria-label={label}
      className="relative size-[min(9rem,36vw,42dvh)] shrink-0 touch-none"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        follow(e);
      }}
      onPointerMove={(e) => e.buttons > 0 && follow(e)}
      onPointerUp={() => hold(null)}
      onPointerCancel={() => hold(null)}
    >
      <div className="absolute inset-y-0 left-1/3 w-1/3 border-4 border-gray-600 bg-gray-800/90" />
      <div className="absolute inset-x-0 top-1/3 h-1/3 border-4 border-gray-600 bg-gray-800/90" />
      <div className="absolute inset-[36%] bg-gray-800" />
      {children}
    </div>
  );
}

function Press({ action, label, className, children }: { action: keyof PlayerKeys; label: string; className: string; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      className={`tile-edge touch-none border-gray-600 bg-gray-800/90 text-white ${className}`}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        app.touch(action, true);
      }}
      onPointerUp={() => app.touch(action, false)}
      onPointerCancel={() => app.touch(action, false)}
    >
      {children}
    </button>
  );
}
