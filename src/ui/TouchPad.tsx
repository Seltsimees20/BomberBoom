// Buttons for phones and tablets: a pad to move with, one to look and aim with, fire, switching weapons, setting off satchels
// and taking things. Everybody can move them to where their own thumbs are.

import { useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import { app } from '../app/app';
import { settings } from '../app/settings';
import { useStore } from '../app/store';
import { WEAPONS } from '../game/constants';
import { armName, type Job } from '../game/plant';
import type { PlayerKeys } from '../input/keyboard';
import { BUTTON_SIZE, LEAST_OPACITY, THUMB_BUTTONS, isNeeded, isTouch, type Moved, type Place, type ThumbButton, type TouchSettings } from '../input/touch';
import { ICONS, SPRITES, dataUrl } from '../render/sprites';
import { Glyph } from './Glyph';
import { AREAS, GAP, PAD, THUMB, fromEdges, placesOf, spaceBelow, useLayout, usualPlaces, type Layout } from './layout';
import { Button, Icon } from './parts';

export { isTouch };

type Way = 'up' | 'down' | 'left' | 'right';

/** What there is to do right now. */
interface Now {
  /** What the fire button fires. Null: nothing. */
  weapon: number | null;
  /** There is a satchel to set off, or to put down first. */
  satchel: boolean;
  /** What lies here to be taken, if anything. Undefined: there never is, because everybody has everything. */
  offer?: number | null;
  /** Bomb plant mode: whether there is something to plant or to defuse here. Undefined in all others. */
  job?: Job | null;
  /** The walk button is on. */
  pacing: boolean;
}

const PLAIN = 'border-gray-600 bg-gray-800 text-white';

/** How a button looks. Every one of them is there whether it has something to do or not: thumbs do not look. */
const LOOKS: Record<ThumbButton, (now: Now) => { className: string; inside: ReactNode }> = {
  move: () => ({ className: '', inside: null }),
  look: () => ({ className: '', inside: <Glyph name="aim" className="absolute inset-[39%] text-yellow-400" /> }),
  fire: ({ weapon }) => ({
    className: 'content-center gap-[6%] border-red-900 bg-red-700 text-white',
    inside: (
      <>
        {weapon !== null && <Icon name={ICONS[weapon]} className="h-[.5em] w-[.5em]" />}
        <span className={weapon === null ? 'text-[.18em]' : 'text-[.13em]'}>Fire</span>
      </>
    ),
  }),
  second: ({ satchel }) => ({ className: `${PLAIN} ${satchel ? '' : 'opacity-40'}`, inside: <Icon name="satchel" className="size-[.6em]" /> }),
  take: ({ offer = null, job }) => ({
    className: offer === null && !job ? `${PLAIN} opacity-40` : 'border-yellow-600 bg-yellow-500 text-white',
    inside: job ? <img src={dataUrl(SPRITES.c4)} alt="" draggable={false} className="size-[.6em]" /> : offer === null ? <Glyph name="take" className="size-[.42em]" /> : <Icon name={ICONS[offer]} className="size-[.6em]" />,
  }),
  prev: () => ({ className: PLAIN, inside: <span className="text-[.32em]">{'<'}</span> }),
  next: () => ({ className: PLAIN, inside: <span className="text-[.32em]">{'>'}</span> }),
  walk: ({ pacing }) => ({
    className: pacing ? 'border-yellow-600 bg-yellow-500 text-gray-950' : 'border-gray-600 bg-gray-800 text-gray-200',
    inside: <Glyph name="walk" className="size-[.62em]" />,
  }),
};

const labelOf = (button: ThumbButton, { offer = null, job }: Now) =>
  ({
    move: 'Move',
    look: 'Look and aim',
    fire: 'Fire',
    second: 'Set off satchels',
    take: job ? (job === 'plant' ? 'Plant' : 'Defuse') : offer === null ? 'Take' : `Take ${job === undefined ? WEAPONS[offer].name : armName(offer)}`,
    prev: 'Previous weapon',
    next: 'Next weapon',
    walk: 'Walk',
  })[button];

const ACTIONS: Partial<Record<ThumbButton, keyof PlayerKeys>> = { fire: 'action', second: 'second', take: 'take', prev: 'prevWeapon', next: 'nextWeapon' };

/** Everything in a button is sized in em, and 1 em is all of it. A small one is always above a big one, or nobody would get to it. */
const boxOf = ({ x, y, size }: Place): CSSProperties => ({ left: x - size / 2, top: y - size / 2, width: size, height: size, fontSize: size, zIndex: Math.round(300 - size) });
/** For everything that thumbs push around: the browser takes a quick drag for the start of scrolling, and then it swallows the
 *  next tap, wherever that is. Not if it hears that the touch is taken care of. */
const keepTaps = (box: HTMLDivElement | null) => {
  const stop = (e: TouchEvent) => e.preventDefault();
  box?.addEventListener('touchstart', stop, { passive: false });
  return () => box?.removeEventListener('touchstart', stop);
};

const BOX = 'absolute grid place-items-center leading-none touch-none select-none';

interface ThumbButtonsProps {
  layout: Layout;
  /** Any direction counts, and not only four. */
  isFree: boolean;
  now: Omit<Now, 'pacing'>;
}

export function ThumbButtons({ layout, isFree, now: rest }: ThumbButtonsProps) {
  const { pacing } = useStore(app.state);
  const { touch } = useStore(settings);
  const places = placesOf(layout, touch[turnOf(layout)]);
  const now = { ...rest, pacing };
  return (
    <div ref={keepTaps} className="pointer-events-none fixed inset-0 z-10" style={{ opacity: touch.opacity }}>
      {THUMB_BUTTONS.map((button) => {
        const place = places[button];
        if (place.isHidden || (button === 'take' && now.offer === undefined)) return null;
        const label = labelOf(button, now);
        if (button === 'move' || button === 'look') return <Pad key={button} button={button} label={label} place={place} isFree={isFree} />;
        const { className, inside } = LOOKS[button](now);
        const props = { type: 'button' as const, 'aria-label': label, style: boxOf(place), className: `tile-edge pointer-events-auto ${BOX} ${className}` };
        // It stays on until the next tap, because that thumb is busy.
        if (button === 'walk') return <button key={button} {...props} role="switch" aria-checked={pacing} onPointerDown={() => app.togglePace()}>{inside}</button>;
        const letGo = () => app.touch(ACTIONS[button]!, false);
        return (
          <button
            key={button}
            {...props}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              app.touch(ACTIONS[button]!, true);
            }}
            onPointerUp={letGo}
            onPointerCancel={letGo}
          >
            {inside}
          </button>
        );
      })}
    </div>
  );
}

