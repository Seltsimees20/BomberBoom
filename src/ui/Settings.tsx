import { useEffect, useRef, useState, type ReactNode } from 'react';
import { app } from '../app/app';
import { ACTIONS, AIM_SPEEDS, DEFAULT_CONTROLS, changePads, keyAt, readControls, rebind, settings, type KeySlot } from '../app/settings';
import { useStore } from '../app/store';
import { OWN_SHOTS, OWN_SOUNDS, audio, soundOf, voice, type Microphone, type OwnSound } from '../audio/audio';
import { DEFAULT_ORDER, WEAPONS } from '../game/constants';
import { keyName, type PlayerKeys } from '../input/keyboard';
import { checkReach, type Reach } from '../net/check';
import type { Route } from '../net/mailbox';
import { checkRelay } from '../net/relay';
import { ICONS } from '../render/sprites';
import { useLoadouts } from './BuyMenu';
import { Glyph, type GlyphName } from './Glyph';
import { PadControls } from './PadControls';
import { MIC_NEWS, isProblem } from './Players';
import { MoveButtons, isTouch } from './TouchPad';
import { Button, Icon, Panel, PlayerTabs, Slider, SoundButton, Speed, Switch } from './parts';

const ACTION_NAMES: Record<keyof PlayerKeys, string> = {
  up: 'Up',
  down: 'Down',
  left: 'Left',
  right: 'Right',
  action: 'Fire',
  second: 'Secondary fire',
  take: 'Take from floor',
  prevWeapon: 'Weapon back',
  nextWeapon: 'Weapon next',
  pace: 'Walk (hold)',
};

type Capture = { waiting: KeySlot | null; listen(slot: KeySlot): void };

