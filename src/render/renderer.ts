// Paints the board on a canvas. The floor and bricks are kept as one finished picture and only
// repainted where a tile changed, so a full board with 8 players stays smooth.

import { AIRSTRIKE_RADIUS, BOMB_FUSE, CELLS, FORT_RADIUS, FORT_WALL, GRID_H, GRID_W, INFINITE, ITEM_FLAME, TPS, VORTEX_RADIUS, WEAPON, WEAPONS } from '../game/constants';
import { DX, DY, FLOOR, ShotKind, StrikeKind, WALL, hpOf, isBrick, isFort, type BlastKind, type GameEvent } from '../game/types';
import type { Frame, FramePlayer } from '../play/session';
import { blinded, inView } from '../play/sight';
import { HOT_BOMB, ICONS, SPRITES, angleOf, dataUrl, playerSvg } from './sprites';

const FONT = '"Press Start 2P", monospace';
const TELEPORT_COLOR = '#9f7aea';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  size: number;
  color: string;
}

interface Ring {
  x: number;
  y: number;
  color: string;
  age: number;
  size: number;
}

/** The light of a flashbang, for a moment, on all the tiles it reaches. */
interface Flare {
  x: number;
  y: number;
  tiles: number[];
  age: number;
}
const FLARE_TIME = 0.5;

/** A blinded player sees nothing at first, and then more and more. */
const BLIND_PART = 0.55;

interface Label {
  x: number;
  y: number;
  text: string;
  color: string;
  age: number;
}

const images = new Map<string, HTMLImageElement>();

/** Loads an SVG once. Returns it when it can be drawn. */
function image(source: string) {
  let img = images.get(source);
  if (!img) {
    img = new Image();
    img.src = dataUrl(source);
    images.set(source, img);
  }
  return img.complete && img.naturalWidth > 0 ? img : null;
}

for (const source of [...Object.values(SPRITES), HOT_BOMB]) image(source);

const CRACKS = [
  [[0.5, 0.06], [0.42, 0.3], [0.56, 0.46]],
  [[0.56, 0.46], [0.4, 0.7], [0.5, 0.94]],
  [[0.56, 0.46], [0.8, 0.4], [0.94, 0.56]],
  [[0.42, 0.3], [0.2, 0.36], [0.06, 0.24]],
];

/** Draws one tile. Also used for map previews, where tiles are only a few pixels big. */
export function paintTile(ctx: CanvasRenderingContext2D, x: number, y: number, t: number, tile: number, shaded: boolean) {
  const box = (color: string, x0: number, y0: number, x1: number, y1: number) => {
    ctx.fillStyle = color;
    const left = Math.round(x0 * t);
    const top = Math.round(y0 * t);
    ctx.fillRect(x + left, y + top, Math.round(x1 * t) - left, Math.round(y1 * t) - top);
  };
  if (tile === FLOOR) {
    box('#6b7280', 0, 0, 1, 1);
    if (t < 12) return;
    box('#657080', 0, 0.97, 1, 1);
    box('#657080', 0.97, 0, 1, 1);
    if (shaded) box('rgba(11,15,23,.26)', 0, 0, 1, 0.16);
    return;
  }
  const e = 0.05;
  if (tile === WALL) {
    box('#1f2937', 0, 0, 1, 1);
    box('#374151', e, e, 1 - e, 1 - e);
    if (t < 12) return;
    box('#4b5768', e, e, 1 - e, e + 0.09);
    box('#4b5768', e, e, e + 0.09, 1 - e);
    box('#2b3543', e, 1 - e - 0.09, 1 - e, 1 - e);
    box('#2b3543', 1 - e - 0.09, e, 1 - e, 1 - e);
    return;
  }

  const strong = isFort(tile);
  const hp = hpOf(tile);
  const whole = strong && hp > 5;
  const [base, edge, light] = !strong
    ? ['#a16207', '#854d0e', '#b97a14']
    : whole
      ? ['#713f12', '#422006', '#87501b']
      : ['#eab308', '#ca8a04', '#f7cf3c'];
  box(edge, 0, 0, 1, 1);
  if (t < 12) {
    // Too small for a brick pattern: one brick per tile, with a line of mortar.
    ctx.fillStyle = base;
    ctx.fillRect(x, y, t - 1, t - 1);
    return;
  }
  // Three rows of bricks with staggered joints.
  const rows = [[e, 0.32], [0.37, 0.63], [0.68, 1 - e]];
  rows.forEach(([top, bottom], row) => {
    const joints = row === 1 ? [e, 0.47, 0.53, 1 - e] : [e, 0.24, 0.3, 0.7, 0.76, 1 - e];
    for (let i = 0; i < joints.length; i += 2) {
      box(base, joints[i], top, joints[i + 1], bottom);
      box(light, joints[i], top, joints[i + 1], top + 0.06);
    }
  });
  if (whole) for (const [cx, cy] of [[0.13, 0.13], [0.87, 0.13], [0.13, 0.87], [0.87, 0.87]]) box('#eab308', cx - 0.05, cy - 0.05, cx + 0.05, cy + 0.05);

  const cracks = whole ? 10 - hp : 5 - hp;
  if (cracks <= 0) return;
  ctx.strokeStyle = 'rgba(20,10,2,.85)';
  ctx.lineWidth = Math.max(1, t * 0.05);
  ctx.beginPath();
  for (const line of CRACKS.slice(0, cracks)) {
    line.forEach(([px, py], i) => (i ? ctx.lineTo(x + px * t, y + py * t) : ctx.moveTo(x + px * t, y + py * t)));
  }
  ctx.stroke();
}