const turnOf = ({ width, height }: { width: number; height: number }) => (width > height ? 'sideways' : 'upright');

/** A ring for any direction, or a cross for four. */
const PadShape = ({ isFree }: { isFree: boolean }) =>
  isFree ? (
    <div className="absolute inset-0 rounded-full border-4 border-gray-600 bg-gray-800/90" />
  ) : (
    <>
      <div className="absolute inset-y-0 left-1/3 w-1/3 border-4 border-gray-600 bg-gray-800/90" />
      <div className="absolute inset-x-0 top-1/3 h-1/3 border-4 border-gray-600 bg-gray-800/90" />
      <div className="absolute inset-[36%] bg-gray-800" />
    </>
  );

/** The direction follows your thumb, so you can turn without lifting it. The left one moves you. The right one turns you on
 *  the spot, looks aside while you move, and steers the crosshair. In bomb plant mode it also fires when it is pushed all the
 *  way. */
function Pad({ button, label, place, isFree }: { button: 'move' | 'look'; label: string; place: Place; isFree: boolean }) {
  const set = button === 'move' ? 0 : 1;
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
      className={`pointer-events-auto ${BOX}`}
      style={boxOf(place)}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        follow(e);
      }}
      onPointerMove={(e) => e.buttons > 0 && follow(e)}
      onPointerUp={letGo}
      onPointerCancel={letGo}
    >
      <PadShape isFree={isFree} />
      {LOOKS[button]({ weapon: null, satchel: false, pacing: false }).inside}
    </div>
  );
}

