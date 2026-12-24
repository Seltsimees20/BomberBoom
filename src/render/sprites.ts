// All pictures in the game, as SVG. Everything that flies points right, so one rotation rule
// fits all of them. The same drawings are used on the board (painted to a canvas) and in menus.

import { ITEM_FLAME, WEAPON } from '../game/constants';
import type { Dir } from '../game/types';

const svg = (body: string, defs = '') =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="32" height="32">${defs ? `<defs>${defs}</defs>` : ''}${body}</svg>`;

const vertical = (id: string, ...stops: [number, string][]) =>
  `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1">${stops.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join('')}</linearGradient>`;

const flame = (x: number, y: number, size: number) =>
  `<path d="M${x} ${y - size * 0.55} Q${x - size * 1.1} ${y - size * 0.35} ${x - size * 1.7} ${y} Q${x - size * 1.1} ${y + size * 0.35} ${x} ${y + size * 0.55} Z" fill="#f97316"/>` +
  `<path d="M${x} ${y - size * 0.3} Q${x - size * 0.6} ${y - size * 0.18} ${x - size} ${y} Q${x - size * 0.6} ${y + size * 0.18} ${x} ${y + size * 0.3} Z" fill="#fde047"/>`;

const INK = '#0b0f17';

export const SPRITES = {
  bomb: svg(
    `<path d="M20.5 8.5 C21 4.5 24.5 3 27 5" stroke="#a16207" stroke-width="2.6" fill="none" stroke-linecap="round"/>
     <rect x="15.7" y="5.6" width="8" height="6" rx="1" transform="rotate(32 19.7 8.6)" fill="#64748b" stroke="${INK}" stroke-width="1.2"/>
     <circle cx="14.5" cy="19" r="11" fill="url(#b)" stroke="${INK}" stroke-width="1.4"/>
     <ellipse cx="10.4" cy="14.4" rx="3.2" ry="2" fill="#fff" opacity=".42" transform="rotate(-36 10.4 14.4)"/>`,
    `<radialGradient id="b" cx=".36" cy=".32" r=".78"><stop offset="0" stop-color="#5b677a"/><stop offset=".5" stop-color="#1f2937"/><stop offset="1" stop-color="#05070b"/></radialGradient>`,
  ),
  gun: svg(
    `<path d="M3 9 H28 V15 H18 L16.5 18.5 H12.5 L10.5 27 H4.5 L6.5 15 H3 Z" fill="url(#g)" stroke="${INK}" stroke-width="1.6" stroke-linejoin="round"/>
     <path d="M12.8 15.2 H16.4 L15.4 17.4 H12.3 Z" fill="${INK}"/><path d="M6 11.6 H25" stroke="#e2e8f0" stroke-width="1.3"/>`,
    vertical('g', [0, '#a8b3c4'], [1, '#5b677a']),
  ),
  rocket: svg(
    `${flame(6.5, 16, 5)}
     <path d="M5.5 16 L4 7.5 L12 11.5 Z M5.5 16 L4 24.5 L12 20.5 Z" fill="#991b1b" stroke="${INK}" stroke-width="1.2" stroke-linejoin="round"/>
     <path d="M6.5 11.5 H19 Q26.5 12.2 30 16 Q26.5 19.8 19 20.5 H6.5 Z" fill="url(#r)" stroke="${INK}" stroke-width="1.4" stroke-linejoin="round"/>
     <path d="M22.5 12.3 Q27.6 13.4 30 16 Q27.6 18.6 22.5 19.7 Z" fill="#fecaca"/><circle cx="15.5" cy="16" r="2.3" fill="#fff" stroke="${INK}" stroke-width="1.1"/>`,
    vertical('r', [0, '#f87171'], [0.5, '#ef4444'], [1, '#b91c1c']),
  ),
  blockbuster: svg(
    `${flame(4.5, 16, 5)}
     <path d="M4 10 L1.5 4.5 H9.5 L13 10 Z M4 22 L1.5 27.5 H9.5 L13 22 Z" fill="#94a3b8" stroke="${INK}" stroke-width="1.2" stroke-linejoin="round"/>
     <path d="M3.5 9 H23.5 L30.5 16 L23.5 23 H3.5 Z" fill="url(#k)" stroke="${INK}" stroke-width="1.4" stroke-linejoin="round"/>
     <path d="M23.5 9 L30.5 16 L23.5 23 Z" fill="#334155"/><path d="M8 9.8 H11 V22.2 H8 Z M14 9.8 H17 V22.2 H14 Z" fill="#facc15"/>`,
    vertical('k', [0, '#94a3b8'], [1, '#475569']),
  ),
  blocklayer: svg(
    `${flame(4.5, 16, 4)}
     <path d="M4 12 H25 L30 16 L25 20 H4 Z" fill="url(#l)" stroke="${INK}" stroke-width="1.4" stroke-linejoin="round"/>
     <g fill="#a16207" stroke="${INK}" stroke-width="1.2"><rect x="7" y="8.5" width="6.5" height="15"/><rect x="15.5" y="8.5" width="6.5" height="15"/></g>
     <path d="M7 13.5 H13.5 M7 18.5 H13.5 M15.5 13.5 H22 M15.5 18.5 H22" stroke="#5c3a07" stroke-width="1.3"/>`,
    vertical('l', [0, '#63b3ed'], [1, '#2b6cb0']),
  ),
  carpet: svg(
    `${flame(4.5, 16, 4)}
     <path d="M5 13 L2 7 H8 L12 13 Z M5 19 L2 25 H8 L12 19 Z" fill="#f59e0b" stroke="${INK}" stroke-width="1.2" stroke-linejoin="round"/>
     <path d="M3.5 12 H25 L30.5 16 L25 20 H3.5 Z" fill="url(#c)" stroke="${INK}" stroke-width="1.4" stroke-linejoin="round"/>
     <g fill="#0f172a" stroke="#94a3b8" stroke-width=".9"><circle cx="10" cy="16" r="2.2"/><circle cx="16" cy="16" r="2.2"/><circle cx="22" cy="16" r="2.2"/></g>`,
    vertical('c', [0, '#64748b'], [1, '#334155']),
  ),
  airstrike: svg(
    `<path d="M3 16 L1.5 10.5 H4.5 L8 14.5 H11 L7.5 3 H12 L19.5 14.4 H25 Q30 14.6 31 16 Q30 17.4 25 17.6 H19.5 L12 29 H7.5 L11 17.5 H8 L4.5 21.5 H1.5 Z" fill="url(#a)" stroke="${INK}" stroke-width="1.3" stroke-linejoin="round"/>
     <path d="M23.5 14.9 H27 Q28.2 15.3 28.4 16 H23.5 Z" fill="#4299e1"/><circle cx="9.6" cy="5" r="1.3" fill="#e53e3e"/><circle cx="9.6" cy="27" r="1.3" fill="#e53e3e"/>`,
    vertical('a', [0, '#cbd5e1'], [1, '#8a99ad']),
  ),
  fortify: svg(
    `${flame(5, 16, 5)}
     <path d="M6 11 L2 5 H9 L12 10 Z M6 21 L2 27 H9 L12 22 Z" fill="#713f12" stroke="${INK}" stroke-width="1.2" stroke-linejoin="round"/>
     <path d="M4.5 9.5 H22 L30 16 L22 22.5 H4.5 Z" fill="url(#f)" stroke="${INK}" stroke-width="1.4" stroke-linejoin="round"/>
     <path d="M5 13.8 H24.5 M5 18.2 H24.5 M10 9.7 V13.8 M17.5 9.7 V13.8 M7 13.8 V18.2 M14 13.8 V18.2 M21 13.8 V18.2 M10 18.2 V22.3 M17.5 18.2 V22.3" stroke="#713f12" stroke-width="1.2"/>
     <path d="M22 9.5 L30 16 L22 22.5 L24.6 16 Z" fill="#422006"/>`,
    vertical('f', [0, '#eab308'], [1, '#a16207']),
  ),
  teleport: svg(
    `<circle cx="16" cy="16" r="12" fill="none" stroke="#5b21b6" stroke-width="5"/>
     <path d="M16 4 A12 12 0 0 1 28 16 M16 28 A12 12 0 0 1 4 16" fill="none" stroke="#c4b5fd" stroke-width="3.4" stroke-linecap="round"/>
     <circle cx="16" cy="16" r="6.5" fill="#9f7aea" opacity=".45"/><circle cx="16" cy="16" r="3.4" fill="#e9d8fd"/>`,
  ),
  implosion: svg(
    `${flame(5, 16, 4.5)}
     <path d="M5 12 L2.5 6 L11.5 11.5 Z M5 20 L2.5 26 L11.5 20.5 Z" fill="#5b21b6" stroke="${INK}" stroke-width="1.2" stroke-linejoin="round"/>
     <path d="M4.5 11 H21 V21 H4.5 Z" fill="url(#i)" stroke="${INK}" stroke-width="1.4"/>
     <circle cx="22.5" cy="16" r="7.2" fill="#2e1065" stroke="${INK}" stroke-width="1.4"/>
     <path d="M22.5 11 A5 5 0 0 1 27.5 16 M22.5 21 A5 5 0 0 1 17.5 16" stroke="#c4b5fd" stroke-width="2" fill="none" stroke-linecap="round"/><circle cx="22.5" cy="16" r="1.9" fill="#f5f3ff"/>`,
    vertical('i', [0, '#a78bfa'], [1, '#6d28d9']),
  ),
  kamikaze: svg(
    `<path d="M16 0.8 L19.6 9 H12.4 Z M16 31.2 L12.4 23 H19.6 Z M0.8 16 L9 12.4 V19.6 Z M31.2 16 L23 19.6 V12.4 Z" fill="#f97316" stroke="${INK}" stroke-width="1.2" stroke-linejoin="round"/>
     <path d="M7.2 7.2 L13 9.4 L9.4 13 Z M24.8 7.2 L22.6 13 L19 9.4 Z M7.2 24.8 L9.4 19 L13 22.6 Z M24.8 24.8 L19 22.6 L22.6 19 Z" fill="#fde047" stroke="${INK}" stroke-width="1" stroke-linejoin="round"/>
     <circle cx="16" cy="16" r="8.2" fill="#fff7ed" stroke="${INK}" stroke-width="1.5"/>
     <path d="M11 12.6 L14.2 15.8 M14.2 12.6 L11 15.8 M17.8 12.6 L21 15.8 M21 12.6 L17.8 15.8" stroke="${INK}" stroke-width="1.7" stroke-linecap="round"/>
     <path d="M12.8 20.4 Q16 18 19.2 20.4" stroke="${INK}" stroke-width="1.6" fill="none" stroke-linecap="round"/>`,
  ),
  c4: svg(
    `<path d="M22 11 C27.5 8 28 4.5 23.5 3.2 M10 11 C4.5 8 4 4.5 8.5 3.2" stroke="#dc2626" stroke-width="1.8" fill="none" stroke-linecap="round"/>
     <rect x="3" y="8.5" width="26" height="18.5" rx="2.2" fill="url(#p)" stroke="${INK}" stroke-width="1.5"/>
     <path d="M3.8 14.6 H28.2 M3.8 20.9 H28.2" stroke="#8d7b4a" stroke-width="1.1"/>
     <path d="M7.6 9.2 V26.3 M24.4 9.2 V26.3" stroke="#334155" stroke-width="2.8"/>
     <rect x="10.6" y="11.6" width="10.8" height="11.8" rx="1.4" fill="#1f2937" stroke="${INK}" stroke-width="1.2"/>
     <rect x="12.4" y="13.4" width="7.2" height="4" fill="#052e16"/>
     <path d="M13.6 14.4 V16.4 M15.4 14.4 V16.4 M16.6 14.4 H18.4 M16.6 16.4 H18.4" stroke="#4ade80" stroke-width="1"/>
     <circle cx="13.8" cy="20.4" r="1.3" fill="#ef4444"/><circle cx="18" cy="20.4" r="1.3" fill="#94a3b8"/>`,
    vertical('p', [0, '#efe3b4'], [1, '#bfab6e']),
  ),
  flashbang: svg(
    `<g transform="rotate(24 16 16)">
       <circle cx="9.4" cy="5.4" r="3" fill="none" stroke="#facc15" stroke-width="1.8"/>
       <path d="M19 5.4 H24.6 L26.4 17" stroke="${INK}" stroke-width="4" fill="none" stroke-linejoin="round" stroke-linecap="round"/>
       <path d="M19 5.4 H24.6 L26.4 17" stroke="#cbd5e1" stroke-width="2" fill="none" stroke-linejoin="round" stroke-linecap="round"/>
       <rect x="12.2" y="2.6" width="7.6" height="6.6" rx="1.2" fill="#64748b" stroke="${INK}" stroke-width="1.3"/>
       <rect x="9.4" y="8.6" width="13.2" height="20.6" rx="2.6" fill="url(#h)" stroke="${INK}" stroke-width="1.5"/>
       <path d="M10.2 13.2 H21.8 M10.2 24.6 H21.8" stroke="#475569" stroke-width="1.6"/>
       <g fill="${INK}"><circle cx="13" cy="17" r="1.25"/><circle cx="19" cy="17" r="1.25"/><circle cx="16" cy="20.8" r="1.25"/></g>
     </g>`,
    vertical('h', [0, '#e2e8f0'], [1, '#7c8ba1']),
  ),
  flame: svg(
    `<path d="M16 2 C18 9 26 12 26 20 A10 10 0 0 1 6 20 C6 15 9 13.5 10 9.5 C12.5 11 13 13 13 14.5 C15.5 11 16.5 7 16 2 Z" fill="#ea580c" stroke="${INK}" stroke-width="1.4" stroke-linejoin="round"/>
     <path d="M16.4 12.5 C17.4 16.4 21.5 17.6 21.5 22 A5.5 5.5 0 0 1 10.5 22 C10.5 19.4 12.3 18.6 13 16.6 C14.2 17.4 14.6 18.4 14.6 19 C15.9 17.2 16.7 15 16.4 12.5 Z" fill="#fde047"/>`,
  ),
} as const;

