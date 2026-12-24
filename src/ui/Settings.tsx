import { useEffect, useState, type DragEvent } from 'react';
import { app } from '../app/app';
import { ACTIONS, DEFAULT_CONTROLS, keyAt, readControls, rebind, settings, type KeySlot } from '../app/settings';
import { useStore } from '../app/store';
import { DEFAULT_ORDER, WEAPONS } from '../game/constants';
import { keyName, type PlayerKeys } from '../input/keyboard';
import { checkReach, type Reach } from '../net/check';
import type { Route } from '../net/mailbox';
import { ICONS } from '../render/sprites';
import { isTouch } from './TouchPad';
import { Button, Icon, Panel, SoundButton } from './parts';

const ACTION_NAMES: Record<keyof PlayerKeys, string> = {
  up: 'Up',
  down: 'Down',
  left: 'Left',
  right: 'Right',
  action: 'Fire',
  prevWeapon: 'Weapon back',
  nextWeapon: 'Weapon next',
};

type Capture = { waiting: KeySlot | null; listen(slot: KeySlot): void };

export function Settings() {
  const { room } = useStore(app.state);
  const [waiting, setWaiting] = useState<KeySlot | null>(null);
  useEffect(() => () => void (app.captureKey = null), []);
  const capture: Capture = {
    waiting,
    listen(slot) {
      setWaiting(slot);
      app.captureKey = (key) => {
        if (key) rebind(slot, key);
        setWaiting(null);
      };
    },
  };
  return (
    <main className="@container w-full">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl text-yellow-300">Settings</h1>
        <Button look="main" onClick={() => app.go(room ? 'lobby' : 'home')}>
          Done
        </Button>
      </div>
      <div className="grid items-start gap-5 @3xl:grid-cols-[minmax(0,1fr)_370px]">
        <div className="grid gap-5">
          {!isTouch && <Controls capture={capture} />}
          <div className="grid items-start gap-5 @xl:grid-cols-2">
            <Volume />
            <Connection />
          </div>
        </div>
        <Weapons capture={capture} />
      </div>
    </main>
  );
}

function KeyButton({ slot, label, capture, className = '' }: { slot: KeySlot; label: string; capture: Capture; className?: string }) {
  const { controls } = useStore(settings);
  const waiting = JSON.stringify(capture.waiting) === JSON.stringify(slot);
  const name = keyName(keyAt(controls, slot));
  return (
    <button
      type="button"
      aria-label={`${label}: ${name}. Change key`}
      className={`truncate border-2 px-1.5 py-1.5 text-center text-[10px] ${
        waiting ? 'border-yellow-400 bg-yellow-400/20 text-yellow-200' : 'border-gray-600 bg-gray-800 text-white hover:bg-gray-700'
      } ${className}`}
      onClick={(e) => {
        app.click();
        e.currentTarget.blur();
        capture.listen(slot);
      }}
    >
      {waiting ? '...' : name}
    </button>
  );
}