/** To the settings, and with a touch screen straight to its buttons. */
export const SettingsButtons = () => (
  <>
    <Button onClick={() => app.go('settings')}>Settings</Button>
    {isTouch && <MoveButtons />}
  </>
);

export const MoveButtons = ({ look }: { look?: 'main' }) => (
  <Button look={look} onClick={() => app.state.update({ isArranging: true })}>
    Move the buttons
  </Button>
);

// --- Moving the buttons -----------------------------------------------------------------------

const NAMES: Record<ThumbButton, string> = {
  move: 'Moving', look: 'Looking and aiming', fire: 'Fire', second: 'Satchel', take: 'Take', prev: 'Weapon back', next: 'Weapon next', walk: 'Walk',
};
const SAMPLE: Now = { weapon: 0, satchel: true, offer: null, pacing: false };
/** This close to being in line with another button, it goes there. */
const SNAP = 6;

interface EditorProps {
  /** How many weapons there are below or above the board. */
  cells: number;
  /** As in bomb plant mode. */
  isFree: boolean;
  /** What the board shows. */
  picture: ReactNode;
}

/** All of the screen, with the board and the buttons where they are in the game. */
export function ButtonEditor({ cells, isFree, picture }: EditorProps) {
  const { touch } = useStore(settings);
  const layout = useLayout({ locals: 1, rivals: 0, cells, touch: true, isOver: touch.isOver });
  const turn = turnOf(layout);
  const moved = touch[turn];
  const [chosen, setChosen] = useState<ThumbButton | null>(null);
  /** While one is being moved: where it is, and with what it is in line. */
  const [drag, setDrag] = useState<{ button: ThumbButton; place: Place; lines: { x: number | null; y: number | null } } | null>(null);
  const grip = useRef({ x: 0, y: 0, far: false });

  const change = (part: Partial<TouchSettings>) => settings.update({ touch: { ...settings.get().touch, ...part } });
  const put = (button: ThumbButton, place: Place) => change({ [turn]: { ...moved, [button]: fromEdges(place, layout) } });
  const places = placesOf(layout, drag ? { ...moved, [drag.button]: drag.place } : moved);

  const follow = (button: ThumbButton, e: PointerEvent) => {
    const { size, isHidden } = places[button];
    const [x, y] = [e.clientX - grip.current.x, e.clientY - grip.current.y];
    if (!grip.current.far && Math.hypot(x - places[button].x, y - places[button].y) < 5) return; // only a tap so far
    grip.current.far = true;
    const others = THUMB_BUTTONS.filter((other) => other !== button && !places[other].isHidden && !(button === 'move' && other === 'walk'));
    const near = (value: number, axis: 'x' | 'y') => others.map((other) => places[other][axis]).find((other) => Math.abs(other - value) < SNAP) ?? null;
    const lines = { x: near(x, 'x'), y: near(y, 'y') };
    const within = (value: number, screen: number) => Math.max(size / 2, Math.min(screen - size / 2, value));
    setDrag({ button, lines, place: { x: within(lines.x ?? x, layout.width), y: within(lines.y ?? y, layout.height), size, isHidden } });
  };
  const drop = () => {
    if (drag) put(drag.button, drag.place);
    setDrag(null);
  };

  return (
    <div data-layer role="dialog" aria-label="Move the buttons" className="fixed inset-0 z-40 touch-none overflow-hidden bg-soot select-none" onContextMenu={(e) => e.preventDefault()}>
      <Backdrop layout={layout} picture={picture} onTap={() => setChosen(null)} />
      <div ref={keepTaps} className="pointer-events-none absolute inset-0 isolate" style={{ opacity: Math.max(0.35, touch.opacity) }}>
        {THUMB_BUTTONS.map((button) => {
          const { className, inside } = LOOKS[button](SAMPLE);
          const place = places[button];
          const isPad = button === 'move' || button === 'look';
          return (
            <div
              key={button}
              role="button"
              tabIndex={0}
              aria-label={NAMES[button]}
              aria-pressed={chosen === button}
              data-hidden={place.isHidden || undefined}
              className={`pointer-events-auto ${BOX} ${chosen === button ? 'outline-4 outline-offset-2 outline-yellow-300' : ''} ${place.isHidden ? 'opacity-30 outline-2 outline-gray-400 outline-dashed' : ''}`}
              style={boxOf(place)}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                grip.current = { x: e.clientX - place.x, y: e.clientY - place.y, far: false };
                setChosen(button);
              }}
              onPointerMove={(e) => e.buttons > 0 && follow(button, e)}
              onPointerUp={drop}
              onPointerCancel={drop}
            >
              {isPad ? (
                <>
                  <PadShape isFree={isFree} />
                  {inside}
                </>
              ) : (
                <span className={`tile-edge pointer-events-none grid size-full place-items-center ${className}`}>{inside}</span>
              )}
            </div>
          );
        })}
      </div>
      {drag?.lines.x != null && <div className="pointer-events-none absolute inset-y-0 w-px bg-yellow-300" style={{ left: drag.lines.x }} />}
      {drag?.lines.y != null && <div className="pointer-events-none absolute inset-x-0 h-px bg-yellow-300" style={{ top: drag.lines.y }} />}
      <EditorPanel
        key={turn}
        layout={layout}
        isFaint={drag !== null}
        chosen={chosen}
        place={chosen && places[chosen]}
        usual={chosen ? usualPlaces(layout)[chosen].size : 0}
        hasMoved={moved}
        onSize={(size) => chosen && put(chosen, { ...places[chosen], size })}
        onHide={(isHidden) => chosen && put(chosen, { ...places[chosen], isHidden })}
        onReset={(button) => change({ [turn]: button ? Object.fromEntries(Object.entries(moved).filter(([other]) => other !== button)) : {} })}
        onChange={change}
      />
    </div>
  );
}

