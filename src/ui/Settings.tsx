import { useEffect, useState, type DragEvent } from 'react';
import { app } from '../app/app';
import { ACTIONS, DEFAULT_CONTROLS, keyAt, rebind, settings, type KeySlot } from '../app/settings';
import { useStore } from '../app/store';
import { DEFAULT_ORDER, WEAPONS } from '../game/constants';
import { keyName, type PlayerKeys } from '../input/keyboard';
import { ICONS } from '../render/sprites';
import { Button, Icon, Panel, SoundButton } from './parts';

const ACTION_NAMES: Record<keyof PlayerKeys, string> = {
  up: 'Up',
  down: 'Down',
  left: 'Left',
  right: 'Right',
  action: 'Fire',
  prevWeapon: 'Previous weapon',
  nextWeapon: 'Next weapon',
};

export function Settings() {
  const { room } = useStore(app.state);
  return (
    <main className="grid w-full max-w-[1120px] gap-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl text-yellow-300">Settings</h1>
        <Button look="main" onClick={() => app.go(room ? 'lobby' : 'home')}>
          Done
        </Button>
      </div>
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Controls />
        <div className="grid gap-5">
          <Volume />
          <WeaponOrder />
        </div>
      </div>
    </main>
  );
}

function Controls() {
  const { controls } = useStore(settings);
  const [waiting, setWaiting] = useState<KeySlot | null>(null);

  useEffect(() => () => void (app.captureKey = null), []);

  const listen = (slot: KeySlot) => {
    setWaiting(slot);
    app.captureKey = (key) => {
      if (key) rebind(slot, key);
      setWaiting(null);
    };
  };
  const isWaiting = (slot: KeySlot) => JSON.stringify(waiting) === JSON.stringify(slot);

  const row = (label: string, slot: KeySlot) => (
    <div key={label} className="flex items-center justify-between gap-3">
      <span className="text-[10px] leading-4 text-gray-300">{label}</span>
      <button
        type="button"
        aria-label={`${label}: ${keyName(keyAt(controls, slot))}. Change key`}
        className={`w-28 shrink-0 truncate border-2 px-2 py-1.5 text-center text-[10px] ${
          isWaiting(slot) ? 'border-yellow-400 bg-yellow-400/20 text-yellow-200' : 'border-gray-600 bg-gray-800 text-white hover:bg-gray-700'
        }`}
        onClick={(e) => {
          app.click();
          e.currentTarget.blur();
          listen(slot);
        }}
      >
        {isWaiting(slot) ? 'Press a key' : keyName(keyAt(controls, slot))}
      </button>
    </div>
  );

  return (
    <Panel
      title="Controls"
      side={
        <Button onClick={() => settings.update({ controls: DEFAULT_CONTROLS })}>Reset</Button>
      }
    >
      <p className="mb-5 text-[10px] leading-5 text-gray-400" role="status">
        {waiting
          ? 'Press the new key, or Esc to keep the old one.'
          : 'Click a key to change it. If another action already uses the new key, the two swap.'}
      </p>
      <div className="grid gap-x-8 gap-y-7 sm:grid-cols-2">
        {controls.players.map((_, player) => (
          <div key={player} className="grid gap-1.5">
            <h3 className="mb-1 text-xs text-yellow-200">{`Player ${player + 1}`}</h3>
            {ACTIONS.map((action) => row(ACTION_NAMES[action], { player, action }))}
          </div>
        ))}
        <div className="grid gap-1.5 border-t-4 border-gray-800 pt-5 sm:col-span-2 sm:grid-cols-2 sm:gap-x-8">
          {row('Pause', { global: 'pause' })}
          {row('Sound on or off', { global: 'mute' })}
        </div>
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

function WeaponOrder() {
  const { order } = useStore(settings);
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

  return (
    <Panel title="Weapon order" side={<Button onClick={() => settings.update({ order: DEFAULT_ORDER })}>Reset</Button>}>
      <p className="mb-4 text-[10px] leading-5 text-gray-400">Drag to change the order you switch through.</p>
      <ol className="grid gap-1">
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
            className={`flex cursor-grab items-center gap-3 border-2 px-2 py-1 text-[10px] ${
              dragging === index ? 'border-yellow-400 bg-yellow-400/20' : 'border-gray-700 bg-gray-800'
            }`}
          >
            <Icon name={ICONS[weapon]} className="size-6" />
            <span className="flex-1">{WEAPONS[weapon].name}</span>
            {([['↑', -1, 'up'], ['↓', 1, 'down']] as const).map(([sign, step, word]) => (
              <button
                key={word}
                type="button"
                aria-label={`Move ${WEAPONS[weapon].name} ${word}`}
                disabled={index + step < 0 || index + step >= order.length}
                className="grid size-7 place-items-center bg-gray-700 text-xs hover:bg-gray-600 disabled:opacity-30"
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
