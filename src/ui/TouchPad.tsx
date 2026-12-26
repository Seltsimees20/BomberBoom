// Buttons for phones and tablets: a pad to move with, one to look and aim with, and in between
// fire, switching weapons, setting off satchels and taking things.

import { useRef, type PointerEvent, type ReactNode } from 'react';
import { app } from '../app/app';
import { useStore } from '../app/store';
import { WEAPONS } from '../game/constants';
import { armName, type Job } from '../game/plant';
import type { PlayerKeys } from '../input/keyboard';
import { ICONS, SPRITES, dataUrl } from '../render/sprites';
import { Glyph } from './Glyph';
import { Icon } from './parts';

export { isTouch } from '../input/touch';

type Way = 'up' | 'down' | 'left' | 'right';

interface FireButtonsProps {
  /** Side by side, to save height. */
  flat?: boolean;
  /** There is a satchel to set off, or to put down first. */
  satchel: boolean;
  /** What lies here to be taken, if anything. Undefined: there never is, because everybody has everything. */
  offer?: number | null;
  /** Bomb plant mode: whether there is something to plant or to defuse here. */
  job?: Job | null;
}

/** Every button stays where it is, whether there is something to do for it or not: thumbs do not look. */
export function FireButtons({ flat, satchel, offer, job }: FireButtonsProps) {
  const small = flat ? 'h-[38px] w-8' : 'h-9 min-w-0 flex-1';
  const pairs = [
    <>
      <Press action="prevWeapon" label="Previous weapon" className={small}>
        {'<'}
      </Press>
      <Press action="nextWeapon" label="Next weapon" className={small}>
        {'>'}
      </Press>
    </>,
    <>
      <Press action="second" label="Set off satchels" className={`grid place-items-center ${small} ${satchel ? '' : 'opacity-40'}`}>
        <Icon name="satchel" className="size-6" />
      </Press>
      {offer !== undefined && (
        <Press
          action="take"
          label={job ? (job === 'plant' ? 'Plant' : 'Defuse') : offer === null ? 'Take' : `Take ${job === undefined ? WEAPONS[offer].name : armName(offer)}`}
          className={`grid place-items-center ${small} ${offer === null && !job ? 'opacity-40' : '!border-yellow-600 !bg-yellow-500'}`}
        >
          {job ? <img src={dataUrl(SPRITES.c4)} alt="" className="size-6" /> : offer === null ? <Glyph name="take" className="size-4" /> : <Icon name={ICONS[offer]} className="size-6" />}
        </Press>
      )}
    </>,
  ].map((pair, i) => (
    <div key={i} className={`flex gap-1 ${flat ? 'flex-col' : 'w-full'}`}>
      {pair}
    </div>
  ));
  return (
    <div className={`flex shrink-0 gap-1 ${flat ? '' : 'w-20 max-w-[21vw] flex-col'}`}>
      {pairs[0]}
      <Press action="action" label="Fire" className={`!border-red-900 !bg-red-700 text-xs ${flat ? 'h-20 w-20' : 'h-16'}`}>
        Fire
      </Press>
      {pairs[1]}
    </div>
  );
}

/** In its corner is the walk button. It stays on until the next tap, because that thumb is busy. */
export function WalkPad({ isFree }: { isFree: boolean }) {
  const { pacing } = useStore(app.state);
  return (
    <Pad label="Move" set={0} isFree={isFree}>
      <button
        type="button"
        role="switch"
        aria-checked={pacing}
        aria-label="Walk"
        className={`absolute top-0 left-0 grid size-[29%] place-items-center border-4 ${
          pacing ? 'border-yellow-600 bg-yellow-500 text-gray-950' : 'border-gray-600 bg-gray-800/90 text-gray-200'
        }`}
        onPointerDown={(e) => {
          e.stopPropagation(); // or the pad would take it for a direction
          app.togglePace();
        }}
      >
        <Glyph name="walk" className="size-[80%]" />
      </button>
    </Pad>
  );
}

/** Turns you on the spot, looks aside while you move, and steers the crosshair. In bomb plant mode it also fires
 *  when it is pushed all the way. */
export const LookPad = ({ isFree }: { isFree: boolean }) => (
  <Pad label="Look and aim" set={1} isFree={isFree}>
    <Glyph name="aim" className="absolute inset-[39%] text-yellow-400" />
  </Pad>
);

/** One big pad: the direction follows your thumb, so you can turn without lifting it. `isFree`: any direction
 *  counts, and not only four. */
function Pad({ label, set, isFree, children }: { label: string; set: number; isFree: boolean; children?: ReactNode }) {
  const held = useRef<Way | null>(null);
  const hold = (way: Way | null) => {
    if (way === held.current) return;
    if (held.current) app.touch(held.current, false, set);
    if (way) app.touch(way, true, set);
    held.current = way;
  };
  const letGo = () => {
    hold(null);
    app.thumb(set, null);
  };
  const follow = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - box.left - box.width / 2;
    const y = e.clientY - box.top - box.height / 2;
    if (isFree) {
      const lean = Math.min(1, Math.hypot(x, y) / (box.width * 0.5));
      return app.thumb(set, lean < 0.15 ? null : Math.atan2(y, x), lean);
    }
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
      onPointerUp={letGo}
      onPointerCancel={letGo}
    >
      {isFree ? (
        <div className="absolute inset-0 rounded-full border-4 border-gray-600 bg-gray-800/90" />
      ) : (
        <>
          <div className="absolute inset-y-0 left-1/3 w-1/3 border-4 border-gray-600 bg-gray-800/90" />
          <div className="absolute inset-x-0 top-1/3 h-1/3 border-4 border-gray-600 bg-gray-800/90" />
          <div className="absolute inset-[36%] bg-gray-800" />
        </>
      )}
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
