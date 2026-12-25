// The settings for controllers. A button is changed by pressing the new one, and a stick by leaning it: first
// to the right and then down, because some controllers number them in a way of their own.

import { useEffect, useReducer, useRef, useState, type ReactNode } from 'react';
import { app } from '../app/app';
import { AIM_SPEEDS, changePad, padMapOf, settings, withButton } from '../app/settings';
import { useStore } from '../app/store';
import { PAD_ACTIONS, buttonName, padName, stickName, type Pad, type PadAction, type StickAxes } from '../input/gamepad';
import { Slider } from './parts';

const ACTION_NAMES: Record<PadAction, string> = {
  fire: 'Fire',
  second: 'Secondary fire',
  take: 'Take from floor',
  prevWeapon: 'Weapon back',
  nextWeapon: 'Weapon next',
  buy: 'Buy menu',
  pause: 'Pause, start',
};
const STICKS = [['walk', 'Walk'], ['aim', 'Look and aim']] as const;

/** What the next press or push is for. */
type Lesson = { action: PadAction; place: number } | { stick: 'walk' | 'aim'; sideways: number | null };

function useLesson() {
  const [lesson, setLesson] = useState<Lesson | null>(null);
  useEffect(() => {
    if (!lesson) return;
    app.isLearning = true;
    for (const pad of app.allPads) {
      pad.flush();
      // Not in between, while the stick is still leaning to the right.
      if (!('stick' in lesson) || lesson.sideways === null) pad.settle();
    }
    /** Sticks that are not leaning any more from before. */
    const rested = new Set<Pad>();
    const learn = (pad: Pad): Lesson | null => {
      const map = padMapOf(pad);
      if ('action' in lesson) {
        if (pad.fresh === undefined) return lesson;
        changePad(pad, withButton(map, lesson.action, lesson.place, pad.fresh));
        pad.flush();
        return null;
      }
      const { leaning } = pad;
      if (leaning === null) rested.add(pad);
      if (leaning === null || !rested.has(pad)) return lesson;
      const { stick, sideways } = lesson;
      if (sideways === null) return { stick, sideways: leaning };
      if (leaning === sideways || leaning === ~sideways) return lesson;
      changePad(pad, { ...map, [stick]: [sideways, leaning] });
      return null;
    };
    let id = 0;
    const look = () => {
      const next = app.allPads.map(learn).find((result) => result !== lesson);
      if (next !== undefined) setLesson(next);
      else id = requestAnimationFrame(look);
    };
    look();
    const stop = (e: KeyboardEvent) => e.code === 'Escape' && setLesson(null);
    addEventListener('keydown', stop);
    return () => {
      app.isLearning = false;
      cancelAnimationFrame(id);
      removeEventListener('keydown', stop);
    };
  }, [lesson]);
  return [lesson, setLesson] as const;
}

/** How fast a crosshair moves, with keys or with a stick. */
export function AimSpeed({ by, label = 'Aiming speed', children }: { by: 'keyAim' | 'padAim'; label?: string; children: ReactNode }) {
  const speed = useStore(settings)[by];
  return (
    <Slider
      label={label}
      text={`${Math.round(speed * 100)} %`}
      value={speed}
      {...AIM_SPEEDS}
      step={0.05}
      onChange={(value) => settings.update({ [by]: value })}
      onDone={() => app.click()}
    >
      {children}
    </Slider>
  );
}

export function PadControls() {
  useStore(settings);
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const timer = setInterval(refresh, 400); // a browser does not say when a controller is there
    return () => clearInterval(timer);
  }, []);
  const [lesson, setLesson] = useLesson();
  const pad = app.lastPad;
  const map = padMapOf(pad);

  const button = (name: string, label: string, own: Lesson, className = '') => {
    const isWaiting = lesson !== null && JSON.stringify({ ...lesson, sideways: null }) === JSON.stringify({ ...own, sideways: null });
    return (
      <button
        type="button"
        aria-label={`${label}: ${name}. Change`}
        disabled={!pad}
        className={`truncate border-2 px-1.5 py-1.5 text-center text-[10px] disabled:opacity-50 ${
          isWaiting ? 'border-yellow-400 bg-yellow-400/20 text-yellow-200' : 'border-gray-600 bg-gray-800 text-white enabled:hover:bg-gray-700'
        } ${className}`}
        onClick={() => {
          app.click();
          setLesson(isWaiting ? null : own);
        }}
      >
        {isWaiting ? '...' : name}
      </button>
    );
  };
  const help = !lesson
    ? pad
      ? `${padName(pad)} is connected. Click something to change it.`
      : 'Connect a controller, by cable or Bluetooth, and press any button on it.'
    : 'action' in lesson
      ? 'Press the new button on the controller, or Esc to keep the old one.'
      : lesson.sideways === null
        ? 'Push the stick to the right, or press Esc to keep the old one.'
        : 'Let go of it, and then push it down.';

  return (
    <>
      <p className={`mb-3 min-h-5 text-[10px] leading-5 ${lesson ? 'text-yellow-200' : pad ? 'text-green-400' : 'text-orange-300'}`} role="status">
        {help}
      </p>
      <p className="mb-4 border-l-4 border-yellow-600 pl-3 text-[10px] leading-5 text-gray-300">
        One stick or the D-pad walks, the other stick looks and aims. Walking does not turn you. With a weapon that you can aim
        anywhere, a flick moves the crosshair by one tile, and holding the stick moves it on. In menus the D-pad goes from
        button to button, the fire button presses and secondary fire goes back.
      </p>
      <div className="grid grid-cols-2 gap-4 text-[10px]">
        {STICKS.map(([stick, name]) => (
          <div key={stick} className="flex items-center gap-3">
            <StickPicture axes={map[stick]} />
            <div className="grid min-w-0 flex-1 gap-1.5">
              <span className="text-gray-300">{name}</span>
              {button(stickName(pad, map[stick]), name, { stick, sideways: null })}
            </div>
          </div>
        ))}
      </div>
      <div className="mt-4 border-t-4 border-gray-800 pt-4">
        <AimSpeed by="padAim">How fast a crosshair moves when the stick leans all the way.</AimSpeed>
      </div>
      <ul className="mt-4 grid gap-1.5 border-t-4 border-gray-800 pt-4 text-[10px]">
        {PAD_ACTIONS.map((action) => (
          <li key={action} className="grid grid-cols-[1fr_1fr_1fr] items-center gap-2">
            <span className="text-gray-300">{ACTION_NAMES[action]}</span>
            {[0, 1].map((place) => (
              <span key={place} className="contents">
                {button(buttonName(pad, map.buttons[action][place]), `${ACTION_NAMES[action]}, button ${place + 1}`, { action, place })}
              </span>
            ))}
          </li>
        ))}
      </ul>
    </>
  );
}

/** Where a stick is right now, so that everybody can see whether it works. */
function StickPicture({ axes }: { axes: StickAxes }) {
  const dot = useRef<HTMLSpanElement>(null);
  const [sideways, upright] = axes;
  useEffect(() => {
    let id = 0;
    const loop = () => {
      const { x, y } = app.lastPad?.stick([sideways, upright]) ?? { x: 0, y: 0 };
      if (dot.current) dot.current.style.transform = `translate(${x * 14}px, ${y * 14}px)`;
      id = requestAnimationFrame(loop);
    };
    loop();
    return () => cancelAnimationFrame(id);
  }, [sideways, upright]);
  return (
    <span aria-hidden className="relative size-12 shrink-0 border-2 border-gray-600 bg-gray-950">
      <span ref={dot} className="absolute inset-[17px] bg-yellow-400" />
    </span>
  );
}