function Controls({ capture }: { capture: Capture }) {
  const { controls } = useStore(settings);
  return (
    <Panel title="Keys" side={<Button onClick={() => settings.update({ controls: DEFAULT_CONTROLS })}>Reset</Button>}>
      <p className="mb-4 min-h-5 text-[10px] leading-5 text-gray-400" role="status">
        {capture.waiting ? (
          <span className="text-yellow-200">Press the new key, or Esc to keep the old one.</span>
        ) : (
          'Click a key to change it. If it is already in use, the two swap.'
        )}
      </p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[540px] border-separate border-spacing-x-2 border-spacing-y-1.5 text-left text-[10px]">
          <thead>
            <tr>
              <td />
              {controls.players.map((_, player) => (
                <th key={player} scope="col" className="pb-1 text-center font-normal text-yellow-200">
                  {`Player ${player + 1}`}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ACTIONS.map((action) => (
              <tr key={action}>
                <th scope="row" className="font-normal whitespace-nowrap text-gray-300">
                  {ACTION_NAMES[action]}
                </th>
                {controls.players.map((_, player) => (
                  <td key={player} className="w-[18%]">
                    <KeyButton
                      slot={{ player, action }}
                      label={`Player ${player + 1}, ${ACTION_NAMES[action]}`}
                      capture={capture}
                      className="w-full"
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-x-10 gap-y-2 border-t-4 border-gray-800 pt-4 text-[10px] text-gray-300">
        {([['pause', 'Pause'], ['mute', 'Sound on or off']] as const).map(([global, label]) => (
          <span key={global} className="flex items-center gap-4">
            {label}
            <KeyButton slot={{ global }} label={label} capture={capture} className="w-24" />
          </span>
        ))}
      </div>
    </Panel>
  );
}

function Volume() {
  const { music, sfx } = useStore(settings);
  const slider = (label: string, value: number, key: 'music' | 'sfx') => (
    <label className="grid gap-2 text-[10px] text-gray-300">
      <span className="flex justify-between">
        {label}
        <span className="text-white">{Math.round(value * 100)}</span>
      </span>
      <input
        type="range"
        min="0"
        max="1"
        step="0.01"
        value={value}
        onChange={(e) => settings.update({ [key]: Number(e.target.value) })}
        onPointerUp={() => key === 'sfx' && app.click()}
      />
    </label>
  );
  return (
    <Panel title="Sound" side={<SoundButton />}>
      <div className="grid gap-5">
        {slider('Music', music, 'music')}
        {slider('Effects', sfx, 'sfx')}
      </div>
    </Panel>
  );
}

const good = 'text-green-400';
const doubtful = 'text-orange-300';
const bad = 'text-red-400';
const busy = 'text-gray-400';

function routeStatus({ state, echo }: Route): [text: string, tone: string] {
  if (state === 'down') return ['No connection', bad];
  if (state === 'asking' || echo === 'waiting' || echo === null) return ['Checking...', busy];
  return echo === 'lost' ? ['Loses messages', doubtful] : [`Works, ${echo} ms`, good];
}

const REACH: Record<Reach | 'checking', [text: string, tone: string]> = {
  checking: ['Checking...', busy],
  open: ['Should work', good],
  strict: ['May fail here', doubtful],
  blocked: ['Blocked here', bad],
};

/** Shows what works from this network, for when an invite or a connection does not get through. */
function Connection() {
  const { routes } = useStore(app.state);
  const [reach, setReach] = useState<Reach | 'checking' | null>(null);
  const check = () => {
    app.testRoutes();
    setReach('checking');
    void checkReach().then(setReach, () => setReach('blocked'));
  };
  const line = (name: string, [text, tone]: [string, string]) => (
    <li key={name} className="flex justify-between gap-4">
      <span className="text-gray-200">{name}</span>
      <span className={tone}>{text}</span>
    </li>
  );
  return (
    <Panel
      title="Online"
      side={
        <Button disabled={routes.length === 0} onClick={check}>
          Check
        </Button>
      }
    >
      <p className="mb-3 text-[10px] leading-5 text-gray-400">
        {routes.length === 0
          ? 'Pick a username first. Then you can check your connection here.'
          : 'Names and invites use all of these. One that works is enough.'}
      </p>
      <ul className="grid gap-2 text-[10px]">
        {routes.map((route) => line(route.name, routeStatus(route)))}
        {reach && line('Direct play', REACH[reach])}
      </ul>
    </Panel>
  );
}

function Weapons({ capture }: { capture: Capture }) {
  const { order, controls } = useStore(settings);
  const [dragging, setDragging] = useState<number | null>(null);

  const move = (from: number, to: number) => {
    if (to < 0 || to >= order.length || from === to) return;
    const next = [...order];
    next.splice(to, 0, ...next.splice(from, 1));
    settings.update({ order: next });
  };
  const over = (e: DragEvent, index: number) => {
    e.preventDefault();
    if (dragging === null || dragging === index) return;
    move(dragging, index);
    setDragging(index);
  };
  const reset = () =>
    settings.update({ order: DEFAULT_ORDER, controls: readControls({ ...controls, weapons: DEFAULT_CONTROLS.weapons }) });

  return (
    <Panel title="Weapons" side={<Button onClick={reset}>Reset</Button>}>
      <p className="mb-4 text-[10px] leading-5 text-gray-400">
        {isTouch
          ? 'Drag to change the order.'
          : 'Drag to change the order. Each place has its own key, which picks that weapon at once. Click a key to change it.'}
      </p>
      <ol className="grid gap-1.5">
        {order.map((weapon, index) => (
          <li
            key={weapon}
            draggable
            onDragStart={(e) => {
              e.dataTransfer.effectAllowed = 'move';
              e.dataTransfer.setData('text/plain', WEAPONS[weapon].name);
              setDragging(index);
            }}
            onDragOver={(e) => over(e, index)}
            onDrop={(e) => e.preventDefault()}
            onDragEnd={() => setDragging(null)}
            className={`flex cursor-grab items-center gap-2.5 border-2 px-2 py-1 text-[10px] ${
              dragging === index ? 'border-yellow-400 bg-yellow-400/20' : 'border-gray-700 bg-gray-800'
            }`}
          >
            {!isTouch && (
              <KeyButton slot={{ weapon: index }} label={`Weapon ${index + 1}, now ${WEAPONS[weapon].name}`} capture={capture} className="w-14 shrink-0 !bg-gray-950" />
            )}
            <Icon name={ICONS[weapon]} className="size-6 shrink-0" />
            <span className="min-w-0 flex-1 truncate">{WEAPONS[weapon].name}</span>
            {([['↑', -1, 'up'], ['↓', 1, 'down']] as const).map(([sign, step, word]) => (
              <button
                key={word}
                type="button"
                aria-label={`Move ${WEAPONS[weapon].name} ${word}`}
                disabled={index + step < 0 || index + step >= order.length}
                className="grid size-7 shrink-0 place-items-center bg-gray-700 text-xs hover:bg-gray-600 disabled:opacity-30"
                onClick={() => {
                  app.click();
                  move(index, index + step);
                }}
              >
                {sign}
              </button>
            ))}
          </li>
        ))}
      </ol>
    </Panel>
  );
}