/** Fire colours from the outside in. */
const FIRE: Record<BlastKind, [edge: string, middle: string, core: string]> = {
  bomb: ['#ea580c', '#facc15', '#fffbeb'],
  rocket: ['#b91c1c', '#f97316', '#fde68a'],
  air: ['#7f1d1d', '#dc2626', '#fca5a5'],
  kamikaze: ['#be123c', '#fb923c', '#ffffff'],
  c4: ['#9a3412', '#fb923c', '#fef3c7'],
};

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  /** Device pixels per tile. */
  private t = 0;
  private ground = document.createElement('canvas');
  private painted = new Uint8Array(CELLS).fill(255);
  private cache = new Map<string, HTMLCanvasElement>();
  private particles: Particle[] = [];
  private rings: Ring[] = [];
  private labels: Label[] = [];
  private flares: Flare[] = [];
  /** Who cannot see anything at the moment: since when, and for how long. */
  private blind = new Map<number, { from: number; time: number }>();
  private shake = 0;
  private lastTime = 0;
  private seconds = 0;
  private last: Frame | null = null;
  private calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d', { alpha: false })!;
  }

  /** Sets the sharpness: how many real pixels one tile covers. */
  resize(tile: number) {
    tile = Math.max(8, Math.min(96, Math.round(tile)));
    if (tile === this.t) return;
    this.t = tile;
    this.canvas.width = this.ground.width = GRID_W * tile;
    this.canvas.height = this.ground.height = GRID_H * tile;
    this.painted.fill(255);
    this.cache.clear();
  }

  /** A picture painted once at the right size. */
  private stamp(key: string, size: number, paint: (ctx: CanvasRenderingContext2D, size: number) => boolean) {
    const ready = this.cache.get(key);
    if (ready) return ready;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    if (!paint(canvas.getContext('2d')!, size)) return null;
    this.cache.set(key, canvas);
    return canvas;
  }

  private sprite(key: string, source: string, scale = 1) {
    return this.stamp(`${key}@${scale}`, Math.round(this.t * scale), (ctx, size) => {
      const img = image(source);
      if (img) ctx.drawImage(img, 0, 0, size, size);
      return img !== null;
    });
  }

  /** Draws a picture centred on a point given in tiles. */
  private put(picture: HTMLCanvasElement | null, x: number, y: number, { angle = 0, scale = 1, alpha = 1 } = {}) {
    if (!picture || alpha <= 0) return;
    const { ctx, t } = this;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate((x + 0.5) * t, (y + 0.5) * t);
    if (angle) ctx.rotate(angle);
    if (scale !== 1) ctx.scale(scale, scale);
    ctx.drawImage(picture, -picture.width / 2, -picture.height / 2);
    ctx.restore();
  }

  // --- Effects ---------------------------------------------------------------

  effect = (e: GameEvent) => {
    const frame = this.last;
    if (!frame) return;
    switch (e[0]) {
      case 'tile': {
        const before = this.painted[e[1]];
        if (e[2] !== FLOOR || before === 255 || before === FLOOR) break;
        const colors = before === WALL ? ['#374151', '#4b5768'] : isFort(before) ? ['#713f12', '#eab308'] : ['#a16207', '#854d0e', '#b97a14'];
        this.scatter(e[1] % GRID_W, Math.floor(e[1] / GRID_W), colors, 5, 5, 0.11, 0.45);
        break;
      }
      case 'blast':
        this.shake = Math.min(1, this.shake + { bomb: 0.3, rocket: 0.55, air: 0.8, kamikaze: 1, c4: 0.5 }[e[1]]);
        this.scatter(e[2][0] % GRID_W, Math.floor(e[2][0] / GRID_W), ['#fde047', '#f97316'], 6, 7, 0.07, 0.5);
        break;
      case 'die': {
        const color = frame.players[e[1]]?.color ?? '#fff';
        this.scatter(e[4], e[5], [color, color, '#fff'], 22, 6, 0.13, 0.8);
        this.rings.push({ x: e[4], y: e[5], color, age: 0, size: 1.6 });
        break;
      }
      case 'fizzle':
        this.scatter(e[1], e[2], ['#fde047', '#fff', '#9ca3af'], 9, 3.5, 0.07, 0.4);
        break;
      case 'warp':
        for (const [x, y] of [[e[2], e[3]], [e[4], e[5]]]) {
          this.rings.push({ x, y, color: '#c4b5fd', age: 0, size: 1.3 });
          this.scatter(x, y, ['#c4b5fd', TELEPORT_COLOR], 8, 4, 0.08, 0.5);
        }
        break;
      case 'spawn':
        this.rings.push({ x: e[2], y: e[3], color: '#fff', age: 0, size: 1.3 });
        break;
      case 'flash': {
        const [, x, y, by] = e;
        this.flares.push({ x, y, tiles: inView(frame.tiles, x, y), age: 0 });
        for (const [slot, time] of blinded(frame, x, y, by)) this.blind.set(slot, { from: this.seconds, time });
        break;
      }
      case 'item-': {
        const [, , slot, i, kind, n] = e;
        const x = i % GRID_W;
        const y = Math.floor(i / GRID_W);
        if (slot < 0) {
          this.scatter(x, y, ['#f97316', '#9ca3af', '#111827'], 9, 4.5, 0.09, 0.6); // burnt
          break;
        }
        this.scatter(x, y, ['#fde047', '#fff'], 7, 3.5, 0.06, 0.4);
        if (!frame.players[slot]?.mine && !frame.party) break;
        const text = `${n >= INFINITE ? '' : `+${n} `}${WEAPONS[kind]?.name ?? 'Blast'}`;
        // Two at the same time go below each other, or above each other if there is no space at the top.
        const others = this.labels.filter((l) => l.age < 0.5 && Math.abs(l.x - x) < 3 && Math.abs(l.y - y) < 1.5).length;
        this.labels.push({ x, y: y + (y < 3 ? 0.5 : -0.5) * others, text, color: '#fde047', age: 0 });
        break;
      }
    }
  };

  private scatter(x: number, y: number, colors: string[], count: number, speed: number, size: number, life: number) {
    if (this.particles.length > 500) return;
    for (let n = 0; n < count; n++) {
      const angle = Math.random() * Math.PI * 2;
      const v = speed * (0.4 + Math.random() * 0.8);
      this.particles.push({
        x: x + (Math.random() - 0.5) * 0.6,
        y: y + (Math.random() - 0.5) * 0.6,
        vx: Math.cos(angle) * v,
        vy: Math.sin(angle) * v - speed * 0.4,
        age: 0,
        life: life * (0.6 + Math.random() * 0.6),
        size: size * (0.7 + Math.random() * 0.8),
        color: colors[n % colors.length],
      });
    }
  }

  // --- Painting ----------------------------------------------------------------

  draw(frame: Frame, now: number) {
    const { ctx, t } = this;
    if (t === 0) return;
    const dt = Math.min(0.1, (now - this.lastTime) / 1000);
    this.lastTime = now;
    this.seconds += dt;
    this.last = frame;

    this.paintGround(frame.tiles);
    this.shake = Math.max(0, this.shake - dt * 3.2);
    const jolt = this.calm ? 0 : this.shake * this.shake * t * 0.16;
    const angle = this.seconds * 71;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#1f2937';
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.translate(Math.round(Math.sin(angle) * jolt), Math.round(Math.cos(angle * 1.3) * jolt));
    ctx.drawImage(this.ground, 0, 0);

    this.paintItems(frame);
    this.paintCharges(frame);
    this.paintBombs(frame);
    this.paintVortexes(frame);
    this.paintShots(frame);
    this.paintBlasts(frame);
    this.paintPlayers(frame);
    this.paintStrikes(frame);
    this.paintAims(frame);
    this.paintParticles(dt);
    this.paintFlares(dt);
    ctx.setTransform(1, 0, 0, 1, 0, 0); // when the board shakes, the mouse does not
    for (const { slot, x, y } of frame.pointers) {
      const p = frame.players[slot];
      if (p?.alive) this.crosshair(x, y, p.color);
    }
    if (frame.party) this.paintOwners(frame);
    this.paintBlindness(frame);
  }

  private paintGround(tiles: Uint8Array) {
    const ctx = this.ground.getContext('2d')!;
    for (let i = 0; i < CELLS; i++) {
      // A tile's shadow depends on the one above it, so repaint both when one changes.
      const above = i - GRID_W;
      const same = tiles[i] === this.painted[i] && (above < 0 || (tiles[above] === FLOOR) === (this.painted[above] === FLOOR));
      if (same) continue;
      const x = (i % GRID_W) * this.t;
      const y = Math.floor(i / GRID_W) * this.t;
      paintTile(ctx, x, y, this.t, tiles[i], above >= 0 && tiles[above] !== FLOOR);
    }
    this.painted.set(tiles);
  }

  private paintItems(frame: Frame) {
    const { ctx, t } = this;
    ctx.font = `${Math.max(7, Math.round(t * 0.26))}px ${FONT}`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'alphabetic';
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(2, t * 0.1);
    // The oldest is on top: that is the one the take key picks up first.
    for (const item of frame.items.toReversed()) {
      const icon = ICONS[item.kind];
      const upgrade = item.kind === WEAPON.bomb || item.kind === ITEM_FLAME;
      const plate = this.stamp(`item-${icon}`, this.t, (ctx, size) => {
        const img = image(SPRITES[icon]);
        if (!img) return false;
        const u = size / 32;
        ctx.fillStyle = upgrade ? '#4ade80' : '#facc15';
        ctx.fillRect(3 * u, 3 * u, 26 * u, 26 * u);
        ctx.fillStyle = '#111827';
        ctx.fillRect(5 * u, 5 * u, 22 * u, 22 * u);
        ctx.drawImage(img, 6.5 * u, 6.5 * u, 19 * u, 19 * u);
        return true;
      });
      const bob = this.calm ? 0 : Math.sin(this.seconds * 4 + item.id) * 0.03;
      const x = item.i % GRID_W;
      const y = Math.floor(item.i / GRID_W) + bob;
      this.put(plate, x, y);
      if (item.n === 1 || item.n >= INFINITE) continue;
      ctx.strokeStyle = '#111827';
      ctx.strokeText(`${item.n}`, (x + 0.98) * t, (y + 0.96) * t);
      ctx.fillStyle = '#fff';
      ctx.fillText(`${item.n}`, (x + 0.98) * t, (y + 0.96) * t);
    }
  }

  /** C4 is meant to be overlooked. Only your own, and that of your team, is easy to find again. */
  private paintCharges(frame: Frame) {
    const { ctx, t } = this;
    const mine = frame.players.filter((p) => p.mine);
    const picture = this.sprite('c4', SPRITES.c4, 0.8);
    for (const c of frame.charges) {
      const isOurs = mine.length > 0 && mine.every((p) => p.team === frame.players[c.owner]?.team);
      this.put(picture, c.x, c.y, { alpha: isOurs ? 0.7 : 0.13 });
      if (!isOurs || Math.floor(this.seconds * 2) % 2) continue;
      ctx.fillStyle = '#f87171';
      ctx.beginPath();
      ctx.arc((c.x + 0.44) * t, (c.y + 0.61) * t, t * 0.06, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private paintBombs(frame: Frame) {
    const { ctx, t } = this;
    const normal = this.sprite('bomb', SPRITES.bomb);
    const glowing = this.sprite('hot', HOT_BOMB);
    for (const b of frame.bombs) {
      const left = Math.max(0, b.fuse);
      const beat = 4 + 10 * (1 - Math.min(1, left / BOMB_FUSE)); // the pulse quickens as the fuse burns
      const pulse = Math.sin(((BOMB_FUSE - left) / TPS) * beat);
      const blink = b.hot || (left < 36 && Math.floor(left / 5) % 2 === 0);
      ctx.fillStyle = 'rgba(11,15,23,.28)';
      ctx.beginPath();
      ctx.ellipse((b.x + 0.5) * t, (b.y + 0.9) * t, t * 0.32, t * 0.09, 0, 0, Math.PI * 2);
      ctx.fill();
      this.put(blink ? glowing : normal, b.x, b.y, { scale: 0.94 + pulse * 0.055 });
      // Spark at the end of the fuse.
      const size = t * (0.07 + 0.035 * Math.sin(this.seconds * 31 + b.x * 7));
      const sx = (b.x + 0.5 + 0.33) * t;
      const sy = (b.y + 0.5 - 0.34) * t;
      for (const [color, r] of [['rgba(249,115,22,.55)', 2.1], ['#fde047', 1.25], ['#fff', 0.6]] as const) {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(sx, sy, size * r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  private paintVortexes(frame: Frame) {
    const { ctx, t } = this;
    const armed = frame.strikes.filter((s) => s.kind === StrikeKind.Implosion).map((s) => ({ x: s.x, y: s.y, left: 60, core: false }));
    for (const v of [...frame.vortexes.map((v) => ({ ...v, core: true })), ...armed]) {
      const fade = Math.min(1, v.left / 20);
      const x = (v.x + 0.5) * t;
      const y = (v.y + 0.5) * t;
      ctx.save();
      ctx.translate(x, y);
      ctx.globalAlpha = fade;
      // Arms spiralling in show how far the pull reaches.
      ctx.lineCap = 'round';
      for (let arm = 0; arm < 3; arm++) {
        const start = -this.seconds * 3.4 + (arm * Math.PI * 2) / 3;
        ctx.beginPath();
        for (let n = 0; n <= 24; n++) {
          const k = n / 24;
          const r = (0.35 + (VORTEX_RADIUS - 0.35) * k) * t;
          const a = start + k * 2.6;
          ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
        }
        ctx.strokeStyle = v.core ? 'rgba(196,181,253,.34)' : 'rgba(196,181,253,.16)';
        ctx.lineWidth = t * 0.09;
        ctx.stroke();
      }
      if (v.core) {
        const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, t * 0.95);
        glow.addColorStop(0, '#f5f3ff');
        glow.addColorStop(0.18, '#c4b5fd');
        glow.addColorStop(0.5, 'rgba(91,33,182,.85)');
        glow.addColorStop(1, 'rgba(46,16,101,0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(0, 0, t * 0.95, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  private paintShots(frame: Frame) {
    const { ctx, t } = this;
    const names = { [ShotKind.Rocket]: 'rocket', [ShotKind.Blockbuster]: 'blockbuster', [ShotKind.BlockLayer]: 'blocklayer', [ShotKind.Carpet]: 'carpet' } as const;
    for (const s of frame.shots) {
      const angle = (angleOf(s.dir) * Math.PI) / 180;
      if (s.kind !== ShotKind.Bullet) {
        const name = names[s.kind];
        this.put(this.sprite(name, SPRITES[name], 1.1), s.x, s.y, { angle });
        continue;
      }
      ctx.save();
      ctx.translate((s.x + 0.5) * t, (s.y + 0.5) * t);
      ctx.rotate(angle);
      const tail = ctx.createLinearGradient(-t * 0.6, 0, 0, 0);
      tail.addColorStop(0, 'rgba(253,224,71,0)');
      tail.addColorStop(1, 'rgba(253,224,71,.75)');
      ctx.fillStyle = tail;
      ctx.fillRect(-t * 0.6, -t * 0.06, t * 0.6, t * 0.12);
      ctx.fillStyle = 'rgba(252,211,77,.35)';
      ctx.beginPath();
      ctx.arc(0, 0, t * 0.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fef9c3';
      ctx.beginPath();
      ctx.arc(0, 0, t * 0.11, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  /** Fire fills its tiles, joins up with its neighbours, then thins out and fades. */
  private paintBlasts(frame: Frame) {
    const { ctx, t } = this;
    const rect = (x0: number, y0: number, x1: number, y1: number) => {
      const left = Math.round(x0 * t);
      const top = Math.round(y0 * t);
      ctx.fillRect(left, top, Math.round(x1 * t) - left, Math.round(y1 * t) - top);
    };
    for (const b of frame.blasts) {
      const burning = new Set(b.tiles);
      const thin = 0.03 + 0.42 * b.age ** 1.6;
      const beam = b.kind === 'bomb';
      ctx.globalAlpha = b.age < 0.4 ? 1 : 1 - (b.age - 0.4) / 0.6;
      FIRE[b.kind].forEach((color, layer) => {
        const inset = thin + layer * (0.14 + 0.05 * b.age);
        if (inset >= 0.5) return;
        ctx.fillStyle = color;
        // In a wide blast the inner fire stays in separate tiles, or it would be one flat block.
        const joined = beam || layer === 0;
        for (const i of b.tiles) {
          const x = i % GRID_W;
          const y = Math.floor(i / GRID_W);
          const left = joined && x > 0 && burning.has(i - 1) ? 0 : inset;
          const right = joined && x < GRID_W - 1 && burning.has(i + 1) ? 0 : inset;
          const up = joined && burning.has(i - GRID_W) ? 0 : inset;
          const down = joined && burning.has(i + GRID_W) ? 0 : inset;
          if (beam) {
            rect(x + left, y + inset, x + 1 - right, y + 1 - inset);
            rect(x + inset, y + up, x + 1 - inset, y + 1 - down);
          } else rect(x + left, y + up, x + 1 - right, y + 1 - down);
        }
      });
    }
    ctx.globalAlpha = 1;
  }

  private paintPlayers(frame: Frame) {
    const { ctx, t } = this;
    const crowd = frame.players.length;
    for (const p of frame.players.filter((q) => q.alive).sort((a, b) => a.y - b.y)) {
      const step = p.moving ? ((1 + (Math.floor(this.seconds / 0.15) % 2)) as 1 | 2) : 0;
      ctx.fillStyle = 'rgba(11,15,23,.3)';
      ctx.beginPath();
      ctx.ellipse((p.x + 0.5) * t, (p.y + 0.93) * t, t * 0.3, t * 0.08, 0, 0, Math.PI * 2);
      ctx.fill();
      if (p.mine && crowd > 1) {
        ctx.strokeStyle = p.color;
        ctx.lineWidth = Math.max(1.5, t * 0.05);
        ctx.beginPath();
        ctx.ellipse((p.x + 0.5) * t, (p.y + 0.9) * t, t * 0.44, t * 0.16, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      this.put(this.sprite(`p-${p.color}-${p.dir}-${step}`, playerSvg(p.color, p.dir, step)), p.x, p.y);
    }
    // At the start, point out which one is you. On a shared screen everybody wants to know.
    const isStart = frame.tick <= 2.5 * TPS;
    if (crowd > 1) for (const p of frame.players) if (p.alive) this.nameTag(p, isStart && (p.mine || frame.party));
  }

  /** A name around this point, in pixels. */
  private caption(name: string, x: number, y: number, size: number, color: string) {
    const { ctx } = this;
    ctx.font = `${size}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const width = ctx.measureText(name).width;
    x = Math.max(width / 2 + 4, Math.min(this.canvas.width - width / 2 - 4, x));
    ctx.lineWidth = Math.max(2, size * 0.45);
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(11,15,23,.82)';
    ctx.strokeText(name, x, y);
    ctx.fillStyle = color;
    ctx.fillText(name, x, y);
  }

  private get captionSize() {
    return Math.max(7, Math.round(this.t * 0.2));
  }

  private nameTag(p: FramePlayer, hasArrow: boolean) {
    const { ctx, t, captionSize: size } = this;
    const above = p.y > 0.8;
    const y = (above ? p.y - 0.2 : p.y + 1.22) * t;
    this.caption(p.name, (p.x + 0.5) * t, y, size, p.mine ? '#fff' : '#d1d5db');
    if (!hasArrow) return;
    const bounce = this.calm ? 0 : Math.abs(Math.sin(this.seconds * 5)) * 0.18;
    const sign = above ? -1 : 1;
    const tip = y + sign * (size * 0.9 + bounce * t);
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.moveTo((p.x + 0.5) * t, tip);
    ctx.lineTo((p.x + 0.5 - 0.26) * t, tip + sign * t * 0.34);
    ctx.lineTo((p.x + 0.5 + 0.26) * t, tip + sign * t * 0.34);
    ctx.fill();
    ctx.lineWidth = Math.max(1.5, t * 0.05);
    ctx.stroke();
  }

  private paintStrikes(frame: Frame) {
    const { ctx, t } = this;
    for (const s of frame.strikes) {
      const color = frame.players[s.owner]?.color ?? '#ef4444';
      if (s.kind === StrikeKind.Plane) {
        this.area(s.ex, s.ey, AIRSTRIKE_RADIUS, color, 0.9);
        this.crosshair(s.ex, s.ey, color);
      }
    }
    for (const s of frame.strikes) {
      const isThrown = s.kind === StrikeKind.Flash;
      const isLying = isThrown && s.x === s.ex && s.y === s.ey;
      const angle = isLying ? 0.4 : isThrown ? this.seconds * 13 : Math.atan2(s.ey - s.sy, s.ex - s.sx);
      const [name, scale] = ([['airstrike', 1.7], ['implosion', 1.2], ['fortify', 1.2], ['flashbang', 0.8]] as const)[s.kind];
      const picture = this.sprite(name, SPRITES[name], scale);
      if (!picture) continue;
      ctx.save();
      ctx.globalAlpha = 0.25;
      ctx.fillStyle = '#0b0f17';
      ctx.beginPath();
      ctx.ellipse((s.x + 0.5) * t, (s.y + (isLying ? 0.9 : 1.3)) * t, t * 0.42 * scale, t * 0.13 * scale, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      this.put(picture, s.x, s.y, { angle });
      // On the floor it waits for its fuse, and everybody should see that.
      if (isLying && Math.floor(this.seconds * 8) % 2) this.rim(s.x, s.y, '#fff');
    }
  }

  /** A ring around something that is about to go off. */
  private rim(x: number, y: number, color: string) {
    const { ctx, t } = this;
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1.5, t * 0.07);
    ctx.beginPath();
    ctx.arc((x + 0.5) * t, (y + 0.5) * t, t * 0.46, 0, Math.PI * 2);
    ctx.stroke();
  }

  /** Dashed outline of the tiles around a target. */
  private area(x: number, y: number, radius: number, color: string, alpha: number) {
    const { ctx, t } = this;
    ctx.save();
    ctx.globalAlpha = alpha * (0.65 + 0.25 * Math.sin(this.seconds * 6));
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1.5, t * 0.06);
    ctx.setLineDash([t * 0.3, t * 0.2]);
    ctx.lineDashOffset = -this.seconds * t * 0.6;
    ctx.strokeRect((x - radius) * t, (y - radius) * t, (radius * 2 + 1) * t, (radius * 2 + 1) * t);
    ctx.restore();
  }

  /** Faint dots along the way of the next shot, one per tile, up to the crosshair. */
  private dots(p: FramePlayer, to: { x: number; y: number }) {
    const dx = DX[p.dir];
    const dy = DY[p.dir];
    // Shots fly along the middle of a row or column, also when the player is between two of them.
    let x = Math.round(p.x) + dx;
    let y = Math.round(p.y) + dy;
    for (; (to.x - x) * dx + (to.y - y) * dy > 0.5; x += dx, y += dy) {
      this.dot(x, y);
    }
  }

  private dot(x: number, y: number) {
    const { ctx, t } = this;
    const size = Math.max(2, Math.round(t * 0.1));
    ctx.fillStyle = 'rgba(255,255,255,.45)';
    ctx.fillRect(Math.round((x + 0.5) * t - size / 2), Math.round((y + 0.5) * t - size / 2), size, size);
  }

  /** Marks what the next shot will hit, while the crosshair itself is at the mouse. */
  private target(x: number, y: number) {
    const { ctx, t } = this;
    ctx.strokeStyle = 'rgba(255,255,255,.75)';
    ctx.lineWidth = Math.max(1.5, t * 0.06);
    const size = t * 0.34;
    ctx.strokeRect((x + 0.5) * t - size / 2, (y + 0.5) * t - size / 2, size, size);
  }

  /** Four arrows pointing at the tile. */
  private crosshair(x: number, y: number, color: string) {
    const { ctx, t } = this;
    ctx.save();
    ctx.translate((x + 0.5) * t, (y + 0.5) * t);
    ctx.fillStyle = color;
    ctx.strokeStyle = '#0b0f17';
    ctx.lineWidth = Math.max(1, t * 0.04);
    const out = t * (0.5 + 0.05 * Math.sin(this.seconds * 8));
    for (let n = 0; n < 4; n++) {
      ctx.beginPath();
      ctx.moveTo(out - t * 0.3, 0);
      ctx.lineTo(out, -t * 0.17);
      ctx.lineTo(out, t * 0.17);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.rotate(Math.PI / 2);
    }
    ctx.restore();
  }

  /** Whose crosshair is whose, next to every one of them. */
  private paintOwners({ players, pointers, sights }: Frame) {
    const { t, captionSize: size } = this;
    for (const { slot, name, color, alive, aiming, ax, ay } of players) {
      const spot = aiming ? { x: ax, y: ay } : [...pointers, ...sights].find((other) => other.slot === slot);
      if (!alive || !spot) continue;
      const below = spot.y < GRID_H - 1.5;
      this.caption(name, (spot.x + 0.5) * t, (spot.y + 0.5) * t + (below ? 1 : -1) * (0.58 * t + size), size, color);
    }
  }

  private paintAims(frame: Frame) {
    const { ctx, t } = this;
    for (const i of frame.reach) this.dot(i % GRID_W, Math.floor(i / GRID_W));
    for (const { slot, x, y } of frame.sights) {
      const p = frame.players[slot];
      this.dots(p, { x, y });
      if (frame.pointers.some((other) => other.slot === slot)) this.target(x, y);
      else this.crosshair(x, y, p.color);
    }
    for (const p of frame.players) {
      if (!p.alive || !p.aiming || !(p.mine || frame.party)) continue; // nobody else has to know
      const { ax: x, ay: y } = p;
      const strength = p.mine ? 0.8 : 0.65;
      if (p.weapon === WEAPON.airstrike) {
        this.area(x, y, AIRSTRIKE_RADIUS, p.color, strength);
        this.crosshair(x, y, p.color);
      } else if (p.weapon === WEAPON.teleport) {
        this.crosshair(x, y, frame.party ? p.color : TELEPORT_COLOR);
      } else if (p.weapon === WEAPON.flashbang) {
        ctx.fillStyle = 'rgba(255,255,255,.13)'; // whoever is here would see it
        for (const i of inView(frame.tiles, x, y)) ctx.fillRect((i % GRID_W) * t, Math.floor(i / GRID_W) * t, t, t);
        this.crosshair(x, y, p.color);
      } else if (p.weapon === WEAPON.fortify) {
        this.area(x, y, FORT_RADIUS, p.color, strength);
        this.area(x, y, FORT_RADIUS - FORT_WALL, p.color, strength * 0.625);
        ctx.strokeStyle = p.color;
        ctx.lineWidth = Math.max(2, t * 0.09);
        const [l, u, s, k] = [x * t, y * t, t, t * 0.3];
        ctx.beginPath();
        for (const [cx, cy, dx, dy] of [[l, u, k, k], [l + s, u, -k, k], [l, u + s, k, -k], [l + s, u + s, -k, -k]]) {
          ctx.moveTo(cx + dx, cy);
          ctx.lineTo(cx, cy);
          ctx.lineTo(cx, cy + dy);
        }
        ctx.stroke();
      } else {
        ctx.save();
        ctx.globalAlpha = (0.6 + 0.3 * Math.sin(this.seconds * 6)) * (strength / 0.8);
        ctx.translate((x + 0.5) * t, (y + 0.5) * t);
        ctx.strokeStyle = frame.party ? p.color : '#c4b5fd';
        ctx.lineWidth = Math.max(1.5, t * 0.06);
        ctx.setLineDash([t * 0.3, t * 0.2]);
        ctx.beginPath();
        ctx.arc(0, 0, VORTEX_RADIUS * t, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        for (const r of [0.42, 0.24]) {
          ctx.beginPath();
          ctx.arc(0, 0, r * t, this.seconds * 4 + r * 9, this.seconds * 4 + r * 9 + 4.4);
          ctx.stroke();
        }
        ctx.restore();
      }
    }
  }

  private paintFlares(dt: number) {
    const { ctx, t } = this;
    this.flares = this.flares.filter((f) => (f.age += dt) < FLARE_TIME);
    for (const f of this.flares) {
      const left = (1 - f.age / FLARE_TIME) ** 2;
      ctx.fillStyle = `rgba(255,255,255,${(this.calm ? 0.35 : 0.75) * left})`;
      for (const i of f.tiles) ctx.fillRect((i % GRID_W) * t, Math.floor(i / GRID_W) * t, t, t);
      const [x, y, r] = [(f.x + 0.5) * t, (f.y + 0.5) * t, t * (1.6 + 2.4 * f.age)];
      const glow = ctx.createRadialGradient(x, y, 0, x, y, r);
      glow.addColorStop(0, `rgba(255,255,255,${left})`);
      glow.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
    }
  }

  /** Stars around the heads of others who are blinded. If it is somebody at this screen: no picture. */
  private paintBlindness(frame: Frame) {
    const { ctx, t } = this;
    let white = 0;
    for (const [slot, { from, time }] of this.blind) {
      const p = frame.players[slot];
      const past = (this.seconds - from) / time;
      if (!p?.alive || past >= 1) {
        this.blind.delete(slot);
        continue;
      }
      if (p.mine) {
        white = Math.max(white, past < BLIND_PART ? 1 : (1 - (past - BLIND_PART) / (1 - BLIND_PART)) ** 1.4);
        continue;
      }
      ctx.fillStyle = '#fde047';
      ctx.strokeStyle = '#0b0f17';
      ctx.lineWidth = Math.max(1, t * 0.03);
      for (let n = 0; n < 3; n++) {
        const angle = this.seconds * 5 + (n * Math.PI * 2) / 3;
        this.star((p.x + 0.5 + Math.cos(angle) * 0.42) * t, (p.y + 0.12 + Math.sin(angle) * 0.13) * t, t * 0.13);
      }
    }
    if (white === 0) return;
    ctx.globalAlpha = white;
    ctx.fillStyle = this.calm ? '#9ca3af' : '#fff';
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.globalAlpha = 1;
  }

  private star(x: number, y: number, r: number) {
    const { ctx } = this;
    ctx.beginPath();
    for (let n = 0; n < 10; n++) {
      const angle = (n * Math.PI) / 5 - Math.PI / 2;
      const reach = n % 2 ? r * 0.45 : r;
      ctx.lineTo(x + Math.cos(angle) * reach, y + Math.sin(angle) * reach);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  private paintParticles(dt: number) {
    const { ctx, t } = this;
    this.particles = this.particles.filter((p) => (p.age += dt) < p.life);
    for (const p of this.particles) {
      p.vy += 14 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const size = p.size * t * (1 - p.age / p.life);
      ctx.fillStyle = p.color;
      ctx.fillRect((p.x + 0.5) * t - size / 2, (p.y + 0.5) * t - size / 2, size, size);
    }
    this.rings = this.rings.filter((r) => (r.age += dt) < 0.45);
    for (const r of this.rings) {
      const k = r.age / 0.45;
      ctx.globalAlpha = 1 - k;
      ctx.strokeStyle = r.color;
      ctx.lineWidth = t * 0.16 * (1 - k);
      ctx.beginPath();
      ctx.arc((r.x + 0.5) * t, (r.y + 0.5) * t, r.size * t * Math.sqrt(k), 0, Math.PI * 2);
      ctx.stroke();
    }
    this.labels = this.labels.filter((l) => (l.age += dt) < 1.1);
    ctx.font = `${Math.max(8, Math.round(t * 0.22))}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    for (const l of this.labels) {
      ctx.globalAlpha = Math.min(1, (1.1 - l.age) * 3);
      const width = ctx.measureText(l.text).width;
      const x = Math.max(width / 2 + 4, Math.min(this.canvas.width - width / 2 - 4, (l.x + 0.5) * t));
      const y = (Math.max(0.3, l.y - 0.5) - l.age * 0.7 + 0.5) * t;
      ctx.lineWidth = t * 0.1;
      ctx.strokeStyle = 'rgba(11,15,23,.85)';
      ctx.strokeText(l.text, x, y);
      ctx.fillStyle = l.color;
      ctx.fillText(l.text, x, y);
    }
    ctx.globalAlpha = 1;
  }
}

/** Small picture of a map, with a dot where each player starts. */
export function paintMap(canvas: HTMLCanvasElement, tiles: Uint8Array, tile: number, starts: { x: number; y: number; color: string }[]) {
  canvas.width = GRID_W * tile;
  canvas.height = GRID_H * tile;
  const ctx = canvas.getContext('2d')!;
  tiles.forEach((code, i) => {
    ctx.fillStyle = code === WALL ? '#1f2937' : isBrick(code) ? '#a16207' : '#6b7280';
    ctx.fillRect((i % GRID_W) * tile, Math.floor(i / GRID_W) * tile, tile, tile);
  });
  for (const s of starts) {
    ctx.fillStyle = s.color;
    ctx.beginPath();
    ctx.arc((s.x + 0.5) * tile, (s.y + 0.5) * tile, tile * 0.95, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = Math.max(1, tile / 5);
    ctx.stroke();
  }
}
