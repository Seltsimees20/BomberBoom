// The title is a brick wall from the game, with two live bombs in it. Click it to set them off.

import { useEffect, useRef } from 'react';
import { audio } from '../audio/audio';
import { brick } from '../game/types';
import { paintTile } from '../render/renderer';
import { HOT_BOMB, SPRITES, dataUrl } from '../render/sprites';

const LETTERS: Record<string, string[]> = {
  B: ['######.', '##...##', '##...##', '######.', '##...##', '##...##', '######.'],
  O: ['.#####.', '##...##', '##...##', '##...##', '##...##', '##...##', '.#####.'],
  M: ['##...##', '###.###', '#######', '##.#.##', '##.#.##', '##...##', '##...##'],
  E: ['#######', '##.....', '##.....', '######.', '##.....', '##.....', '#######'],
  R: ['######.', '##...##', '##...##', '##..###', '#####..', '##.###.', '##..###'],
};

const TOP = 2;
const REACH = 6.5;
const CHAIN = 0.16;
const FUSE = 0.7;

interface Chip {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  color: string;
}

function layOut(lines: string[]) {
  const bricks: { x: number; y: number; back: number }[] = [];
  const bombs: { x: number; y: number; boom: number; back: number }[] = [];
  const cols = Math.max(...lines.map((l) => l.length)) * 8 - 1;
  lines.forEach((line, row) => {
    const left = Math.floor((cols - (line.length * 8 - 1)) / 2);
    [...line].forEach((letter, n) => {
      const x0 = left + n * 8;
      const y0 = TOP + row * 9;
      LETTERS[letter].forEach((bits, y) =>
        [...bits].forEach((bit, x) => bit === '#' && bricks.push({ x: x0 + x, y: y0 + y, back: 0 })),
      );
    });
    const at = line.indexOf('BOOM');
    if (at >= 0) for (const n of [1, 2]) bombs.push({ x: left + (at + n) * 8 + 3, y: TOP + row * 9 + 3, boom: 0, back: 0 });
  });
  return { bricks, bombs, cols, rows: TOP + lines.length * 9 - 1 };
}

export function Logo() {
  const ref = useRef<HTMLCanvasElement>(null);
  const light = useRef(() => {});

  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext('2d')!;
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const [bomb, hot] = [SPRITES.bomb, HOT_BOMB].map((source) => Object.assign(new Image(), { src: dataUrl(source) }));
    let wall = layOut(['BOMBERBOOM']);
    let t = 0;
    let chips: Chip[] = [];
    let flashes: { x: number; y: number; age: number }[] = [];
    let time = 0;
    let last = performance.now();
    let id = 0;

    const fit = () => {
      const width = canvas.parentElement!.clientWidth;
      wall = layOut(width < 760 ? ['BOMBER', 'BOOM'] : ['BOMBERBOOM']);
      const dpr = devicePixelRatio || 1;
      t = Math.max(4, Math.min(Math.floor((width * dpr) / (wall.cols + 1)), Math.round(14 * dpr)));
      canvas.width = (wall.cols + 1) * t;
      canvas.height = (wall.rows + 1) * t;
      canvas.style.width = `${canvas.width / dpr}px`;
    };
    const observer = new ResizeObserver(fit);
    observer.observe(canvas.parentElement!);
    fit();

    light.current = () => {
      const [first] = wall.bombs;
      if (first && !first.boom && time >= first.back) first.boom = time + FUSE;
    };

    const explode = (b: (typeof wall.bombs)[number]) => {
      b.boom = 0;
      b.back = time + 2.2;
      audio.play('explosion');
      flashes.push({ x: b.x, y: b.y, age: 0 });
      for (const k of wall.bricks) {
        const dx = k.x - b.x;
        const dy = k.y - b.y;
        const d = Math.hypot(dx, dy);
        if (d > REACH - Math.random() * 2 || time < k.back) continue;
        k.back = time + 1.1 + d * 0.12 + Math.random() * 0.3;
        for (const color of ['#a16207', '#b97a14'])
          chips.push({ x: k.x, y: k.y, vx: dx * 3 + (Math.random() - 0.5) * 9, vy: dy * 3 - 7 * Math.random(), age: 0, color });
      }
      // The blast reaches the other bomb.
      for (const other of wall.bombs) if (other !== b && !other.boom && time >= other.back) other.boom = time + CHAIN;
    };

    const draw = () => {
      id = requestAnimationFrame(draw);
      const now = performance.now();
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      time += dt;
      for (const b of wall.bombs) if (b.boom && time >= b.boom) explode(b);

      ctx.clearRect(0, 0, canvas.width, canvas.height);
      for (const k of wall.bricks) if (time >= k.back) paintTile(ctx, k.x * t, k.y * t, t, brick(5), false);
      for (const b of wall.bombs) {
        if (time < b.back) continue;
        const burning = b.boom > 0;
        const size = t * (4.5 + (burning ? 0.4 * Math.sin(time * 40) : 0));
        const picture = burning && Math.floor(time * 14) % 2 ? hot : bomb;
        ctx.drawImage(picture, (b.x + 0.5) * t - size / 2, (b.y + 0.4) * t - size / 2, size, size);
        const spark = t * (calm ? 0.4 : 0.36 + 0.14 * Math.sin(time * 27 + b.x));
        ctx.fillStyle = '#fde047';
        ctx.beginPath();
        ctx.arc((b.x + 0.5) * t + size * 0.34, (b.y + 0.4) * t - size * 0.345, spark, 0, 7);
        ctx.fill();
      }
      flashes = flashes.filter((f) => (f.age += dt) < 0.35);
      for (const f of flashes) {
        const k = f.age / 0.35;
        const r = t * REACH * (0.4 + 0.7 * k);
        const g = ctx.createRadialGradient((f.x + 0.5) * t, (f.y + 0.5) * t, 0, (f.x + 0.5) * t, (f.y + 0.5) * t, r);
        g.addColorStop(0, `rgba(255,253,231,${1 - k})`);
        g.addColorStop(0.45, `rgba(250,204,21,${1 - k})`);
        g.addColorStop(1, 'rgba(234,88,12,0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }
      chips = chips.filter((c) => (c.age += dt) < 0.8);
      for (const c of chips) {
        c.vy += 60 * dt;
        c.x += c.vx * dt;
        c.y += c.vy * dt;
        const size = t * 0.5 * (1 - c.age / 0.8);
        ctx.fillStyle = c.color;
        ctx.fillRect((c.x + 0.5) * t, (c.y + 0.5) * t, size, size);
      }
    };
    draw();
    // Show once what the bombs do.
    const intro = calm ? undefined : setTimeout(() => light.current(), 1600);
    return () => {
      cancelAnimationFrame(id);
      clearTimeout(intro);
      observer.disconnect();
    };
  }, []);

  return (
    <h1 className="flex w-full justify-center">
      <canvas
        ref={ref}
        role="img"
        aria-label="BomberBoom"
        className="cursor-pointer"
        onPointerDown={() => light.current()}
      />
    </h1>
  );
}
