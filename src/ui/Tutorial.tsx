// How to play: a chapter for every game, and for everything else there is. The pictures are little films, in which
// the real game runs, see scenes.ts.

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { app } from '../app/app';
import { settings } from '../app/settings';
import { useStore } from '../app/store';
import { BACK_TICKS, SAFE_TICKS, TPS, WEAPON, WEAPONS, blocksBefore, pickupOf, type WeaponId } from '../game/constants';
import { MODES } from '../game/modes';
import { SHOTS } from '../game/player';
import { BLOCK, GEAR_SLOT, GRENADE_SLOT, RIFLE, SMOKE } from '../game/plant';
import { ABOUT, SHOP } from '../game/shop';
import { TEAMS } from '../game/teams';
import { keyName, moveKeys } from '../input/keyboard';
import type { GameKind } from '../play/messages';
import { Film, SCENES, type Caption, type Cue, type SceneName } from '../play/scenes';
import type { Frame, HudHill } from '../play/session';
import { sight, sightAlong } from '../play/sight';
import { Renderer } from '../render/renderer';
import { ICONS, SPRITES, dataUrl, type SpriteName } from '../render/sprites';
import { HillTimer } from './Game';
import { Glyph } from './Glyph';
import { PriceList, dollars } from './Plant';
import { isTouch } from './TouchPad';
import { Button, Face, Icon, Keys } from './parts';

type Chapter = GameKind | 'basics' | 'controls' | 'weapons' | 'loadout' | 'friends' | 'host';

interface Entry {
  id: Chapter;
  name: string;
  icon: ReactNode;
  Page: () => ReactNode;
  /** The game in which it can be tried out against bots. */
  tries?: GameKind;
}

const CHAPTERS: Entry[] = [
  { id: 'basics', name: 'The basics', icon: <Icon name="bomb" className="size-6" />, Page: Basics, tries: 'last' },
  { id: 'controls', name: 'Controls', icon: <Glyph name={isTouch ? 'aim' : 'keyboard'} className="size-5" />, Page: Controls, tries: 'last' },
  { id: 'last', name: 'Last man standing', icon: <Icon name="gun" className="size-6" />, Page: Last, tries: 'last' },
  {
    id: 'wipeout',
    name: 'Team wipeout',
    icon: (
      <span className="flex">
        <Face color={TEAMS[0].colors[0]} dir={4} className="size-5" />
        <Face color={TEAMS[1].colors[0]} dir={3} className="-ml-1.5 size-5" />
      </span>
    ),
    Page: Wipeout,
    tries: 'wipeout',
  },
  { id: 'hill', name: 'King of the hill', icon: <Icon name="crown" className="size-6" />, Page: Hill, tries: 'hill' },
  { id: 'plant', name: 'Bomb plant', icon: <img src={dataUrl(SPRITES.c4)} alt="" className="size-6" />, Page: BombPlant, tries: 'plant' },
  { id: 'weapons', name: 'All weapons', icon: <Icon name="rocket" className="size-6" />, Page: Weapons, tries: 'last' },
  { id: 'loadout', name: 'Loadout and items', icon: <Glyph name="cart" className="size-5" />, Page: Loadout, tries: 'last' },
  { id: 'friends', name: 'With friends', icon: <Face color="#38a169" className="size-6" />, Page: Friends },
  { id: 'host', name: 'For the host', icon: <Glyph name="dice" className="size-5" />, Page: Host },
];

