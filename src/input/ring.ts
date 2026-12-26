// Menus with a controller: a ring around one of the buttons. The stick or the D-pad takes it to the next
// button in that direction, and the fire button presses it. Sliders and drop-down lists change with left
// and right.
//
// The screens mark a few things for this. data-layer: covers everything below it. data-main: what the start
// button does. data-back: what the secondary fire button does. data-first: where the ring begins, if that
// is not the main button. data-extra: a small button on another one, which the interact button presses while
// the ring is around that. data-play: a game, whose own buttons are not for controllers.

import type { Dir } from '../game/types';

const RING = 'data-ring';

let ringed: HTMLElement | null = null;
/** Whether somebody uses the ring at the moment. It then moves on by itself when a menu opens or closes. */
let isShown = false;
/** Where it was last, and in which menu. */
let place = { x: 0, y: 0 };
let menu: Element | null = null;

const topmost = () => [...document.querySelectorAll('[data-layer]')].at(-1) ?? document.querySelector('main:not([data-play])');

const targets = () =>
  [...(topmost()?.querySelectorAll<HTMLElement>('button, input, select') ?? [])].filter((el) => !el.matches(':disabled, [data-extra]') && el.getClientRects().length > 0);

const middle = (el: Element) => {
  const { left, top, width, height } = el.getBoundingClientRect();
  return { x: left + width / 2, y: top + height / 2 };
};

function put(el: HTMLElement | null | undefined) {
  ringed?.removeAttribute(RING);
  ringed = el ?? null;
  isShown = ringed !== null;
  if (!ringed) return;
  ringed.setAttribute(RING, '');
  ringed.focus({ preventScroll: true });
  ringed.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  place = middle(ringed);
  menu = topmost();
}

const first = (all: HTMLElement[]) =>
  all.find((el) => el.matches('[data-first]')) ?? all.find((el) => el.matches('[data-main]')) ?? all[0];

const closest = (all: HTMLElement[]) => {
  const distance = (el: HTMLElement) => Math.hypot(middle(el).x - place.x, middle(el).y - place.y);
  return all.toSorted((a, b) => distance(a) - distance(b))[0];
};

/** The next one in this direction: the closest, and rather straight ahead than off to one side. */
function next(from: HTMLElement, dir: Dir, all: HTMLElement[]) {
  const a = from.getBoundingClientRect();
  const isAcross = dir > 2;
  const sign = dir === 4 || dir === 2 ? 1 : -1;
  const cost = (el: HTMLElement) => {
    const b = el.getBoundingClientRect();
    const [ahead, aside, off] = isAcross
      ? [sign > 0 ? b.left - a.right : a.left - b.right, Math.max(b.top - a.bottom, a.top - b.bottom), middle(el).y - middle(from).y]
      : [sign > 0 ? b.top - a.bottom : a.top - b.bottom, Math.max(b.left - a.right, a.left - b.right), middle(el).x - middle(from).x];
    // Neighbours can overlap by a few pixels, because of their borders.
    return ahead < -4 ? Infinity : Math.max(0, ahead) + 3 * Math.max(0, aside) + 0.3 * Math.abs(off);
  };
  const [best] = all.filter((el) => el !== from).sort((x, y) => cost(x) - cost(y));
  return best && cost(best) < Infinity ? best : null;
}

/** Moves a slider like the arrow keys do, but in larger steps if it has many small ones. */
function slide(input: HTMLInputElement, by: number) {
  const step = Math.max(Number(input.step) || 1, (Number(input.max) - Number(input.min)) / 20);
  // Past React, which would not notice the change otherwise.
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, `${Number(input.value) + by * step}`);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

/** The next option of a drop-down list, or the one before. After the last one comes the first. */
function choose(list: HTMLSelectElement, by: number) {
  list.selectedIndex = (list.selectedIndex + by + list.options.length) % list.options.length;
  list.dispatchEvent(new Event('change', { bubbles: true }));
}

/** One step. The first one only shows where the ring is. */
export function moveRing(dir: Dir) {
  const all = targets();
  if (!isShown || !ringed || !all.includes(ringed)) return put(first(all));
  if (ringed instanceof HTMLInputElement && ringed.type === 'range' && dir > 2) return slide(ringed, dir === 4 ? 1 : -1);
  if (ringed instanceof HTMLSelectElement && dir > 2) return choose(ringed, dir === 4 ? 1 : -1);
  const to = next(ringed, dir, all);
  if (to) put(to);
}

/** Shows the ring right away, in a menu that somebody has just opened with their controller. */
export function showRing() {
  isShown = true;
}

/** Runs all the time while there is a menu: what the ring was around can be gone. */
export function keepRing() {
  if (!isShown) return;
  const all = targets();
  if (all.length === 0 || (ringed && all.includes(ringed) && topmost() === menu)) return;
  put(topmost() === menu ? closest(all) : first(all));
}

/** Somebody uses the mouse or the keyboard again. */
export function hideRing() {
  if (isShown) put(null);
}

export function pressRing() {
  if (!isShown) return;
  if (ringed instanceof HTMLSelectElement) choose(ringed, 1);
  else ringed?.click();
}
export const pressExtra = () => isShown && ringed?.parentElement?.querySelector<HTMLElement>('[data-extra]')?.click();
export const pressMain = () => topmost()?.querySelector<HTMLElement>('[data-main]:not(:disabled)')?.click();
export const pressBack = () => topmost()?.querySelector<HTMLElement>('[data-back]:not(:disabled)')?.click();
