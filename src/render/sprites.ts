// All pictures in the game, as SVG. Everything that flies points right, so one rotation rule
// fits all of them. The same drawings are used on the board (painted to a canvas) and in menus.

import { FATE, FATES, ITEM_FLAME, WEAPON, WHEEL_REST, WHEEL_TICKS } from '../game/constants';
import { AMMO, BLOCK, FIREBOMB, FRAG, GUNS, KIT, SMOKE } from '../game/plant';
import type { DeathCause, Dir, Fate } from '../game/types';

const FRAME = 'viewBox="0 0 32 32" width="32" height="32"';
const svg = (body: string, defs = '') => `<svg xmlns="http://www.w3.org/2000/svg" ${FRAME}>${defs ? `<defs>${defs}</defs>` : ''}${body}</svg>`;

const vertical = (id: string, ...stops: [number, string][]) =>
  `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1">${stops.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join('')}</linearGradient>`;

const flame = (x: number, y: number, size: number) =>
  `<path d="M${x} ${y - size * 0.55} Q${x - size * 1.1} ${y - size * 0.35} ${x - size * 1.7} ${y} Q${x - size * 1.1} ${y + size * 0.35} ${x} ${y + size * 0.55} Z" fill="#f97316"/>` +
  `<path d="M${x} ${y - size * 0.3} Q${x - size * 0.6} ${y - size * 0.18} ${x - size} ${y} Q${x - size * 0.6} ${y + size * 0.18} ${x} ${y + size * 0.3} Z" fill="#fde047"/>`;

const INK = '#0b0f17';

/** One of the dual pistols. */
const SINGLE =
  `<path d="M5.4 14.4 H13.2 L10.8 27.2 H3.8 Z" fill="#8a5a2b" stroke="${INK}" stroke-width="1.6" stroke-linejoin="round"/>
   <path d="M12.6 15 Q12.8 20 17.6 18.8 V15" fill="none" stroke="${INK}" stroke-width="1.7"/>
   <path d="M3 8.6 H28.6 V15 H3 Z" fill="url(#si)" stroke="${INK}" stroke-width="1.6" stroke-linejoin="round"/>
   <path d="M6 11.2 H25.6" stroke="#fff" stroke-width="1.3"/><path d="M26.4 8.4 V6.8 M5 8.4 V6.8" stroke="${INK}" stroke-width="1.8"/>`;
const SINGLE_SLIDE = vertical('si', [0, '#dbe3ee'], [1, '#8492a6']);