export function Tutorial() {
  const { room, nameState } = useStore(app.state);
  const [open, setOpen] = useState<Chapter>(room?.game ?? 'basics');
  const at = CHAPTERS.findIndex(({ id }) => id === open);
  const { name, Page, tries } = CHAPTERS[at];
  const needsName = tries === 'plant' && nameState !== 'mine';
  const next = CHAPTERS[at + 1];
  const go = (id: Chapter) => {
    setOpen(id);
    scrollTo(0, 0);
  };
  return (
    <main className="@container w-full">
      <div className="sticky top-0 z-10 flex items-center justify-between gap-4 bg-soot py-3">
        <h1 className="text-base text-yellow-300 @3xl:text-2xl">How to play</h1>
        <Button look="main" data-main data-back onClick={() => app.goBack()}>
          Done
        </Button>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 pt-1 @3xl:grid-cols-[212px_minmax(0,1fr)]">
        <nav aria-label="Chapters" className="grid grid-cols-3 gap-1.5 @3xl:sticky @3xl:top-[72px] @3xl:grid-cols-1">
          {CHAPTERS.map(({ id, name, icon }) => (
            <button
              key={id}
              type="button"
              aria-current={id === open ? 'page' : undefined}
              data-first={id === open || undefined}
              className={`tile-edge flex min-h-11 items-center gap-x-3 gap-y-1.5 px-2.5 py-1.5 text-left text-[10px] leading-4 @max-3xl:flex-col @max-3xl:justify-center @max-3xl:px-1 @max-3xl:text-center ${
                id === open ? 'border-yellow-600 bg-yellow-500 text-gray-950' : 'border-gray-800 bg-gray-700 text-white hover:bg-gray-600'
              }`}
              onClick={() => {
                app.click();
                go(id);
              }}
            >
              <span className="grid w-8 shrink-0 place-items-center">{icon}</span>
              {name}
            </button>
          ))}
        </nav>
        <section className="border-4 border-gray-700 bg-gray-900 p-4">
          <h2 className="mb-4 text-base text-yellow-300">{name}</h2>
          <Page key={open} />
          <div className="mt-5 flex flex-wrap justify-end gap-3 border-t-4 border-gray-800 pt-4">
            {!room && tries && !needsName && (
              <Button look="go" onClick={() => app.tryOut(tries)}>
                {tries === 'last' ? 'Try it against an easy bot' : 'Try it with easy bots'}
              </Button>
            )}
            {!room && needsName && <p className={`${TEXT} self-center`}>Pick a username on the first page, and you can try it with bots here.</p>}
            {next && <Button onClick={() => go(next.id)}>{`Next: ${next.name}`}</Button>}
          </div>
        </section>
      </div>
    </main>
  );
}

// --- Films -----------------------------------------------------------------------

/** For everybody who does not want things to move by themselves: they only run after a click. */
const isCalm = matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The keys to press, as somebody has them who is alone at this computer. */
function useCues(): Record<Cue, string> {
  const { controls } = useStore(settings);
  const [walk] = controls.players;
  if (isTouch) return { walk: 'Left pad', aim: 'Right pad', fire: 'Fire', second: 'Satchel', take: 'Take', use: 'Take' };
  return { walk: moveKeys(walk).join(' '), aim: 'Mouse', fire: 'Click', second: keyName(walk.second), take: keyName(walk.take), use: keyName(walk.take) };
}

/** Where the next shot would go, as in the game. */
function withSight(frame: Frame): Frame {
  const [me] = frame.players;
  if (!me.mine || !me.alive || (!me.soldier && SHOTS[me.weapon] === undefined)) return frame;
  const target = me.soldier ? sightAlong(frame, me, () => false) : sight(frame, me);
  return target ? { ...frame, sights: [{ slot: me.slot, ...target }] } : frame;
}

