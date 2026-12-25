// The settings for controllers: every player at this computer can choose one, and what its buttons do. A
// button is changed by pressing the new one, and a stick by leaning it: first to the right and then down,
// because some controllers number them in a way of their own.

import { useEffect, useReducer, useRef, useState } from 'react';
import { app } from '../app/app';
import { AIM_SPEEDS, changePadMap, changePads, padMapOf, settings, withButton } from '../app/settings';
import { useStore } from '../app/store';
import { PAD_ACTIONS, buttonName, padName, stickName, type Pad, type PadAction, type StickAxes } from '../input/gamepad';
import { PlayerTabs, Select, Speed } from './parts';

const ACTION_NAMES: Record<PadAction, string> = {
  fire: 'Fire',
  second: 'Secondary fire',
  take: 'Take from floor',
  prevWeapon: 'Weapon back',
  nextWeapon: 'Weapon next',
  pace: 'Walk (hold)',
  buy: 'Buy menu',
  pause: 'Pause, start',
};
const STICKS = [['walk', 'Move'], ['aim', 'Look and aim']] as const;

/** What the next press or push is for. */
type Lesson = { action: PadAction; place: number } | { stick: 'walk' | 'aim'; sideways: number | null };

/** Learns from the controller of this player, or from any if they do not have one. */
function useLesson(player: number) {
  const [lesson, setLesson] = useState<Lesson | null>(null);
  useEffect(() => {
    if (!lesson) return;
    app.isLearning = true;
    const pads = () => (app.chosenPad(player) ? app.allPads.filter((pad) => pad === app.chosenPad(player)) : app.allPads);
    for (const pad of app.allPads) {
      pad.flush();
      // Not in between, while the stick is still leaning to the right.
      if (!('stick' in lesson) || lesson.sideways === null) pad.settle();
    }
    /** Sticks that are not leaning any more from before. */
    const rested = new Set<Pad>();
    const learn = (pad: Pad): Lesson | null => {
      const map = padMapOf(player, pad);
      if ('action' in lesson) {
        if (pad.fresh === undefined) return lesson;
        changePadMap(player, pad, withButton(map, lesson.action, lesson.place, pad.fresh));
        pad.flush();
        return null;
      }
      const { leaning } = pad;
      if (leaning === null) rested.add(pad);
      if (leaning === null || !rested.has(pad)) return lesson;
      const { stick, sideways } = lesson;
      if (sideways === null) return { stick, sideways: leaning };
      if (leaning === sideways || leaning === ~sideways) return lesson;
      changePadMap(player, pad, { ...map, [stick]: [sideways, leaning] });
      return null;
    };
    let id = 0;
    const look = () => {
      const next = pads().map(learn).find((result) => result !== lesson);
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

/** For the players at this computer one after the other. `player` is the one on screen, counting from 0. */
export function PadControls({ player, onChange }: { player: number; onChange: (player: number) => void }) {
  return (
    <>
      <PlayerTabs label="Whose controller" player={player} onChange={onChange} />
      <PadOf key={player} player={player} />
    </>
  );
}

function PadOf({ player }: { player: number }) {
  const { device, aim } = useStore(settings).pads[player];
  const { hands } = useStore(app.state);
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const timer = setInterval(refresh, 400); // a browser does not say when a controller is there
    return () => clearInterval(timer);
  }, []);
  const [lesson, setLesson] = useLesson(player);
  const all = app.allPads;
  const pad = app.padOf(player);
  /** While it is not connected, its buttons still have the same names. */
  const kind = pad ?? (device !== null && device !== 'keyboard' ? device : undefined);
  const map = padMapOf(player, kind);
  const me = `P${player + 1}`;
  const chosen = app.chosenPad(player);
  /** Which of the others has it, or has chosen it. */
  const ownerOf = (other: Pad) => {
    const owner = [0, 1, 2, 3].find((i) => i !== player && (app.chosenPad(i) === other || app.padAt(hands[i]) === other));
    return owner === undefined ? '' : ` (P${owner + 1})`;
  };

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
  const help = lesson
    ? 'action' in lesson
      ? 'Press the new button on the controller, or Esc to keep the old one.'
      : lesson.sideways === null
        ? 'Push the stick to the right, or press Esc to keep the old one.'
        : 'Let go of it, and then push it down.'
    : device === 'keyboard'
      ? `${me} only plays with the keyboard. No controller goes to them by itself.`
      : pad
        ? `${chosen ? 'Connected' : `${app.nameOf(pad)} is connected`}. Click something to change it.`
        : device
          ? `${padName(device)} is not connected. Switch it on and press any button on it.`
          : 'Connect a controller, by cable or Bluetooth, and press any button on it.';

  return (
    <>
      <label className="mt-3 mb-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-[10px] text-gray-300">
        {`Controller of ${me}`}
        <Select
          className="min-w-[230px] flex-1"
          value={device === null ? 'any' : device === 'keyboard' ? 'keyboard' : (chosen?.index ?? 'gone')}
          onChange={({ target: { value } }) => {
            app.click();
            setLesson(null);
            if (value !== 'gone') app.choosePad(player, value === 'any' ? null : value === 'keyboard' ? 'keyboard' : Number(value));
          }}
        >
          <option value="any">Automatic: press a button on it</option>
          {all.map((other) => (
            <option key={other.index} value={other.index}>
              {`${app.nameOf(other)}${ownerOf(other)}`}
            </option>
          ))}
          {device !== null && device !== 'keyboard' && !chosen && <option value="gone">{`${padName(device)} (not connected)`}</option>}
          <option value="keyboard">Only the keyboard</option>
        </Select>
      </label>
      <p className={`mb-3 min-h-5 text-[10px] leading-5 ${lesson ? 'text-yellow-200' : pad ? 'text-green-400' : 'text-orange-300'}`} role="status">
        {help}
      </p>
      {device !== 'keyboard' && (
        <>
          <p className="mb-4 border-l-4 border-yellow-600 pl-3 text-[10px] leading-5 text-gray-300">
            {all.length > 1
              ? 'Not sure which one it is? Move its sticks, and watch the yellow squares.'
              : 'The D-pad moves you too. In menus the fire button presses, and secondary fire goes back.'}
          </p>
          <div className="grid grid-cols-2 gap-4 text-[10px]">
            {STICKS.map(([stick, name]) => (
              <div key={stick} className="flex items-center gap-3">
                <StickPicture player={player} axes={map[stick]} />
                <div className="grid min-w-0 flex-1 gap-1.5">
                  <span className="text-gray-300">{name}</span>
                  {button(stickName(kind, map[stick]), name, { stick, sideways: null })}
                </div>
              </div>
            ))}
          </div>
          <ul className="mt-4 grid gap-1 border-t-4 border-gray-800 pt-4 text-[10px]">
            {PAD_ACTIONS.map((action) => (
              <li key={action} className="grid grid-cols-[1fr_1fr_1fr] items-center gap-2">
                <span className="text-gray-300">{ACTION_NAMES[action]}</span>
                {[0, 1].map((place) => (
                  <span key={place} className="contents">
                    {button(buttonName(kind, map.buttons[action][place]), `${ACTION_NAMES[action]}, button ${place + 1}`, { action, place })}
                  </span>
                ))}
              </li>
            ))}
          </ul>
          <div className="mt-4 border-t-4 border-gray-800 pt-4">
            <Speed label="Aiming speed" value={aim} usual={1} {...AIM_SPEEDS} onChange={(value) => changePads(player, { aim: value })}>
              How fast a crosshair moves when the stick leans all the way. 2 is twice as fast.
            </Speed>
          </div>
        </>
      )}
    </>
  );
}

/** Where a stick is right now, so that everybody can see whether it works. */
function StickPicture({ player, axes }: { player: number; axes: StickAxes }) {
  const dot = useRef<HTMLSpanElement>(null);
  const [sideways, upright] = axes;
  useEffect(() => {
    let id = 0;
    const loop = () => {
      const { x, y } = app.padOf(player)?.stick([sideways, upright]) ?? { x: 0, y: 0 };
      if (dot.current) dot.current.style.transform = `translate(${x * 14}px, ${y * 14}px)`;
      id = requestAnimationFrame(loop);
    };
    loop();
    return () => cancelAnimationFrame(id);
  }, [player, sideways, upright]);
  return (
    <span aria-hidden className="relative size-12 shrink-0 border-2 border-gray-600 bg-gray-950">
      <span ref={dot} className="absolute inset-[17px] bg-yellow-400" />
    </span>
  );
}