export const SPRITES = {
  crown: svg(
    `<path d="M3.6 9.2 L10.4 14.8 L16 4.6 L21.6 14.8 L28.4 9.2 L26.2 24 H5.8 Z" fill="url(#w)" stroke="${INK}" stroke-width="1.6" stroke-linejoin="round"/>
     <rect x="5.4" y="22.4" width="21.2" height="5.2" rx="1.2" fill="#d97706" stroke="${INK}" stroke-width="1.5"/>
     <path d="M9.6 25 H22.4" stroke="#fde68a" stroke-width="1.3"/>
     <g stroke="${INK}" stroke-width="1.2"><circle cx="3.8" cy="8.4" r="2.1" fill="#fde047"/><circle cx="16" cy="4.6" r="2.3" fill="#fde047"/><circle cx="28.2" cy="8.4" r="2.1" fill="#fde047"/><circle cx="16" cy="18.4" r="2.4" fill="#ef4444"/></g>`,
    vertical('w', [0, '#fde047'], [1, '#f59e0b']),
  ),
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
  satchel: svg(
    `<path d="M8.6 11 C8.2 2.6 23.8 2.6 23.4 11" stroke="${INK}" stroke-width="4.6" fill="none"/>
     <path d="M8.6 11 C8.2 2.6 23.8 2.6 23.4 11" stroke="#6b5b34" stroke-width="2.2" fill="none"/>
     <path d="M4 10.4 H28 L28.8 25.4 Q28.8 28.8 25.4 28.8 H6.6 Q3.2 28.8 3.2 25.4 Z" fill="url(#s)" stroke="${INK}" stroke-width="1.5" stroke-linejoin="round"/>
     <path d="M3.6 9.4 H28.4 V16.4 Q28.4 20.2 24.6 20.2 H7.4 Q3.6 20.2 3.6 16.4 Z" fill="#a3b070" stroke="${INK}" stroke-width="1.5" stroke-linejoin="round"/>
     <path d="M6 12 H26" stroke="#c3cd97" stroke-width="1.2" stroke-dasharray="2.2 1.6"/>
     <path d="M13.6 9.6 H18.4 V23.4 H13.6 Z" fill="#6b5b34" stroke="${INK}" stroke-width="1.2"/>
     <rect x="12.4" y="17.4" width="7.2" height="4.4" rx="1" fill="#e2b84b" stroke="${INK}" stroke-width="1.2"/>
     <circle cx="24.2" cy="24.4" r="1.9" fill="#ef4444" stroke="${INK}" stroke-width="1"/>`,
    vertical('s', [0, '#87965a'], [1, '#55632f']),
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
  rifle: svg(
    `<path d="M1.5 13.2 L8 11.6 V18 L3 21 H1.5 Z" fill="#8a5a2b" stroke="${INK}" stroke-width="1.3" stroke-linejoin="round"/>
     <path d="M7.5 10.6 H20 V17 H7.5 Z" fill="url(#y)" stroke="${INK}" stroke-width="1.4"/>
     <path d="M20 11.8 H25.5 V15.6 H20 Z" fill="#8a5a2b" stroke="${INK}" stroke-width="1.2"/>
     <path d="M25.5 12.8 H31 V14.4 H25.5 Z" fill="#475569" stroke="${INK}" stroke-width="1"/>
     <path d="M28.6 12.8 V10.2 M10.4 10.6 V8.4 H15 V10.6" stroke="${INK}" stroke-width="1.5" fill="none"/>
     <path d="M14.6 17 H18.8 Q19.2 22 22 25.4 L18.4 27.4 Q14.8 23 14.6 17 Z" fill="#475569" stroke="${INK}" stroke-width="1.3" stroke-linejoin="round"/>
     <path d="M9.6 17 H12.8 L11.8 23 H8.4 Z" fill="#8a5a2b" stroke="${INK}" stroke-width="1.2" stroke-linejoin="round"/>`,
    vertical('y', [0, '#94a3b8'], [1, '#475569']),
  ),
  revolver: svg(
    `<path d="M8.4 10.6 L4.4 7.4 M27.6 9.6 V7.6" stroke="${INK}" stroke-width="2.2" stroke-linecap="round"/>
     <path d="M8.2 16 L3.2 26.2 Q5.4 29.4 10 27.8 L13 17 Z" fill="#8a5a2b" stroke="${INK}" stroke-width="1.5" stroke-linejoin="round"/>
     <path d="M12.8 17 Q13 22 18.4 20.8 V17" fill="none" stroke="${INK}" stroke-width="1.6"/>
     <path d="M7.6 9.4 H30.4 V13.6 H19.6 V17.4 H7.6 Z" fill="url(#t)" stroke="${INK}" stroke-width="1.5" stroke-linejoin="round"/>
     <rect x="10.6" y="8.8" width="9.4" height="8.8" rx="1.8" fill="#dbe3ee" stroke="${INK}" stroke-width="1.4"/>
     <path d="M11.4 11.7 H19.2 M11.4 14.7 H19.2" stroke="#64748b" stroke-width="1.2"/>`,
    vertical('t', [0, '#b8c4d4'], [1, '#64748b']),
  ),
  smg: svg(
    `<path d="M9 11.4 H2.4 V18.6" stroke="${INK}" stroke-width="4" fill="none" stroke-linejoin="round" stroke-linecap="round"/>
     <path d="M9 11.4 H2.4 V18.6" stroke="#64748b" stroke-width="1.8" fill="none" stroke-linejoin="round" stroke-linecap="round"/>
     <path d="M15.4 15.4 H19.8 L20.6 28 H16.2 Z" fill="#334155" stroke="${INK}" stroke-width="1.3" stroke-linejoin="round"/>
     <path d="M9.4 15.4 H13.2 L12 23 H8.2 Z" fill="#334155" stroke="${INK}" stroke-width="1.3" stroke-linejoin="round"/>
     <path d="M23 11 H30.4 V14 H23 Z" fill="#475569" stroke="${INK}" stroke-width="1.2"/>
     <path d="M7.6 9 H24 V16 H7.6 Z" fill="url(#u)" stroke="${INK}" stroke-width="1.5" stroke-linejoin="round"/>
     <path d="M11 9 V7 H20.6 V9" stroke="${INK}" stroke-width="1.6" fill="none"/>
     <path d="M15.4 11 H21.6" stroke="${INK}" stroke-width="1.5"/>`,
    vertical('u', [0, '#7d8ca3'], [1, '#3b485c']),
  ),
  shotgun: svg(
    `<path d="M1.2 14.4 L9.4 11 V16.8 L3.6 21.6 H1.2 Z" fill="#8a5a2b" stroke="${INK}" stroke-width="1.4" stroke-linejoin="round"/>
     <path d="M10.4 16.6 Q10.8 21 15.2 20 V16.6" fill="none" stroke="${INK}" stroke-width="1.5"/>
     <path d="M16 10.6 H31 V13.8 H16 Z" fill="#94a3b8" stroke="${INK}" stroke-width="1.2"/>
     <path d="M16 13.8 H28.4 V16.8 H16 Z" fill="#475569" stroke="${INK}" stroke-width="1.2"/>
     <path d="M8.6 10 H17 V17 H8.6 Z" fill="url(#v)" stroke="${INK}" stroke-width="1.4"/>
     <path d="M18.8 13.2 H26.2 V18.8 H18.8 Z" fill="#a16a35" stroke="${INK}" stroke-width="1.3"/>
     <path d="M20.8 13.8 V18.2 M22.5 13.8 V18.2 M24.2 13.8 V18.2" stroke="#5f3a16" stroke-width="1"/>`,
    vertical('v', [0, '#a8b3c4'], [1, '#56657a']),
  ),
  machinegun: svg(
    `<path d="M26 14 L22.6 23.4 M26 14 L29.4 23.4" stroke="${INK}" stroke-width="2.2" stroke-linecap="round"/>
     <path d="M1.2 11 H8.4 V16.6 H4 L1.2 20.4 Z" fill="#475569" stroke="${INK}" stroke-width="1.4" stroke-linejoin="round"/>
     <path d="M20.6 10.6 H31 V14.2 H20.6 Z" fill="#475569" stroke="${INK}" stroke-width="1.2"/>
     <path d="M23 10.8 V14 M25.2 10.8 V14 M27.4 10.8 V14" stroke="${INK}" stroke-width="1"/>
     <path d="M11.4 16.6 H20.6 V26 H11.4 Z" fill="#62753f" stroke="${INK}" stroke-width="1.4" stroke-linejoin="round"/>
     <path d="M12.4 19.6 H19.6" stroke="#8ea35f" stroke-width="1.2"/>
     <path d="M7.4 8.8 H21.4 V17 H7.4 Z" fill="url(#w)" stroke="${INK}" stroke-width="1.5" stroke-linejoin="round"/>
     <path d="M13 15 H20.4" stroke="#facc15" stroke-width="2.2" stroke-dasharray="1.2 .7"/>
     <path d="M9.6 8.8 L10.6 5.8 H17 L18 8.8" stroke="${INK}" stroke-width="1.6" fill="none" stroke-linejoin="round"/>`,
    vertical('w', [0, '#8391a7'], [1, '#414e62']),
  ),
  sniper: svg(
    `<path d="M0.9 14.2 L8.4 12 H19 V16.2 H11.6 L5 21 H0.9 Z" fill="#5f7a45" stroke="${INK}" stroke-width="1.4" stroke-linejoin="round"/>
     <path d="M12.6 16.2 H16.4 V20.6 H12.6 Z" fill="#334155" stroke="${INK}" stroke-width="1.2"/>
     <path d="M9.6 10.8 H20.6 V13.8 H9.6 Z" fill="url(#x)" stroke="${INK}" stroke-width="1.2"/>
     <path d="M20.6 11.2 H31 V13.2 H20.6 Z" fill="#475569" stroke="${INK}" stroke-width="1"/>
     <path d="M28.2 10.2 H31.2 V14.2 H28.2 Z" fill="#334155" stroke="${INK}" stroke-width="1"/>
     <path d="M12 9.4 V11 M17.6 9.4 V11" stroke="${INK}" stroke-width="2"/>
     <path d="M7.4 5.4 H10 L11.4 6.2 H18 L19.4 4.8 H22.6 V10 H19.4 L18 8.8 H11.4 L10 9.6 H7.4 Z" fill="#334155" stroke="${INK}" stroke-width="1.2" stroke-linejoin="round"/>
     <path d="M21.6 5.6 V9.2" stroke="#7dd3fc" stroke-width="1.5"/>`,
    vertical('x', [0, '#94a3b8'], [1, '#475569']),
  ),
  /** One of the two, as somebody holds it. */
  single: svg(SINGLE, SINGLE_SLIDE),
  duals: svg(`<g transform="translate(-1.6 -3.4) scale(.8)">${SINGLE}</g><g transform="translate(7.4 7.6) scale(.8)">${SINGLE}</g>`, SINGLE_SLIDE),
  burst: svg(
    `<path d="M5 26 H10.6 L9.8 30.8 H4 Z" fill="#475569" stroke="${INK}" stroke-width="1.4" stroke-linejoin="round"/>
     <path d="M25 9.6 H31 V14.6 H25 Z" fill="#334155" stroke="${INK}" stroke-width="1.3"/>
     <path d="M27 10 V14.2 M29 10 V14.2" stroke="${INK}" stroke-width="1.1"/>
     <path d="M3 8.8 H25.4 V15 H18 L16.5 18.5 H12.5 L10.7 26.4 H4.6 L6.5 15 H3 Z" fill="url(#ba)" stroke="${INK}" stroke-width="1.5" stroke-linejoin="round"/>
     <path d="M12.8 15.2 H16.4 L15.4 17.4 H12.3 Z" fill="${INK}"/>
     <g fill="#facc15"><circle cx="13.6" cy="11.9" r="1.25"/><circle cx="17.4" cy="11.9" r="1.25"/><circle cx="21.2" cy="11.9" r="1.25"/></g>`,
    vertical('ba', [0, '#7f8ea6'], [1, '#3a475b']),
  ),
  autopistol: svg(
    `<path d="M9 15.6 H14.6 L13.8 30.6 H8.4 Z" fill="#334155" stroke="${INK}" stroke-width="1.4" stroke-linejoin="round"/>
     <path d="M9.4 23.6 H13.6 M9.2 26.6 H13.4" stroke="#64748b" stroke-width="1.2"/>
     <path d="M14.4 16 Q14.8 21 19.4 19.8 V16" fill="none" stroke="${INK}" stroke-width="1.6"/>
     <path d="M21.4 9.8 H29.8 V13.8 H21.4 Z" fill="#475569" stroke="${INK}" stroke-width="1.3"/>
     <path d="M11.4 8.4 V6 H15 V8.4" fill="#64748b" stroke="${INK}" stroke-width="1.4" stroke-linejoin="round"/>
     <path d="M3.4 8 H22 V16.2 H3.4 Z" fill="url(#bb)" stroke="${INK}" stroke-width="1.5" stroke-linejoin="round"/>
     <path d="M5.8 10.6 H19.6" stroke="#dbe3ee" stroke-width="1.3"/><path d="M15.8 13.4 H19.6" stroke="${INK}" stroke-width="1.5"/>`,
    vertical('bb', [0, '#93a1b5'], [1, '#4c5a6f']),
  ),
  quietsmg: svg(
    `<path d="M1.4 10 H7.4 V15.4 H5 L3.6 19.2 H1.4 Z" fill="#334155" stroke="${INK}" stroke-width="1.4" stroke-linejoin="round"/>
     <path d="M13.8 15.6 H18.2 Q18 22 19.4 26.8 L15 28 Q13.6 22 13.8 15.6 Z" fill="#334155" stroke="${INK}" stroke-width="1.3" stroke-linejoin="round"/>
     <path d="M8.6 15.6 H12.2 L11 22.6 H7.4 Z" fill="#334155" stroke="${INK}" stroke-width="1.3" stroke-linejoin="round"/>
     <rect x="19.4" y="8.6" width="11.8" height="6.4" rx="1.8" fill="#1f2937" stroke="${INK}" stroke-width="1.3"/>
     <path d="M21.6 10.5 H29.2" stroke="#64748b" stroke-width="1.3"/>
     <path d="M6.8 8.6 H20.6 V16 H6.8 Z" fill="url(#bc)" stroke="${INK}" stroke-width="1.5" stroke-linejoin="round"/>
     <path d="M10 8.6 V6.4 H17.4 V8.6" stroke="${INK}" stroke-width="1.6" fill="none"/><path d="M9.4 11 H17.6" stroke="#9fb0c6" stroke-width="1.2"/>`,
    vertical('bc', [0, '#63738b'], [1, '#2c384a']),
  ),
  autoshotgun: svg(
    `<path d="M1.2 10.8 H8.4 V16.8 L4.2 20 H1.2 Z" fill="#334155" stroke="${INK}" stroke-width="1.4" stroke-linejoin="round"/>
     <path d="M9 17 H12.6 L11.4 24 H7.8 Z" fill="#334155" stroke="${INK}" stroke-width="1.3" stroke-linejoin="round"/>
     <circle cx="18" cy="20.8" r="5.4" fill="#475569" stroke="${INK}" stroke-width="1.5"/><circle cx="18" cy="20.8" r="2" fill="#94a3b8" stroke="${INK}" stroke-width="1"/>
     <path d="M20 9.8 H31 V13.4 H20 Z" fill="#94a3b8" stroke="${INK}" stroke-width="1.2"/>
     <path d="M20 13.4 H28 V16.8 H20 Z" fill="#334155" stroke="${INK}" stroke-width="1.2"/>
     <path d="M22.4 13.8 V16.4 M24.6 13.8 V16.4" stroke="#64748b" stroke-width="1.1"/>
     <path d="M7.4 9.2 H21 V17 H7.4 Z" fill="url(#bd)" stroke="${INK}" stroke-width="1.5" stroke-linejoin="round"/>
     <path d="M11 12.6 H17.6" stroke="${INK}" stroke-width="3.2"/><path d="M11.4 12.6 H15.4" stroke="#ef4444" stroke-width="1.9"/><path d="M15.4 12.6 H17.2" stroke="#facc15" stroke-width="1.9"/>`,
    vertical('bd', [0, '#8795aa'], [1, '#414e62']),
  ),
  lightrifle: svg(
    `<path d="M10.8 10.8 V7 H20.4 V10.8" stroke="${INK}" stroke-width="3.4" fill="none" stroke-linejoin="round"/>
     <path d="M10.8 10.8 V7 H20.4 V10.8" stroke="#64748b" stroke-width="1.2" fill="none" stroke-linejoin="round"/>
     <path d="M5 17 H10 L11.2 26.4 H6.8 Z" fill="#334155" stroke="${INK}" stroke-width="1.3" stroke-linejoin="round"/>
     <path d="M14 16.6 H17.4 L16.4 22.8 H13 Z" fill="#334155" stroke="${INK}" stroke-width="1.3" stroke-linejoin="round"/>
     <path d="M23.8 12.2 H31 V14.4 H23.8 Z" fill="#475569" stroke="${INK}" stroke-width="1"/>
     <path d="M1.2 10.2 H22 L24.4 12 V15.4 L22 16.8 H12.4 L11.4 18 H1.2 Z" fill="url(#be)" stroke="${INK}" stroke-width="1.5" stroke-linejoin="round"/>
     <path d="M4 12.8 H12 M17.6 13 V15.2 M19.8 13 V15.2" stroke="#2f3b1c" stroke-width="1.3"/>`,
    vertical('be', [0, '#a3b18a'], [1, '#5f7043']),
  ),
  quietrifle: svg(
    `<path d="M1.2 10.6 H8 V16.4 H5.4 L3.6 20 H1.2 Z" fill="#334155" stroke="${INK}" stroke-width="1.4" stroke-linejoin="round"/>
     <path d="M14.6 16.8 H18.8 Q18.8 21.6 20.8 25.6 L16.8 27.2 Q14.6 22.4 14.6 16.8 Z" fill="#475569" stroke="${INK}" stroke-width="1.3" stroke-linejoin="round"/>
     <path d="M9.6 16.8 H12.8 L11.8 22.8 H8.4 Z" fill="#334155" stroke="${INK}" stroke-width="1.2" stroke-linejoin="round"/>
     <path d="M18 10.8 H23 V15.8 H18 Z" fill="#475569" stroke="${INK}" stroke-width="1.2"/>
     <rect x="22.6" y="10" width="8.8" height="5.8" rx="1.7" fill="#1f2937" stroke="${INK}" stroke-width="1.3"/>
     <path d="M24.4 11.8 H29.6" stroke="#64748b" stroke-width="1.2"/>
     <path d="M7.4 10 H18.4 V17 H7.4 Z" fill="url(#bf)" stroke="${INK}" stroke-width="1.4"/>
     <path d="M9.4 10 V7.4 H15.4 V10" stroke="${INK}" stroke-width="1.6" fill="none"/><path d="M9.6 12.4 H16" stroke="#a9b8cc" stroke-width="1.2"/>`,
    vertical('bf', [0, '#5d7492'], [1, '#2a3a50']),
  ),
  scout: svg(
    `<path d="M0.9 13.8 L8.4 11.8 H18.4 V15.4 H11.2 L5.2 20.2 H0.9 Z" fill="#a8743a" stroke="${INK}" stroke-width="1.4" stroke-linejoin="round"/>
     <path d="M12.4 15.4 H15.6 V18.8 H12.4 Z" fill="#334155" stroke="${INK}" stroke-width="1.2"/>
     <path d="M9.4 10.4 H19.2 V13.2 H9.4 Z" fill="url(#bg)" stroke="${INK}" stroke-width="1.2"/>
     <path d="M19.2 11 H31 V12.7 H19.2 Z" fill="#64748b" stroke="${INK}" stroke-width="1"/>
     <path d="M11.6 9 V10.6 M16.8 9 V10.6" stroke="${INK}" stroke-width="1.8"/>
     <rect x="8.4" y="5.6" width="12" height="3.8" rx="1.2" fill="#334155" stroke="${INK}" stroke-width="1.2"/>
     <path d="M19.2 6.4 V8.6" stroke="#7dd3fc" stroke-width="1.4"/><path d="M13.4 13.4 L11.8 16" stroke="#cbd5e1" stroke-width="1.4"/>`,
    vertical('bg', [0, '#a8b3c4'], [1, '#56657a']),
  ),
  autosniper: svg(
    `<path d="M24.4 15.6 L22 23.2 M24.4 15.6 L27 23.2" stroke="${INK}" stroke-width="2" stroke-linecap="round"/>
     <path d="M0.9 11 H7.8 V17 H5.8 L4 21.2 H0.9 Z" fill="#475569" stroke="${INK}" stroke-width="1.4" stroke-linejoin="round"/>
     <path d="M14.4 17 H19.6 L20.4 24.8 H15.2 Z" fill="#334155" stroke="${INK}" stroke-width="1.3" stroke-linejoin="round"/>
     <path d="M9 17 H12.4 L11.4 23.4 H7.8 Z" fill="#334155" stroke="${INK}" stroke-width="1.3" stroke-linejoin="round"/>
     <path d="M20.6 11.6 H26.8 V15.8 H20.6 Z" fill="#8f7d50" stroke="${INK}" stroke-width="1.2"/>
     <path d="M26.8 12.4 H31.2 V14.8 H26.8 Z" fill="#475569" stroke="${INK}" stroke-width="1"/>
     <path d="M7 10.8 H21 V17.2 H7 Z" fill="url(#bh)" stroke="${INK}" stroke-width="1.4"/>
     <path d="M11.4 9.2 V11 M18.4 9.2 V11" stroke="${INK}" stroke-width="2"/>
     <path d="M7.8 5 H10.8 L12 5.8 H18 L19.4 4.4 H22.8 V9.8 H19.4 L18 8.4 H12 L10.8 9.2 H7.8 Z" fill="#334155" stroke="${INK}" stroke-width="1.2" stroke-linejoin="round"/>
     <path d="M21.7 5.4 V8.8" stroke="#7dd3fc" stroke-width="1.5"/>`,
    vertical('bh', [0, '#c2ad78'], [1, '#7d6a3c']),
  ),
  firebomb: svg(
    `<g transform="rotate(-10 16 16)">
       <circle cx="9.4" cy="6" r="2.9" fill="none" stroke="#facc15" stroke-width="1.8"/>
       <path d="M19 5.6 H24.4 L26 16.4" stroke="${INK}" stroke-width="4" fill="none" stroke-linejoin="round" stroke-linecap="round"/>
       <path d="M19 5.6 H24.4 L26 16.4" stroke="#cbd5e1" stroke-width="2" fill="none" stroke-linejoin="round" stroke-linecap="round"/>
       <rect x="12.2" y="2.8" width="7.6" height="6.4" rx="1.2" fill="#64748b" stroke="${INK}" stroke-width="1.3"/>
       <rect x="9" y="8.6" width="14" height="20.4" rx="2.6" fill="url(#z)" stroke="${INK}" stroke-width="1.5"/>
       <path d="M16.2 11.4 C17 15 20.8 16.2 20.8 20.6 A4.8 4.8 0 0 1 11.2 20.6 C11.2 18.2 12.6 17.6 13.2 15.6 C14.2 16.2 14.6 17 14.6 17.8 C15.8 16.2 16.4 14 16.2 11.4 Z" fill="#fde047" stroke="#7c2d12" stroke-width=".9" stroke-linejoin="round"/>
     </g>`,
    vertical('z', [0, '#ef5b3c'], [1, '#9f2412']),
  ),
  frag: svg(
    `<circle cx="9.6" cy="7.4" r="3.1" fill="none" stroke="#facc15" stroke-width="1.9"/>
     <path d="M17.6 6.4 H22.4 Q26 9 26.4 16" stroke="${INK}" stroke-width="4" fill="none" stroke-linecap="round"/>
     <path d="M17.6 6.4 H22.4 Q26 9 26.4 16" stroke="#cbd5e1" stroke-width="2" fill="none" stroke-linecap="round"/>
     <rect x="12.4" y="4" width="7.2" height="6.4" rx="1.2" fill="#64748b" stroke="${INK}" stroke-width="1.3"/>
     <ellipse cx="16" cy="19.4" rx="9" ry="10.2" fill="url(#n)" stroke="${INK}" stroke-width="1.5"/>
     <path d="M8 15.4 H24 M7.2 20 H24.8 M8.4 24.8 H23.6 M12.4 10.4 V28.6 M19.6 10.4 V28.6" stroke="#1a2e05" stroke-width="1.3"/>`,
    vertical('n', [0, '#84a35a'], [1, '#3f5a1f']),
  ),
  smoke: svg(
    `<g transform="rotate(-18 16 16)">
       <circle cx="9.4" cy="6" r="2.9" fill="none" stroke="#facc15" stroke-width="1.8"/>
       <path d="M19 5.6 H24.4 L26 16.4" stroke="${INK}" stroke-width="4" fill="none" stroke-linejoin="round" stroke-linecap="round"/>
       <path d="M19 5.6 H24.4 L26 16.4" stroke="#cbd5e1" stroke-width="2" fill="none" stroke-linejoin="round" stroke-linecap="round"/>
       <rect x="12.2" y="2.8" width="7.6" height="6.4" rx="1.2" fill="#64748b" stroke="${INK}" stroke-width="1.3"/>
       <rect x="9.2" y="8.6" width="13.6" height="20.4" rx="2.6" fill="url(#o)" stroke="${INK}" stroke-width="1.5"/>
       <path d="M10 13.4 H22 V18.6 H10 Z" fill="#e5e7eb"/>
     </g>`,
    vertical('o', [0, '#7f9aa8'], [1, '#3e5563']),
  ),
  kit: svg(
    `<path d="M4 9 H28 V25 Q28 27 26 27 H6 Q4 27 4 25 Z" fill="url(#q)" stroke="${INK}" stroke-width="1.5" stroke-linejoin="round"/>
     <path d="M12 9 V6.4 Q12 5 13.4 5 H18.6 Q20 5 20 6.4 V9" fill="none" stroke="${INK}" stroke-width="2"/>
     <path d="M11 23 L16.4 16.4 M21 23 L15.6 16.4 M16.4 16.4 L19.4 12.2 M15.6 16.4 L12.6 12.2" stroke="${INK}" stroke-width="4" stroke-linecap="round"/>
     <path d="M11 23 L16 16.6 M21 23 L16 16.6" stroke="#ef4444" stroke-width="2.2" stroke-linecap="round"/>
     <path d="M16 16.6 L19.4 12.2 M16 16.6 L12.6 12.2" stroke="#e2e8f0" stroke-width="2.2" stroke-linecap="round"/>`,
    vertical('q', [0, '#4f9cf5'], [1, '#1e4f96']),
  ),
  block: svg(
    `<rect x="2.6" y="2.6" width="26.8" height="26.8" rx="1.6" fill="#64748b" stroke="${INK}" stroke-width="1.6"/>
     <rect x="6" y="6" width="20" height="20" fill="#7c4a0c" stroke="${INK}" stroke-width="1.1"/>
     <path d="M6.6 6.6 H15 V11.8 H6.6 Z M16.4 6.6 H25.4 V11.8 H16.4 Z M6.6 13.2 H11 V18.8 H6.6 Z M12.4 13.2 H20.6 V18.8 H12.4 Z M22 13.2 H25.4 V18.8 H22 Z M6.6 20.2 H15 V25.4 H6.6 Z M16.4 20.2 H25.4 V25.4 H16.4 Z" fill="#c07f1c"/>
     <path d="M6.6 7.2 H15 M16.4 7.2 H25.4 M6.6 13.8 H11 M12.4 13.8 H20.6 M22 13.8 H25.4 M6.6 20.8 H15 M16.4 20.8 H25.4" stroke="#e0a43a" stroke-width="1.2"/>
     <path d="M4.2 4.4 H27.8" stroke="#a9b8cc" stroke-width="1.2"/>
     <g fill="#e2e8f0" stroke="${INK}" stroke-width=".8"><circle cx="4.9" cy="4.9" r="1.3"/><circle cx="27.1" cy="4.9" r="1.3"/><circle cx="4.9" cy="27.1" r="1.3"/><circle cx="27.1" cy="27.1" r="1.3"/></g>`,
  ),
  ammo: svg(
    `<path d="M9.4 11 V7 Q9.4 5 11.4 5 H20.6 Q22.6 5 22.6 7 V11" fill="none" stroke="${INK}" stroke-width="4"/>
     <path d="M9.4 11 V7 Q9.4 5 11.4 5 H20.6 Q22.6 5 22.6 7 V11" fill="none" stroke="#94a3b8" stroke-width="1.8"/>
     <path d="M3.2 13.4 H28.8 V26.6 Q28.8 28.6 26.8 28.6 H5.2 Q3.2 28.6 3.2 26.6 Z" fill="url(#am)" stroke="${INK}" stroke-width="1.6" stroke-linejoin="round"/>
     <path d="M2.2 9.6 H29.8 V14.6 H2.2 Z" fill="#7f9152" stroke="${INK}" stroke-width="1.5" stroke-linejoin="round"/>
     <g fill="#fbbf24" stroke="${INK}" stroke-width="1"><path d="M7.4 26 V20 Q9.3 15.6 11.2 20 V26 Z"/><path d="M14.1 26 V20 Q16 15.6 17.9 20 V26 Z"/><path d="M20.8 26 V20 Q22.7 15.6 24.6 20 V26 Z"/></g>
     <path d="M7.6 23.6 H11 M14.3 23.6 H17.7 M21 23.6 H24.4" stroke="#92400e" stroke-width="1.2"/>`,
    vertical('am', [0, '#6b7d42'], [1, '#3f4d24']),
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
  flame: svg(
    `<path d="M16 2 C18 9 26 12 26 20 A10 10 0 0 1 6 20 C6 15 9 13.5 10 9.5 C12.5 11 13 13 13 14.5 C15.5 11 16.5 7 16 2 Z" fill="#ea580c" stroke="${INK}" stroke-width="1.4" stroke-linejoin="round"/>
     <path d="M16.4 12.5 C17.4 16.4 21.5 17.6 21.5 22 A5.5 5.5 0 0 1 10.5 22 C10.5 19.4 12.3 18.6 13 16.6 C14.2 17.4 14.6 18.4 14.6 19 C15.9 17.2 16.7 15 16.4 12.5 Z" fill="#fde047"/>`,
  ),

  // What the wheel can bring to somebody with an auto clicker.
  frozen: svg(
    [[INK, 5.4], ['#e0f2fe', 2.7]].map(([color, width]) => `<g stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" fill="none">${[0, 60, 120].map((turn) => `<path d="M16 3.4 V28.6 M12.2 5.2 L16 9 L19.8 5.2 M12.2 26.8 L16 23 L19.8 26.8" transform="rotate(${turn} 16 16)"/>`).join('')}</g>`).join('') +
      `<circle cx="16" cy="16" r="2.6" fill="#38bdf8"/>`,
  ),
  cage: svg(
    `<path d="M19 12.6 C19.6 9.8 21.6 9 23 10" stroke="#a16207" stroke-width="2" fill="none" stroke-linecap="round"/>
     <circle cx="15.6" cy="19" r="7.4" fill="url(#ca)" stroke="${INK}" stroke-width="1.2"/><ellipse cx="13" cy="16" rx="2.2" ry="1.4" fill="#fff" opacity=".45" transform="rotate(-36 13 16)"/>
     <path d="M5.6 7 V27 M12.5 7 V27 M19.5 7 V27 M26.4 7 V27" stroke="${INK}" stroke-width="3.8"/><path d="M5.6 7 V27 M12.5 7 V27 M19.5 7 V27 M26.4 7 V27" stroke="#cbd5e1" stroke-width="1.7"/>
     <path d="M3 3.4 H29 V8.2 H3 Z M3 25 H29 V29.8 H3 Z" fill="#94a3b8" stroke="${INK}" stroke-width="1.5" stroke-linejoin="round"/>`,
    `<radialGradient id="ca" cx=".36" cy=".32" r=".78"><stop offset="0" stop-color="#5b677a"/><stop offset=".5" stop-color="#1f2937"/><stop offset="1" stop-color="#05070b"/></radialGradient>`,
  ),
  mixed: svg(
    `<path d="M2.6 6.4 H16.8 V2.2 L29.2 9.2 L16.8 16.2 V12 H2.6 Z" fill="#fde047" stroke="${INK}" stroke-width="1.6" stroke-linejoin="round"/>
     <path d="M29.4 20 H15.2 V15.8 L2.8 22.8 L15.2 29.8 V25.6 H29.4 Z" fill="#38bdf8" stroke="${INK}" stroke-width="1.6" stroke-linejoin="round"/>`,
  ),
  snail: svg(
    `<path d="M26 13 L24.4 6.6 M28 13 L29.4 6.8" stroke="${INK}" stroke-width="3" stroke-linecap="round"/><path d="M26 13 L24.4 6.6 M28 13 L29.4 6.8" stroke="#fcd9a4" stroke-width="1.3" stroke-linecap="round"/>
     <g fill="#fff" stroke="${INK}" stroke-width="1.1"><circle cx="24.2" cy="5.6" r="1.9"/><circle cx="29.4" cy="5.8" r="1.9"/></g>
     <path d="M1.8 28 H24 Q29.8 28 29.8 21.6 V14.6 Q29.8 11.4 27 11.4 Q24.2 11.4 24.2 14.6 V18.6 Q24.2 21.4 21 21.4 H9.6 Q5 21.4 1.8 28 Z" fill="#fcd9a4" stroke="${INK}" stroke-width="1.5" stroke-linejoin="round"/>
     <circle cx="13" cy="15" r="9.6" fill="url(#sn)" stroke="${INK}" stroke-width="1.5"/>
     <path d="M13.4 15.4 A2 2 0 0 1 17 14.6 A4.4 4.4 0 0 1 9 17.6 A6.4 6.4 0 0 1 16.6 9.2" fill="none" stroke="#7c2d12" stroke-width="1.9" stroke-linecap="round"/>`,
    vertical('sn', [0, '#fb923c'], [1, '#c2410c']),
  ),
  hiccups: svg(
    [[6.4, 7.4, 4], [14.6, 13.6, 5.2], [22.4, 22.4, 7]]
      .map(([x, y, r]) => `<path d="M${x + r * 0.5} ${y - r * 0.8} q${r * 0.1} ${-r * 0.7} ${r * 0.7} ${-r * 0.6}" stroke="#facc15" stroke-width="1.7" fill="none" stroke-linecap="round"/><circle cx="${x}" cy="${y}" r="${r}" fill="url(#hi)" stroke="${INK}" stroke-width="1.3"/><circle cx="${x - r * 0.35}" cy="${y - r * 0.4}" r="${r * 0.2}" fill="#fff" opacity=".6"/>`)
      .join(''),
    `<radialGradient id="hi" cx=".36" cy=".32" r=".78"><stop offset="0" stop-color="#64748b"/><stop offset=".55" stop-color="#1f2937"/><stop offset="1" stop-color="#05070b"/></radialGradient>`,
  ),
  jammed: svg(
    `<path d="M5 10.6 H26 V15.6 H18 L16.8 18.6 H13.4 L11.8 25 H7 L8.6 15.6 H5 Z" fill="url(#ja)" stroke="${INK}" stroke-width="1.4" stroke-linejoin="round"/>
     <circle cx="16" cy="16" r="12.4" fill="none" stroke="${INK}" stroke-width="5.4"/><path d="M7.4 7.4 L24.6 24.6" stroke="${INK}" stroke-width="5.4"/>
     <circle cx="16" cy="16" r="12.4" fill="none" stroke="#ef4444" stroke-width="3"/><path d="M7.4 7.4 L24.6 24.6" stroke="#ef4444" stroke-width="3"/>`,
    vertical('ja', [0, '#e2e8f0'], [1, '#94a3b8']),
  ),
  pockets: svg(
    `<path d="M8 5.4 H24 L26 29.4 H18.2 L16 17 L13.8 29.4 H6 Z" fill="url(#po)" stroke="${INK}" stroke-width="1.5" stroke-linejoin="round"/>
     <path d="M7.6 2.6 H24.4 V7 H7.6 Z" fill="#92400e" stroke="${INK}" stroke-width="1.4" stroke-linejoin="round"/><rect x="13.8" y="2.8" width="4.4" height="4" fill="#fde047" stroke="${INK}" stroke-width="1"/>
     <path d="M8.6 10 L2.4 12.4 Q.8 17.6 3.4 21 Q7 21.4 8.8 17.4 Z M23.4 10 L29.6 12.4 Q31.2 17.6 28.6 21 Q25 21.4 23.2 17.4 Z" fill="#f8fafc" stroke="${INK}" stroke-width="1.4" stroke-linejoin="round"/>`,
    vertical('po', [0, '#60a5fa'], [1, '#2563eb']),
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
Object.assign(ICONS, Object.fromEntries(Object.entries(GUNS).map(([kind, { cause }]) => [kind, cause])), { [FRAG]: 'frag', [SMOKE]: 'smoke', [KIT]: 'kit', [FIREBOMB]: 'firebomb', [BLOCK]: 'block', [AMMO]: 'ammo' });

/** What somebody was killed with. */
export const iconOf = (cause: Exclude<DeathCause, 'left'>): SpriteName => (cause === 'air' ? 'airstrike' : cause === 'fire' ? 'firebomb' : cause);

export const spriteUrl = (name: SpriteName) => dataUrl(SPRITES[name]);
/** The same without the empty space above and below a long gun, so that there is more of it in a wide place. */
export const wideUrl = (name: SpriteName) => dataUrl(SPRITES[name].replace(FRAME, 'viewBox="0 4.4 32 23.6" width="64" height="47.2"'));

// --- The wheel ----------------------------------------------------------------------

export const fatePicture = (kind: number, isPlant: boolean) => (kind === FATE.strike ? (isPlant ? 'frag' : 'airstrike') : FATES[kind].id) as SpriteName;

/** One for each of FATES, clockwise from the top. */
export const FIELDS = ['#7dd3fc', '#ef4444', '#c4b5fd', '#94a3b8', '#86efac', '#fb923c', '#fde047', '#f472b6'];

/** Seen from the front, without anything in the middle. What is at the very top is what they get. */
function wheelSvg(isPlant: boolean) {
  const at = (turn: number, r: number) => `${(100 + r * Math.sin(2 * Math.PI * turn)).toFixed(2)} ${(100 - r * Math.cos(2 * Math.PI * turn)).toFixed(2)}`;
  const n = FATES.length;
  const fields = FATES.map((_, i) => `<path d="M100 100 L${at(i / n, 88)} A88 88 0 0 1 ${at((i + 1) / n, 88)} Z" fill="${FIELDS[i]}" stroke="${INK}" stroke-width="2.4" stroke-linejoin="round"/>`);
  const pictures = FATES.map((_, i) => `<g transform="rotate(${((i + 0.5) * 360) / n} 100 100)">${SPRITES[fatePicture(i, isPlant)].replace(FRAME, 'x="82" y="15" viewBox="0 0 32 32" width="36" height="36"')}</g>`);
  const lamps = Array.from({ length: 2 * n }, (_, i) => `<circle cx="${at((i + 0.5) / (2 * n), 93.5).replace(' ', '" cy="')}" r="2.7" fill="${i % 2 ? '#fde047' : '#fffbeb'}"/>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="200" height="200"><circle cx="100" cy="100" r="98.4" fill="#7f1d1d" stroke="${INK}" stroke-width="3"/>${fields.join('')}${pictures.join('')}${lamps.join('')}<circle cx="100" cy="100" r="22" fill="#7f1d1d" stroke="${INK}" stroke-width="3"/></svg>`;
}

const WHEELS = [wheelSvg(false), wheelSvg(true)];
export const wheelOf = (isPlant: boolean) => WHEELS[Number(isPlant)];

/** How far it has turned by now, in turns: fast at first and slower and slower, until the right one is at the top. */
export function turnOf({ kind, spin }: Pick<Fate, 'kind' | 'spin'>) {
  const done = 1 - Math.max(0, spin - WHEEL_REST) / (WHEEL_TICKS - WHEEL_REST);
  const aside = 0.5 + 0.3 * Math.sin(kind * 5 + 1); // hardly ever does a wheel stop right in the middle
  return (5 - (kind + aside) / FATES.length) * (1 - (1 - done) ** 3);
}

const ANGLES: Record<Dir, number> = { 0: 90, 1: -90, 2: 90, 3: 180, 4: 0 };
export const angleOf = (dir: Dir) => ANGLES[dir];

const eyes = (y: number) =>
  `<g fill="#fff" stroke="${INK}" stroke-width=".8"><circle cx="20.3" cy="${y - 3.6}" r="2.6"/><circle cx="20.3" cy="${y + 3.6}" r="2.6"/></g>
   <circle cx="21.2" cy="${y - 3.6}" r="1.3" fill="${INK}"/><circle cx="21.2" cy="${y + 3.6}" r="1.3" fill="${INK}"/>`;

/** Looks to the right, around the middle of the picture. For turning it in any direction. */
export const FACE = svg(eyes(16));

/** The player: a round body, a face that looks where you walk, and legs. Without a direction it has no face. */
export function playerSvg(color: string, dir: Dir | null, step: 0 | 1 | 2) {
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
     ${dir === null ? '' : `<g transform="rotate(${ANGLES[dir]} 16 13.5)">${eyes(13.5)}</g>`}`,
  );
}

export const dataUrl = (source: string) => `data:image/svg+xml,${encodeURIComponent(source)}`;