export function Settings() {
  const { usesPad } = useStore(app.state);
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
        <Button look="main" data-main data-back onClick={() => app.goBack()}>
          Done
        </Button>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 @3xl:grid-cols-[minmax(0,1fr)_370px] @7xl:grid-cols-[minmax(0,1fr)_370px_300px]">
        <div className="grid gap-5">
          {(!isTouch || usesPad) && <Controls capture={capture} />}
          {isTouch && (
            <Panel title="Buttons on the screen" side={<MoveButtons look="main" />}>
              <p className="mb-4 text-[10px] leading-5 text-gray-300">Put every button where your thumbs are, make it bigger or smaller, or hide it.</p>
              <KeyAim label="Aiming speed">How fast a crosshair moves while you hold the right pad. For the weapons that you can aim anywhere.</KeyAim>
            </Panel>
          )}
        </div>
        <div className="grid items-start gap-5 @xl:grid-cols-2 @3xl:col-start-1 @3xl:grid-cols-1 @5xl:grid-cols-2 @7xl:col-start-3 @7xl:row-start-1 @7xl:grid-cols-1">
          <Volume />
          <Connection />
        </div>
        <div className="@3xl:col-start-2 @3xl:row-span-2 @3xl:row-start-1 @7xl:row-span-1">
          <Weapons capture={capture} />
        </div>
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

/** How fast the keys move a crosshair, or the right pad of a phone. */
function KeyAim({ label, children }: { label: string; children: ReactNode }) {
  const { keyAim } = useStore(settings);
  return (
    <Speed label={label} value={keyAim} usual={1} {...AIM_SPEEDS} onChange={(value) => settings.update({ keyAim: value })}>
      {children}
    </Speed>
  );
}

function Controls({ capture }: { capture: Capture }) {
  const { usesPad } = useStore(app.state);
  const [isPad, setPad] = useState(isTouch || usesPad);
  /** Whose controller it is about. To begin with that of whoever has come here with one. */
  const [player, setPlayer] = useState(() => (app.lastPad ? app.playerOf(app.lastPad) : 0));
  const tab = (glyph: GlyphName, name: string, pad: boolean) => (
    <button
      type="button"
      role="tab"
      aria-selected={pad === isPad}
      className={`tile-edge flex items-center gap-2.5 px-3 py-1.5 text-[10px] ${pad === isPad ? 'border-yellow-600 bg-yellow-500 text-gray-950' : 'border-gray-800 bg-gray-700 text-white hover:bg-gray-600'}`}
      onClick={() => {
        app.click();
        setPad(pad);
      }}
    >
      <Glyph name={glyph} className="size-[18px]" />
      {name}
    </button>
  );
  return (
    <Panel
      title="Controls"
      side={
        <Button onClick={() => (isPad ? changePads(player, { maps: {}, aim: 1 }) : settings.update({ controls: DEFAULT_CONTROLS, keyAim: 1 }))}>
          {isPad ? `Reset P${player + 1}` : 'Reset'}
        </Button>
      }
    >
      {!isTouch && (
        <div role="tablist" aria-label="Controls for" className="mb-3 flex flex-wrap gap-1.5">
          {tab('keyboard', 'Keyboard and mouse', false)}
          {tab('gamepad', 'Controller', true)}
        </div>
      )}
      {isPad ? <PadControls player={player} onChange={setPlayer} /> : <KeyControls capture={capture} />}
    </Panel>
  );
}

function KeyControls({ capture }: { capture: Capture }) {
  const { controls, friendly } = useStore(settings);
  return (
    <>
      <p className="mb-4 border-l-4 border-yellow-600 pl-3 text-[10px] leading-5 text-gray-300">
        Alone at the keyboard, you move with Player 1's keys, and look and aim with Player 2's or with the mouse. How fast the
        walk key makes you is up to the host.
      </p>
      <div className="mb-4 grid gap-x-8 gap-y-4 border-b-4 border-gray-800 pb-4 @xl:grid-cols-2">
        <Switch label="Keyboard friendly" on={friendly} onChange={(on) => settings.update({ friendly: on })}>
          {friendly
            ? 'While the mouse lies still, you look where you move. Move it or click to look there instead.'
            : 'Off: moving does not turn you. On: you look where you move while the mouse lies still.'}
        </Switch>
        <div className="pt-1.5">
          <KeyAim label="Aiming with the arrow keys">How fast they move a crosshair. 2 is twice as fast.</KeyAim>
        </div>
      </div>
      <p className="mb-2 min-h-5 text-[10px] leading-5 text-gray-400" role="status">
        {capture.waiting ? (
          <span className="text-yellow-200">Press the new key, or Esc to keep the old one.</span>
        ) : (
          'Click a key to change it. If it is already in use, the two swap.'
        )}
      </p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[540px] border-separate border-spacing-x-2 border-spacing-y-1 text-left text-[10px]">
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
        {([['buy', 'Buy menu'], ['pause', 'Pause'], ['mute', 'Sound'], ['talk', 'Talk (hold)']] as const).map(([global, label]) => (
          <span key={global} className="flex items-center gap-4">
            {label}
            <KeyButton slot={{ global }} label={label} capture={capture} className="w-24" />
          </span>
        ))}
      </div>
    </>
  );
}

function Volume() {
  const { music, sfx, voices } = useStore(settings);
  const range = { min: 0, max: 1, step: 0.01 };
  return (
    <Panel title="Sound" side={<SoundButton />}>
      <div className="grid gap-5">
        <Slider label="Music" text={`${Math.round(music * 100)}`} value={music} {...range} onChange={(value) => settings.update({ music: value })} />
        <Slider
          label="Effects"
          text={`${Math.round(sfx * 100)}`}
          value={sfx}
          {...range}
          onChange={(value) => settings.update({ sfx: value })}
          onDone={() => app.click()}
        />
        <Slider label="Voice chat" text={`${Math.round(voices * 100)}`} value={voices} {...range} onChange={(value) => settings.update({ voices: value })}>
          How loud the others are. You hear them also when the sound of the game is off.
        </Slider>
      </div>
      <Microphones />
      <OwnSounds />
    </Panel>
  );
}

/** Which microphone the others hear, and whether it hears anything itself. */
function Microphones() {
  const { microphone } = useStore(settings);
  const { mic, isTesting, isListening } = useStore(voice.state);
  const [found, setFound] = useState<Microphone[] | null>(null);
  // Browsers tell the names only once they have let us listen, and some keep them to themselves again afterwards.
  useEffect(() => {
    let isOver = false;
    const look = () => void voice.microphones().then((all) => all && !isOver && setFound(all));
    look();
    navigator.mediaDevices?.addEventListener('devicechange', look);
    return () => {
      isOver = true;
      navigator.mediaDevices?.removeEventListener('devicechange', look);
    };
  }, [isListening]);
  useEffect(() => () => voice.test(false), []);

  const chosen = microphone && (found?.find(({ id }) => id === microphone.id) ?? found?.find(({ name }) => name === microphone.name));
  const all: (Microphone | null)[] = [null, ...(found ?? []), ...(microphone && !chosen ? [microphone] : [])];
  const now = chosen ?? microphone;
  const hasNone = found?.length === 0 && !isListening;
  const canChoose = all.length > 1;
  return (
    <section id="microphone" aria-label="Microphone" className="mt-5 border-t-4 border-gray-800 pt-4">
      <h3 className="text-xs text-yellow-300">Microphone</h3>
      {!navigator.mediaDevices?.getUserMedia ? (
        <p className="mt-1.5 text-[10px] leading-4 text-gray-400">This browser cannot use a microphone here.</p>
      ) : (
        <>
          <p className={`mt-1.5 text-[10px] leading-4 ${isProblem(mic) ? 'text-red-300' : 'text-gray-400'}`} role="status">
            {MIC_NEWS[mic] ??
              (hasNone
                ? 'There is none. Connect one, and it shows up here.'
                : isListening
                  ? 'Say something. The bar is green when the others would hear you.'
                  : `For the voice chat in online rooms.${canChoose ? '' : ' Your browser asks for permission first.'}`)}
          </p>
          {canChoose && (
            <div role="radiogroup" aria-label="Microphone" className="mt-3 grid grid-cols-[minmax(0,1fr)] gap-1.5">
              {all.map((one) => {
                const isNow = one?.id === now?.id;
                return (
                  <button
                    key={one?.id ?? ''}
                    type="button"
                    role="radio"
                    aria-checked={isNow}
                    className={`tile-edge px-2.5 py-2 text-left text-[10px] leading-4 [overflow-wrap:anywhere] ${
                      isNow ? 'border-yellow-600 bg-yellow-500 text-gray-950' : 'border-gray-800 bg-gray-700 text-white hover:bg-gray-600'
                    }`}
                    onClick={() => {
                      app.click();
                      settings.update({ microphone: one });
                    }}
                  >
                    {one?.name ?? 'Default'}
                    {isNow && found && microphone && !chosen && <span className="block">Not connected</span>}
                  </button>
                );
              })}
            </div>
          )}
          {isListening && <Meter />}
          {/* While the others hear it, the bar moves anyway. */}
          {!hasNone && (mic !== 'on' || isTesting) && (
            <Button
              className="mt-3 w-full !px-2.5 !py-1.5 !text-[10px]"
              look={isTesting ? 'leave' : 'stone'}
              onClick={() => voice.test(!isTesting)}
            >
              {isTesting ? 'Stop the test' : canChoose ? 'Test the microphone' : 'Choose a microphone'}
            </Button>
          )}
        </>
      )}
    </section>
  );
}

/** How loud the microphone is: from a quiet room, at -60 dB, to somebody who shouts, at -10 dB. */
function Meter() {
  const { loud, isOpen } = useStore(voice.meter);
  const share = Math.min(1, Math.max(0, (20 * Math.log10(loud + 1e-6) + 60) / 50));
  return (
    <div data-meter={isOpen ? 'open' : 'closed'} aria-hidden="true" className="mt-3 h-4 border-2 border-gray-800 bg-gray-950">
      <div className={`h-full origin-left transition-transform duration-75 ${isOpen ? 'bg-green-500' : 'bg-gray-500'}`} style={{ transform: `scaleX(${share.toFixed(3)})` }} />
    </div>
  );
}

const OWN_NAMES: Record<OwnSound, string> = {
  planting: 'Planting', planted: 'Planted', defusing: 'Defusing', defused: 'Defused', t: 'Terrorists win', ct: 'Counter-terrorists win',
  pistol: 'Pistol', duals: 'Dual pistols', burstpistol: 'Burst pistol', autopistol: 'Auto pistol', revolver: 'Revolver',
  smg: 'Submachine gun', shotgun: 'Shotgun', silencedsmg: 'Silenced SMG', autoshotgun: 'Auto shotgun', rocket: 'Rocket launcher', machinegun: 'Machine gun',
  scout: 'Scout rifle', lightrifle: 'Light rifle', rifle: 'Rifle', silencedrifle: 'Silenced rifle', sniper: 'Sniper rifle', autosniper: 'Auto sniper',
};

/** The voices and the guns of bomb plant mode can be any file that somebody has. */
function OwnSounds() {
  const files = useStore(audio.files);
  const input = useRef<HTMLInputElement>(null);
  /** Which of them a file is being chosen for. */
  const target = useRef<OwnSound>('planting');
  const [problem, setProblem] = useState<string | null>(null);
  const [hasGuns, setGuns] = useState(false);
  useEffect(() => void audio.load(), []);
  const listen = (name: OwnSound) => {
    if (settings.get().muted) settings.update({ muted: false }); // whoever wants to hear it needs the sound
    audio.stop(...OWN_SOUNDS);
    audio.play(soundOf(name));
  };
  const take = async (file: File | undefined) => {
    if (!file) return;
    const name = target.current;
    const wrong = await audio.choose(name, file);
    setProblem(wrong);
    if (!wrong) listen(name);
  };
  const small = '!px-2.5 !py-1.5 !text-[10px]';
  const list = (names: readonly OwnSound[]) => (
    <ul className="grid grid-cols-[minmax(0,1fr)] gap-2.5">
      {names.map((name) => (
        <li key={name} className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[10px]">
          <span className="flex-1 text-gray-200">{OWN_NAMES[name]}</span>
          <Button className={small} aria-label={`Play the sound: ${OWN_NAMES[name]}`} title="Play" onClick={() => listen(name)}>
            <Glyph name="play" className="size-3" />
          </Button>
          <Button
            className={small}
            aria-label={`Choose a file: ${OWN_NAMES[name]}`}
            onClick={() => {
              target.current = name;
              input.current?.click();
            }}
          >
            {files[name] ? 'Change' : 'Choose'}
          </Button>
          {files[name] && (
            <Button
              look="leave"
              className={small}
              aria-label={`Remove your file: ${OWN_NAMES[name]}`}
              title="Back to the sound of the game"
              onClick={() => {
                audio.forget(name);
                setProblem(null);
              }}
            >
              x
            </Button>
          )}
          {files[name] && (
            <span className="w-full truncate leading-4 text-gray-400" title={files[name]}>
              {files[name]}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
  return (
    <section aria-label="Sounds of Bomb plant" className="mt-5 border-t-4 border-gray-800 pt-4">
      <h3 className="text-xs text-yellow-300">Bomb plant</h3>
      <p className={`mt-1.5 mb-3 text-[10px] leading-4 ${problem ? 'text-orange-300' : 'text-gray-400'}`} role="status">
        {problem ?? 'You can use your own files for these sounds, such as WAV or MP3. Only you hear them.'}
      </p>
      <input
        ref={input}
        type="file"
        accept="audio/*,.wav,.mp3,.ogg,.m4a,.aac,.flac"
        hidden
        aria-label="Sound file"
        onChange={(e) => {
          void take(e.target.files?.[0]);
          e.target.value = ''; // or the same file could not be chosen again
        }}
      />
      {list(OWN_SOUNDS)}
      <Button
        className={`${small} my-3 w-full`}
        aria-expanded={hasGuns}
        onClick={() => {
          if (settings.get().muted) settings.update({ muted: false });
          audio.wantGuns();
          setGuns(!hasGuns);
        }}
      >
        {hasGuns ? 'Hide the guns' : 'Sounds of the guns'}
      </Button>
      {hasGuns && list(OWN_SHOTS)}
    </section>
  );
}

const good = 'text-green-400';
const doubtful = 'text-orange-300';
const bad = 'text-red-400';
const busy = 'text-gray-400';

type Status = [text: string, tone: string];

/** While one of the services works, it does not matter that another one does not. */
function routeStatus({ state, echo }: Route, isEnough: boolean): Status {
  if (state === 'down') return ['No answer', isEnough ? busy : bad];
  if (state === 'asking' || echo === 'waiting' || echo === null) return ['Checking...', busy];
  return echo === 'lost' ? ['Loses messages', isEnough ? busy : doubtful] : [`Works, ${echo} ms`, good];
}

const CHECKING: Status = ['Checking...', busy];

const REACH: Record<Reach, Status> = {
  open: ['Works', good],
  strict: ['Not always', doubtful],
  blocked: ['Blocked here', doubtful],
};

type RelayResult = Awaited<ReturnType<typeof checkRelay>>;

const relayStatus = (relay: RelayResult): Status =>
  relay === 'none' ? ['Not set up', busy] : relay === 'down' ? ['No answer', bad] : [`Works, ${relay} ms`, good];

/** What it all means, in one sentence. */
function verdict(hasInvites: boolean, reach: Reach, relay: RelayResult): Status {
  if (!hasInvites) return ['Usernames and invites do not get through on this network.', bad];
  if (typeof relay === 'number') return ['All good. You can play online with everybody.', good];
  if (reach === 'open') return ['All good on your side. If a friend cannot connect, let them check here too.', good];
  return ['This network blocks some or all direct games, and this site has no relay to help. Its owner can add one: see the README.', doubtful];
}

/** Shows what works from this network, for when an invite or a connection does not get through. */
function Connection() {
  const { routes } = useStore(app.state);
  const [checked, setChecked] = useState(false);
  const [reach, setReach] = useState<Reach | null>(null);
  const [relay, setRelay] = useState<RelayResult | null>(null);
  const check = () => {
    app.testRoutes();
    setChecked(true);
    setReach(null);
    setRelay(null);
    void checkReach().then(setReach, () => setReach('blocked'));
    void checkRelay().then(setRelay, () => setRelay('down'));
  };
  const hasInvites = routes.some((route) => typeof route.echo === 'number');
  const line = (name: string, [text, tone]: Status) => (
    <li key={name} className="flex justify-between gap-4">
      <span className="text-gray-200">{name}</span>
      <span className={tone}>{text}</span>
    </li>
  );
  const result = checked && reach && relay !== null ? verdict(hasInvites, reach, relay) : null;
  return (
    <Panel
      title="Online"
      side={
        <Button disabled={routes.length === 0} onClick={check}>
          Check
        </Button>
      }
    >
      <p className={`mb-4 min-h-10 text-[10px] leading-5 ${result ? result[1] : 'text-gray-400'}`} role="status">
        {result ? result[0] : routes.length === 0 ? 'Pick a username first. Then you can check your connection here.' : 'Finds out whether you can play online from this network.'}
      </p>
      {routes.length > 0 && (
        <>
          <h3 className="mb-2 text-[10px] text-yellow-200">Usernames and invites</h3>
          <ul className="grid gap-2 text-[10px]">{routes.map((route) => line(route.name, routeStatus(route, hasInvites)))}</ul>
          <p className="mt-2 text-[10px] leading-5 text-gray-400">One that works is enough.</p>
        </>
      )}
      {checked && (
        <>
          <h3 className="mt-4 mb-2 text-[10px] text-yellow-200">The game itself</h3>
          <ul className="grid gap-2 text-[10px]">
            {line('Straight to friends', reach ? REACH[reach] : CHECKING)}
            {line('Over the relay', relay === null ? CHECKING : relayStatus(relay))}
          </ul>
        </>
      )}
    </Panel>
  );
}

/** The loadout of each player at this computer: in which order, and with which keys. What is in it is
 *  chosen in the buy menu. */
function Weapons({ capture }: { capture: Capture }) {
  const { orders, controls } = useStore(settings);
  const { loadouts } = useLoadouts();
  const [player, setPlayer] = useState(0);
  const loadout = loadouts[player];
  const [dragging, setDragging] = useState<number | null>(null);

  const change = (order: number[]) => orders.map((old, i) => (i === player ? order : old));
  /** The bomb stays in the first slot. */
  const move = (from: number, to: number) => {
    if (from < 1 || to < 1 || to >= loadout.length || from === to) return;
    const order = orders[player];
    const others = order.filter((weapon) => weapon !== loadout[from]);
    settings.update({ orders: change(others.toSpliced(order.indexOf(loadout[to]), 0, loadout[from])) });
  };
  const reset = () =>
    settings.update({
      orders: change(DEFAULT_ORDER),
      ...(player === 0 && { controls: readControls({ ...controls, weapons: DEFAULT_CONTROLS.weapons }) }),
    });

  return (
    <Panel title="Loadout" side={<Button onClick={reset}>Reset</Button>}>
      {!isTouch && (
        <div className="mb-4">
          <PlayerTabs label="Whose loadout" player={player} onChange={setPlayer} />
        </div>
      )}
      {!isTouch && (
        <p className="mb-3 text-[10px] leading-5 text-gray-400">
          Drag to change the order. The bomb stays first.{player === 0 && ' Click a key to change it.'}
        </p>
      )}
      <ol className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
        {loadout.map((weapon, place) => (
          <li
            key={weapon}
            draggable={place > 0}
            onDragStart={(e) => {
              e.dataTransfer.effectAllowed = 'move';
              e.dataTransfer.setData('text/plain', WEAPONS[weapon].name);
              setDragging(place);
            }}
            onDragOver={(e) => {
              e.preventDefault();
              if (dragging === null || dragging === place || place === 0) return;
              move(dragging, place);
              setDragging(place);
            }}
            onDrop={(e) => e.preventDefault()}
            onDragEnd={() => setDragging(null)}
            className={`flex items-center gap-2 border-2 px-2 py-1 text-[10px] ${place > 0 ? 'cursor-grab' : ''} ${
              dragging === place ? 'border-yellow-400 bg-yellow-400/20' : 'border-gray-700 bg-gray-800'
            }`}
          >
            {!isTouch &&
              (player === 0 ? (
                <KeyButton slot={{ weapon: place }} label={`Weapon ${place + 1}, now ${WEAPONS[weapon].name}`} capture={capture} className="w-14 shrink-0 !bg-gray-950" />
              ) : (
                <span className="w-6 shrink-0 text-center text-gray-400">{place + 1}</span>
              ))}
            <Icon name={ICONS[weapon]} className="size-7 shrink-0" />
            <span className="min-w-0 flex-1 truncate">{WEAPONS[weapon].name}</span>
            {([['↑', -1, 'up'], ['↓', 1, 'down']] as const).map(([sign, step, word]) => (
              <button
                key={word}
                type="button"
                aria-label={`Move ${WEAPONS[weapon].name} ${word}`}
                disabled={place === 0 || place + step === 0 || place + step >= loadout.length}
                className="grid size-7 place-items-center bg-gray-700 text-xs hover:bg-gray-600 disabled:opacity-30"
                onClick={() => {
                  app.click();
                  move(place, place + step);
                }}
              >
                {sign}
              </button>
            ))}
          </li>
        ))}
      </ol>
      <Button look="main" className="mt-4 w-full" onClick={() => app.openBuyMenu(player)}>
        Buy menu
      </Button>
    </Panel>
  );
}