/** One of the films, again and again, for as long as it is in view. */
function Show({ name, label }: { name: SceneName; label: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const cues = useCues();
  const [{ text, cue }, setCaption] = useState<Caption>({ text: '', cue: null });
  const [isOn, setOn] = useState(!isCalm);
  const [hill, setHill] = useState<HudHill | null>(null);
  const { rows } = SCENES[name];
  const [cols, height] = [rows[0].length, rows.length];
  useEffect(() => {
    const picture = canvas.current!;
    const renderer = new Renderer(picture, cols, height);
    let film = new Film(SCENES[name], renderer.effect);
    let isSeen = false;
    let id = 0;
    const observer = new IntersectionObserver(([entry]) => {
      isSeen = entry.isIntersecting;
    });
    observer.observe(picture);
    const loop = () => {
      id = requestAnimationFrame(loop);
      if (!isSeen) return;
      const now = performance.now();
      if (film.isOver) film = new Film(SCENES[name], renderer.effect);
      if (isOn) film.advance(now);
      setCaption(film.caption);
      if (film.session.world.hill) setHill(film.session.hud().hill);
      // The menus are scaled to the window. This is how big it really is.
      renderer.resize((picture.getBoundingClientRect().width * devicePixelRatio) / cols);
      renderer.draw(withSight(film.session.frame(now)), isOn ? now : 0, film.view);
    };
    loop();
    return () => {
      cancelAnimationFrame(id);
      observer.disconnect();
    };
  }, [name, isOn]);
  return (
    <figure className="border-4 border-gray-800">
      <div className="@container relative">
        <canvas ref={canvas} role="img" aria-label={label} className="block w-full" style={{ aspectRatio: `${cols} / ${height}` }} />
        {hill && (
          <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-center gap-[3em]" style={{ height: `${100 / height}%`, fontSize: `${38 / cols}cqw` }}>
            {hill.held.map((_, team) => (
              <HillTimer key={team} hill={hill} side={team} name={`${TEAMS[team].name} team`} color={TEAMS[team].colors[0]} isRight={team > 0} />
            ))}
          </div>
        )}
        {!isOn && (
          <Button look="main" className="absolute inset-0 m-auto h-fit w-fit" onClick={() => setOn(true)}>
            Play
          </Button>
        )}
      </div>
      <figcaption className="flex min-h-[60px] items-center @3xl:min-h-11 gap-2 bg-gray-950 px-3 py-1.5 text-[10px] leading-4 text-gray-100">
        {cue && (
          <span className="shrink-0">
            <Keys names={[cues[cue]]} />
          </span>
        )}
        {text}
      </figcaption>
    </figure>
  );
}

// --- Parts of a page ---------------------------------------------------------------

const TEXT = 'text-[10px] leading-[18px] text-gray-200';

const Columns = ({ children, className = '' }: { children: ReactNode; className?: string }) => (
  <div className={`grid grid-cols-[minmax(0,1fr)] items-start gap-x-6 gap-y-5 @3xl:grid-cols-2 ${className}`}>{children}</div>
);

function Part({ title, children, className = '' }: { title: string; children: ReactNode; className?: string }) {
  return (
    <div className={className}>
      <h3 className="mb-1.5 text-xs text-yellow-200">{title}</h3>
      <div className={`grid gap-2 ${TEXT}`}>{children}</div>
    </div>
  );
}

/** A film, and what there is to say about it. */
const Lesson = ({ show, title, children }: { show: SceneName; title: string; children: ReactNode }) => (
  <div className="grid gap-2.5">
    <Show name={show} label={title} />
    <Part title={title}>{children}</Part>
  </div>
);

function Table({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return (
    <table className={`w-full text-left ${TEXT}`}>
      <thead>
        <tr className="text-gray-400">
          {head.map((name) => (
            <th key={name} className="pr-3 pb-1 font-normal">
              {name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((cells, i) => (
          <tr key={i} className="border-t-2 border-gray-800 align-top">
            {cells.map((cell, n) => (
              <td key={n} className={`py-1.5 pr-3 ${n === 0 ? 'text-white' : ''}`}>
                {cell}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** A picture and a word. */
const Thing = ({ icon, children }: { icon: SpriteName; children: ReactNode }) => (
  <span className="flex items-center gap-2">
    <Icon name={icon} className="size-5 shrink-0" />
    {children}
  </span>
);

const Tip = ({ children }: { children: ReactNode }) => <p className="border-l-4 border-yellow-500 bg-gray-800 px-3 py-2 text-[10px] leading-[18px] text-yellow-100">{children}</p>;

// --- The chapters -------------------------------------------------------------------

function Basics() {
  return (
    <Columns>
      <Lesson show="bomb" title="Bombs">
        <p>A bomb goes off after 3 seconds. Walls stop the fire, and so does the first block in every direction. It can hit you too.</p>
      </Lesson>
      <Lesson show="chain" title="Chain reactions">
        <p>A bomb sets off every other bomb and every satchel that it reaches. A bullet that hits a bomb sets it off as well.</p>
      </Lesson>
      <Lesson show="hit" title="One hit">
        <p>Everything that hits you is deadly, your own weapons too. The last one who is alive wins the round.</p>
      </Lesson>
      <Lesson show="swap" title="Things on the floor">
        <p>Touch something to pick it up. Explosions destroy what lies on the floor, so be quick.</p>
      </Lesson>
    </Columns>
  );
}

function Controls() {
  const { controls } = useStore(settings);
  const [walk, look] = controls.players;
  const key = (...codes: string[]) => <Keys names={codes.map(keyName)} />;
  const [first, last] = [controls.weapons[0], controls.weapons[5]];
  const keyboard: [string, ReactNode, string][] = [
    ['Move', <Keys names={moveKeys(walk)} />, 'Left stick'],
    ['Look and aim', <>Mouse or <Keys names={moveKeys(look)} /></>, 'Right stick'],
    ['Fire', <>Click, {key(walk.action)}or {key(look.action)}</>, 'RT or A'],
    ['Set off your satchels', <>Right click, {key(walk.second)}or {key(look.second)}</>, 'LT or B'],
    ['Weapon', <>{key(first)}to {key(last)}or {key(walk.prevWeapon, walk.nextWeapon)}</>, 'LB and RB'],
    ['Take, plant, defuse', key(walk.take), 'X'],
    ['Walk (hold)', key(walk.pace), 'Left stick, pressed'],
    ['Buy menu', key(controls.buy), 'Y'],
    ['Pause', <>{key(controls.pause)}or <Keys names={['Esc']} /></>, 'Start'],
    ['Score in Bomb plant (hold)', key('Tab'), ''],
  ];
  const touch = [
    ['Move', 'The left pad'],
    ['Look and aim', 'The right pad'],
    ['Fire', 'The red button, or tap where an aimed weapon should go'],
    ['Weapon', 'The two arrows, or tap the weapon'],
    ['Set off your satchels', 'The button with the satchel'],
    ['Take, plant, defuse', 'The button next to it. It turns yellow when there is something to do'],
    ['Walk', 'The small figure in the corner of the left pad: on or off'],
    ['Buy menu', 'The cart'],
  ];
  return (
    <Columns className="@3xl:!grid-cols-[318px_minmax(0,1fr)]">
      <div className="grid gap-4">
        <Lesson show="move" title="Moving and looking">
          <p>Moving never turns you. You keep looking where you aimed last.</p>
          {!isTouch && <p>If you would rather look where you walk, switch on Keyboard friendly in the settings.</p>}
        </Lesson>
        <Part title="Weapons that you aim">
          <p>Airstrike, fortification, teleport, implosion and flashbang have a crosshair that can go anywhere. Everything else flies up, down, left or right.</p>
        </Part>
      </div>
      <div className="grid gap-4">
        {isTouch ? <Table head={['', 'On the screen']} rows={touch} /> : <Table head={['', 'Keyboard and mouse', 'Controller']} rows={keyboard} />}
        <p className={TEXT}>
          {isTouch
            ? 'You can move every button to where your thumbs are, make it bigger or smaller, or hide it: in the settings, or when you pause the game. You can also connect a controller.'
            : 'The names are those on an Xbox controller. On other ones it is the button in the same place. When several people play at one computer, everybody has keys or a controller of their own.'}
        </p>
        <p className={TEXT}>Auto clickers do not pay off here. The game notices when a program clicks for you, and then you have to spin a wheel with nothing good on it.</p>
        <Button className="justify-self-start" onClick={() => app.go('settings')}>
          See and change everything
        </Button>
      </div>
    </Columns>
  );
}

function Last() {
  return (
    <div className="grid gap-5">
      <Columns>
        <Show name="last" label="Four bots play a round" />
        <div className="grid gap-4">
          <Part title="How you win">
            <p>Be the last one who is alive. The score at the top counts the rounds that everybody has won.</p>
            <p>If your own weapon gets you and everybody else who is left at the same moment, you win too.</p>
          </Part>
          <Part title="Teams">
            <p>The host can make 2 teams of up to 4 players, or 4 teams of 2. Then the last team wins.</p>
            <p>Your team&apos;s weapons do not hurt you, unless the host switches on friendly fire. Your own always do.</p>
          </Part>
        </div>
      </Columns>
      <Columns>
        <Part title="Bots">
          <p>Not enough people? The host clicks Add bot in the lobby. That works in every game. A click on Easy, Normal or Hard next to its name changes how well it plays.</p>
          <Table
            head={['Level', 'What it does']}
            rows={[
              [<span className="text-green-300">Easy</span>, 'Is slow, and only uses bombs and the gun.'],
              [<span className="text-yellow-300">Normal</span>, 'Uses rockets, satchels, airstrikes and carpet bombs too.'],
              [<span className="text-red-300">Hard</span>, 'Uses nearly everything, is quick, and dodges bullets.'],
            ]}
          />
        </Part>
        <Part title="Modes">
          <p>The mode says what everybody starts with. The host picks it in the lobby.</p>
          <Table
            head={['Mode', 'At the start']}
            rows={[
              ['Normal', 'Some of everything in your loadout.'],
              ['Infinite', 'One bomb at a time, and as much of everything else as you like.'],
              ['Hard', 'One bomb. You find the rest in the blocks.'],
              ['Custom 1 and 2', 'Whatever the host likes.'],
            ]}
          />
        </Part>
      </Columns>
    </div>
  );
}

const seconds = (ticks: number) => `${ticks / TPS} seconds`;

function Wipeout() {
  return (
    <div className="grid gap-5">
      <Columns>
        <Show name="wipeout" label="Two teams of two" />
        <div className="grid gap-4">
          <Part title="How you win">
            <p>2 teams of up to 4 players, or 4 teams of 2. The last team wins the round.</p>
            <p>When everybody in a team is dead at the same time, that team is out. As long as one of them is alive, the others come back.</p>
          </Part>
          <Part title="How long it takes">
            <Table head={['Players in the team', 'You are back after']} rows={[2, 3, 4].map((size) => [size, seconds(size * BACK_TICKS)])} />
          </Part>
        </div>
      </Columns>
      <Columns>
        <Part title="When you come back">
          <p>{`You start again right on a teammate, with what everybody has at the start. For ${seconds(SAFE_TICKS)} you flicker, and nothing can hurt you.`}</p>
          <p>What you had before lies where you died, for anybody to take.</p>
          <p>At the top you see every team, and the seconds until each player is back.</p>
        </Part>
        <div className="grid gap-3">
          <Tip>Do not stand together. One explosion could get all of you.</Tip>
          <Tip>Are you the last one in your team? Hide until somebody is back.</Tip>
          <Tip>If one of them is out, go for the others at once.</Tip>
          <p className={TEXT}>Maps, modes, weapons, loadouts and bots are the same as in Last man standing.</p>
        </div>
      </Columns>
    </div>
  );
}

function Hill() {
  return (
    <div className="grid gap-5">
      <Columns>
        <Show name="hill" label="Two teams and the hill" />
        <div className="grid gap-4">
          <Part title="How you win">
            <p>Your team&apos;s timer runs while somebody from your team is on the hill, and nobody from another one.</p>
            <p>You do not have to stay there all the time: the timer keeps what it has. The first team that gets it down to zero wins the round.</p>
          </Part>
          <Part title="Teams">
            <p>The host picks 2 teams of up to 4 players, 4 teams of 2, or no teams. Without teams everybody has a timer of their own.</p>
          </Part>
          <Part title="If you die">
            <p>You come back where you have started, after a few seconds and with what everybody has at the start. Nothing can hurt you in the first 2 seconds.</p>
          </Part>
        </div>
      </Columns>
      <Columns>
        <Part title="The maps">
          <p>They have roads, so you get everywhere without breaking a block. In the blocks between the roads there are things to find, as always.</p>
          <p>The hill is in the middle, with a golden line around it. It takes the colour of whoever is there. With stripes, somebody else is there too, and no timer runs.</p>
        </Part>
        <div className="grid gap-3">
          <Tip>Do not stand on the hill all together. One of you is enough, and one bomb could get all of you.</Tip>
          <Tip>A bomb on the hill gets everybody to leave, even if it hits nobody.</Tip>
          <p className={TEXT}>The host decides how many seconds it takes, how long you are out, and whether you can see the timers of the others.</p>
        </div>
      </Columns>
    </div>
  );
}

/** Bomb plant mode: what is in the five slots, by a picture for each of them. */
const CARRIED: [item: number, name: string][] = [
  [RIFLE, 'A big gun: anything from mid-tier or rifles'],
  [WEAPON.gun, 'A pistol'],
  [WEAPON.bomb, 'The bomb'],
  [SMOKE, 'Grenades'],
  [BLOCK, 'Satchels and blocks'],
];

function BombPlant() {
  const { controls } = useStore(settings);
  const cues = useCues();
  return (
    <div className="grid gap-5">
      <Columns>
        <Lesson show="planting" title="Terrorists">
          <p>One of you has the C4. Plant it at bombsite A or B, and keep the others away until it goes off. If whoever has it dies, walk over it to pick it up.</p>
        </Lesson>
        <Lesson show="defusing" title="Counter-terrorists">
          <p>If nothing is planted within 1:55, you win. Once it is planted you have to defuse it, even if all terrorists are out.</p>
          <p>Everybody hears when somebody is planting or defusing it, when it is planted and when it is defused.</p>
          <p>There is no timer for that. The C4 beeps and blinks, and the less time there is, the faster it gets.</p>
        </Lesson>
      </Columns>
      <Columns>
        <Lesson show="blocks" title="Blocks and ammo">
          <p>{`A pack of 8 blocks costs ${dollars(400)}. Fire puts one down where you stand, and it is solid as soon as you step out of it. 5 bullets or any explosion break it.`}</p>
          <p>In about every second block of the map there is ammo. Break it and walk over the ammo: it is for your big gun, or for your pistol if you have none.</p>
        </Lesson>
        <Part title="What you carry">
          <ul className="grid gap-2">
            {CARRIED.map(([item, name], slot) => (
              <li key={item} className="flex items-center gap-2">
                {isTouch ? <kbd className="bg-gray-700 px-1.5 py-0.5 text-white">{slot + 1}</kbd> : controls.weapons[slot] && <Keys names={[keyName(controls.weapons[slot])]} />}
                <Thing icon={ICONS[item]}>{name}</Thing>
              </li>
            ))}
          </ul>
          <p>
            {isTouch ? (
              'Tap a slot, and tap it again for the next thing in it. The arrows go through everything that you have.'
            ) : (
              <>
                <Keys names={[controls.weapons[GRENADE_SLOT], controls.weapons[GEAR_SLOT]].filter(Boolean).map(keyName)} /> again takes the next thing in that slot. <Keys names={[keyName(controls.players[0].prevWeapon), keyName(controls.players[0].nextWeapon)]} /> go
                through everything that you have.
              </>
            )}
          </p>
        </Part>
      </Columns>
      <Part title="Weapons and prices">
          <p>You always have a bomb and a pistol, and you can carry a big gun as well. Before every round the buy menu opens, and you can buy until 20 seconds after the start, but only where your side starts. Until then you can also give back what you have just bought, if you have not used it.</p>
          <div className="my-2">
            <PriceList />
          </div>
          <p>The pistol takes 4 hits, the rifle 3, and the sniper rifle only one. The bullets of the three sniper rifles are there at once, however far that is. A silenced gun can only be heard from close by. Every explosion is deadly. Grenades go off half a second after they land. Only counter-terrorists can buy the defuse kit.</p>
      </Part>
      <Columns>
        <div className="grid gap-4">
          <Part title="Money">
          <p>{`You start with ${dollars(800)}. You get ${dollars(300)} for every kill, and for planting or defusing. Winning a round is ${dollars(3250)} or more, losing one at least ${dollars(1900)}.`}</p>
          <p>If you survive, you keep your weapons for the next round, and they are full again. A gun that you take from somebody else is yours too, until you die.</p>
          </Part>
          <Part title="With bots">
          <p>They buy, plant and defuse on their own. If you have the C4, those on your side go with you.</p>
          </Part>
          <Part title="The match">
          <p>The first side with 13 rounds wins the match. After 12 rounds you change sides. The host can make it shorter.</p>
          </Part>
        </div>
        <div className="grid gap-4">
          <Part title="What is different here">
          <p>You can only play it online, and everybody needs a computer of their own. There are six big maps, and the host picks one.</p>
          <p>You move and shoot in every direction, not only in four. Bombs, satchels and the C4 stay exactly where you put them, also between two tiles.</p>
          <p>Your steps are loud, unless you hold {isTouch ? 'the walk button' : <Keys names={[keyName(controls.players[0].pace)]} />}. If you also stand still, the other side can hardly see you.</p>
          <p>
            <Keys names={[cues.use]} /> takes a gun from the floor, and puts yours down.
          </p>
          </Part>
        </div>
      </Columns>
    </div>
  );
}

/** Each of them has a film. The one of the bomb is about chain reactions. */
const FILMS = Object.fromEntries(WEAPONS.map(({ id }) => [id, id === 'bomb' ? 'chain' : id])) as Record<WeaponId, SceneName>;

function Weapons() {
  const [chosen, setChosen] = useState<number>(WEAPON.gun);
  const { id, name } = WEAPONS[chosen];
  const amount = MODES[0].rules.start[chosen];
  const film = FILMS[id];
  return (
    <Columns className="@3xl:!grid-cols-[264px_minmax(0,1fr)]">
      <div role="radiogroup" aria-label="Weapon" className="grid grid-cols-2 gap-x-1.5 gap-y-1 @md:grid-cols-3 @3xl:grid-cols-1">
        {SHOP.flatMap(({ weapons }) => weapons).map((weapon) => (
          <button
            key={weapon}
            type="button"
            role="radio"
            aria-checked={weapon === chosen}
            className={`flex min-h-9 items-center gap-1.5 border-4 px-1 text-left text-[8px] leading-3 @md:gap-2.5 @md:px-2 @md:text-[10px] @md:leading-4 ${weapon === chosen ? 'border-yellow-400 bg-gray-700 text-white' : 'border-gray-800 bg-gray-800 text-gray-200 hover:bg-gray-700'}`}
            onClick={() => {
              app.click();
              setChosen(weapon);
            }}
          >
            <Icon name={WEAPONS[weapon].id} className="size-5 shrink-0 @md:size-6" />
            {WEAPONS[weapon].name}
          </button>
        ))}
      </div>
      <div className="grid gap-3">
        <Show key={film} name={film} label={name} />
        <Part title={name}>
          <p>{ABOUT[id]}</p>
          <p className="text-gray-400">{`In Normal you start with ${amount}${chosen === WEAPON.bomb ? ' at a time' : ''}.`}</p>
        </Part>
        <Tip>The gun and the rocket can shoot down everything that flies, except the plane of an airstrike. A rocket explodes then, everything else vanishes.</Tip>
      </div>
    </Columns>
  );
}

function Loadout() {
  const { controls } = useStore(settings);
  const more = (icon: SpriteName, text: string) => [<Thing icon={icon}>{text}</Thing>];
  return (
    <Columns>
      <div className="grid gap-4">
        <Part title="Your loadout">
          <p>You carry up to 6 different weapons, one in each slot. Slot 1 is always the bomb. The host can change how many slots there are.</p>
          <p>
            Choose them in the buy menu: {isTouch ? 'tap the cart' : <>press <Keys names={[keyName(controls.buy)]} /></>}, in the lobby or in the game. Click two weapons, and they trade places.
          </p>
          <p>Online, a change counts at once during the first 10 seconds of a round, and after that from the next round.</p>
        </Part>
        <Part title="A new weapon">
          <p>If a slot is empty, you pick up any new weapon by touching it. If all of them are full, stand on it and press {isTouch ? 'the yellow button' : <Keys names={[keyName(controls.players[0].take)]} />}. It takes the place of a weapon that is used up, or else of the one in your hand.</p>
          <p>In the next round you have your own loadout again.</p>
        </Part>
        <Part title="The lock on the airstrike">
          <p>{`You can only use an airstrike once you have broken ${blocksBefore(WEAPON.airstrike)} blocks in this round. The lock shows how many are left.`}</p>
        </Part>
      </div>
      <div className="grid gap-4">
        <Part title="What you find">
          <p>8 of 10 blocks drop something, unless the host changes it. Whoever dies drops everything they had.</p>
          <Table
            head={['On the floor', 'What you get']}
            rows={[
              [...more('flame', 'Blast'), 'Your bombs reach one tile further.'],
              [...more('bomb', 'Bomb'), 'You can put down one more at the same time.'],
              [...more('gun', 'Gun'), `${pickupOf(WEAPON.gun)} bullets.`],
              [...more('rocket', 'Any other weapon'), 'One of it.'],
            ]}
          />
        </Part>
        <Tip>A weapon with a 0 is used up. It keeps its slot until you find more of it, or something else.</Tip>
        <Tip>Explosions destroy everything on the floor, but not what falls out of the blocks in that same explosion.</Tip>
      </div>
    </Columns>
  );
}

function Friends() {
  const key = keyName(useStore(settings).controls.talk);
  return (
    <Columns>
      <Part title="Invite a friend">
        <ol className="grid list-inside list-decimal gap-2">
          <li>Both of you open the game and pick a username.</li>
          <li>You click Play, type their username and click Invite.</li>
          <li>Your friend clicks Join. You start the game.</li>
        </ol>
        <p>Up to 8 people can play. You can also send them the link from Copy link.</p>
      </Part>
      <Part title="Rooms">
        <p>Click Rooms on the start page to see all open rooms. Join one, or make your own and wait for others.</p>
        <p>In the lobby, Open room says whether anybody can come in, or only people who you invite.</p>
      </Part>
      <Part title="Voice chat">
        <p>
          Click the microphone in the lobby or in the game, and the others hear you whenever you speak. A second click switches it off.
          {!isTouch && key && <> Or leave it off, and hold <Keys names={[key]} /> while you talk.</>} It is always off until you switch it on.
        </p>
        <p>A speaker next to a name lights up when they talk. Click it to mute them, only for you. How loud the others are is in the settings, under Sound.</p>
        <p>You can also choose your microphone there, and test it. A bar turns green when the others would hear you.</p>
        <p>Use headphones. Two devices in the same room can start to whistle.</p>
      </Part>
      <Part title="At one computer">
        <p>Up to 4 people can play at the same computer. Click Add player in the lobby. Everybody gets their own keys.</p>
        <p>Controllers: connect one and press any button on it. Every new controller is a new player.</p>
      </Part>
      <Part title="Party mode">
        <p>For one big screen, where everybody has a computer or phone of their own to play with. The host switches it on in the lobby, and then everybody sees all crosshairs.</p>
      </Part>
      <Part title="It does not connect?">
        <p>Open Settings and click Check, on both devices. It says what works. Some networks block games. Then it helps to use another one, or to let somebody else host.</p>
      </Part>
      <Part title="Without internet">
        <p>In Chrome or Edge, click Install as an app on the start page. The game then has its own window, and also starts without internet.</p>
      </Part>
    </Columns>
  );
}

function Host() {
  return (
    <Columns>
      <Part title="The game">
        <p>At the very top of the lobby you pick what you play: Last man standing, Team wipeout, King of the hill or Bomb plant.</p>
      </Part>
      <Part title="Teams">
        <p>Drag a player to another team. If that is full, two of them trade places. Friendly fire says whether teammates can hurt each other.</p>
      </Part>
      <Part title="Maps">
        <p>Click a map to play on it. With Random on, every round has another one: click the maps that can come up.</p>
      </Part>
      <Part title="Modes and speeds">
        <p>Click Change next to Mode. You can change how much of each weapon everybody starts with, and how fast they are. Reset puts it back.</p>
      </Part>
      <Part title="What blocks drop">
        <p>Drop chance is how often a block drops something. Advanced drop chances is what: the higher the number of an item, the more often it comes.</p>
      </Part>
      <Part title="Limited loadout">
        <p>How many weapons everybody can carry. Switched off, everybody has all of them.</p>
      </Part>
      <Part title="Voice chat">
        <p>All: everybody hears everybody. Team: during a game you only hear your own team. Off: nobody can talk.</p>
      </Part>
      <Part title="In the middle of a game">
        <p>Pause, and click Mode and speeds. Speeds and drops change at once. What everybody starts with changes in the next round.</p>
      </Part>
      <Part title="The score">
        <p>It starts over when you click Reset score after a round, or when somebody leaves.</p>
      </Part>
    </Columns>
  );
}