/** What is there besides the buttons, so that everybody sees what they would cover. */
function Backdrop({ layout, picture, onTap }: { layout: Layout; picture: ReactNode; onTap: () => void }) {
  const { kind, tile, rows } = layout;
  const bar = (area: string, height: number, className = '') => <div className={`bg-gray-800/60 ${className}`} style={{ gridArea: area, height }} />;
  return (
    <div className="grid h-full content-center justify-center" style={screenStyle(layout)} onPointerDown={onTap}>
      {bar('top', 34)}
      <div className="overflow-hidden border-4 border-gray-600 opacity-45" style={{ gridArea: 'board', width: tile * 30 + 8, height: tile * 18 + 8, justifySelf: 'center' }}>
        {picture}
      </div>
      {kind === 'stack' && bar('bottom', 18 + 48 * rows - 4)}
      {kind === 'thumbs' && ['left', 'right'].map((area) => <div key={area} style={{ gridArea: area, width: THUMB }} />)}
    </div>
  );
}

/** How the parts of the game share the screen. */
export const screenStyle = (layout: Layout, hasThumbs = true): CSSProperties => ({
  gridTemplateAreas: AREAS[layout.kind],
  gap: GAP * layout.scale,
  padding: PAD,
  paddingBottom: hasThumbs ? spaceBelow(layout) : PAD,
});

interface PanelProps {
  layout: Layout;
  isFaint: boolean;
  chosen: ThumbButton | null;
  place: Place | null;
  usual: number;
  hasMoved: Moved;
  onSize: (size: number) => void;
  onHide: (isHidden: boolean) => void;
  /** Without a button: all of them. */
  onReset: (button?: ThumbButton) => void;
  onChange: (part: Partial<TouchSettings>) => void;
}