export type SpriteName = keyof typeof SPRITES;

/** The bomb in the last moments before it goes off. */
export const HOT_BOMB = SPRITES.bomb
  .replace('#5b677a', '#fecaca')
  .replace('#1f2937', '#ef4444')
  .replace('#05070b"/></radial', '#7f1d1d"/></radial');

/** The picture for each weapon and item, by index. */
export const ICONS: SpriteName[] = [];
for (const [id, index] of Object.entries(WEAPON)) ICONS[index] = id as SpriteName;
ICONS[ITEM_FLAME] = 'flame';

export const spriteUrl = (name: SpriteName) => dataUrl(SPRITES[name]);

const ANGLES: Record<Dir, number> = { 0: 90, 1: -90, 2: 90, 3: 180, 4: 0 };
export const angleOf = (dir: Dir) => ANGLES[dir];

/** The player: a round body, a face that looks where you walk, and legs. */
export function playerSvg(color: string, dir: Dir, step: 0 | 1 | 2) {
  const legs = [
    ['M12.5 22 V27.8', 'M19.5 22 V27.8'],
    ['M12.5 22 L9.6 27.4', 'M19.5 22 L22.4 27.4'],
    ['M12.5 22 L15 27.4', 'M19.5 22 L17 27.4'],
  ][step];
  return svg(
    `<g stroke="${INK}" stroke-width="7" stroke-linecap="round">${legs.map((d) => `<path d="${d}"/>`).join('')}</g>
     <g stroke="${color}" stroke-width="4.4" stroke-linecap="round">${legs.map((d) => `<path d="${d}"/>`).join('')}</g>
     <circle cx="16" cy="13.5" r="12" fill="${INK}"/><circle cx="16" cy="13.5" r="10.9" fill="#fff"/><circle cx="16" cy="13.5" r="9.3" fill="${color}"/>
     <ellipse cx="12.4" cy="8.8" rx="3.2" ry="1.9" fill="#fff" opacity=".35" transform="rotate(-30 12.4 8.8)"/>
     <g transform="rotate(${ANGLES[dir]} 16 13.5)">
       <g fill="#fff" stroke="${INK}" stroke-width=".8"><circle cx="20.3" cy="9.9" r="2.6"/><circle cx="20.3" cy="17.1" r="2.6"/></g>
       <circle cx="21.2" cy="9.9" r="1.3" fill="${INK}"/><circle cx="21.2" cy="17.1" r="1.3" fill="${INK}"/>
     </g>`,
  );
}

export const dataUrl = (source: string) => `data:image/svg+xml,${encodeURIComponent(source)}`;