/** It lies on the board, and can be pushed away by its title. */
function EditorPanel({ layout, isFaint, chosen, place, usual, hasMoved, onSize, onHide, onReset, onChange }: PanelProps) {
  const { touch } = useStore(settings);
  const isSideways = turnOf(layout) === 'sideways';
  const width = Math.min(330, layout.width - 16);
  const [at, setAt] = useState({ x: (layout.width - width) / 2, y: isSideways ? 8 : 46 });
  const grip = useRef({ x: 0, y: 0 });
  const box = useRef<HTMLDivElement>(null);
  const small = '!px-2 !py-2 !text-[10px] whitespace-nowrap';
  const percent = (value: number) => `${Math.round(100 * value)}%`;
  const range = (label: string, value: number, min: number, max: number, text: string, set: (value: number) => void) => (
    <label className="grid grid-cols-[5.5rem_minmax(0,1fr)_2.8rem] items-center gap-2">
      {label}
      <input type="range" aria-label={label} aria-valuetext={text} min={min} max={max} step={0.01} value={value} onChange={(e) => set(Number(e.target.value))} />
      <span className="text-right text-white">{text}</span>
    </label>
  );
  return (
    <div
      ref={box}
      className={`absolute z-20 grid gap-2.5 border-4 border-gray-600 bg-gray-900 p-2.5 text-[10px] leading-4 text-gray-300 ${isFaint ? 'pointer-events-none opacity-15' : ''}`}
      style={{ left: at.x, top: at.y, width }}
    >
      <div className="flex items-center gap-2">
        <h2
          className="flex flex-1 cursor-grab touch-none items-center gap-2 self-stretch text-[11px] leading-4 text-yellow-300"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            grip.current = { x: e.clientX - at.x, y: e.clientY - at.y };
          }}
          onPointerMove={(e) => {
            if (e.buttons === 0) return;
            const height = box.current?.offsetHeight ?? 0;
            setAt({
              x: Math.max(0, Math.min(layout.width - width, e.clientX - grip.current.x)),
              y: Math.max(0, Math.min(layout.height - height, e.clientY - grip.current.y)),
            });
          }}
        >
          <Glyph name="grip" className="size-4 shrink-0 text-gray-500" />
          {chosen ? NAMES[chosen] : 'Buttons'}
        </h2>
        <Button className={small} disabled={Object.keys(hasMoved).length === 0} onClick={() => onReset()}>
          Reset all
        </Button>
        <Button look="go" className={small} data-main data-back onClick={() => app.state.update({ isArranging: false })}>
          Done
        </Button>
      </div>
      {chosen && place ? (
        <>
          {range('Size', place.size, BUTTON_SIZE.min, BUTTON_SIZE.max, percent(place.size / usual), onSize)}
          <div className="flex gap-2">
            {!isNeeded(chosen) && (
              <Button className={`flex-1 ${small}`} onClick={() => onHide(!place.isHidden)}>
                {place.isHidden ? 'Show it' : 'Hide it'}
              </Button>
            )}
            <Button className={`flex-1 ${small}`} disabled={!hasMoved[chosen]} onClick={() => onReset(chosen)}>
              Reset it
            </Button>
          </div>
        </>
      ) : (
        <>
          <p>Drag a button to move it, or tap it to change its size. {isSideways ? 'Upright' : 'Sideways'} your phone has its own layout: turn it to change that one.</p>
          {range('Visible', touch.opacity, LEAST_OPACITY, 1, percent(touch.opacity), (opacity) => onChange({ opacity }))}
          {isSideways && (
            <div className="flex items-center justify-between gap-2">
              Bigger game, with the buttons on it
              <Button
                role="switch"
                aria-checked={touch.isOver}
                aria-label="Bigger game"
                look={touch.isOver ? 'go' : 'stone'}
                className={`shrink-0 ${small}`}
                // Whoever has not said how well they want to see them gets to see the game through them.
                onClick={() => onChange({ isOver: !touch.isOver, ...(!touch.isOver && touch.opacity === 1 && { opacity: 0.55 }), ...(touch.isOver && touch.opacity === 0.55 && { opacity: 1 }) })}
              >
                {touch.isOver ? 'On' : 'Off'}
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
